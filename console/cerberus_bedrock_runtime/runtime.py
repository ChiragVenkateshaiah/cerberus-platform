"""The real Bedrock runtime of the console (ADR 0039 D5, D6, D8; ADR 0041 D2; ADR 0032 amendment
2026-12-19; plan 21.11e, milestone 2 item 4 and the Opus pass 2026-12-25).

This package is the only code of console/ that calls the AWS SDK for Bedrock. It imports boto3,
botocore and the standard library, and nothing else. It is imported only by a function:
cerberus_app/server.py (`--bedrock`) and eval_inv/__main__.py (`--live`). The investigator, the
server image and `make verify` never import it.

- A runtime serves one Region (`us-east-1` or `ca-central-1`) and one endpoint,
  `https://bedrock-runtime.<region>.amazonaws.com`. The endpoint is never read from the environment,
  and an endpoint override in the environment refuses the start.
- The client makes one HTTP attempt, with a 5 s connect and a 30 s read timeout. `config` is read
  back from the real client, never typed in. An explicit botocore Config wins over AWS_MAX_ATTEMPTS
  and over ~/.aws/config.
- The keys come from `RoleSession`: an assume of the role `cerberus-ops-agent`, with the owner's own
  login as the source (the standard boto3 chain, which only the owner's local server uses). The keys
  stay in memory. Their repr, str and pickle hold no value, and no error holds one.
- The runtime's only method is `converse`. It takes only the request fields that the adapter sends.

An error that leaves this module is a botocore exception (the adapter reads its type name and its
code) or a RuntimeRefused with a fixed text. No agent runs this module against AWS.
"""

import logging
import os
import re
import time
from dataclasses import dataclass

import boto3
from botocore.config import Config

REGIONS = ("us-east-1", "ca-central-1")  # the two Regions of ADR 0032 (amendment 2026-12-19)
ROLE_NAME = "cerberus-ops-agent"  # the only role this package assumes (ADR 0041 D2)
SESSION_NAME = "cerberus-console"  # fixed: a second session has the same name
SESSION_SECONDS = 3600  # DurationSeconds of the assume
RENEW_BELOW = 300  # seconds: assume again when fewer than this remain (injected clock)
ATTEMPTS = 1  # one HTTP attempt: a retry is a second bill (bedrock_adapter.RUNTIME_ATTEMPTS)
CONNECT_TIMEOUT = 5  # seconds (bedrock_adapter.CONNECT_TIMEOUT)
READ_TIMEOUT = 30  # seconds (bedrock_adapter.READ_TIMEOUT)
USER_AGENT = "cerberus-console"
ENDPOINT = "https://bedrock-runtime.{region}.amazonaws.com"
REQUEST_FIELDS = frozenset({"modelId", "messages", "system", "inferenceConfig", "toolConfig"})
ACCOUNT = re.compile(r"[0-9]{12}")
# the prefix of the endpoint variables, global and per service
ENDPOINT_OVERRIDE = "AWS_ENDPOINT_URL"
# The log guard (review of plan 21.11e): botocore at DEBUG printed the access key id and the session
# token. The guard drops the records below WARNING of these loggers and redacts the rest.
GUARDED_LOGGERS = ("botocore", "urllib3")
KEY_ID_SHAPE = re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")
TOKEN_SHAPE = re.compile(r"\S{100,}")
SECRET_LABEL = re.compile(r"(?i)(aws_secret\w*|session_?token|x-amz-security-token)([\"'\s:=]+)\S+")


class RuntimeRefused(Exception):
    """A refusal of this package. The text is fixed: it names the cause, never a value."""


def redact_text(text: str) -> str:
    """The text with each key id shape, each token-like run and each secret label value removed."""
    text = KEY_ID_SHAPE.sub("<redacted>", text)
    text = SECRET_LABEL.sub(lambda m: m.group(1) + m.group(2) + "<redacted>", text)
    return TOKEN_SHAPE.sub("<redacted>", text)


class _LogGuard(logging.Filter):
    """Drops the records below WARNING of a guarded logger, and redacts the others."""

    def filter(self, record: logging.LogRecord) -> bool:
        if record.levelno < logging.WARNING:
            return False
        try:
            text = record.getMessage()
        except Exception:  # a bad argument: the text is not shown
            text = "<unreadable log message>"
        record.msg = redact_text(text)
        record.args = ()
        record.exc_info = record.exc_text = record.stack_info = None  # a traceback can hold a value
        return True


def _guard_logs() -> None:
    """Installs _LogGuard on the guarded loggers and on each of their children that exists now.

    Idempotent: a logger that has the guard gets no second one. botocore creates its loggers when
    its modules are imported, so the children exist before the first role session is built.
    """
    names = set(GUARDED_LOGGERS)
    for name, obj in list(logging.Logger.manager.loggerDict.items()):
        if isinstance(obj, logging.Logger) and name.split(".")[0] in GUARDED_LOGGERS:
            names.add(name)
    for name in sorted(names):
        logger = logging.getLogger(name)
        if not any(isinstance(f, _LogGuard) for f in logger.filters):
            logger.addFilter(_LogGuard())


@dataclass(frozen=True)
class RuntimeConfig:
    """The retry and timeout settings of a client, read back from the real client."""

    max_attempts: int
    connect_timeout: int
    read_timeout: int


class _Keys:
    """The keys of one assumed role session. In memory only: no repr, no str, no pickle."""

    __slots__ = ("access_key", "secret_key", "token", "expires")

    def __init__(self, access_key: str, secret_key: str, token: str, expires: float):
        self.access_key = access_key
        self.secret_key = secret_key
        self.token = token
        self.expires = expires  # epoch seconds, from the STS reply

    def __repr__(self) -> str:
        return "<role session keys: held in memory>"

    def __reduce_ex__(self, protocol):
        raise TypeError("role session keys are not pickled")


