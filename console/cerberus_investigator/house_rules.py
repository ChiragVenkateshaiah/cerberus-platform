"""The house rules file: short owner guidance for the model, read once per session (ADR 0046).

The file is `house_rules.txt` in the AI home (`~/.cerberus` by default). Its path is fixed: no flag,
variable, cwd, repo or session names another path. The loader reads it and never writes it. The
text is guidance only. No code reads a key from it, so it cannot change the tools, the caps, the
masking or the model (ADR 0046 D1).

A file that fails any check is refused as a whole. A refusal acts as "absent", with one fixed
reason code. Nothing of the file text reaches a log line, an exception or a reason.

Format v1: the first line is exactly `cerberus-house-rules v1`. Then 1 to 30 lines, each `- `
and some text. A line is at most 120 characters, the `- ` included. Printable ASCII only, with no
`<` and no `>`. The whole file is at most 2,048 bytes. A file that `cerberus_core.masking.mask`
would change is refused.
"""

import errno
import hashlib
import logging
import os
import stat
import threading
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from cerberus_core import masking

log = logging.getLogger(__name__)

FILE = "house_rules.txt"
HEADER = "cerberus-house-rules v1"
CAP_BYTES = 2048
MAX_LINES = 30
MAX_LINE_CHARS = 120
ABSENT = "absent"
REASONS = ("link", "owner", "mode", "size", "header", "chars", "lines", "line_len", "masked")
REFUSED_UNREADABLE = "unreadable"

# The refusals of this process, by reason code (fixed names only; no path and no text). The lock
# keeps the count exact when two sessions are created at once (the server runs turns in threads).
REFUSALS: Counter = Counter()
_COUNT_LOCK = threading.Lock()


@dataclass(frozen=True)
class HouseRules:
    state: str  # "present" or "absent"
    reason: str | None  # the refusal code, or None (no file, or a file that loaded)
    text: str  # the loaded text, or "" when absent
    sha256: str  # "sha256:<hex>" of the exact loaded text, or "absent"


ABSENT_RULES = HouseRules("absent", None, "", ABSENT)


def snapshot() -> dict:
    """A copy of the refusal counts, taken under the lock."""
    with _COUNT_LOCK:
        return dict(REFUSALS)


def _refuse(reason: str) -> HouseRules:
    with _COUNT_LOCK:
        REFUSALS[reason] += 1
    log.warning("house rules refused: %s", reason)
    return HouseRules("absent", reason, "", ABSENT)


def load(home) -> HouseRules:
    """The house rules of the AI home at `home`, or absent. Never raises for a file problem."""
    path = Path(home) / FILE
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return ABSENT_RULES  # no file: absent, and not a refusal
    except OSError as exc:
        return _refuse("link" if exc.errno == errno.ELOOP else REFUSED_UNREADABLE)
    try:
        info = os.fstat(fd)  # checked on the descriptor, before it becomes a file object
    except OSError:
        os.close(fd)
        return _refuse(REFUSED_UNREADABLE)
    if not stat.S_ISREG(info.st_mode):
        os.close(fd)
        return _refuse(REFUSED_UNREADABLE)
    try:
        with os.fdopen(fd, "rb") as handle:
            if info.st_nlink != 1:
                return _refuse("link")  # a second name for the file: it may be changed elsewhere
            if info.st_uid != os.getuid():
                return _refuse("owner")
            if stat.S_IMODE(info.st_mode) != 0o600:
                return _refuse("mode")
            raw = handle.read(CAP_BYTES + 1)  # one byte more, so a grown file is refused too
    except OSError:
        return _refuse(REFUSED_UNREADABLE)
    if len(raw) > CAP_BYTES:
        return _refuse("size")
    return _check(raw)


def _check(raw: bytes) -> HouseRules:
    """The format checks on the bytes of one file. Any failure refuses the whole file."""
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return _refuse("chars")
    if not all(ch == "\n" or (" " <= ch <= "~" and ch not in "<>") for ch in text):
        return _refuse("chars")
    lines = text.split("\n")
    if lines and lines[-1] == "":
        lines.pop()  # a final newline ends the last line; it is not a line
    if not lines or lines[0] != HEADER:
        return _refuse("header")
    body = lines[1:]
    if not body or len(body) > MAX_LINES:
        return _refuse("lines")  # a header with no rule is refused too
    for line in body:
        if not line.startswith("- ") or len(line) <= len("- "):
            return _refuse("lines")
        if len(line) > MAX_LINE_CHARS:
            return _refuse("line_len")
    if masking.mask(text) != text:
        return _refuse("masked")
    digest = "sha256:" + hashlib.sha256(raw).hexdigest()
    return HouseRules("present", None, text, digest)


def intact(sha256, text) -> bool:
    """True when `sha256` is the hash of `text`, or both say absent (ADR 0046 D3).

    The turn check: a session file that was changed by hand fails this, and the turn fails.
    """
    if sha256 == ABSENT:
        return text == ""
    if type(sha256) is not str or type(text) is not str:
        return False
    try:
        return sha256 == "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()
    except UnicodeEncodeError:
        return False
