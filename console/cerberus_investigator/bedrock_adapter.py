"""The Bedrock adapter (ADR 0039 D5 to D8; ADR 0032 amendment 2026-12-19; plan 21.11e). Stdlib only.

This is the only module that names Bedrock, `converse(` or `bedrock-runtime`. It talks to a
runtime: any object with `converse(**kwargs)`, one per Region, made by the caller (`runtime_for`).
No AWS SDK is imported here in this step: the runtime is injected, and tests pass a stub.

A call runs only through `cerberus_core.gate` (`BedrockAdapterFactory.for_session`). The gate
does the kill switch, the eval lock, the worst-case reserve and the settle from the usage. This
module adds its own checks: a gated adapter only, a price, 12 calls a session, an input limit.

Errors are fixed codes (`AdapterError.code`). No provider text, ARN, exception message or request
id is stored, returned or logged. A failed call keeps its reserve booked (the core does that).
There is no retry inside a turn: a retry is a second bill.
"""

import functools
import logging
import re
import time
from pathlib import Path

from cerberus_core.errors import CallRefused, GateRefused
from cerberus_core.gate import GatedAdapter, gate
from cerberus_core.ledger import CONSOLE_CAPS

from cerberus_investigator import context, live_guard, model_catalog
from cerberus_investigator.adapter import FakeAdapter, ModelTurn, ToolCall
from cerberus_investigator.live_guard import LiveRefused
from cerberus_investigator.loop import MAX_MODEL_CALLS, MAX_OUTPUT_TOKENS, MAX_TOOL_CALLS

log = logging.getLogger(__name__)

HOME_REGION = "us-east-1"  # the Region of every call until Canada is confirmed (ADR 0032)
CANADA_REGION = "ca-central-1"
# The retry and timeout settings a runtime must report (plan 21.11e, Opus pass item 2). The real
# client is built with these values; a Stubber test reads them back. Any other value is refused.
RUNTIME_ATTEMPTS = 1  # one HTTP attempt per call: a retry is a second bill
CONNECT_TIMEOUT = 5  # seconds
READ_TIMEOUT = 30  # seconds
CODES = frozenset(
    {
        "not_gated",  # complete() was called without the gate
        "price_unset",  # a price or the premium is not set: no call
        "call_limit",  # more calls than a session allows: no call
        "input_limit",  # the input is over the token budget: no call
        "bad_history",  # a message cannot be sent
        "no_runtime",  # no runtime for the Region
        "throttling",
        "access_denied",
        "validation",
        "timeout",
        "connection",
        "model_region_unavailable",  # ca-central-1 refused the call: the next call is us-east-1
        "bad_reply",  # the reply is not one this adapter accepts
        "unknown",
    }
)
_TOOL_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
_TIMEOUTS = frozenset({"ReadTimeoutError", "ConnectTimeoutError", "ReadTimeout", "ConnectTimeout"})
_CONNECTIONS = frozenset(
    {"EndpointConnectionError", "ConnectionClosedError", "SSLError", "ProxyConnectionError"}
)
_THROTTLES = frozenset({"ThrottlingException", "TooManyRequestsException"})
_DENIED = "AccessDeniedException"
_INVALID = "ValidationException"
_EMPTY_TOOL_TEXT = "(no output)"  # a Converse text block may not be blank


class AdapterError(Exception):
    """One failed model call. `code` is one of CODES and is the only text of the error."""

    def __init__(self, code: str):
        if code not in CODES:
            raise ValueError("unknown adapter code")
        super().__init__(code)
        self.code = code


def _error_code(exc) -> str:
    """The provider error code of a botocore-shaped exception, or "" (read here, never stored).

    An exception whose `response` property raises gives "" (BUG-4): nothing it says is used.
    """
    try:
        response = getattr(exc, "response", None)
        error = response.get("Error") if isinstance(response, dict) else None
        code = error.get("Code") if isinstance(error, dict) else None
    except Exception:  # a hostile attribute: the code is not read
        return ""
    return code if isinstance(code, str) else ""


def _message(exc) -> str:
    """The lower-case text of an exception, or "" when its __str__ raises (BUG-4)."""
    try:
        return str(exc).lower()
    except Exception:
        return ""