class RoleSession:
    """The role `cerberus-ops-agent`, assumed with the owner's login (plan 21.11e, Opus item 5).

    `sts` is an STS client of the owner's login. `clock` returns epoch seconds; a test injects one.
    `credentials()` returns the keys, and assumes again when fewer than RENEW_BELOW seconds remain.
    No agent runs this session: the owner's local server does, with the owner's own login.
    """

    def __init__(self, sts, *, clock=time.time):
        _guard_logs()
        self.__sts = sts
        self.__clock = clock
        self.__keys = None

    def __repr__(self) -> str:
        return "<RoleSession>"

    def credentials(self) -> _Keys:
        keys = self.__keys
        if keys is None or keys.expires - self.__clock() < RENEW_BELOW:
            keys = self.__assume()
            self.__keys = keys
        return keys

    def __assume(self) -> _Keys:
        keys = None
        try:
            keys = _assume(self.__sts)
        except Exception:  # the type is dropped: a botocore message can hold an ARN or a request id
            keys = None
        if keys is None:
            raise RuntimeRefused("the role session could not be assumed")
        return keys


def _assume(sts) -> _Keys:
    """The role's keys. The account comes from the caller identity now, never from a file."""
    account = sts.get_caller_identity()["Account"]
    if not isinstance(account, str) or ACCOUNT.fullmatch(account) is None:
        raise ValueError("the account of the login is not a twelve digit number")
    role_arn = f"arn:aws:iam::{account}:role/{ROLE_NAME}"
    reply = sts.assume_role(
        RoleArn=role_arn, RoleSessionName=SESSION_NAME, DurationSeconds=SESSION_SECONDS
    )
    creds = reply["Credentials"]
    return _Keys(
        creds["AccessKeyId"],
        creds["SecretAccessKey"],
        creds["SessionToken"],
        creds["Expiration"].timestamp(),
    )


class _LazySts:
    """The owner's STS client, built on the first call only. Start builds no client."""

    def __init__(self):
        self.__client = None

    def __built(self):
        if self.__client is None:  # the credential chain runs here, on the first real turn
            self.__client = boto3.client("sts")
        return self.__client

    def get_caller_identity(self):
        return self.__built().get_caller_identity()

    def assume_role(self, **kwargs):
        return self.__built().assume_role(**kwargs)


def owner_role_session(clock=time.time) -> RoleSession:
    """The role session of the owner's login: the standard boto3 credential chain.

    Nothing is built here. The STS client, and so the chain, is built on the first credentials().
    """
    return RoleSession(_LazySts(), clock=clock)


def _build_client(region: str, keys: _Keys):
    """The bedrock-runtime client of one Region: explicit endpoint, one attempt, timeouts."""
    config = Config(
        retries={"total_max_attempts": ATTEMPTS, "mode": "standard"},
        connect_timeout=CONNECT_TIMEOUT,
        read_timeout=READ_TIMEOUT,
        region_name=region,
        user_agent_extra=USER_AGENT,
    )
    session = boto3.Session(
        aws_access_key_id=keys.access_key,
        aws_secret_access_key=keys.secret_key,
        aws_session_token=keys.token,
        region_name=region,
    )
    return session.client(
        "bedrock-runtime", config=config, endpoint_url=ENDPOINT.format(region=region)
    )


def _checked_client(region: str, keys: _Keys):
    """A client and its config, read back from the client. Refused unless both are fixed."""
    client = _build_client(region, keys)
    cfg = client.meta.config
    retries = cfg.retries if isinstance(cfg.retries, dict) else {}
    values = (retries.get("total_max_attempts"), cfg.connect_timeout, cfg.read_timeout)
    fixed = (ATTEMPTS, CONNECT_TIMEOUT, READ_TIMEOUT)
    if any(type(v) is not int for v in values) or values != fixed:
        raise RuntimeRefused("the client does not report the fixed retry and timeout settings")
    return client, RuntimeConfig(*values)


class Runtime:
    """One Region's Converse runtime. The only method is `converse`; `config` is the client's."""

    __slots__ = ("config", "converse")

    def __init__(self, config: RuntimeConfig, converse):
        self.config = config
        self.converse = converse


def make_runtime(*, region: str, role_session) -> Runtime:
    """The runtime of one Region. `role_session` has `credentials()`: a RoleSession here."""
    if region not in REGIONS:
        raise RuntimeRefused("the Region is not one of the two allowed Regions")
    if any(name.startswith(ENDPOINT_OVERRIDE) for name in os.environ):
        raise RuntimeRefused("an endpoint override is set in the environment")
    _guard_logs()
    keys = role_session.credentials()
    client, config = _checked_client(region, keys)
    state = {"keys": keys, "client": client}

    def converse(**kwargs):
        if not REQUEST_FIELDS.issuperset(kwargs):
            raise RuntimeRefused("the request holds a field that is not allowed")
        current = role_session.credentials()
        if current is not state["keys"]:  # the role was assumed again: a new client, same settings
            state["client"], _ = _checked_client(region, current)
            state["keys"] = current
        return state["client"].converse(**kwargs)

    return Runtime(config, converse)


def runtime_for(*, role_session):
    """The `runtime_for` of the adapter: one runtime per allowed Region, made on first use.

    Any other Region gives None, and the adapter refuses that call with `no_runtime`.
    """
    made = {}

    def for_region(region):
        if region not in REGIONS:
            return None
        if region not in made:
            made[region] = make_runtime(region=region, role_session=role_session)
        return made[region]

    return for_region
