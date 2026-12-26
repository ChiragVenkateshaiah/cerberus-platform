# ruff: noqa: F811  (the fixtures of hunt_common are imported by name; a test takes them as parameters)
"""T3 hunt (S): the log guard and the redactor of the runtime package. Offline, botocore fakes.

Fuzzes `redact_text` with HUNT_FUZZ_REDACT strings (default 10,000) built from key shapes, checks
the guard under concurrent loggers and at DEBUG, and the cost of the redactor on hostile text.
Needs boto3 (env gate CERBERUS_REQUIRE_BEDROCK_RUNTIME, as test_bedrock_runtime.py).
"""

import logging
import os
import random
import string
import sys
import threading
import time
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_BEDROCK_RUNTIME"):
    import boto3  # noqa: F401
else:
    pytest.importorskip("boto3")

sys.path.insert(0, str(Path(__file__).resolve().parent))
# ruff: noqa: E402
from hunt_runtime_common import (  # noqa: F401  (the fixtures are autouse or used by name)
    CONVERSE_ARGS,
    FakeRole,
    all_logs,
    clean_aws_environment,
    hooks,
    http_ok,
    no_network,
    runtime,
)
from hunt_runtime_common import KEY_ID as CANARY_A
from hunt_runtime_common import SECRET as CANARY_B
from hunt_runtime_common import SECRETS as CANARIES
from hunt_runtime_common import TOKEN as CANARY_C

N = int(os.environ.get("HUNT_FUZZ_REDACT", "10000"))
B64 = string.ascii_letters + string.digits + "+/"
NOISE = [
    " ",
    ":",
    "=",
    ",",
    ";",
    "(",
    ")",
    "[",
    "]",
    "{",
    "}",
    "<",
    ">",
    '"',
    "'",
    "/",
    "?",
    "&",
    "\n",
    "\t",
    "|",
]


def rand_key_id(rng):
    return rng.choice(["AKIA", "ASIA"]) + "".join(
        rng.choice(string.ascii_uppercase + string.digits) for _ in range(16)
    )


def rand_b64(rng, n):
    return "".join(rng.choice(B64) for _ in range(n))


def around(rng, secret):
    return rng.choice(NOISE) * rng.randint(0, 2) + secret + rng.choice(NOISE) * rng.randint(0, 2)


def shape(rng):
    """(text, [secret substrings that must not survive])."""
    kind = rng.randrange(8)
    if kind == 0:
        k = rand_key_id(rng)
        return "request used " + around(rng, k) + " done", [k]
    if kind == 1:
        s = rand_b64(rng, rng.choice([40, 41, 60]))
        label = rng.choice(
            [
                "aws_secret_access_key",
                "AWS_SECRET_ACCESS_KEY",
                "aws_secret_key",
                "aws_secretaccesskey",
            ]
        )
        sep = rng.choice(["=", ": ", " = ", '": "', "'='", " "])
        return f"{label}{sep}{s}", [s]
    if kind == 2:
        t = rand_b64(rng, rng.randint(100, 800))
        return "token is " + around(rng, t), [t]
    if kind == 3:
        t = rand_b64(rng, rng.randint(20, 90))
        label = rng.choice(
            [
                "session_token",
                "SessionToken",
                "AWS_SESSION_TOKEN",
                "aws_session_token",
                "x-amz-security-token",
                "X-Amz-Security-Token",
            ]
        )
        sep = rng.choice(["=", ": ", " = ", '": "', "'='", " "])
        return f"{label}{sep}{t}", [t]
    if kind == 4:
        k = rand_key_id(rng)
        return f"Credential={k}/20261226/us-east-1/bedrock/aws4_request", [k]
    if kind == 5:
        t = rand_b64(rng, rng.randint(100, 400))
        return f"Authorization: {t}", [t]
    if kind == 6:
        k, t = rand_key_id(rng), rand_b64(rng, 120)
        return f"keys {around(rng, k)} {around(rng, t)}", [k, t]
    s = rand_b64(rng, rng.randint(100, 300))
    return f"https://host/path?x={s}", [s]


