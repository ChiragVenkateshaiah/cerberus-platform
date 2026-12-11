"""The opt-in live read-only mode of the local app (ADR 0037 decisions 3 to 6; step 21.6).

    python -m cerberus_app --live            (make app-live)

Live data comes through ONE door: `cerberus_console.api.dispatch`, with the fixed commands and
the fixed SQL of ADR 0024. This module adds no command, no query text, no write path and no
free-form input. The only two calls it makes are `status` and `run <id>`, and `<id>` must be a
key of the recorded run details already loaded (an allowlist, never a request value).

Rules, each with a test:
- Start-up refuses unless the environment holds SHORT-LIVED session credentials: an access key id
  that is `ASIA` plus 16 upper-case letters or digits, a secret and a session token. The reason
  is a fixed sentence. No credential value is ever printed, logged or returned.
- Every live result passes the redaction rules of the recorded data (explorer.text_rules on every
  key and string, a size cap, finite numbers only). A failure raises LiveGateError and the server
  answers one fixed body. Nothing of the result is logged.
- A short TTL cache (success and failure) and one call at a time per key, with a timeout, so a
  demo cannot hammer Athena. The cache key is a fixed tuple, never request text.
"""

import json
import logging
import re
import time
from collections.abc import Callable, Mapping
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from datetime import UTC, datetime, timedelta
from threading import Lock

from cerberus_console import api, config
from cerberus_console.sources import Sources
from cerberus_landing import explorer, showcase

log = logging.getLogger(__name__)

SESSION_KEY_ID = re.compile(r"ASIA[A-Z0-9]{16}")
_NO_SPACE = re.compile(r"\S+")
# What a live string may hold: a conservative character set, like the recorded `TEXT` rule but
# up to 200 characters and with the empty string. Names, times, states, ages and tables fit.
_LIVE_TEXT = re.compile(r"[A-Za-z0-9 .,:%()_/+~$?\[\]-]{0,200}")
_BANNED_TEXT = ("javascript:", "data:", "vbscript:")

TTL_SECONDS = 30.0  # a good answer is reused this long
FAILURE_TTL_SECONDS = 15.0  # a failed or timed out answer is remembered this long
TIMEOUT_SECONDS = 20.0  # under the 25 s of the console Lambda (ADR 0024 rule 8)
MAX_WORKERS = 2

_GATE_FAILED = object()  # cached marker for a result that failed the gate
UNAVAILABLE_LIVE = {"available": False}


class LiveRefused(Exception):
    """The environment is not safe for live mode. Its text is fixed and holds no value."""


class LiveGateError(Exception):
    """A live result failed the redaction gate. The message is a rule count, never content."""


def check_session_credentials(env: Mapping[str, str]) -> None:
    """Raise LiveRefused unless `env` holds short-lived session credentials.

    An `AKIA` (long-lived) key, a missing secret or a missing token all refuse. The reasons are
    fixed sentences: no value, and no part of a value, is echoed.
    """
    key = env.get("AWS_ACCESS_KEY_ID", "")
    if not key:
        raise LiveRefused("AWS_ACCESS_KEY_ID is not set.")
    if SESSION_KEY_ID.fullmatch(key) is None:
        raise LiveRefused(
            "AWS_ACCESS_KEY_ID is not a short-lived session key id (it must start with ASIA)."
        )
    secret = env.get("AWS_SECRET_ACCESS_KEY", "")
    if not secret or _NO_SPACE.fullmatch(secret) is None:
        raise LiveRefused("AWS_SECRET_ACCESS_KEY is not set.")
    token = env.get("AWS_SESSION_TOKEN", "")
    if not token or _NO_SPACE.fullmatch(token) is None:
        raise LiveRefused("AWS_SESSION_TOKEN is not set (session credentials need a token).")


ASSUME_SECONDS = 900  # the minimum AssumeRole duration, as aws.assumed_session
REFRESH_MARGIN_SECONDS = 60


def _now() -> datetime:
    return datetime.now(UTC)


class RefreshingSources(Sources):
    """Sources over a role session that is rebuilt before its keys expire.

    `aws.assumed_session` builds one session and keeps it; its 15-minute keys then expire. This
    wrapper assumes the console role again when the keys are within 60 s of `Expiration`, and
    builds fresh readers over the new session. The shared console code is not changed.
    """

    def __init__(self, assume, now: Callable[[], datetime] = _now):
        super().__init__(config.RUNS_DIR)
        self._assume, self._now = assume, now
        self._lock = Lock()
        self._built: Sources | None = None
        self._expires: datetime | None = None
        self.sfn_factory = lambda: self._current().sfn()
        self.freshness_factory = lambda: self._current().freshness()
        self.amp_factory = lambda: self._current().amp()

    def _current(self) -> Sources:
        from cerberus_console import aws

        with self._lock:
            stale = self._expires is None or (
                self._now() >= self._expires - timedelta(seconds=REFRESH_MARGIN_SECONDS)
            )
            if self._built is None or stale:
                session, self._expires = self._assume()
                self._built = aws.build_sources(session=lambda: session)
            return self._built


