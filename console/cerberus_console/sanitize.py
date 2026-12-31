"""Output sanitising (ADR 0024 rule 4). Applied to `text` and to every string in `data`.

Only printable ASCII 0x20-0x7E and newline survive. A tab becomes a space and
every other character becomes "?". That removes ESC/CSI/OSC (including OSC 52),
C1 controls, DEL, NUL, bidi overrides, zero-width characters and U+2028/U+2029.
"""

import math
import re

from cerberus_console import config

# An ARN is `arn:aws...` up to the next space. Inside one, any run of 12 or more digits is
# hidden: an account ID of any length (ADR 0026 gap 7), or a bucket name that is an account ID.
_ARN = re.compile(r"arn:aws[a-z-]*:\S*")
_LONG_DIGITS = re.compile(r"\d{12,}")
# A bare run of exactly 12 digits, with no digit on either side (ADR 0024 Amendment 1).
_BARE_ACCOUNT = re.compile(r"(?<!\d)\d{12}(?!\d)")
TRUNCATED = "(truncated)"


def _chars(s: str) -> str:
    out = []
    for ch in s:
        if ch == "\t":
            out.append(" ")
        elif ch == "\n" or " " <= ch <= "~":
            out.append(ch)
        else:
            out.append("?")
    # Backstop: ARNs are not rendered, but if one slips in, hide the account.
    # The bare rule runs second, on the rest (ADR 0024 Amendment 1).
    s = _ARN.sub(lambda m: _LONG_DIGITS.sub("<ACCOUNT_ID>", m.group(0)), "".join(out))
    return _BARE_ACCOUNT.sub("<ACCOUNT_ID>", s)


def clean_str(s: str, cap: int = config.FIELD_CHARS) -> str:
    s = _chars(s)
    return s if len(s) <= cap else s[: cap - 3] + "..."


def clean_text(s: str) -> str:
    s = _chars(s)
    if len(s) <= config.TEXT_BYTES:
        return s
    return s[: config.TEXT_BYTES - len(TRUNCATED) - 1] + "\n" + TRUNCATED


def clean_data(obj):
    """Recursively clean a JSON-shaped value. Lists are cut at the table cap."""
    if isinstance(obj, str):
        return clean_str(obj)
    if isinstance(obj, bool) or obj is None or isinstance(obj, int):
        return obj
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {clean_str(str(k)): clean_data(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [clean_data(v) for v in list(obj)[: config.TABLE_ROWS]]
    return clean_str(str(obj))
