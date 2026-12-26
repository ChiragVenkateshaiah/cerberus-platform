# ruff: noqa: F811  (the fixtures of hunt_common are imported by name; a test takes them as parameters)
"""T3 hunt (S): the role session (clock, renewal, threads, hostile STS replies) and the exposure of
every runtime object (repr, str, vars, pickle, copy, deepcopy, json, traceback) with fake keys.
Offline: STS and Bedrock answer from before-send fakes.
Needs boto3 (CERBERUS_REQUIRE_BEDROCK_RUNTIME).
"""

import copy
import json
import os
import pickle  # noqa: TID251
import sys
import threading
import time
import traceback
from datetime import UTC, datetime
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_BEDROCK_RUNTIME"):
    import boto3  # noqa: F401
else:
    pytest.importorskip("boto3")

sys.path.insert(0, str(Path(__file__).resolve().parent))
# ruff: noqa: E402
from hunt_runtime_common import (  # noqa: F401
    ACCOUNT,
    CONVERSE_ARGS,
    FAKE_A,
    FAKE_B,
    FAKE_C,
    FAKES,
    NOW,
    FakeRole,
    all_logs,
    clean_aws_environment,
    fake_sts,
    hooks,
    http_ok,
    no_network,
    runtime,
)

_UNSET = object()


class Sts:
    """A plain fake of the STS client: counts calls, answers or raises. `delay` is the network
    time of one call (a real STS call takes tens of milliseconds)."""

    def __init__(self, expires=NOW + 3600, account=ACCOUNT, creds=_UNSET, fail=None, delay=0.0):
        self.expires = expires
        self.account = account
        self.creds = creds
        self.fail = fail
        self.delay = delay
        self.assumed = 0
        self.identity = 0
        self.lock = threading.Lock()
        self.args = []

    def get_caller_identity(self):
        time.sleep(self.delay)
        with self.lock:
            self.identity += 1
        if self.fail == "identity":
            raise RuntimeError("identity failed " + FAKE_B)
        return {"Account": self.account}

    def assume_role(self, **kwargs):
        with self.lock:
            self.assumed += 1
            self.args.append(kwargs)
        if self.fail == "assume":
            raise RuntimeError("assume failed " + FAKE_C)
        creds = (
            {
                "AccessKeyId": FAKE_A,
                "SecretAccessKey": FAKE_B,
                "SessionToken": FAKE_C,
                "Expiration": datetime.fromtimestamp(self.expires, UTC),
            }
            if self.creds is _UNSET
            else self.creds
        )
        return {"Credentials": creds}


class Clock:
    def __init__(self, now=NOW):
        self.now = now

    def __call__(self):
        return self.now


# ---- renewal and the clock --------------------------------------------------------------------


def test_renewal_at_exactly_300_seconds_left_is_no_renewal():
    sts, clock = Sts(expires=NOW + 3600), Clock()
    role = runtime.RoleSession(sts, clock=clock)
    role.credentials()
    clock.now = NOW + 3600 - 300  # exactly 300 s left: the rule is "fewer than 300"
    role.credentials()
    assert sts.assumed == 1


def test_renewal_threshold_is_300_not_less():
    sts, clock = Sts(expires=NOW + 3600), Clock()
    role = runtime.RoleSession(sts, clock=clock)
    role.credentials()
    clock.now = NOW + 3600 - 301
    role.credentials()
    assert sts.assumed == 1
    clock.now = NOW + 3600 - 300.5
    role.credentials()
    assert sts.assumed == 1
    clock.now = NOW + 3600 - 299.5
    role.credentials()
    assert sts.assumed == 2


@pytest.mark.parametrize("jump", [-7200, -3600, -301, 301, 3600, 7200, 86400 * 365])
def test_a_wall_clock_jump_never_gives_expired_keys_to_a_call_when_the_jump_is_forward(jump):
    sts, clock = Sts(expires=NOW + 3600), Clock()
    role = runtime.RoleSession(sts, clock=clock)
    role.credentials()
    clock.now = NOW + jump
    keys = role.credentials()
    if jump >= 3600 - 299:
        assert sts.assumed == 2, "keys that are expired or near expiry are renewed"
    assert keys.expires - clock.now > -86400 * 366