def classify(exc, region: str) -> str:
    """The fixed code of a failed runtime call. Only a ca-central-1 refusal flips the Region.

    Every read of the exception is guarded: a hostile __str__ or property must not escape.
    """
    name = type(exc).__name__
    code = _error_code(exc)
    if code in _THROTTLES:
        return "throttling"
    if name in _TIMEOUTS or isinstance(exc, TimeoutError):
        return "timeout"
    if name in _CONNECTIONS or isinstance(exc, ConnectionError):
        return "connection"
    refused = "operation not allowed" in _message(exc) or code == _DENIED
    if region == CANADA_REGION and refused and code in {_DENIED, _INVALID, ""}:
        return "model_region_unavailable"
    if code == _DENIED:
        return "access_denied"
    if code == _INVALID:
        return "validation"
    return "unknown"


def _runtime_ok(runtime) -> bool:
    """True when the runtime reports exactly one attempt and the two timeouts (a whole number each).

    The runtime exposes `config` with `max_attempts`, `connect_timeout` and `read_timeout`. A
    missing config, a missing field, or a bool, float or string value refuses the call.
    """
    config = getattr(runtime, "config", None)
    if config is None:
        return False
    pairs = (
        (getattr(config, "max_attempts", None), RUNTIME_ATTEMPTS),
        (getattr(config, "connect_timeout", None), CONNECT_TIMEOUT),
        (getattr(config, "read_timeout", None), READ_TIMEOUT),
    )
    return all(type(value) is int and value == want for value, want in pairs)


def _tool_spec(tool: dict) -> dict:
    return {
        "toolSpec": {
            "name": tool["name"],
            "description": tool["description"],
            "inputSchema": {"json": tool["inputSchema"]},
        }
    }


def _messages(history: list) -> list:
    """The internal history as Converse messages. Results of one turn form one user message.

    Consecutive messages of one role are merged, because Converse needs the roles to alternate.
    The text of a tool result is already wrapped by context.wrap, so it is not wrapped again.
    """
    out = []
    for message in history:
        role = message.get("role")
        if role == "user":
            text = message.get("text")
            blocks = [{"text": text}] if isinstance(text, str) and text else []
            msg_role = "user"
        elif role == "assistant":
            text = message.get("text")
            blocks = [{"text": text}] if isinstance(text, str) and text else []
            for call in message.get("tool_calls") or []:
                if not isinstance(call.get("id"), str) or not isinstance(call.get("name"), str):
                    raise AdapterError("bad_history")
                blocks.append(
                    {
                        "toolUse": {
                            "toolUseId": call["id"],
                            "name": call["name"],
                            "input": call.get("arguments") or {},
                        }
                    }
                )
            msg_role = "assistant"
        elif role == "tool":
            text = message.get("text")
            if not isinstance(message.get("id"), str):
                raise AdapterError("bad_history")
            text = text if isinstance(text, str) and text else _EMPTY_TOOL_TEXT
            blocks = [{"toolResult": {"toolUseId": message["id"], "content": [{"text": text}]}}]
            msg_role = "user"
        else:
            raise AdapterError("bad_history")
        if not blocks:
            continue
        if out and out[-1]["role"] == msg_role:
            out[-1]["content"].extend(blocks)
        else:
            out.append({"role": msg_role, "content": blocks})
    return out


def build_request(profile_id: str, system: str, history, tools, max_output_tokens) -> dict:
    """The Converse request. Temperature 0; at most MAX_OUTPUT_TOKENS output tokens."""
    request = {
        "modelId": profile_id,
        "system": [{"text": system}],
        "messages": _messages(history),
        "inferenceConfig": {
            "maxTokens": min(max_output_tokens, MAX_OUTPUT_TOKENS),
            "temperature": 0,
        },
    }
    if tools:
        request["toolConfig"] = {"tools": [_tool_spec(t) for t in tools]}
    return request


def _usage(reply) -> tuple | None:
    """(input, output) tokens of the reply, or None when they are missing or not whole numbers."""
    usage = reply.get("usage")
    if not isinstance(usage, dict):
        return None
    tokens_in, tokens_out = usage.get("inputTokens"), usage.get("outputTokens")
    ok = [type(v) is int and v >= 0 for v in (tokens_in, tokens_out)]
    return (tokens_in, tokens_out) if all(ok) else None


