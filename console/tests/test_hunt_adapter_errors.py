"""T3 hunt, R2 and R3: runtime errors become fixed refusals with no provider text, and the reply
parser never raises anything but the fixed AdapterError. Offline: stub runtime, no sockets.

R2 plants canary strings (an ARN, a 12-digit account number, a request id, a key id) in every
exception shape the runtime can raise. The strings must appear nowhere: not in the events, the
session file, the log (DEBUG, all loggers), the AdapterError (str, repr, args, chain, traceback).
R3 fuzzes `parse_reply` with seeded random structures (HUNT_FUZZ_REPLIES, default 50,000).
"""

import copy
import json
import logging
import os
import random
import sys
import time
import traceback
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
# ruff: noqa: E402
from cerberus_core import ledger
from cerberus_core.errors import CallRefused
from fake_bedrock import (
    StubRegions,
    StubRuntime,
    full_gates,
    pin_spend_clock,
    text_reply,
    tool_reply,
)
from hunt_common import no_network  # noqa: F401  (autouse fixture)

from cerberus_investigator import bedrock_adapter as ba
from cerberus_investigator import loop, model_catalog, prompt
from cerberus_investigator.adapter import ModelTurn
from cerberus_investigator.store import Store
from eval_inv import runner

KEY = "stub-model"
WINDOW = (("2026-12-01", "2026-12-31"),)
ACCOUNT = "4" * 12
CANARIES = (
    "CANARY-ZXQ-7731",
    f"arn:aws:bedrock:us-east-1:{ACCOUNT}:inference-profile/CANARY-ARN",
    ACCOUNT,
    "REQID-9f8e7d6c-CANARY",
    "AKIAHUNTCANARY123456",
    "HOSTID-CANARY-abc",
)
POISON = " | ".join(CANARIES)


@pytest.fixture(autouse=True)
def spend_clock_is_december(monkeypatch):
    """The ledger month is 2026-12 (the table). See fake_bedrock.pin_spend_clock."""
    pin_spend_clock(monkeypatch)


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    for name in list(os.environ):
        if name.startswith(("AWS_", "BOTO_", "CERBERUS_")):
            monkeypatch.delenv(name)
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()
    monkeypatch.setattr(model_catalog, "RUNS_DIR", tmp_path / "runs")
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", WINDOW)
    monkeypatch.setattr(model_catalog, "utc_today", lambda: "2026-12-25")


@pytest.fixture
def rules_sha():
    return runner.load_rules()[1]


