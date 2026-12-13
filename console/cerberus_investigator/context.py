"""Context limits, compaction and masking for the model input (ADR 0039 D4, step 21.11b).

Every text that enters a session or a model call passes through here or through
`loop.bounded`, which calls `mask`. Masking reuses the repo's live-check redaction rules
(`cerberus_live_check.redact`); no pattern is added here.

The input of one model call is at most INPUT_TOKENS by estimate. Compaction drops only older
tool outputs (a finished turn), and keeps each dropped output's evidence id. The outputs of the
current turn are bounded when they are stored (`TURN_TOOL_CHARS`), so they are never dropped.
If the input still does not fit, `fit` raises ContextLimit and the turn fails.

Token counts are estimates. CHARS_PER_TOKEN is an assumption (ADR 0039, U), not a measurement.
"""

import json
import math

from cerberus_live_check.redact import redact

CHARS_PER_TOKEN = 2.5  # assumed (ADR 0039 U); a returned usage count replaces it in step 21.11f
INPUT_TOKENS = 12_000  # the input of one model call, by estimate (ADR 0039 D4)
TURN_TOOL_TOKENS = 8_000  # all tool outputs of one user turn, by estimate
TURN_TOOL_CHARS = int(TURN_TOOL_TOKENS * CHARS_PER_TOKEN)
OPEN = "<<TOOL_OUTPUT id="
CLOSE = "<<END_TOOL_OUTPUT>>"
DROPPED = "(output dropped to fit the input budget; its evidence id is kept)"


class ContextLimit(Exception):
    """The input does not fit even after compaction."""


def tokens(text: str) -> int:
    return math.ceil(len(text) / CHARS_PER_TOKEN)


def mask(text: str) -> str:
    """The repo's redaction rules: account ids, tokens, UUIDs, pool ids and OAuth parameters."""
    return redact(text)


def escape(text: str) -> str:
    """Tool output is data. Angle brackets become entities, so no delimiter can appear in it."""
    text = text if isinstance(text, str) else ""
    return text.replace("<", "&lt;").replace(">", "&gt;")


def wrap(call_id: str, text: str) -> str:
    return f"{OPEN}{call_id}>>\n{text}\n{CLOSE}"


def size(system: str, messages: list[dict]) -> int:
    """Estimated input tokens of one model call: the system prompt and the messages."""
    return tokens(system + json.dumps(messages, ensure_ascii=True))


def _render(messages: list[dict]) -> list[dict]:
    out = []
    for m in messages:
        text = mask(m.get("text", "")) if "text" in m else None
        if m.get("role") == "tool":
            text = wrap(m.get("id", ""), text)
        out.append(m if text is None else {**m, "text": text})
    return out


def fit(system: str, messages: list[dict], current_ids: set[str]) -> list[dict]:
    """The model input: masked, wrapped and compacted to INPUT_TOKENS, or ContextLimit.

    `messages` come from `loop.history`. `current_ids` are the ids of this turn's tool outputs.
    Compaction replaces the oldest outputs of finished turns with DROPPED, one at a time, and
    stops as soon as the input fits. The ids stay, so a citation can still be checked.
    """
    msgs = [dict(m) for m in messages]
    rendered = _render(msgs)
    if size(system, rendered) <= INPUT_TOKENS:
        return rendered
    for m in msgs:
        if m.get("role") == "tool" and m.get("id") not in current_ids:
            m["text"] = DROPPED
            rendered = _render(msgs)
            if size(system, rendered) <= INPUT_TOKENS:
                return rendered
    raise ContextLimit
