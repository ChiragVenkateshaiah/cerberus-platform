"""The owner decision marks (ADR 0045): one local, append-only, hash-chained log.

A mark is a separate field of a findings row (`owner_mark`). It never changes the row's status,
never reaches a model and never picks an action. The log is `<state>/decisions/decisions.jsonl`:
one JSON line per mark, each line holding the hash of the line before it. The log is read in
full on each list and is valid only when every line passes `_row`. A damaged log is ignored (the
list says so) and a write is refused, so a bad log is never extended.

Imports: the standard library, `context`, `findings` (for the text cleaner), `schema` (the id
pattern) and `store._owned_dir`. Nothing of the model path imports this module.
"""

import hashlib
import json
import os
import re
import stat
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from cerberus_investigator import findings, schema
from cerberus_investigator.store import StoreError, _owned_dir

DIR = "decisions"
FILE = "decisions.jsonl"
GENESIS = "0" * 64
MAX_LINE = 1024  # bytes of one line, without its newline
MAX_BYTES = 1048576  # the file, at most this many bytes
MAX_LINES = 5000  # the file, at most this many lines less one
NOTE_CHARS = 200
MARKS = ("approved", "rejected", "withdrawn")
KEYS = ("v", "at", "item_id", "item_sha256", "mark", "note", "prev_sha256")
AT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z")
ITEM_ID = re.compile(schema.FINDING_ID_PATTERN)
HEX = re.compile(r"[0-9a-f]{64}")