def build_sources(boto3_module=None, now: Callable[[], datetime] = _now) -> Sources:
    """The real read-only sources: the console role, assumed from the session credentials.

    Refuses (LiveRefused) when the caller is the account root user. The STS client has the
    same short timeouts as the console readers.
    """
    if boto3_module is None:
        import boto3 as boto3_module  # only in live mode
        from botocore.config import Config

        client_config = Config(
            connect_timeout=3, read_timeout=8, retries={"max_attempts": 2, "mode": "standard"}
        )
    else:
        client_config = None
    kwargs = {"config": client_config} if client_config is not None else {}
    sts = boto3_module.client("sts", region_name=config.REGION, **kwargs)
    identity = sts.get_caller_identity()
    if str(identity.get("Arn", "")).endswith(":root"):
        raise LiveRefused("The credentials belong to the account root user.")
    account = identity["Account"]

    def assume():
        creds = sts.assume_role(
            RoleArn=f"arn:aws:iam::{account}:role/{config.ROLE_NAME}",
            RoleSessionName="cerberus-console-local",
            DurationSeconds=ASSUME_SECONDS,
        )["Credentials"]
        session = boto3_module.Session(
            aws_access_key_id=creds["AccessKeyId"],
            aws_secret_access_key=creds["SecretAccessKey"],
            aws_session_token=creds["SessionToken"],
            region_name=config.REGION,
        )
        return session, creds["Expiration"]

    return RefreshingSources(assume, now)


def gate(body, account_id: str | None = None) -> None:
    """Fail closed: raise LiveGateError unless every key and string passes the data rules."""
    try:
        wire = json.dumps(body, ensure_ascii=True, allow_nan=False)
    except (TypeError, ValueError):
        raise LiveGateError("a live result is not plain finite JSON") from None
    if len(wire) > config.RESPONSE_BYTES:
        raise LiveGateError("a live result is over its size cap")
    count = 0
    for _path, _last, is_key, text in showcase._walk(body):
        shape = explorer._SAFE_KEY if is_key else _LIVE_TEXT
        if (
            shape.fullmatch(text) is None
            or any(frag in text.lower() for frag in _BANNED_TEXT)
            or explorer.text_rules(text, account_id)
        ):
            count += 1
    if count:
        raise LiveGateError(f"redaction gate failed on {count} live value(s)")


class Live:
    """Cached, time limited, gated reads through `dispatch`. One instance per server."""

    def __init__(
        self,
        sources,
        run_ids,
        *,
        clock: Callable[[], float] = time.monotonic,
        ttl: float = TTL_SECONDS,
        failure_ttl: float = FAILURE_TTL_SECONDS,
        timeout: float = TIMEOUT_SECONDS,
        account_id: str | None = None,
    ):
        self._sources = sources
        self._run_ids = frozenset(run_ids)  # from the loaded recorded data only
        self._clock = clock
        self._ttl = ttl
        self._failure_ttl = failure_ttl
        self._timeout = timeout
        self._account_id = account_id
        self._pool = ThreadPoolExecutor(max_workers=MAX_WORKERS, thread_name_prefix="live")
        self._guard = Lock()
        self._locks: dict[tuple, Lock] = {}
        self._cache: dict[tuple, tuple[float, object]] = {}  # key -> (expires, value or error)

    # ---- the two reads ----------------------------------------------------------------

    def status(self) -> dict:
        return self._read(("status",))

    def run(self, run_id: str) -> dict:
        if run_id not in self._run_ids:  # the id must be a loaded recorded id
            return dict(UNAVAILABLE_LIVE)
        return self._read(("run", run_id))

    # ---- internals ----------------------------------------------------------------------

    def _lock_for(self, key: tuple) -> Lock:
        with self._guard:
            return self._locks.setdefault(key, Lock())  # keys come from the fixed allowlist

    def _remember(self, key: tuple, value, ttl: float) -> None:
        self._cache[key] = (self._clock() + ttl, value)

    def _read(self, key: tuple) -> dict:
        with self._lock_for(key):  # one call at a time per key
            hit = self._cache.get(key)
            if hit is not None and hit[0] > self._clock():
                return self._replay(hit[1])
            try:
                value = self._fetch(key)
            except LiveGateError:
                self._remember(key, _GATE_FAILED, self._failure_ttl)
                raise
            self._remember(key, value, self._ttl if value["available"] else self._failure_ttl)
            return dict(value)

    @staticmethod
    def _replay(value) -> dict:
        if value is _GATE_FAILED:
            raise LiveGateError("cached gate failure")  # a new error each time: no growing trace
        return dict(value)

    def _call(self, argv: list[str]):
        return api.dispatch(argv, self._sources)

    def _fetch(self, key: tuple) -> dict:
        future = self._pool.submit(self._call, list(key))
        try:
            resp = future.result(timeout=self._timeout)
        except FutureTimeout:
            future.cancel()
            log.warning("live read timed out: %s", key[0])
            return dict(UNAVAILABLE_LIVE)
        except Exception as exc:  # fail closed: the type name only, never the message
            log.warning("live read failed: %s", type(exc).__name__)
            return dict(UNAVAILABLE_LIVE)
        if not resp.body.get("ok"):  # refused, not found or unavailable: one fixed shape
            return dict(UNAVAILABLE_LIVE)
        body = {"available": True, "command": resp.body["command"], "data": resp.body["data"]}
        gate(body, self._account_id)
        return body