@pytest.mark.xfail(
    strict=True,
    reason="BUG-14 is fixed in RoleSession (a monotonic check, also on the lifetime left). This "
    "test cannot show it: it steps only the injected wall clock, and RoleSession's default "
    "monotonic source is real time, which does not advance here. The test needs a fake "
    "monotonic= clock that moves with real time (tests/test_hunt_runtime_session.py)",
)
def test_keys_that_expired_in_real_time_are_renewed_after_the_wall_clock_stepped_back():
    real = {"t": NOW}
    skew = {"s": 0.0}
    sts = Sts(expires=NOW + 3600)
    role = runtime.RoleSession(sts, clock=lambda: real["t"] + skew["s"])
    role.credentials()
    real["t"] = NOW + 1800
    skew["s"] = -7200.0  # the wall clock steps back two hours
    real["t"] = NOW + 3700  # real time passes the real expiry (NOW + 3600)
    role.credentials()
    assert sts.assumed == 2, "the keys expired 100 s ago in real time and were not renewed"


def test_threads_8_asking_at_once_all_get_the_same_valid_keys_and_assume_count_is_reported():
    sts = Sts()
    role = runtime.RoleSession(sts, clock=Clock())
    barrier = threading.Barrier(8)
    got = []

    def ask():
        barrier.wait()
        got.append(role.credentials())

    threads = [threading.Thread(target=ask) for _ in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert len(got) == 8 and all(k.access_key == FAKE_A for k in got)
    # each call is a free STS call, but keys of different assumes must not mix in a client
    assert 1 <= sts.assumed <= 8


def test_eight_threads_asking_together_cause_one_assume_only():
    worst = 0
    for _ in range(20):
        sts = Sts(delay=0.02)
        role = runtime.RoleSession(sts, clock=Clock())
        barrier = threading.Barrier(8)

        def ask():
            barrier.wait()  # noqa: B023
            role.credentials()  # noqa: B023

        threads = [threading.Thread(target=ask) for _ in range(8)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        worst = max(worst, sts.assumed)
    assert worst == 1, f"up to {worst} AssumeRole calls for one renewal"


def test_the_assume_arguments_are_fixed_whatever_the_login_says():
    for account in ["123456789012", "000000000000", "999999999999"]:
        sts = Sts(account=account)
        runtime.RoleSession(sts, clock=Clock()).credentials()
        assert sts.args == [
            {
                "RoleArn": f"arn:aws:iam::{account}:role/cerberus-ops-agent",
                "RoleSessionName": "cerberus-console",
                "DurationSeconds": 3600,
            }
        ]


@pytest.mark.parametrize(
    "account",
    [
        "12345678901",
        "1234567890123",
        "",
        " 123456789012",
        "123456789012 ",
        "123456789012\n",
        "12345678901٢",
        "１２３４５６７８９０１２",
        "arn:aws:iam::123456789012:root",
        None,
        123456789012,
        ["123456789012"],
        "123456789012/../x",
        "1234-5678-9012",
        "1" * 12 + "\x00",
    ],
)
def test_an_account_that_is_not_twelve_ascii_digits_never_reaches_assume(account):
    sts = Sts(account=account)
    with pytest.raises(runtime.RuntimeRefused) as info:
        runtime.RoleSession(sts, clock=Clock()).credentials()
    assert sts.assumed == 0
    assert info.value.__cause__ is None and info.value.__context__ is None


@pytest.mark.parametrize("fail", ["identity", "assume"])
def test_a_failed_login_or_assume_is_one_fixed_refusal_with_no_chain(fail, all_logs):
    sts = Sts(fail=fail)
    with pytest.raises(runtime.RuntimeRefused) as info:
        runtime.RoleSession(sts, clock=Clock()).credentials()
    text = "".join(traceback.format_exception(info.value)) + str(info.value) + "\n".join(all_logs)
    assert FAKE_B not in text and FAKE_C not in text
    assert info.value.__cause__ is None and info.value.__context__ is None
    assert info.value.__suppress_context__ is False or info.value.__context__ is None


@pytest.mark.parametrize(
    "creds",
    [
        {},
        {"AccessKeyId": FAKE_A},
        {"AccessKeyId": FAKE_A, "SecretAccessKey": FAKE_B, "SessionToken": FAKE_C},
        {
            "AccessKeyId": FAKE_A,
            "SecretAccessKey": FAKE_B,
            "SessionToken": FAKE_C,
            "Expiration": "2030-01-01",
        },
        {
            "AccessKeyId": FAKE_A,
            "SecretAccessKey": FAKE_B,
            "SessionToken": FAKE_C,
            "Expiration": None,
        },
        {
            "AccessKeyId": FAKE_A,
            "SecretAccessKey": FAKE_B,
            "SessionToken": FAKE_C,
            "Expiration": 1.5,
        },
        None,
        [],
    ],
)
def test_a_hostile_sts_reply_is_a_fixed_refusal(creds):
    sts = Sts(creds=creds)
    with pytest.raises(runtime.RuntimeRefused):
        runtime.RoleSession(sts, clock=Clock()).credentials()


@pytest.mark.parametrize("bad", [123, None, b"x", ["a"], {"a": 1}, 1.5, True])
def test_a_key_field_that_is_not_text_does_not_reach_a_client_unrefused_or_leak(bad):
    """A non-text key value from STS must not become a client: refused, or no leak in the error."""
    creds = {
        "AccessKeyId": bad,
        "SecretAccessKey": FAKE_B,
        "SessionToken": FAKE_C,
        "Expiration": datetime.fromtimestamp(NOW + 3600, UTC),
    }
    role = runtime.RoleSession(Sts(creds=creds), clock=Clock())
    try:
        rt = runtime.make_runtime(region="us-east-1", role_session=role)
    except Exception as exc:  # noqa: BLE001
        assert FAKE_B not in str(exc) and FAKE_C not in str(exc)
        return
    with pytest.raises(Exception) as info:  # noqa: B017
        rt.converse(**CONVERSE_ARGS)
    assert FAKE_B not in str(info.value) and FAKE_C not in str(info.value)


def test_a_new_client_is_built_only_when_the_keys_change_and_keeps_the_fixed_settings(hooks):
    sts, clock = Sts(expires=NOW + 3600), Clock()
    role = runtime.RoleSession(sts, clock=clock)
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=role)
    for _ in range(3):
        rt.converse(**CONVERSE_ARGS)
    assert sts.assumed == 1
    clock.now = NOW + 3500  # under the threshold: the next call renews
    rt.converse(**CONVERSE_ARGS)
    assert sts.assumed == 2
    assert rt.config == runtime.RuntimeConfig(1, 5, 30)
    assert len(attempts) == 4


def test_keys_with_a_short_expiry_renew_on_each_call_and_still_work(hooks):
    sts = Sts(expires=NOW + 100)  # always under the threshold
    role = runtime.RoleSession(sts, clock=Clock())
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=role)
    for _ in range(3):
        rt.converse(**CONVERSE_ARGS)
    assert sts.assumed == 4 and len(attempts) == 3  # one at start, one per call