def _factory(tmp_path, rules_sha, replies, region="us-east-1", **kw):
    canada = region == "ca-central-1"
    paths = full_gates(
        tmp_path,
        key=KEY,
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
        canada=canada,
        **kw,
    )
    runtime = StubRuntime(replies)
    offered = ba.offered_factories(
        StubRegions({region: runtime}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
    )
    return offered[KEY], runtime, paths


# ---- exception shapes (named as the botocore classes: the adapter reads the class name) --------


def _named(name, base=Exception):
    return type(name, (base,), {})


class _ClientError(Exception):
    def __init__(self, code, message):
        super().__init__(
            f"An error occurred ({code}) when calling the Converse operation: {message}"
        )
        self.response = {
            "Error": {"Code": code, "Message": message},
            "ResponseMetadata": {
                "RequestId": CANARIES[3],
                "HostId": CANARIES[5],
                "HTTPStatusCode": 400,
            },
            "message": message,
        }
        self.operation_name = "Converse"


_ClientError.__name__ = "ClientError"

ERROR_CODES = [
    "ThrottlingException",
    "TooManyRequestsException",
    "AccessDeniedException",
    "ValidationException",
    "ModelNotReadyException",
    "ModelTimeoutException",
    "ModelErrorException",
    "ModelStreamErrorException",
    "InternalServerException",
    "ServiceUnavailableException",
    "ServiceQuotaExceededException",
    "ResourceNotFoundException",
    "ExpiredTokenException",
    "UnrecognizedClientException",
    "InvalidSignatureException",
    "RequestTimeout",
    "ExpiredToken",
    "",
    "Throttling",
    "Operation not allowed",
    "ThrottlingException ",
    "throttlingexception",
]


def _shapes():
    out = []
    for code in ERROR_CODES:
        out.append((f"ClientError:{code}", lambda c=code: _ClientError(c, POISON)))
    for name in (
        "EndpointConnectionError",
        "ReadTimeoutError",
        "ConnectTimeoutError",
        "ConnectionClosedError",
        "NoCredentialsError",
        "PartialCredentialsError",
        "TokenRetrievalError",
        "SSLError",
        "ProxyConnectionError",
        "ParamValidationError",
        "ConnectionError",
        "InvalidRegionError",
        "UnknownEndpointError",
        "CredentialRetrievalError",
        "BotoCoreError",
    ):
        out.append((name, lambda n=name: _named(n)(POISON)))
    out.append(("Exception", lambda: Exception(POISON)))
    out.append(("RuntimeError", lambda: RuntimeError(POISON)))
    out.append(("TimeoutError", lambda: TimeoutError(POISON)))
    out.append(("ConnectionResetError", lambda: ConnectionResetError(POISON)))
    out.append(("OSError", lambda: OSError(13, POISON)))
    out.append(("MemoryError", lambda: MemoryError(POISON)))
    out.append(("RecursionError", lambda: RecursionError(POISON)))
    out.append(("UnicodeError", lambda: UnicodeDecodeError("utf-8", b"\xff", 0, 1, POISON)))
    out.append(("KeyError", lambda: KeyError(POISON)))

    def chained():
        try:
            try:
                raise ValueError(POISON)
            except ValueError as inner:
                raise _named("EndpointConnectionError")(POISON) from inner
        except Exception as exc:
            return exc

    out.append(("chained", chained))
    out.append(("with-notes", lambda: _add_note(Exception(POISON))))
    out.append(("exception-group", lambda: ExceptionGroup(POISON, [ValueError(POISON)])))
    return out


def _add_note(exc):
    exc.add_note(POISON)
    return exc


SHAPES = _shapes()
IDS = [name for name, _ in SHAPES]


class _Log(logging.Handler):
    def __init__(self):
        super().__init__(level=1)
        self.lines = []

    def emit(self, record):
        try:
            self.lines.append(record.getMessage())
        except Exception:
            self.lines.append(repr(record.msg) + repr(record.args))
        if record.exc_info:
            self.lines.append("".join(traceback.format_exception(*record.exc_info)))
        if record.stack_info:
            self.lines.append(record.stack_info)


@pytest.fixture
def logs():
    handler = _Log()
    root = logging.getLogger()
    old = root.level
    root.setLevel(1)
    root.addHandler(handler)
    yield handler.lines
    root.removeHandler(handler)
    root.setLevel(old)


def _clean(text: str) -> bool:
    return not any(c in text for c in CANARIES)


def _tb(exc) -> str:
    return "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))


@pytest.mark.parametrize(("name", "make"), SHAPES, ids=IDS)
def test_a_runtime_error_is_one_fixed_adapter_error_and_the_reserve_stays(
    tmp_path, rules_sha, logs, name, make
):
    factory, runtime, paths = _factory(tmp_path, rules_sha, [make()])
    gated = factory.for_session("s1")
    caught = None
    try:
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="s1", turn=1
        )
    except ba.AdapterError as exc:
        caught = exc
    except Exception as exc:  # a MemoryError etc. that is not Exception-derived is not here
        pytest.fail(f"a raw {type(exc).__name__} left the adapter")
    assert caught is not None and caught.code in ba.CODES
    assert caught.code not in ("not_gated", "price_unset", "call_limit", "input_limit")
    for text in (str(caught), repr(caught), repr(caught.args), _tb(caught)):
        assert _clean(text), text
    assert caught.__cause__ is None and caught.__context__ is None
    assert _clean("\n".join(logs)), "\n".join(logs)
    ledger_text = (paths["ai_home"] / ledger.LEDGER_NAME).read_text()
    assert _clean(ledger_text)
    kinds = [json.loads(line)["kind"] for line in ledger_text.splitlines()[1:]]
    assert kinds == ["reserve"], "the reserve stays booked; no settle for a failed call"
    assert len(runtime.requests) == 1, "one call, no retry"


@pytest.mark.parametrize(("name", "make"), SHAPES, ids=IDS)
def test_a_turn_with_a_runtime_error_ends_with_fixed_text_and_no_canary_anywhere(
    tmp_path, rules_sha, logs, name, make
):
    factory, runtime, paths = _factory(tmp_path, rules_sha, [make()])
    state = tmp_path / "state"
    store = Store(state)
    sid = store.create(KEY, prompt.PROMPT_SHA256)
    store.append(sid, {"t": "user", "turn": 1, "text": "which runs failed?", "refs": []})
    events: list = []
    outcome = loop.run_turn(store, sid, 1, factory.for_session(sid), events.append)
    assert outcome["type"] == "turn_failed"
    assert outcome["reason"] in loop.FAILURES
    blob = json.dumps(events, default=str) + json.dumps(outcome)
    for path in state.rglob("*"):
        if path.is_file():
            blob += path.read_bytes().decode("utf-8", "replace")
    blob += "\n".join(logs)
    assert _clean(blob), [c for c in CANARIES if c in blob]
    assert len(runtime.requests) == 1