def parse_reply(reply, tool_names: set) -> ModelTurn:
    """The model turn of a Converse reply. A block or a stop reason this adapter does not accept
    raises bad_reply. A cut answer (max_tokens with text only) is kept: the loop bounds it."""
    if not isinstance(reply, dict):
        raise AdapterError("bad_reply")
    output = reply.get("output")
    message = output.get("message") if isinstance(output, dict) else None
    content = message.get("content") if isinstance(message, dict) else None
    if not isinstance(content, list) or message.get("role") != "assistant":
        raise AdapterError("bad_reply")
    texts, calls = [], []
    for block in content:
        if not isinstance(block, dict) or len(block) != 1:
            raise AdapterError("bad_reply")
        if "text" in block:
            if not isinstance(block["text"], str):
                raise AdapterError("bad_reply")
            texts.append(block["text"])
        elif "toolUse" in block:
            use = block["toolUse"]
            ok = (
                isinstance(use, dict)
                and isinstance(use.get("toolUseId"), str)
                and _TOOL_ID.fullmatch(use["toolUseId"]) is not None
                and isinstance(use.get("name"), str)
                and use["name"] in tool_names
                and isinstance(use.get("input"), dict)
            )
            if not ok:
                raise AdapterError("bad_reply")
            calls.append(ToolCall(use["name"], use["input"]))
        else:
            raise AdapterError("bad_reply")
    stop = reply.get("stopReason")
    if (stop == "tool_use" and not calls) or (stop in ("end_turn", "max_tokens") and calls):
        raise AdapterError("bad_reply")
    if stop not in ("tool_use", "end_turn", "max_tokens") or len(calls) > MAX_TOOL_CALLS:
        raise AdapterError("bad_reply")  # a guardrail or filter stop, or too many tool blocks
    return ModelTurn(text="".join(texts), tool_calls=tuple(calls), usage=_usage(reply))


class BedrockAdapter:
    """One model call per `complete`. Use it only through `BedrockAdapterFactory.for_session`."""

    serial = True  # one turn at a time on the server (S4): a real model is never run in parallel

    def __init__(self, route: dict, runtime_for, guard=None):
        self._route = (
            route  # shared with the core gate: a Region change is seen at the next reserve
        )
        self._runtime_for = runtime_for
        # Run before every call: the per-call checks of the factory (BUG-1, BUG-8).
        # It raises to refuse.
        self._guard = guard
        self._gated = False  # set by the factory, after gate() has wrapped this adapter
        self._calls = 0  # the calls of this adapter (one adapter serves one session)

    @property
    def id(self) -> str:
        return self._route["id"]

    @property
    def label(self) -> str:
        return self._route["label"]

    @property
    def eval_status(self) -> str:
        return self._route["eval_label"]

    @property
    def cost(self) -> str:
        return "metered: the spend caps of ADR 0035 D3 apply"

    def complete(self, system, history, tools, max_output_tokens) -> ModelTurn:
        if not self._gated:
            raise AdapterError("not_gated")
        if self._guard is not None:
            self._guard()  # the window, the home, the eval lock and the price, before every call
        route = self._route
        if any(route[k] is None for k in ("price_in", "price_out", "premium")):
            raise AdapterError("price_unset")
        self._calls += 1
        number = self._calls
        if number > MAX_MODEL_CALLS:
            raise AdapterError("call_limit")
        if context.size(system, history, tools) > context.INPUT_TOKENS:
            raise AdapterError("input_limit")
        region = route["source_region"]
        try:
            runtime = self._runtime_for(region)
        except Exception:
            runtime = None
        if runtime is None or not _runtime_ok(runtime):
            raise AdapterError("no_runtime")
        request = build_request(route["profile_id"], system, history, tools, max_output_tokens)
        tool_names = {t["name"] for t in tools}
        code, type_name = None, ""
        try:
            reply = runtime.converse(**request)
        except Exception as exc:
            # Only the type name and the code are kept. The exception is not stored or chained.
            code, type_name = classify(exc, region), type(exc).__name__
        if code is not None:
            if code == "model_region_unavailable":
                route["source_region"] = HOME_REGION  # the next call (any session) uses us-east-1
                route["region_reason"] = "canada_source_refused"
            log.warning(
                "bedrock call %d failed: model=%s source_region=%s code=%s type=%s",
                number,
                route["id"],
                region,
                code,
                type_name,
            )
            raise AdapterError(code)  # raised outside the except block: no chained exception
        turn = parse_reply(reply, tool_names)
        log.info(
            "bedrock call %d: model=%s source_region=%s region_reason=%s stop=%s tokens=%s",
            number,
            route["id"],
            region,
            route["region_reason"],
            reply.get("stopReason"),
            turn.usage,
        )
        return turn


