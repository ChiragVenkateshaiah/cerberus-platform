"""One user turn: model calls and read-only tool calls until a text answer (ADR 0039 D2, D4).

Limits (ADR 0035 D3, unchanged by ADR 0039): 12 model calls a session, 3 tool calls a turn,
1024 output tokens a model call, a 4 KB message. Money caps and the kill switch belong to the
`cerberus_core` ledger (step 20.2); the fake model costs nothing. Masking, the 12,000-token
input budget, delimiters, compaction and the current turn's budget are in `context` (step 21.11b).

Everything the model or a tool returns is untrusted: it is sanitised and bounded before it is
written or sent. A limit or a fault fails the turn with fixed text.
"""

import logging
import string

from cerberus_agents.tools import build_registry
from cerberus_core.errors import CallRefused
from cerberus_core.gate import GatedAdapter

from cerberus_console import sanitize
from cerberus_investigator import context, house_rules
from cerberus_investigator.adapter import FakeAdapter, ModelTurn
from cerberus_investigator.prompt import PROMPT

log = logging.getLogger(__name__)

MAX_MESSAGE_BYTES = 4096
MAX_MODEL_CALLS = 12  # a session
MAX_TOOL_CALLS = 3  # a user turn
MAX_OUTPUT_TOKENS = 1024
MAX_ANSWER_CHARS = 4 * MAX_OUTPUT_TOKENS
MAX_TOOL_BYTES = 16 * 1024
MAX_ARGUMENTS = 4
# What an account id, a token, a UUID or a `key=value` can consist of.
_VALUE_CHARS = string.ascii_letters + string.digits + "_.=%+/-"

FAILURES = {
    "model_unavailable": "The model did not answer.",
    "tool_limit": "The turn asked for too many tool calls.",
    "call_limit": "This session has used all of its model calls.",
    "context_limit": "The context is too large for one model call. Start a new session.",
    "cancelled": "The turn was cancelled.",
    "internal": "The turn failed.",
    # The refusals of the spend gate (cerberus_core, step 20.2b). Fixed texts; no cost or prompt.
    "ai_off": "AI calls are switched off.",
    "eval_running": "An evaluation is running. Try again later.",
    "cap_session": "The session spend limit is reached.",
    "cap_turn": "The turn spend limit is reached.",
    "cap_day": "The daily spend limit is reached.",
    "cap_month": "The monthly spend limit is reached.",
    "ledger_error": "The spend ledger cannot be used. AI calls are stopped.",
    "ledger_missing": (
        "The spend ledger is missing. AI calls are stopped until the owner resets it."
    ),
    # A session file whose house rules do not match their hash (ADR 0046 D3). Fixed text.
    "house_rules": "The house rules of this session do not match. Start a new session.",
}


def bounded(text: str, cap: int) -> tuple[str, bool]:
    """Printable ASCII, masked, at most `cap` characters; and whether it was cut."""
    text = text if isinstance(text, str) else ""
    # Cut before the mask, so a long text costs little time. Eight caps keep the masking of the
    # first `cap` characters; the final cut below is the bound.
    head = text[: cap * 8]
    clean = context.mask(sanitize.clean_str(head, cap=len(head) * 2 + 8))
    if len(clean) <= cap and len(head) == len(text):
        return clean, False
    if cap <= len(sanitize.TRUNCATED) + 1:
        return "", True
    return clean[: cap - len(sanitize.TRUNCATED) - 1] + "\n" + sanitize.TRUNCATED, True


def _drop_cut_tail(text: str) -> str:
    """The registry cuts long output before anything is masked, so a value at the cut can be
    left half, which no redaction rule matches. Drop the unfinished value before the marker."""
    marker = "\n" + sanitize.TRUNCATED
    if not isinstance(text, str) or not text.endswith(marker):
        return text
    return text[: -len(marker)].rstrip(_VALUE_CHARS) + marker


def _within(text: str, room: int) -> tuple[str, bool]:
    """`bounded` to 16 KiB, then to `room` as the input estimate counts it (JSON escapes)."""
    cap = min(MAX_TOOL_BYTES, room)
    output, cut = bounded(text, cap)
    while cap and context.encoded_len(output) > room:
        cap = max(0, cap - (context.encoded_len(output) - room))
        output, cut = bounded(text, cap)
    return output, cut