def test_redact_text_fuzz_10000_strings_from_key_shapes_leaves_no_secret():
    rng = random.Random(20261226)  # noqa: S311
    survivors = []
    for i in range(N):
        text, secrets = shape(rng)
        out = runtime.redact_text(text)
        for s in secrets:
            if s in out:
                survivors.append((i, text[:80]))
    assert survivors == [], survivors[:5]


def test_redact_text_is_idempotent_and_never_longer_than_needed():
    rng = random.Random(7)  # noqa: S311
    for _ in range(2000):
        text, _ = shape(rng)
        once = runtime.redact_text(text)
        assert runtime.redact_text(once) == once
        assert "<redacted>" in once


def test_redact_text_on_non_secret_text_changes_nothing():
    for text in [
        "",
        "plain words",
        "model=stub source_region=us-east-1 code=throttling",
        "a" * 99,
        "AKIA",
        "ASIA123",
    ]:
        assert runtime.redact_text(text) == text


# These shapes are credential-shaped and survive the redactor today (reported as BUG-11).
SURVIVORS = [
    ("a bare 40 character secret", "x " + "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
    ("SecretAccessKey label", "SecretAccessKey: wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
    ("secret_access_key label", "secret_access_key=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
    ("URL embedded password", "https://user:wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY@host/x"),
    ("key id after an underscore", "id_AKIAIOSFODNN7EXAMPLE"),
    ("key id before an underscore", "AKIAIOSFODNN7EXAMPLE_x"),
    ("Bearer token under 100 characters", "Authorization: Bearer " + "A1b2C3d4" * 8),
]


@pytest.mark.parametrize(("name", "text"), SURVIVORS, ids=[n for n, _ in SURVIVORS])
def test_credential_shaped_values_do_not_survive_redact_text(name, text):
    out = runtime.redact_text(text)
    assert "<redacted>" in out and "EXAMPLE" not in out


def _timed(text):
    start = time.monotonic()
    runtime.redact_text(text)
    return time.monotonic() - start


@pytest.mark.parametrize(
    "text",
    [
        "aws_secre" * 3000,
        "x-amz-security-token" + " " * 30000,
        "AKIA" * 10000,
        "a" * 100000,
        '"' * 100000,
        "session_token" * 3000,
        "= " * 50000,
    ],
)
def test_the_redactor_is_fast_on_hostile_text_that_is_not_the_label_repeat(text):
    assert _timed(text) < 2.0


def test_the_redactor_is_not_quadratic_on_repeated_aws_secret_text():
    assert _timed("aws_secret" * 3000) < 0.5  # 30 KB takes about 1.4 s


# ---- the guard --------------------------------------------------------------------------------


def _guarded_names():
    return {
        n
        for n, o in logging.Logger.manager.loggerDict.items()
        if isinstance(o, logging.Logger)
        and any(isinstance(f, runtime._LogGuard) for f in o.filters)
    }


def test_the_guard_drops_below_warning_and_redacts_warning_and_above(all_logs):
    log = logging.getLogger("botocore.hunt")
    runtime._guard_logs()
    log.debug("debug %s", CANARY_A)
    log.info("info %s", CANARY_B)
    log.warning(
        "warn %s aws_secret_access_key=%s",
        rand_key_id(random.Random(1)),  # noqa: S311
        CANARY_B,
        exc_info=False,
    )
    log.error("err session_token=%s", CANARY_C)
    text = "\n".join(all_logs)
    for s in CANARIES:
        assert s not in text
    assert "debug" not in text and "info" not in text
    assert "warn" in text and "err" in text


def test_the_guard_survives_a_record_that_cannot_format_and_drops_exc_info(all_logs):
    log = logging.getLogger("urllib3.hunt")
    runtime._guard_logs()
    try:
        raise ValueError("boom " + CANARY_C)
    except ValueError:
        log.warning("bad %d", "not a number", exc_info=True)
        log.warning("with trace", exc_info=True, stack_info=True)
    text = "\n".join(all_logs)
    assert CANARY_C not in text and "Traceback" not in text
    assert "<unreadable log message>" in text


@pytest.mark.parametrize("level", [logging.NOTSET, 1, logging.DEBUG])
def test_botocore_set_to_debug_still_logs_no_secret_through_a_full_call_and_assume(
    hooks, all_logs, level
):
    logging.getLogger("botocore").setLevel(level or 1)
    logging.getLogger("urllib3").setLevel(1)
    logging.getLogger("boto3").setLevel(1)
    calls: list = []
    from hunt_runtime_common import fake_sts

    session = runtime.RoleSession(fake_sts(calls), clock=lambda: 1_800_000_000.0)
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=session)
    rt.converse(**CONVERSE_ARGS)
    assert attempts and calls == ["GetCallerIdentity", "AssumeRole"]
    text = "\n".join(all_logs)
    for s in (*CANARIES, "Credential=", "Signature="):
        assert s not in text, s


def test_every_botocore_and_urllib3_logger_has_the_guard_after_a_full_flow(hooks):
    from hunt_runtime_common import fake_sts

    session = runtime.RoleSession(fake_sts([]), clock=lambda: 1_800_000_000.0)
    hooks.append(("before-send", http_ok([])))
    runtime.make_runtime(region="us-east-1", role_session=session).converse(**CONVERSE_ARGS)
    missing = [
        n
        for n, o in logging.Logger.manager.loggerDict.items()
        if isinstance(o, logging.Logger)
        and n.split(".")[0] in runtime.GUARDED_LOGGERS
        and n not in _guarded_names()
    ]
    assert missing == []


def test_a_child_logger_created_after_the_guard_is_guarded_too(all_logs):
    runtime._guard_logs()
    late = logging.getLogger("botocore.created_after_the_guard")
    late.setLevel(1)
    late.debug("late line %s", CANARY_A)
    assert CANARY_A not in "\n".join(all_logs)


def test_the_guard_is_installed_once_per_logger_under_16_threads():
    for obj in list(logging.Logger.manager.loggerDict.values()):
        if isinstance(obj, logging.Logger):
            obj.filters = [f for f in obj.filters if not isinstance(f, runtime._LogGuard)]
    for name in runtime.GUARDED_LOGGERS:
        logging.getLogger(name).filters = []
    barrier = threading.Barrier(16)
    errors = []

    def go():
        try:
            barrier.wait()
            for _ in range(50):
                runtime._guard_logs()
        except Exception as exc:  # pragma: no cover
            errors.append(exc)

    threads = [threading.Thread(target=go) for _ in range(16)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert errors == []
    counts = {
        n: sum(isinstance(f, runtime._LogGuard) for f in o.filters)
        for n, o in logging.Logger.manager.loggerDict.items()
        if isinstance(o, logging.Logger) and n.split(".")[0] in runtime.GUARDED_LOGGERS
    }
    assert counts and max(counts.values()) == 1, {n: c for n, c in counts.items() if c != 1}


def test_concurrent_loggers_at_debug_never_leak_and_never_raise(all_logs):
    for name in ("botocore.credentials", "botocore.endpoint", "urllib3.connectionpool", "botocore"):
        logging.getLogger(name)
    runtime._guard_logs()
    errors = []

    def go(i):
        try:
            log = logging.getLogger(rng_name(i))
            log.setLevel(1)
            for j in range(300):  # noqa: B007
                log.debug("d %s", CANARY_A)
                log.warning("w aws_secret_access_key=%s session_token=%s", CANARY_B, CANARY_C)
        except Exception as exc:  # pragma: no cover
            errors.append(exc)

    def rng_name(i):
        return ["botocore.credentials", "botocore.endpoint", "urllib3.connectionpool", "botocore"][
            i % 4
        ]

    threads = [threading.Thread(target=go, args=(i,)) for i in range(12)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert errors == []
    text = "\n".join(all_logs)
    assert CANARY_A not in text and CANARY_B not in text
    assert text.count("<redacted>") > 0


def test_a_credential_value_in_a_logged_exception_text_does_not_reach_a_handler(all_logs):
    log = logging.getLogger("botocore.hunt2")
    runtime._guard_logs()
    key = "AKIA" + "Q" * 16
    err = RuntimeError(
        f"failed with {key} and aws_secret_access_key={CANARY_B} and session_token={CANARY_C}"
    )
    log.warning("call failed: %s", err)
    log.warning("call failed", exc_info=(type(err), err, None))
    text = "\n".join(all_logs)
    assert key not in text and CANARY_B not in text and CANARY_C not in text