class BedrockAdapterFactory:
    """Builds the gated adapter of one offered model for one session (the cap needs the session)."""

    def __init__(
        self,
        route: dict,
        runtime_for,
        *,
        ai_home,
        clock=time.time,
        direct=False,
        house_row_ok=None,
        caps=CONSOLE_CAPS,
        day_clock=None,
    ):
        self._route = route
        self._runtime_for = runtime_for
        self._ai_home = ai_home
        self._clock = clock
        # The UTC day of the money OK check, per call. None: the real UTC day (a test injects one).
        self._day_clock = day_clock
        # The spend caps of this model. The server keeps the console set (ADR 0035 D3). Only the
        # eval CLI passes the eval set, from console/eval_inv.
        self._caps = caps
        # Whether a passing eval row exists for a house rules hash (ADR 0046 D6). None: no row.
        self._house_row_ok = house_row_ok
        # `direct` is the eval route (eval_routes): no eval row, so the core gate() is not asked.
        # The price check and the core GatedAdapter (the spend checks) still run.
        self._direct = direct
        self.id = route["id"]
        self.label = route["label"]
        self.eval_status = route["eval_label"]
        self.cost = BedrockAdapter(route, runtime_for).cost

    @property
    def route(self) -> dict:
        """The route of this model (the eval plug-in reads its committed profile id and prices)."""
        return self._route

    def house_rows_pass(self, house_sha: str) -> bool:
        """True when this model may get the house rules file of `house_sha` (ADR 0046 D6)."""
        return self._house_row_ok is not None and self._house_row_ok(house_sha) is True

    def check_live(self) -> None:
        """Refuse a live turn: the AI home, the default kill switch and the eval lock (ADR 0039 D6).

        The server calls it before each turn, so a switch or a running eval is seen at once.
        Raises LiveRefused with a fixed reason.
        """
        home = self._ai_home if self._ai_home is not None else live_guard.expected_home()
        live_guard.check_home(home)
        if live_guard.eval_running(home):
            raise LiveRefused("eval_running")

    def _per_call_check(self) -> None:
        """The checks before EVERY model call of this model (BUG-1, BUG-8). Raises to refuse.

        The money OK window must contain today (UTC). The AI home must be the live home. No eval
        run may hold the eval lock, except on the eval route, which holds that lock itself. The
        prices must still be set. A closed window gives the existing "ai_off" refusal, and a held
        lock gives the existing "eval_running" refusal. No new reason is added.
        """
        today = (self._day_clock or model_catalog.utc_today)()
        if not model_catalog.money_ok_today(model_catalog.MONEY_OK_WINDOWS, today):
            raise CallRefused("ai_off")
        home = self._ai_home if self._ai_home is not None else live_guard.expected_home()
        live_guard.check_home(home)
        if not self._direct and live_guard.eval_running(home):
            raise CallRefused("eval_running")
        if not model_catalog.priced(self._route):
            raise AdapterError("price_unset")

    def for_session(self, session_id: str):
        """The GatedAdapter that serves `session_id`. Raises GateRefused when the core refuses."""
        inner = BedrockAdapter(self._route, self._runtime_for, guard=self._per_call_check)
        if self._direct:
            if not model_catalog.priced(self._route):
                raise GateRefused("the price of this adapter is unset")
            wrapped = GatedAdapter(
                inner, self._route, ai_home=self._ai_home, clock=self._clock, caps=self._caps
            )
        else:
            wrapped = gate(
                inner,
                {self.id: self._route},
                fake_type=FakeAdapter,
                ai_home=self._ai_home,
                clock=self._clock,
                caps=self._caps,
            )
        inner._gated = True  # only the factory sets this, and only after the gate wrapped it
        return wrapped