def _argument(value: str, cap: int) -> str:
    """Masked first and cut second: a cut first can leave half a value that no rule matches."""
    return bounded(value, cap)[0] if len(value) <= MAX_TOOL_BYTES else "?"


def _arguments(raw) -> dict:
    """What an event and a file may hold of the model's tool arguments."""
    if not isinstance(raw, dict):
        return {}
    items = list(raw.items())[:MAX_ARGUMENTS]
    return {
        _argument(str(k), 64): _argument(v if isinstance(v, str) else "?", 200) for k, v in items
    }


def model_calls(records: list[dict]) -> int:
    return sum(1 for r in records if r.get("t") == "model_call")


def turns(records: list[dict]) -> int:
    return sum(1 for r in records if r.get("t") == "user")


def history(records: list[dict], current: int) -> list[dict]:
    """The messages for the model: finished turns and the current one. A failed turn is left out.

    A record with `source` "live" (an AWS read, ADR 0041 D3) never reaches the model. Each message
    keeps its `turn`; `context._render` removes it before the model call (the ref block ids use it).
    """
    done = {r.get("turn") for r in records if r.get("t") == "turn_done"} | {current}
    roles = {"user": "user", "assistant": "assistant", "tool_result": "tool"}
    return [
        {**{k: v for k, v in r.items() if k != "t"}, "role": roles[r["t"]]}
        for r in records
        if r.get("t") in roles and r.get("turn") in done and r.get("source") != "live"
    ]


def house_record(records: list[dict]) -> dict | None:
    """The house rules record of a session (written after the header), or None (absent)."""
    return next((r for r in records if r.get("t") == "house_rules"), None)


def _house(records: list[dict], send) -> str:
    """The house rules block of one model call, or "" (ADR 0046 D4, D6).

    `send` is the hash the turn was approved with, or None. Nothing is added when the file is
    absent, or when the turn does not send it (`send` is None on a live model without a passing
    row for the file's hash). The block is built from the same records as the hash check in `_run`.
    """
    record = house_record(records)
    if record is None or send is None or send == house_rules.ABSENT:
        return ""
    if record.get("sha256") != send:
        return ""
    return context.house_block(record["sha256"], record.get("text", ""))


def _failed(reason: str) -> dict:
    return {"type": "turn_failed", "reason": reason, "text": FAILURES[reason]}


