"""Evidence refs in a user message (step 21.20f, ADR 0039 D2 and D4).

One ref is `@run:` and a session id (32 lowercase hex digits), with an optional `#n`: the
1-based step index in the run view (`app.run_view`). The grammar lives only in this file.

A ref starts the text or follows white space. A ref in a code span or a fenced block is text,
and so is a ref after a quote character. Text that does not match the grammar is plain text, not
an error. The server resolves a ref (`app.Investigator._evidence`); the client sends only text.
"""

import re

MAX_REFS = 3  # distinct refs in one message; a fourth one refuses the turn
LINE_CHARS = 200  # one ref line, after escaping
LABEL = r"^[0-9a-f]{32}(#[1-9][0-9]{0,2})?$"  # the `ref` field of a stored or sent ref

REF = re.compile(r"(?<![^\s])@run:([0-9a-f]{32})(?:#([1-9][0-9]{0,2}))?(?![0-9A-Za-z_#-])")
_FENCE = re.compile(r"(?ms)^[ \t]*(```|~~~).*?(?:^[ \t]*\1|\Z)")
_SPAN = re.compile(r"`[^`]*`")


def _outside_code(text: str) -> str:
    """The text with fenced blocks and code spans replaced by `_`, which is not white space."""
    return _SPAN.sub("_", _FENCE.sub("_", text))


def find(text: str) -> list[tuple[str, int | None]]:
    """The distinct refs of `text`, in order. It stops at MAX_REFS + 1: a larger count refuses."""
    found: list[tuple[str, int | None]] = []
    for match in REF.finditer(_outside_code(text)):
        ref = (match.group(1), int(match.group(2)) if match.group(2) else None)
        if ref not in found:
            found.append(ref)
            if len(found) > MAX_REFS:
                break
    return found


def label(ref_id: str, n: int | None) -> str:
    """The `ref` field: the id, with `#n` for one step."""
    return ref_id if n is None else f"{ref_id}#{n}"
