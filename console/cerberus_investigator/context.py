"""Context limits, compaction and masking for the model input (ADR 0039 D4, step 21.11b).

Every text that enters a session or a model call passes through here or through
`loop.bounded`, which calls `mask`. Masking is `cerberus_core.masking.mask` (step 20.2): the
live-check redaction rules plus the step 20.2 classes (AWS keys, secrets, ARNs, emails).

The input of one model call (system prompt, tool schemas and messages) is at most INPUT_TOKENS
by estimate. Compaction drops only older tool outputs (a finished turn), and keeps each dropped
output's evidence id. The outputs of the current turn are bounded when they are stored
(`TURN_TOOL_CHARS`), so they are never dropped. If the input still does not fit, `fit` raises
ContextLimit and the turn fails.

Token counts are estimates. CHARS_PER_TOKEN is an assumption (ADR 0039, U), not a measurement.
"""

import json
import math

from cerberus_core import masking

from cerberus_console import sanitize
from cerberus_investigator import refs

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
    """The masking of cerberus_core: the redaction rules and the step 20.2 secret classes."""
    return masking.mask(text)


def escape(text: str) -> str:
    """Tool output is data. Angle brackets become entities, so no delimiter can appear in it."""
    text = text if isinstance(text, str) else ""
    return text.replace("<", "&lt;").replace(">", "&gt;")


def encoded_len(text: str) -> int:
    """The length `text` has inside the JSON that `size` measures."""
    return len(json.dumps(text, ensure_ascii=True)) - 2


def _defuse(text: str) -> str:
    """No delimiter can start outside a wrapper. The mask placeholders stay readable."""
    return text.replace("<<", "&lt;&lt;")


def wrap(call_id: str, text: str) -> str:
    return f"{OPEN}{call_id}>>\n{text}\n{CLOSE}"


def ref_line(line) -> str:
    """A stored ref line, read again at render time: cleaned, masked, escaped and cut (21.20f).

    The session file may be planted, so the server's own check is not trusted here.
    """
    text = line if isinstance(line, str) else ""
    clean = mask(sanitize.clean_str(text, cap=len(text) * 2 + 8))
    return escape(clean)[: refs.LINE_CHARS]


def _with_refs(text: str, turn, evidence) -> str:
    """The user text, then one `ref` block per stored line. Only this function makes those blocks.

    A block id is `r{turn}-{i}`: the turn of the user message and the 1-based index. It differs
    from a tool call id (`c{turn}-{n}`). The blocks are added after `_defuse`, so no text of the
    user can forge one.
    """
    lines = (
        [r.get("line") for r in evidence if isinstance(r, dict)]
        if isinstance(evidence, list)
        else []
    )
    turn = turn if type(turn) is int else 0  # a damaged turn field gives a fixed id part
    blocks = [
        wrap(f"r{turn}-{i}", ref_line(line)) for i, line in enumerate(lines[: refs.MAX_REFS], 1)
    ]
    return "\n".join([text, *blocks]) if blocks else text


def size(system: str, messages: list[dict], tools: list[dict] = ()) -> int:
    """Estimated input tokens of one model call: system prompt, tool schemas and messages."""
    return tokens(system + json.dumps([list(tools), messages], ensure_ascii=True))


def _render(messages: list[dict]) -> list[dict]:
    out = []
    for m in messages:
        text = mask(m.get("text", "")) if "text" in m else None
        if text is not None:
            if m.get("role") == "tool":
                text = wrap(m.get("id", ""), text)
            else:
                text = _defuse(text)
                if m.get("role") == "user":
                    text = _with_refs(text, m.get("turn"), m.get("refs"))
            m = {k: v for k, v in {**m, "text": text}.items() if k not in ("refs", "turn")}
        if m.get("tool_calls"):
            calls = [
                {**c, "arguments": {_defuse(k): _defuse(v) for k, v in c["arguments"].items()}}
                for c in m["tool_calls"]
            ]
            m = {**m, "tool_calls": calls}
        out.append(m)
    return out


def fit(
    system: str, messages: list[dict], current_ids: set[str], tools: list[dict] = ()
) -> list[dict]:
    """The model input: masked, wrapped and compacted to INPUT_TOKENS, or ContextLimit."""
    return fit_counted(system, messages, current_ids, tools)[0]


def fit_counted(
    system: str, messages: list[dict], current_ids: set[str], tools: list[dict] = ()
) -> tuple[list[dict], int]:
    """As `fit`, and the number of outputs dropped to fit (0 when nothing was compacted).

    `messages` come from `loop.history`. `current_ids` are the ids of this turn's tool outputs.
    Compaction replaces the oldest outputs of finished turns with DROPPED, one at a time, and
    stops as soon as the input fits. The ids stay, so a citation can still be checked.
    """
    msgs = [dict(m) for m in messages]
    rendered = _render(msgs)
    if size(system, rendered, tools) <= INPUT_TOKENS:
        return rendered, 0
    dropped = 0
    for m in msgs:
        if m.get("role") == "tool" and m.get("id") not in current_ids:
            m["text"] = DROPPED
            dropped += 1
            rendered = _render(msgs)
            if size(system, rendered, tools) <= INPUT_TOKENS:
                return rendered, dropped
    raise ContextLimit