def _money_ok(clock) -> bool:
    today = (clock or model_catalog.utc_today)()  # the real UTC date unless a test injects one
    if model_catalog.money_ok_today(model_catalog.MONEY_OK_WINDOWS, today):
        return True
    log.warning("live models not offered: no dated money OK covers today")
    return False


def offered_factories(
    runtime_for,
    *,
    ai_home,
    committed_path,
    rows_path,
    prompt_sha,
    rules_sha,
    clock=None,
    records_dir=None,
    corpus_sha=None,
) -> dict:
    """The live models offered now (ADR 0039 D8). Empty without a runtime or on a refused file.

    Every model needs: a dated money OK window that contains today (UTC, from `clock`), the AI home
    at `~/.cerberus` with the default kill switch off, no eval run holding its lock, a committed
    profile id and prices, an owner entry, an offered row that passed 20 of 20 sessions and the
    injection suite on the current hashes, its run record, and the core gate. A refused file gives
    nothing and writes one fixed line. The file contents are never logged.
    """
    if runtime_for is None or not _money_ok(clock):
        return {}
    try:
        live_guard.check_home(ai_home)
    except LiveRefused as exc:
        log.warning("live models not offered: %s", exc.reason)
        return {}
    if live_guard.eval_running(ai_home):
        log.warning("live models not offered: an eval run holds its lock")
        return {}
    try:
        owner = model_catalog.read_owner_config(Path(ai_home) / model_catalog.OWNER_FILE)
        committed = model_catalog.read_committed(committed_path)
        rows = model_catalog.read_rows(rows_path)
        corpus = corpus_sha or model_catalog.corpus_sha256()
        records = model_catalog.RUNS_DIR if records_dir is None else records_dir
        routes = model_catalog.offered_routes(
            committed,
            rows,
            owner,
            prompt_sha=prompt_sha,
            rules_sha=rules_sha,
            rows_path=rows_path,
            corpus_sha=corpus,
            records_dir=records,
        )
    except (model_catalog.ConfigRefused, OSError) as exc:
        log.warning("live models not offered: %s", exc)
        return {}
    offered = {}
    for key, route in routes.items():
        try:
            gate(
                BedrockAdapter(route, runtime_for),
                {key: route},
                fake_type=FakeAdapter,
                ai_home=ai_home,
            )
        except GateRefused:
            continue
        offered[key] = BedrockAdapterFactory(
            route,
            runtime_for,
            ai_home=ai_home,
            day_clock=clock,
            house_row_ok=functools.partial(
                _house_row_ok, rows, key, route, prompt_sha, rules_sha, corpus, records
            ),
        )
    return offered


def _house_row_ok(rows, key, route, prompt_sha, rules_sha, corpus, records, house_sha) -> bool:
    """The house rules check of one offered model (ADR 0046 D6): a passing row for this hash."""
    return model_catalog.house_row_passes(
        rows,
        key,
        house_sha,
        prompt_sha=prompt_sha,
        rules_sha=rules_sha,
        profile_id=route["profile_id"],
        corpus_sha=corpus,
        records_dir=records,
    )


def eval_routes(
    runtime_for, *, ai_home, committed_path, rows_path, clock=None, caps=CONSOLE_CAPS
) -> dict:
    """The gated routes of `eval_inv --live` (ADR 0039 D7). No eval row is needed for these.

    They need the money OK, the AI home guard, a committed profile id and prices, and an owner
    entry. Empty when any check refuses. The eval lock is taken by the caller, not checked here.
    `caps` is the spend cap set of these routes. The eval CLI passes the eval set; the default is
    the console set.
    """
    if runtime_for is None or not _money_ok(clock):
        return {}
    try:
        live_guard.check_home(ai_home)
        owner = model_catalog.read_owner_config(Path(ai_home) / model_catalog.OWNER_FILE)
        committed = model_catalog.read_committed(committed_path)
        routes = model_catalog.eval_routes(committed, owner, rows_path=rows_path)
    except (model_catalog.ConfigRefused, LiveRefused, OSError) as exc:
        log.warning("eval routes not offered: %s", getattr(exc, "reason", exc))
        return {}
    return {
        key: BedrockAdapterFactory(
            route, runtime_for, ai_home=ai_home, direct=True, caps=caps, day_clock=clock
        )
        for key, route in routes.items()
    }