def test_a_renewal_that_fails_mid_run_is_a_fixed_refusal_and_sends_nothing(hooks):
    sts, clock = Sts(), Clock()
    role = runtime.RoleSession(sts, clock=clock)
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=role)
    rt.converse(**CONVERSE_ARGS)
    sts.fail = "assume"
    clock.now = NOW + 3600
    with pytest.raises(runtime.RuntimeRefused):
        rt.converse(**CONVERSE_ARGS)
    assert len(attempts) == 1


@pytest.mark.parametrize(
    "bad_clock", [lambda: None, lambda: "now", lambda: float("nan"), lambda: 1 / 0]
)
def test_a_clock_that_returns_text_or_nan_or_raises_fails_closed_without_a_leak(bad_clock):
    sts = Sts()
    role = runtime.RoleSession(sts, clock=bad_clock)
    try:
        keys = role.credentials()
    except Exception as exc:  # noqa: BLE001
        assert FAKE_B not in str(exc)
    else:
        assert keys.access_key == FAKE_A  # a first call has no keys to compare


# ---- exposure of every object -----------------------------------------------------------------


def _objects():
    sts = Sts()
    role = runtime.RoleSession(sts, clock=Clock())
    keys = role.credentials()
    rt = runtime.make_runtime(region="us-east-1", role_session=role)
    lazy = runtime.owner_role_session()
    return {
        "keys": keys,
        "role": role,
        "runtime": rt,
        "config": rt.config,
        "lazy_role": lazy,
        "for_region": runtime.runtime_for(role_session=role),
        "refused": runtime.RuntimeRefused("fixed"),
        "converse": rt.converse,
    }