def test_a_keyboard_interrupt_leaves_the_reserve_booked_and_nothing_settles(tmp_path, rules_sha):
    factory, runtime, paths = _factory(tmp_path, rules_sha, [KeyboardInterrupt()])
    gated = factory.for_session("k")
    with pytest.raises(KeyboardInterrupt):
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="k", turn=1
        )
    kinds = [
        json.loads(line)["kind"]
        for line in (paths["ai_home"] / ledger.LEDGER_NAME).read_text().splitlines()[1:]
    ]
    assert kinds == ["reserve"]


def test_system_exit_and_generator_exit_leave_the_reserve_booked(tmp_path, rules_sha):
    for booked, exc in enumerate((SystemExit(3), GeneratorExit()), start=1):
        sub = tmp_path / type(exc).__name__
        factory, runtime, paths = _factory(sub, rules_sha, [exc])
        gated = factory.for_session("k")
        with pytest.raises(type(exc)):
            gated.complete(
                prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="k", turn=1
            )
        text = (paths["ai_home"] / ledger.LEDGER_NAME).read_text()
        kinds = [json.loads(x)["kind"] for x in text.splitlines()[1:]]
        assert kinds == ["reserve"] * booked  # the AI home is shared, so the count adds up


def test_a_second_call_after_a_failed_one_books_a_second_reserve(tmp_path, rules_sha):
    factory, runtime, paths = _factory(
        tmp_path, rules_sha, [_ClientError("ThrottlingException", POISON), text_reply("ok")]
    )
    gated = factory.for_session("r")
    with pytest.raises(ba.AdapterError):
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="r", turn=1
        )
    gated.complete(prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="r", turn=2)
    kinds = [
        json.loads(line)["kind"]
        for line in (paths["ai_home"] / ledger.LEDGER_NAME).read_text().splitlines()[1:]
    ]
    assert kinds == ["reserve", "reserve", "settle"]


def test_the_region_flip_only_comes_from_ca_central_1(tmp_path, rules_sha):
    factory, runtime, paths = _factory(
        tmp_path,
        rules_sha,
        [_ClientError("AccessDeniedException", "Operation not allowed " + POISON)],
        region="us-east-1",
    )
    gated = factory.for_session("a")
    with pytest.raises(ba.AdapterError) as info:
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="a", turn=1
        )
    assert info.value.code == "access_denied"
    assert factory.route["source_region"] == "us-east-1"


def test_a_ca_central_refusal_flips_the_next_call_and_records_a_fixed_reason(tmp_path, rules_sha):
    paths = full_gates(
        tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, canada=True
    )
    ca = StubRuntime([_ClientError("AccessDeniedException", "Operation not allowed " + POISON)])
    us = StubRuntime([text_reply("ok")])
    offered = ba.offered_factories(
        StubRegions({"ca-central-1": ca, "us-east-1": us}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
    )
    gated = offered[KEY].for_session("f")
    with pytest.raises(ba.AdapterError) as info:
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="f", turn=1
        )
    assert info.value.code == "model_region_unavailable"
    assert (len(ca.requests), len(us.requests)) == (1, 0)
    gated.complete(prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="f", turn=2)
    assert (len(ca.requests), len(us.requests)) == (1, 1)
    text = (paths["ai_home"] / ledger.LEDGER_NAME).read_text()
    assert _clean(text)
    assert "canada_source_refused" in text


@pytest.mark.parametrize(
    "code", ["ThrottlingException", "InternalServerException", "ValidationException"]
)
def test_a_provider_message_with_operation_not_allowed_does_not_flip_other_codes(
    tmp_path, rules_sha, code
):
    paths = full_gates(
        tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, canada=True
    )
    ca = StubRuntime([_ClientError(code, "operation not allowed")])
    offered = ba.offered_factories(
        StubRegions({"ca-central-1": ca}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
    )
    factory = offered[KEY]
    gated = factory.for_session("g")
    with pytest.raises(ba.AdapterError) as info:
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="g", turn=1
        )
    flipped = factory.route["source_region"] == "us-east-1"
    if code == "ValidationException":
        assert info.value.code == "model_region_unavailable" and flipped
    else:
        assert info.value.code != "model_region_unavailable" and not flipped