def _run(store, session_id, turn, adapter, registry, emit, cancelled, house_send=None) -> dict:
    # Only the gated adapter (the core gate) and the exact fake may run. Any other object gets no
    # call: the turn fails with the fixed text before anything is written for it (ADR 0039 D8).
    if type(adapter) is not GatedAdapter and type(adapter) is not FakeAdapter:
        log.warning("model call refused: the adapter is not gated")
        return _failed("model_unavailable")
    tools = registry.list_tools()
    names = {t["name"] for t in tools}
    used = calls_this_turn = 0  # every pass but the last uses a tool call, so the loop ends
    spent = 0  # characters of this turn's tool outputs stored so far (a turn starts at zero)
    while True:
        records = store.records(session_id)
        if records is None:
            return _failed("internal")
        house = house_record(records)
        if house is not None and not house_rules.intact(house.get("sha256"), house.get("text")):
            return _failed("house_rules")  # the stored text is not the text of its hash
        if house_send is not None and (house is None or house.get("sha256") != house_send):
            return _failed("house_rules")  # changed after the turn was approved (ADR 0046 D3)
        if model_calls(records) >= MAX_MODEL_CALLS:
            return _failed("call_limit")
        current = {
            r.get("id") for r in records if r.get("t") == "tool_result" and r.get("turn") == turn
        }
        try:
            model_input, dropped = context.fit_counted(
                PROMPT, history(records, turn), current, tools, _house(records, house_send)
            )
        except context.ContextLimit:
            return _failed("context_limit")
        if cancelled():
            return _failed("cancelled")  # nothing of this call is written
        # The estimate is of this call's input only (ADR 0039 D4). It is not a billed count.
        estimate = context.size(PROMPT, model_input, tools)
        limit = context.INPUT_TOKENS
        # Recorded before the call, so a failed call still counts.
        store.append(
            session_id,
            {
                "t": "model_call",
                "turn": turn,
                "input_tokens": estimate,
                "limit_tokens": limit,
                "basis": "estimate",
            },
        )
        calls_this_turn += 1
        if dropped:
            # Sent before the estimate: older outputs were dropped to fit this call (ADR 0039 D4).
            emit({"type": "compaction", "dropped": dropped})
        emit(
            {
                "type": "context",
                "input_tokens": estimate,
                "limit_tokens": limit,
                "basis": "estimate",
            }
        )
        try:
            if type(adapter) is GatedAdapter:  # the fake takes no session or turn keywords
                answer = adapter.complete(
                    PROMPT, model_input, tools, MAX_OUTPUT_TOKENS, session=session_id, turn=turn
                )
            else:
                answer = adapter.complete(PROMPT, model_input, tools, MAX_OUTPUT_TOKENS)
            if not isinstance(answer, ModelTurn):
                raise TypeError
            requested = list(answer.tool_calls)
        except CallRefused as exc:
            log.warning("model call refused: %s", exc.reason)
            return _failed(exc.reason)
        except Exception as exc:
            log.warning("model call failed: %s", type(exc).__name__)
            return _failed("model_unavailable")
        if cancelled():
            return _failed("cancelled")  # the answer of a cancelled call is dropped
        text = bounded(answer.text, MAX_ANSWER_CHARS)[0]
        # The budget is checked before any call of this response runs.
        if used + len(requested) > MAX_TOOL_CALLS:
            return _failed("tool_limit")
        planned = [
            {
                "id": f"c{turn}-{used + i + 1}",
                "name": c.name if isinstance(c.name, str) and c.name in names else "unknown",
                "arguments": _arguments(c.arguments),
            }
            for i, c in enumerate(requested)
        ]
        store.append(
            session_id, {"t": "assistant", "turn": turn, "text": text, "tool_calls": planned}
        )
        if not requested:
            store.append(session_id, {"t": "turn_done", "turn": turn})
            return {"type": "turn_done", "text": text, "model_calls": calls_this_turn}
        for call, asked in zip(planned, requested, strict=True):
            if cancelled():
                return _failed("cancelled")
            used += 1
            emit(
                {
                    "type": "tool_call",
                    "call_id": call["id"],
                    "name": call["name"],
                    "arguments": call["arguments"],
                }
            )
            # The registry gets the model's own arguments and checks them.
            result = registry.call(asked.name, asked.arguments)
            ok = result.get("ok") is True
            # The room left in this turn caps each output, so two full results still fit.
            room = context.TURN_TOOL_CHARS - spent
            output, cut = _within(context.escape(_drop_cut_tail(result.get("text", ""))), room)
            spent += context.encoded_len(output)
            store.append(
                session_id,
                {
                    "t": "tool_result",
                    "turn": turn,
                    "id": call["id"],
                    "name": call["name"],
                    "ok": ok,
                    "text": output,
                },
            )
            emit(
                {
                    "type": "tool_result",
                    "call_id": call["id"],
                    "name": call["name"],
                    "ok": ok,
                    "text": output,
                    "truncated": cut,
                }
            )


def run_turn(
    store,
    session_id,
    turn,
    adapter,
    emit,
    registry_factory=build_registry,
    cancelled=lambda: False,
    house_send=None,
) -> dict:
    """Run one turn. Returns the last event (turn_done or turn_failed); never raises.

    `cancelled` is checked before each model call, after it, and before each tool call. A
    cancel ends the turn with turn_failed (reason cancelled); the turn is then left out of
    the history, as any failed turn is.

    `house_send` is the house rules hash the turn was approved with, or None (not sent). A file
    whose hash differs at any model call fails the turn (ADR 0046 D3, D6).
    """
    try:
        outcome = _run(
            store, session_id, turn, adapter, registry_factory(), emit, cancelled, house_send
        )
    except Exception as exc:  # fail closed; the type name only
        log.warning("turn failed: %s", type(exc).__name__)
        outcome = _failed("internal")
    if outcome["type"] == "turn_failed":
        try:
            store.append(
                session_id, {"t": "turn_failed", "turn": turn, "reason": outcome["reason"]}
            )
        except Exception as exc:
            log.warning("turn record failed: %s", type(exc).__name__)
    return outcome