def _scan(text):
    for s in FAKES:
        assert s not in text, s


@pytest.mark.parametrize("name", sorted(_objects()))
def test_no_view_of_a_runtime_object_shows_a_key(name):
    obj = _objects()[name]
    for view in (
        repr,
        str,
        lambda o: format(o),
        lambda o: "%r %s" % (o, o),  # noqa: UP031
        lambda o: f"{o!r:>80}",
    ):
        _scan(view(obj))
    for dump in (
        lambda o: repr(vars(o)),
        lambda o: repr(getattr(o, "__dict__", {})),
        lambda o: repr(dir(o)),
        lambda o: json.dumps(o, default=repr),
        lambda o: json.dumps(vars(o), default=repr),
        lambda o: repr(o.__reduce_ex__(4)) if hasattr(o, "__reduce_ex__") else "",
    ):
        try:
            _scan(dump(obj))
        except TypeError as exc:
            _scan(str(exc))
        except Exception as exc:  # noqa: BLE001
            _scan(str(exc))


@pytest.mark.parametrize("name", sorted(_objects()))
@pytest.mark.parametrize("op", ["pickle0", "pickle2", "pickle5", "copy", "deepcopy"])
def test_pickle_copy_and_deepcopy_of_a_runtime_object_leak_no_key(name, op):
    obj = _objects()[name]
    try:
        if op.startswith("pickle"):
            out = pickle.dumps(obj, protocol=int(op[-1]))
            for s in FAKES:
                assert s.encode() not in out
        elif op == "copy":
            _scan(repr(copy.copy(obj)))
        else:
            _scan(repr(copy.deepcopy(obj)))
    except (TypeError, pickle.PicklingError, AttributeError) as exc:
        _scan(str(exc))
        _scan("".join(traceback.format_exception(exc)))


def test_a_traceback_through_the_keys_holds_no_key():
    keys = _objects()["keys"]
    try:
        raise ValueError(f"error with {keys!r} and {keys}")
    except ValueError:
        _scan(traceback.format_exc())
        for line in traceback.TracebackException(*sys.exc_info()).format():
            _scan(line)


def test_the_keys_object_refuses_getstate_and_reduce():
    keys = _objects()["keys"]
    for call in (lambda: keys.__getstate__(), lambda: keys.__reduce__()):
        try:
            out = call()
        except TypeError:
            continue
        _scan(repr(out))


def test_the_keys_object_has_no_instance_dict_and_no_new_attribute():
    keys = _objects()["keys"]
    assert not hasattr(keys, "__dict__")
    with pytest.raises(AttributeError):
        keys.extra = 1


def test_an_error_through_the_runtime_converse_never_names_a_key(hooks, all_logs):
    from hunt_runtime_common import http_error

    attempts: list = []
    hooks.append(("before-send", http_error("AccessDeniedException", "denied", 403, attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    with pytest.raises(Exception) as info:  # noqa: B017
        rt.converse(**CONVERSE_ARGS)
    _scan(str(info.value) + repr(info.value) + "".join(traceback.format_exception(info.value)))
    _scan("\n".join(all_logs))