class _BadStr(Exception):
    def __str__(self):
        raise RuntimeError("str failed: " + POISON)


def test_an_exception_whose_str_raises_still_gives_a_fixed_adapter_error(tmp_path, rules_sha):
    factory, runtime, paths = _factory(tmp_path, rules_sha, [_BadStr(POISON)])
    gated = factory.for_session("b")
    with pytest.raises(ba.AdapterError):
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="b", turn=1
        )


def test_a_bad_str_exception_in_a_turn_is_still_a_fixed_failure(tmp_path, rules_sha, logs):
    factory, runtime, paths = _factory(tmp_path, rules_sha, [_BadStr(POISON)])
    store = Store(tmp_path / "state")
    sid = store.create(KEY, prompt.PROMPT_SHA256)
    store.append(sid, {"t": "user", "turn": 1, "text": "q", "refs": []})
    events: list = []
    out = loop.run_turn(store, sid, 1, factory.for_session(sid), events.append)
    assert out["type"] == "turn_failed"
    assert _clean(json.dumps(events, default=str) + "\n".join(logs))


class _ResponseNotDict(Exception):
    response = POISON


class _ResponseDeep(Exception):
    response = {"Error": {"Code": ["ThrottlingException"], "Message": POISON}}


class _ResponseGetter(Exception):
    @property
    def response(self):
        raise RuntimeError(POISON)


@pytest.mark.parametrize("exc", [_ResponseNotDict(POISON), _ResponseDeep(POISON)])
def test_a_hostile_response_attribute_does_not_leak_or_crash(tmp_path, rules_sha, logs, exc):
    factory, runtime, paths = _factory(tmp_path, rules_sha, [exc])
    gated = factory.for_session("h")
    with pytest.raises(ba.AdapterError) as info:
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="h", turn=1
        )
    assert info.value.code == "unknown"
    assert _clean("\n".join(logs) + _tb(info.value))


def test_a_response_property_that_raises_is_a_fixed_error(tmp_path, rules_sha):
    factory, runtime, paths = _factory(tmp_path, rules_sha, [_ResponseGetter(POISON)])
    gated = factory.for_session("h")
    with pytest.raises(ba.AdapterError):
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="h", turn=1
        )


# ---- a runtime that returns a hostile reply, through the gate ----------------------------------


@pytest.mark.parametrize(
    "reply",
    [
        None,
        [],
        "text",
        {},
        {"output": None},
        {"output": {"message": {"role": "user", "content": []}}},
        {"output": {"message": {"role": "assistant", "content": "x"}}, "stopReason": "end_turn"},
        text_reply("x", stop="guardrail_intervened"),
        text_reply("x", stop="content_filtered"),
        text_reply("x", stop=["end_turn"]),
        text_reply("x", stop={"a": 1}),
        text_reply("x", stop=None),
    ],
)
def test_a_hostile_reply_is_bad_reply_and_books_the_worst_case(tmp_path, rules_sha, reply):
    factory, runtime, paths = _factory(tmp_path, rules_sha, [reply])
    gated = factory.for_session("br")
    with pytest.raises(ba.AdapterError) as info:
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="br", turn=1
        )
    assert info.value.code == "bad_reply"
    kinds = [
        json.loads(line)["kind"]
        for line in (paths["ai_home"] / ledger.LEDGER_NAME).read_text().splitlines()[1:]
    ]
    assert kinds == ["reserve"]


@pytest.mark.parametrize(
    "usage",
    [
        (10**400, 1),
        (1, 10**400),
        (10**30, 10**30),
        (0, 0),
        (-1, 5),
        (True, 5),
        (1.5, 5),
        (None, 5),
        ("5", 5),
        (float("nan"), 1),
        (float("inf"), 1),
    ],
)
def test_a_hostile_usage_never_crashes_the_settle_and_never_books_above_twice_the_worst_case(
    tmp_path, rules_sha, usage
):
    reply = text_reply("ok")
    reply["usage"] = {"inputTokens": usage[0], "outputTokens": usage[1]}
    factory, runtime, paths = _factory(tmp_path, rules_sha, [reply])
    gated = factory.for_session("u")
    try:
        gated.complete(
            prompt.PROMPT, [{"role": "user", "text": "q"}], [], 1024, session="u", turn=1
        )
    except (ba.AdapterError, CallRefused):
        pass
    rows = [
        json.loads(line)
        for line in (paths["ai_home"] / ledger.LEDGER_NAME).read_text().splitlines()[1:]
    ]
    worst = (12000 * 1.0 + 1024 * 1.0) / 1e6
    for row in rows:
        assert float(row["cost_usd"]) <= worst * 2 + 1e-9


