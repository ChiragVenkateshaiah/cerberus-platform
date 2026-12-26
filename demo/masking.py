"""Masking rule of the demo video, enforced at render time. Stdlib only.

A run of 24 or more hex characters (a session id, a hash) becomes `<session-id>`.
A run of exactly 12 digits (an account-style number) becomes `<number>`.
Everything else stays. The terminal renderer, the terminal driver and the checks use these
functions, so one rule holds everywhere. The web driver (demo/web_driver.mjs) uses the same
two patterns.
"""

from __future__ import annotations

import re

HEX_TOKEN = "<session-id>"
NUMBER_TOKEN = "<number>"
# One alternative for a hex run (24 or more), one for a 12-digit number. The lookarounds stop a
# match inside a longer run of the same kind.
LEAK = re.compile(r"(?<![0-9a-fA-F])[0-9a-fA-F]{24,}(?![0-9a-fA-F])|(?<!\d)\d{12}(?!\d)")
# The escape codes of a tmux capture (colour codes and the rest), kept apart from the text.
ESC = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\x1b[()][A-Za-z0-9]")


def token_for(match_text: str) -> str:
    return HEX_TOKEN if len(match_text) >= 24 else NUMBER_TOKEN


def mask_plain(text: str) -> str:
    """Mask a text without escape codes (a text dump, a page text)."""
    return LEAK.sub(lambda m: token_for(m.group(0)), text)


def mask_capture_line(line: str) -> str:
    """Mask one captured line that holds escape codes. A run split by a colour code is still masked.

    The codes are kept, except inside a masked run, where they are dropped. The token takes the
    place of the first character of the run.
    """
    items: list[tuple[bool, str]] = []  # (True, one text character) or (False, one escape code)
    pos = 0
    for match in ESC.finditer(line):
        items.extend((True, ch) for ch in line[pos : match.start()])
        items.append((False, match.group(0)))
        pos = match.end()
    items.extend((True, ch) for ch in line[pos:])
    text_at = [i for i, (is_char, _) in enumerate(items) if is_char]
    plain = "".join(items[i][1] for i in text_at)
    starts: dict[int, str] = {}
    dropped: set[int] = set()
    for match in LEAK.finditer(plain):
        first, last = match.start(), match.end()
        starts[text_at[first]] = token_for(match.group(0))
        dropped.update(text_at[k] for k in range(first + 1, last))
    out: list[str] = []
    for i, (is_char, value) in enumerate(items):
        if not is_char:
            out.append(value)
        elif i in starts:
            out.append(starts[i])
        elif i not in dropped:
            out.append(value)
    return "".join(out)


def mask_capture(capture: str, rows: int | None = None) -> str:
    lines = capture.split("\n")
    if rows is not None:
        lines = lines[:rows]
    return "\n".join(mask_capture_line(line) for line in lines)


def leaks(text: str) -> list[str]:
    """Every run that is still on the text. An empty list means the text is clean."""
    return [m.group(0) for m in LEAK.finditer(text)]