class DecisionError(Exception):
    """A fixed reason only: "full" or "unusable". No path and no file content."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass
class Marks:
    """The log as read. `latest` maps an item id to its last line; `last_hash` chains the next."""

    valid: bool = True
    ignored_lines: int = 0
    latest: dict = field(default_factory=dict)
    last_hash: str = GENESIS
    lines: int = 0
    size: int = 0


def canonical(row: dict) -> bytes:
    """One line of the log: sorted keys, no spaces, ASCII only."""
    return json.dumps(row, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()


def item_hash(row: dict) -> str:
    """The hash of a findings row without its owner mark or its hash key: the row the owner saw."""
    body = {k: v for k, v in row.items() if k not in ("owner_mark", "item_sha256")}
    return hashlib.sha256(canonical(body)).hexdigest()


def _unique(pairs):
    out = dict(pairs)
    if len(out) != len(pairs):
        raise ValueError("duplicate key")
    return out


def _no_constant(_name):
    raise ValueError("not JSON")


def _row(raw: bytes, prev: str) -> dict | None:
    """The parsed row of one line, or None when it is not a valid mark after `prev`."""
    if len(raw) > MAX_LINE:
        return None
    try:
        row = json.loads(
            raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_no_constant
        )
    except (ValueError, RecursionError):
        return None
    if not isinstance(row, dict) or set(row) != set(KEYS):
        return None
    if type(row["v"]) is not int or row["v"] != 1:
        return None
    if not isinstance(row["at"], str) or AT.fullmatch(row["at"]) is None:
        return None
    if not isinstance(row["item_id"], str) or ITEM_ID.fullmatch(row["item_id"]) is None:
        return None
    for key in ("item_sha256", "prev_sha256"):
        if not isinstance(row[key], str) or HEX.fullmatch(row[key]) is None:
            return None
    if row["mark"] not in MARKS:
        return None
    if not isinstance(row["note"], str) or len(row["note"]) > NOTE_CHARS:
        return None
    # A planted note that is not clean text (a tag, a long number) makes the line invalid.
    if findings._clean(row["note"], NOTE_CHARS) != row["note"]:
        return None
    if row["prev_sha256"] != prev:
        return None
    return row


def _parse(data: bytes) -> Marks:
    """The whole file as bytes. Any bad line, or a broken chain, makes the whole log invalid."""
    newlines = data.count(b"\n")
    if data and not data.endswith(b"\n"):
        return Marks(valid=False, ignored_lines=newlines)
    raws = data.split(b"\n")[:-1] if data else []
    if len(raws) >= MAX_LINES:
        return Marks(valid=False, ignored_lines=newlines)
    latest = {}
    prev = GENESIS
    for raw in raws:
        row = _row(raw, prev)
        if row is None:
            return Marks(valid=False, ignored_lines=newlines)
        latest[row["item_id"]] = row
        prev = hashlib.sha256(raw).hexdigest()
    return Marks(True, 0, latest, prev, len(raws), len(data))


def read(state_dir: Path) -> Marks:
    """The log of `state_dir`. A missing folder or file is valid and empty. Read only."""
    folder = state_dir / DIR
    try:
        info = os.lstat(folder)
    except FileNotFoundError:
        return Marks()
    except OSError:
        return Marks(valid=False)
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        return Marks(valid=False)
    if stat.S_IMODE(info.st_mode) != 0o700:
        return Marks(valid=False)
    try:
        fd = os.open(folder / FILE, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return Marks()
    except OSError:  # a link, or a file that cannot be opened
        return Marks(valid=False)
    with os.fdopen(fd, "rb") as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
            return Marks(valid=False)
        if info.st_mode & 0o077 or info.st_size >= MAX_BYTES:
            return Marks(valid=False)
        data = handle.read(MAX_BYTES)
    return _parse(data)


def clean_note(note: str) -> str | None:
    """The note as stored: None when it is over 200 characters or has a control character."""
    if len(note) > NOTE_CHARS or any(unicodedata.category(c).startswith("C") for c in note):
        return None
    return findings._clean(note, NOTE_CHARS)


def state_of(row: dict, latest: dict | None) -> dict:
    """The owner mark of one row: its last mark, and whether the row still matches it."""
    if latest is None:
        return {"mark": "none", "at": "", "note": "", "state": "none"}
    if latest["mark"] == "withdrawn":
        return {"mark": "withdrawn", "at": latest["at"], "note": latest["note"], "state": "none"}
    same = latest["item_sha256"] == item_hash(row)
    return {
        "mark": latest["mark"],
        "at": latest["at"],
        "note": latest["note"],
        "state": "current" if same else "changed",
    }


def annotate(result: dict, marks: Marks) -> None:
    """Add to a findings list: `item_sha256` per item (always, with the marks on) and `owner_mark`
    per item when the log is valid. The hash does not depend on the log."""
    result["marks_ignored"] = not marks.valid
    result["marks_ignored_lines"] = marks.ignored_lines
    for item in result["items"]:
        item["item_sha256"] = item_hash(item)
        if marks.valid:
            item["owner_mark"] = state_of(item, marks.latest.get(item["id"]))


def append(
    state_dir: Path,
    marks: Marks,
    item_id: str,
    item_sha256: str,
    mark: str,
    note: str,
    now: datetime,
) -> dict:
    """Add one line to the log and return its row. Call with a valid `marks`, under the lock.

    An fsync failure after a successful write answers log_unusable, although the line exists
    (accepted: the line stays in the log, and the next list shows it).
    """
    row = {
        "v": 1,
        "at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "item_id": item_id,
        "item_sha256": item_sha256,
        "mark": mark,
        "note": note,
        "prev_sha256": marks.last_hash,
    }
    line = canonical(row) + b"\n"
    # The write that would reach a cap is refused, so the log stays valid for `read` (ADR 0045).
    if marks.lines + 1 >= MAX_LINES or marks.size + len(line) >= MAX_BYTES:
        raise DecisionError("full")
    # Defence in depth: a clean note (ASCII, at most 200 characters) never reaches this size.
    if len(line) - 1 > MAX_LINE:
        raise DecisionError("full")
    folder = state_dir / DIR
    try:
        _owned_dir(folder, follow=False)
        # O_NONBLOCK: a FIFO swapped in at the log path fails with ENXIO here, not a hang.
        flags = os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK
        fd = os.open(folder / FILE, flags, 0o600)
    except (OSError, StoreError):
        raise DecisionError("unusable") from None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
            raise DecisionError("unusable")
        if info.st_mode & 0o077:
            raise DecisionError("unusable")
        if os.write(fd, line) != len(line):
            raise DecisionError("unusable")
        os.fsync(fd)
    except OSError:
        raise DecisionError("unusable") from None
    finally:
        os.close(fd)
    return row