# ---- R3: fuzz parse_reply ---------------------------------------------------------------------

N_REPLIES = int(os.environ.get("HUNT_FUZZ_REPLIES", "50000"))
TOOLS = {"runs", "alarms"}


def _scalar(rng):
    return rng.choice(
        [
            None,
            True,
            False,
            0,
            1,
            -1,
            2**31,
            2**63,
            10**400,
            -(10**30),
            0.0,
            -0.0,
            1.5,
            float("nan"),
            float("inf"),
            float("-inf"),
            "",
            "x",
            "end_turn",
            "tool_use",
            "max_tokens",
            "runs",
            "alarms",
            "stub-1",
            "a" * 65,
            "é" * 10,
            "​",
            "\x00",
            "\ud800",
            "😀" * 50,
            "../../etc/passwd",
            "%s%n",
            "5",
            "-1",
            b"bytes",
            (1, 2),
        ]
    )


def _value(rng, depth=0):
    kind = rng.random()
    if depth > 4 or kind < 0.45:
        return _scalar(rng)
    if kind < 0.7:
        return [_value(rng, depth + 1) for _ in range(rng.randint(0, 4))]
    keys = [
        "text",
        "toolUse",
        "toolUseId",
        "name",
        "input",
        "output",
        "message",
        "role",
        "content",
        "stopReason",
        "usage",
        "inputTokens",
        "outputTokens",
        "reasoningContent",
        "image",
        "x",
    ]
    return {rng.choice(keys): _value(rng, depth + 1) for _ in range(rng.randint(0, 4))}


def _valid(rng):
    content = []
    for i in range(rng.randint(0, 3)):  # noqa: B007
        if rng.random() < 0.5:
            content.append({"text": rng.choice(["a", "", "é", "x" * 100])})
        else:
            content.append(
                {
                    "toolUse": {
                        "toolUseId": rng.choice(["id-1", "id-1", "id_2", "A" * 64]),
                        "name": rng.choice(sorted(TOOLS)),
                        "input": rng.choice([{}, {"k": "v"}, {"n": {"m": [1, 2]}}]),
                    }
                }
            )
    return {
        "output": {"message": {"role": "assistant", "content": content}},
        "stopReason": rng.choice(["end_turn", "tool_use", "max_tokens"]),
        "usage": {"inputTokens": rng.randint(0, 5000), "outputTokens": rng.randint(0, 1024)},
    }


def _paths(node, prefix=()):
    yield prefix
    if isinstance(node, dict):
        for k, v in node.items():
            yield from _paths(v, prefix + (k,))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _paths(v, prefix + (i,))


