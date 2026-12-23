"""The read-only tool policy (card 21.20s, PR 1; ADR 0043 D3; ADR 0039 D1, D4).

The view says which tools the model may call, the limits of a turn, and which gated functions are
off. It is a table that describes the code. It is not a runtime check and it does not change the
code. Read only: no model call, no file, no network.

Every text here is fixed in code. No file, run or query text enters a row. The limits are imported
from the loop and the context, never copied. Only `app.py` imports this module (the closure test).
"""

from cerberus_investigator import context, loop

# The tools are read from the registry, so a new tool appears at once (and the test pins the nine).
TOOL_READS = "recorded data"
TOOL_REASON = "recorded data, aggregates only"
# Notes of single tools, added to the reason. Fixed text, one per name.
TOOL_NOTES = {
    "query": "no reader, answers unavailable",
    "status": "offline",
    "run": "offline",
}
# The gated functions (ADR 0043 D3). All off: each needs its own accepted record first.
GATED = (
    "shell",
    "file edit or write",
    "plugins and custom tools",
    "client-side mcp",
    "more than one provider",
    "rules file or user agents",
    "hosted share",
    "cookie pairing",
)
GATED_REASON = "off: needs its own ADR (ADR 0043 D3)"
MARK_NAME = "owner mark"
MARK_REASON = "not a model tool; record only; needs --decisions"
NONE = "none"

LIMITS = {
    "calls_per_turn": loop.MAX_TOOL_CALLS,
    "result_bytes": loop.MAX_TOOL_BYTES,
    "turn_result_tokens": context.TURN_TOOL_TOKENS,
    "calls_per_session": loop.MAX_MODEL_CALLS,
    "arguments": loop.MAX_ARGUMENTS,
    "message_bytes": loop.MAX_MESSAGE_BYTES,
}


def _tool_row(tool: dict) -> dict:
    """One model tool: allowed, with its fixed note when it has one."""
    note = TOOL_NOTES.get(tool["name"])
    reason = TOOL_REASON if note is None else f"{TOOL_REASON}; {note}"
    return {
        "kind": "tool",
        "name": tool["name"],
        "reads": TOOL_READS,
        "allowed": True,
        "reason": reason,
    }


def collect(registry, scope: str, live: bool, decisions: bool) -> dict:
    """The policy view without `ok`: the flags as the server runs, the limits, and the rows.

    The tool rows come from `registry.list_tools()`, in registry order. The gated rows and the
    owner mark row are fixed. Every row is allowed false except the tools.
    """
    rows = [_tool_row(tool) for tool in registry.list_tools()]
    rows += [
        {"kind": "gated", "name": name, "reads": NONE, "allowed": False, "reason": GATED_REASON}
        for name in GATED
    ]
    rows.append(
        {"kind": "mark", "name": MARK_NAME, "reads": NONE, "allowed": False, "reason": MARK_REASON}
    )
    return {
        "scope": scope,
        "live": live,
        "decisions": decisions,
        "limits": dict(LIMITS),
        "rows": rows,
    }