def _mutate(rng, reply):
    reply = copy.deepcopy(reply)
    for _ in range(rng.randint(1, 3)):
        spots = [p for p in _paths(reply) if p]
        if not spots:
            return reply
        path = rng.choice(spots)
        parent = reply
        for step in path[:-1]:
            parent = parent[step]
        op = rng.random()
        if op < 0.3:
            parent[path[-1]] = _value(rng)
        elif op < 0.5:
            if isinstance(parent, dict):
                del parent[path[-1]]
            else:
                parent.pop(path[-1])
        elif op < 0.7 and isinstance(parent, dict):
            parent[path[-1] + rng.choice([" ", "​", "s", "а"])] = parent.pop(path[-1])
        elif op < 0.85 and isinstance(parent, list):
            room = max(0, 1500 - len(parent))
            parent.extend(copy.deepcopy(parent[:50]) * min(rng.randint(1, 30), room // 50 + 1))
        else:
            parent[path[-1]] = _scalar(rng)
    return reply


def _accepted_ok(turn):
    assert isinstance(turn, ModelTurn)
    assert isinstance(turn.text, str)
    assert len(turn.tool_calls) <= loop.MAX_TOOL_CALLS
    for call in turn.tool_calls:
        assert call.name in TOOLS and isinstance(call.arguments, dict)
    if turn.usage is not None:
        assert all(type(v) is int and v >= 0 for v in turn.usage) and len(turn.usage) == 2


def test_parse_reply_fuzz_50000_seeded_structures_only_ever_raise_the_fixed_error():
    rng = random.Random(20261226)  # noqa: S311
    accepted = refused = 0
    started = time.monotonic()
    slowest = 0.0
    for i in range(N_REPLIES):
        r = rng.random()
        if r < 0.15:
            reply = _value(rng)
        elif r < 0.30:
            reply = {
                "output": {"message": {"role": "assistant", "content": _value(rng)}},
                "stopReason": _scalar(rng),
                "usage": _value(rng),
            }
        elif r < 0.45:
            reply = _valid(rng)
        else:
            reply = _mutate(rng, _valid(rng))
        t0 = time.monotonic()
        try:
            turn = ba.parse_reply(reply, TOOLS)
        except ba.AdapterError as exc:
            assert exc.code == "bad_reply", (i, exc.code)
            refused += 1
        except BaseException as exc:  # any other exception is a bug
            pytest.fail(f"case {i}: {type(exc).__name__}: {exc!r:.200}")
        else:
            _accepted_ok(turn)
            accepted += 1
        slowest = max(slowest, time.monotonic() - t0)
    assert time.monotonic() - started < 120
    assert slowest < 1.0, f"one parse took {slowest:.2f}s"
    assert accepted > 1000 and refused > 1000, (accepted, refused)


def test_parse_reply_with_1000_content_blocks_is_fixed_and_fast():
    reply = {
        "output": {"message": {"role": "assistant", "content": [{"text": "a"}] * 1000}},
        "stopReason": "end_turn",
        "usage": {"inputTokens": 1, "outputTokens": 1},
    }
    started = time.monotonic()
    turn = ba.parse_reply(reply, TOOLS)
    assert len(turn.text) == 1000 and time.monotonic() - started < 1
    many_tools = [{"toolUse": {"toolUseId": "i", "name": "runs", "input": {}}}] * 1000
    reply["output"]["message"]["content"] = many_tools
    reply["stopReason"] = "tool_use"
    with pytest.raises(ba.AdapterError):
        ba.parse_reply(reply, TOOLS)


def test_parse_reply_with_a_deeply_nested_tool_input_does_not_recurse():
    deep: dict = {}
    node = deep
    for _ in range(200_000):
        node["k"] = {}
        node = node["k"]
    reply = {
        "output": {
            "message": {
                "role": "assistant",
                "content": [{"toolUse": {"toolUseId": "i", "name": "runs", "input": deep}}],
            }
        },
        "stopReason": "tool_use",
        "usage": {"inputTokens": 1, "outputTokens": 1},
    }
    turn = ba.parse_reply(reply, TOOLS)
    assert len(turn.tool_calls) == 1
    # break the long chain so the interpreter does not recurse when it frees the structure
    node = deep
    while node:
        nxt = node.pop("k", None)
        node = nxt if nxt else {}


def test_a_deeply_nested_tool_input_in_a_full_turn_ends_as_a_fixed_failure_or_a_result(
    tmp_path, rules_sha, logs
):
    deep = current = {}
    for _ in range(3000):
        current["k"] = {}
        current = current["k"]
    reply = tool_reply("runs", deep)
    factory, runtime, paths = _factory(tmp_path, rules_sha, [reply, text_reply("done")])
    store = Store(tmp_path / "state")
    sid = store.create(KEY, prompt.PROMPT_SHA256)
    store.append(sid, {"t": "user", "turn": 1, "text": "q", "refs": []})
    events: list = []
    t0 = time.monotonic()
    out = loop.run_turn(store, sid, 1, factory.for_session(sid), events.append)
    assert time.monotonic() - t0 < 20
    assert out["type"] in ("turn_done", "turn_failed")


def test_a_giant_text_answer_is_bounded_in_the_turn(tmp_path, rules_sha):
    reply = text_reply("x" * 5_000_000)
    factory, runtime, paths = _factory(tmp_path, rules_sha, [reply])
    store = Store(tmp_path / "state")
    sid = store.create(KEY, prompt.PROMPT_SHA256)
    store.append(sid, {"t": "user", "turn": 1, "text": "q", "refs": []})
    out = loop.run_turn(store, sid, 1, factory.for_session(sid), lambda e: None)
    assert out["type"] == "turn_done"
    assert len(out["text"]) <= loop.MAX_ANSWER_CHARS + 200
