"""The spend ledger (ADR 0039 D6, ADR 0035 D3). Stdlib only.

File `<ai_home>/console-spend.jsonl`, mode 0600, in a folder of mode 0700. The folder and the
file are created on the first reserve. Money is kept as integer micro-dollars, and every
amount is rounded up, so the ledger never under-counts.

Each model call books a "reserve" row (the worst case) BEFORE the call and a "settle" row AFTER
it (actual minus reserved). A call that fails, times out or is cancelled never settles, so its
reserve stays booked. No row holds text, a prompt or an ARN.

Any bad line, a missing or wrong header, a file over 1 MiB, a file with the wrong owner or mode,
a symlink, or a write error refuses the call with CallRefused("ledger_error").

Schema 3 names the row field `source_region` (it was `region` in schema 2). The header must equal
HEADER exactly, so a schema 2 file is refused as a whole: a mixed file never sums.

The seal (`<ai_home>/console-spend.seal`, mode 0600, ADR 0039 D6) holds the row count and the
sha256 of the last line. Every reserve and settle checks the ledger against the seal under the same
flock, and writes the seal after its append. A missing seal is rebuilt from a ledger that is there.
A seal with no ledger refuses with CallRefused("ledger_missing"), and nothing is created. A ledger
with fewer rows than the seal, or with another last line, refuses with ledger_error (a rollback, a
cut or an edit). A ledger one row ahead of the seal is a crash between the two writes: it is
accepted, and the seal is rewritten. A failed append is cut back to its size before the refusal.
A torn last line (bytes after the last newline, left by a SIGKILL in the middle of an append) is
cut under the flock only when the seal matches the complete rows before it; otherwise it refuses.

Runbook (owner): never delete or rename the ledger. If you must, run
`make console-ledger-reset MONTH=<YYYY-MM> REASON=<code> FROM=<old file>` (or `CARRY_USD=<USD>`).
The month total carries over. The carry row is dated `<month>-01`. A reset in the middle of a month
does NOT carry today's day total or the session totals, and the day cap sees the carry only on the
1st. The month must be the current month unless `ALLOW_OTHER_MONTH=1` is set. The old file is the
audit trail. Wiping the whole ~/.cerberus folder is a reset the code cannot see. Keep the AWS
Budgets alert on.

A crash during a seal write can leave a `.console-spend-seal-*.tmp` file in the AI home. It is
harmless: delete it.

If a reset crashes after the ledger link and before the seal publish, a stale seal from the old
ledger remains. With an old seal of rows=0 the carry ledger is accepted as one row ahead and the
seal is rebuilt; with an old seal of 1 or more rows the next call refuses ledger_error: delete the
seal and it is rebuilt from the ledger.
"""

import contextlib
import fcntl
import hashlib
import json
import math
import os
import re
import stat
import tempfile
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_CEILING, Decimal
from pathlib import Path
from types import MappingProxyType

from .errors import CallRefused
from .killswitch import default_home

LEDGER_NAME = "console-spend.jsonl"
SEAL_NAME = "console-spend.seal"
EVAL_LEDGER_NAME = "ai-spend.jsonl"  # the eval sweep's ledger: only its lock is read here
HEADER = {"ledger_header": "cerberus-ai-spend", "schema": 3}
MAX_BYTES = 1024 * 1024
SEAL_MAX_BYTES = 4096
SEAL_KEYS = frozenset({"seal", "rows", "tail_sha256", "opened"})
MICRO = 1_000_000

# ADR 0035 D3 caps (USD). TURN_CAP is the owner question 3 recommendation (U).
SESSION_CAP = 0.10
TURN_CAP = 0.06
DAY_CAP = 0.30
# Month table. Every month not listed here has a cap of 0 (fail closed).
MONTH_CAPS = {"2026-12": 1.00}

ROW_KEYS = frozenset(
    {"kind", "cost_usd", "date", "session", "turn", "model", "source_region", "region_reason"}
)
KINDS = frozenset({"reserve", "settle"})
_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_HEX64 = re.compile(r"[0-9a-f]{64}")
MAX_WHOLE_DIGITS = 12  # the most whole dollars one stored amount may have: _format and _MONEY
MAX_MICRO_STORED = 10 ** (MAX_WHOLE_DIGITS + 6)  # the same bound in micro-dollars
_MONEY = re.compile(rf"-?[0-9]{{1,{MAX_WHOLE_DIGITS}}}(?:\.[0-9]{{1,6}})?")


def _refuse():
    return CallRefused("ledger_error")


def to_micro(usd) -> int:
    """USD to integer micro-dollars, rounded up on the exact decimal value.

    A float counts by its shortest decimal form (repr). So 0.018832 stays 18832 micro-dollars,
    and a tail of 0.4 micro-dollars rounds up to 1. NaN, infinity and non-numbers refuse.
    """
    if isinstance(usd, bool) or not isinstance(usd, int | float):
        raise _refuse()
    if isinstance(usd, int):
        return usd * MICRO
    if not math.isfinite(usd):
        raise _refuse()
    try:
        exact = Decimal(repr(usd)) * MICRO
    except (ArithmeticError, ValueError, OverflowError) as exc:
        raise _refuse() from exc
    return int(exact.to_integral_value(rounding=ROUND_CEILING))


def _format(micro: int) -> str:
    """Integer micro-dollars as a string decimal with six places, e.g. "0.019000".

    Refuses an amount that _MONEY would not read back, so a bad row is never written.
    """
    sign = "-" if micro < 0 else ""
    whole, frac = divmod(abs(micro), MICRO)
    if len(str(whole)) > MAX_WHOLE_DIGITS:
        raise _refuse()
    return f"{sign}{whole}.{frac:06d}"


def _parse_money(value) -> int:
    """A stored amount (a string decimal or a finite float) as integer micro-dollars."""
    if isinstance(value, bool):
        raise _refuse()
    if isinstance(value, str):
        if _MONEY.fullmatch(value) is None:
            raise _refuse()
        digits = value.lstrip("-")
        whole, _, frac = digits.partition(".")
        micro = int(whole) * MICRO + int((frac + "000000")[:6])
        return -micro if value.startswith("-") else micro
    if isinstance(value, float) and math.isfinite(value):
        scaled = value * MICRO
        # A float too big for MAX_WHOLE_DIGITS refuses here: round() of inf or of a huge value
        # would raise OverflowError, which is not a refusal.
        if not abs(scaled) < MAX_MICRO_STORED:
            raise _refuse()
        try:
            return round(scaled)
        except (OverflowError, ValueError) as exc:
            raise _refuse() from exc
    raise _refuse()


SESSION_MICRO = to_micro(SESSION_CAP)
TURN_MICRO = to_micro(TURN_CAP)
DAY_MICRO = to_micro(DAY_CAP)
MONTH_MICRO = {month: to_micro(cap) for month, cap in MONTH_CAPS.items()}


@dataclass(frozen=True)
class Caps:
    """One cap set, in micro-dollars. `month` maps YYYY-MM to a cap; a month not listed has 0."""

    session: int
    turn: int
    day: int
    month: Mapping[str, int]


# Normal console use. The caps above, as a set. The server always uses this set. The month table
# is a copy, so a later change to MONTH_MICRO does not change this set.
CONSOLE_CAPS = Caps(SESSION_MICRO, TURN_MICRO, DAY_MICRO, MappingProxyType(dict(MONTH_MICRO)))

# Owner decision 2026-12-26 ("Raise caps for one eval window"). Only the eval route
# (`eval_inv --live`) passes this set. The session and turn caps stay the same. The day cap and
# the 2026-12 month cap are raised for the first 20-session live eval. No other month has room.
# The owner file never sets these values, and no console server file names EVAL_CAPS.
# Owner answer 2026-12-26 ("One-day eval: day cap $2.00"): the day cap equals the month cap, so
# one run finishes in one UTC day with one record. The day cap was $0.60 before this answer.
EVAL_DAY_CAP = 2.00
EVAL_MONTH_CAPS = {"2026-12": 2.00}
EVAL_CAPS = Caps(
    SESSION_MICRO,
    TURN_MICRO,
    to_micro(EVAL_DAY_CAP),
    MappingProxyType({month: to_micro(cap) for month, cap in EVAL_MONTH_CAPS.items()}),
)


@dataclass(frozen=True)
class _Row:
    kind: str
    micro: int
    date: str
    session: str
    turn: int


@dataclass
class Reservation:
    """A booked worst case. `settle` closes it once. Never settled means still booked."""

    session: str
    turn: int
    micro: int
    date: str
    model: str
    source_region: str
    region_reason: str
    home: Path
    settled: bool = False


def _home(ai_home) -> Path:
    return Path(ai_home) if ai_home is not None else default_home()


def _day(now) -> str:
    """The UTC day (YYYY-MM-DD) of `now`, an epoch time in seconds."""
    if isinstance(now, bool) or not isinstance(now, int | float) or not math.isfinite(now):
        raise _refuse()
    try:
        return datetime.fromtimestamp(float(now), UTC).strftime("%Y-%m-%d")
    except (OverflowError, OSError, ValueError) as exc:
        raise _refuse() from exc


def _check_text(session, turn, model, source_region, region_reason) -> None:
    ok_text = all(
        isinstance(v, str) and 0 < len(v) <= 64
        for v in (session, model, source_region, region_reason)
    )
    ok_turn = isinstance(turn, int) and not isinstance(turn, bool) and turn >= 0
    if not (ok_text and ok_turn):
        raise _refuse()


def _ensure_home(home: Path, create: bool = True) -> None:
    """The folder: created with mode 0700 when missing; refused when a symlink or not ours."""
    if create:
        try:
            os.mkdir(home, 0o700)
            os.chmod(home, 0o700)
        except FileExistsError:
            pass
        except OSError as exc:
            raise _refuse() from exc
    try:
        st = os.lstat(home)
    except OSError as exc:
        raise _refuse() from exc
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid():
        raise _refuse()
    if stat.S_IMODE(st.st_mode) != 0o700:
        raise _refuse()


def _ensure_file(home: Path, path: Path) -> None:
    """Create the ledger with its header in one step: a temp file, then an exclusive link."""
    if os.path.lexists(path):
        return
    try:
        fd, tmp = tempfile.mkstemp(dir=home, prefix=".console-spend-", suffix=".tmp")
    except OSError as exc:
        raise _refuse() from exc
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write((json.dumps(HEADER, sort_keys=True) + "\n").encode("utf-8"))
        os.link(tmp, path)  # fails when the ledger exists, so a race creates it only once
    except FileExistsError:
        pass
    except OSError as exc:
        raise _refuse() from exc
    finally:
        with contextlib.suppress(OSError):
            os.unlink(tmp)


def _seal_path(home: Path) -> Path:
    return home / SEAL_NAME


def _no_duplicate_keys(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise _refuse()
        obj[key] = value
    return obj


def _no_constants(name):
    raise _refuse()  # NaN and Infinity are not seal values


def _count(value) -> bool:
    return type(value) is int and value >= 0


def _read_seal(home: Path):
    """The seal as a dict, or None when there is no seal. A seal not exactly ours refuses."""
    path = _seal_path(home)
    if not os.path.lexists(path):
        return None
    try:
        # O_NONBLOCK: a FIFO must not block the open here; fstat refuses it below
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError as exc:
        raise _refuse() from exc  # a symlink, a dangling link or an unreadable entry
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            raise _refuse()
        if stat.S_IMODE(st.st_mode) != 0o600 or st.st_size > SEAL_MAX_BYTES:
            raise _refuse()
        data = os.read(fd, SEAL_MAX_BYTES + 1)
    except OSError as exc:
        raise _refuse() from exc
    finally:
        os.close(fd)
    if len(data) > SEAL_MAX_BYTES:
        raise _refuse()
    try:
        obj = json.loads(
            data.decode("utf-8"),
            object_pairs_hook=_no_duplicate_keys,
            parse_constant=_no_constants,
        )
    except (UnicodeDecodeError, ValueError, TypeError, RecursionError) as exc:
        raise _refuse() from exc
    if not isinstance(obj, dict) or set(obj) != SEAL_KEYS:
        raise _refuse()
    if type(obj["seal"]) is not int or obj["seal"] != 1:
        raise _refuse()
    if not _count(obj["rows"]):
        raise _refuse()
    tail, opened = obj["tail_sha256"], obj["opened"]
    if not (isinstance(tail, str) and _HEX64.fullmatch(tail)):
        raise _refuse()
    if not (isinstance(opened, str) and _DATE.fullmatch(opened)):
        raise _refuse()
    return {"rows": obj["rows"], "tail_sha256": tail, "opened": opened}


def _line_hash(raw: bytes) -> str:
    """The sha256 of one ledger line, without its newline."""
    return hashlib.sha256(raw).hexdigest()


def _stage_seal(home: Path, rows: int, tail: str, opened: str) -> str:
    """Write a seal body to a new fsynced temp file in the AI home. Returns its path.

    The seal itself is not replaced. `_publish_seal` does that. A failure removes the temp file.
    """
    body = json.dumps(
        {"seal": 1, "rows": rows, "tail_sha256": tail, "opened": opened}, sort_keys=True
    )
    try:
        fd, tmp = tempfile.mkstemp(dir=home, prefix=".console-spend-seal-", suffix=".tmp")
    except OSError as exc:
        raise _refuse() from exc
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write((body + "\n").encode("utf-8"))
            handle.flush()
            os.fsync(handle.fileno())
    except OSError as exc:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise _refuse() from exc
    return tmp


def _publish_seal(home: Path, tmp: str) -> None:
    """Rename a staged seal over the seal, then fsync the folder. A failure removes the temp."""
    try:
        os.replace(tmp, _seal_path(home))
    except OSError as exc:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise _refuse() from exc
    try:
        dir_fd = os.open(home, os.O_RDONLY)
        try:
            os.fsync(dir_fd)
        finally:
            os.close(dir_fd)
    except OSError as exc:
        raise _refuse() from exc


def _write_seal(home: Path, rows: int, tail: str, opened: str) -> None:
    """Replace the seal: a temp file in the same folder, fsync, rename, then fsync of the folder."""
    _publish_seal(home, _stage_seal(home, rows, tail, opened))


def _check_seal(home: Path, data: bytes, day: str) -> None:
    """Compare the parsed ledger with its seal, under the flock. Refuses a rollback, cut or edit.

    `data` is a ledger that _parse has read. Line 0 is the header; the seal's tail is line `rows`.
    """
    lines = data.decode("utf-8")[:-1].split("\n")
    count = len(lines) - 1
    seal = _read_seal(home)
    if seal is None:
        _write_seal(home, count, _line_hash(lines[count].encode("utf-8")), day)
        return
    rows = seal["rows"]
    if count < rows or _line_hash(lines[rows].encode("utf-8")) != seal["tail_sha256"]:
        raise _refuse()
    if count == rows:
        return
    if count == rows + 1:  # a crash between the ledger append and the seal write
        _write_seal(home, count, _line_hash(lines[count].encode("utf-8")), seal["opened"])
        return
    raise _refuse()


@contextlib.contextmanager
def _locked(home: Path, create: bool = True):
    """The ledger file open for read and write, under one exclusive flock.

    With create=False (settle) a missing ledger refuses: a settle never starts a new ledger,
    because that would book only the difference and hide the reserve. With create=True a missing
    ledger is created only when there is no seal: a seal with no ledger refuses ledger_missing.
    """
    _ensure_home(home, create)
    path = home / LEDGER_NAME
    if create:
        # Check the SEAL first, then the ledger. A first start writes the ledger before the seal,
        # so a visible seal means the ledger already exists. The reverse order has a race: a process
        # sees "no ledger", another process creates the ledger and the seal, and the first one then
        # sees the seal and refuses a ledger that is there.
        if os.path.lexists(_seal_path(home)) and not os.path.lexists(path):
            raise CallRefused("ledger_missing")
        _ensure_file(home, path)
    elif not os.path.lexists(path):
        raise _refuse()
    try:
        # O_NONBLOCK: a FIFO must not block the open here; fstat refuses it below
        fd = os.open(path, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError as exc:
        raise _refuse() from exc
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            raise _refuse()
        if stat.S_IMODE(st.st_mode) != 0o600:
            raise _refuse()
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
        except OSError as exc:
            raise _refuse() from exc
        yield fd
    finally:
        os.close(fd)  # closing the descriptor releases the flock


def _read_all(fd) -> bytes:
    try:
        if os.fstat(fd).st_size > MAX_BYTES:
            raise _refuse()
        os.lseek(fd, 0, os.SEEK_SET)
        chunks, total = [], 0
        while True:
            chunk = os.read(fd, 65536)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_BYTES:
                raise _refuse()
            chunks.append(chunk)
    except OSError as exc:
        raise _refuse() from exc
    return b"".join(chunks)


def _heal_torn_tail(fd, home: Path, data: bytes) -> bytes:
    """Cut one torn final line, only when the seal proves the complete rows before it.

    A SIGKILL in the middle of an append leaves bytes after the last newline. The seal was not
    written for them, and their call never got its reserve back. If the torn row was a settle,
    its delta is lost: the worst case stays booked, and a positive delta is under-booked by at
    most one call, the same bound as a crash before the settle (ADR 0048 D4).
    The cut is taken only when the complete lines are exactly the sealed rows: the row count and
    the tail hash match the seal. Any other file comes back unchanged, and _parse then refuses it.
    Runs under the flock; the caller checks the seal again after this.
    """
    if not data or data.endswith(b"\n"):
        return data
    cut = data.rfind(b"\n") + 1
    seal = _read_seal(home)
    if cut == 0 or seal is None:
        return data
    try:
        lines = data[:cut].decode("utf-8")[:-1].split("\n")
    except UnicodeDecodeError:
        return data
    rows = seal["rows"]
    if len(lines) - 1 != rows or _line_hash(lines[rows].encode("utf-8")) != seal["tail_sha256"]:
        return data
    try:
        os.ftruncate(fd, cut)
        os.fsync(fd)
    except OSError as exc:
        raise _refuse() from exc
    return data[:cut]


def _parse_row(line: str) -> _Row:
    # The seal parser's hook: a duplicate key refuses (no last-wins).
    obj = json.loads(line, object_pairs_hook=_no_duplicate_keys)
    if not isinstance(obj, dict) or set(obj) != ROW_KEYS:
        raise _refuse()
    kind = obj["kind"]
    if kind not in KINDS:
        raise _refuse()
    micro = _parse_money(obj["cost_usd"])
    if kind == "reserve" and micro < 0:
        raise _refuse()
    date = obj["date"]
    if not (isinstance(date, str) and _DATE.fullmatch(date)):
        raise _refuse()
    session, turn = obj["session"], obj["turn"]
    if not isinstance(session, str) or not isinstance(turn, int) or isinstance(turn, bool):
        raise _refuse()
    for key in ("model", "source_region", "region_reason"):
        if not isinstance(obj[key], str):
            raise _refuse()
    return _Row(kind, micro, date, session, turn)


def _header_ok(parsed) -> bool:
    """True when a parsed header is HEADER: the same keys, and each value has the same JSON type.

    Equality alone is not enough: 3.0 == 3 and True == 1 in Python, so the type is checked too.
    """
    if not isinstance(parsed, dict) or parsed.keys() != HEADER.keys():
        return False
    return all(type(parsed[k]) is type(HEADER[k]) and parsed[k] == HEADER[k] for k in HEADER)


def _parse(data: bytes) -> list[_Row]:
    """The rows of a ledger file. Every line must parse; a bad file refuses the call."""
    try:
        text = data.decode("utf-8")
        if not text.endswith("\n"):
            raise _refuse()  # a partial last line, or an empty file
        lines = text[:-1].split("\n")
        if not _header_ok(json.loads(lines[0], object_pairs_hook=_no_duplicate_keys)):
            raise _refuse()
        return [_parse_row(line) for line in lines[1:]]
    except (UnicodeDecodeError, ValueError, TypeError, IndexError, RecursionError) as exc:
        raise _refuse() from exc


def _append(fd, data: bytes, current_size: int) -> None:
    """Append one row under the flock. On a failure, cut the file back to its size before.

    The seal is written only after a good append, so a cut file matches the seal again. The cut
    is best effort: a SIGKILL cannot be handled here (see `_heal_torn_tail`).
    """
    if current_size + len(data) > MAX_BYTES:
        raise _refuse()
    try:
        os.lseek(fd, 0, os.SEEK_END)
        view = memoryview(data)
        while view:
            written = os.write(fd, view)
            view = view[written:]
        os.fsync(fd)
    except OSError as exc:
        _cut_back(fd, current_size)
        raise _refuse() from exc


def _cut_back(fd, size: int) -> None:
    """Truncate the file to `size` and fsync it. Best effort: an error here is not raised."""
    with contextlib.suppress(OSError):
        os.ftruncate(fd, size)
        os.fsync(fd)


def _row_line(kind, micro, day, session, turn, model, source_region, region_reason) -> bytes:
    row = {
        "kind": kind,
        "cost_usd": _format(micro),
        "date": day,
        "session": session,
        "turn": turn,
        "model": model,
        "source_region": source_region,
        "region_reason": region_reason,
    }
    return (json.dumps(row, sort_keys=True, allow_nan=False) + "\n").encode("utf-8")


def _check_caps(rows, session, turn, micro, day, month, caps) -> None:
    """Refuse when the new worst case would pass a cap. Order: session, turn, day, month."""
    if sum(r.micro for r in rows if r.session == session) + micro > caps.session:
        raise CallRefused("cap_session")
    if sum(r.micro for r in rows if r.session == session and r.turn == turn) + micro > caps.turn:
        raise CallRefused("cap_turn")
    if sum(r.micro for r in rows if r.date == day) + micro > caps.day:
        raise CallRefused("cap_day")
    if month not in caps.month:
        raise CallRefused("cap_month")  # a month not in the table has no room
    if sum(r.micro for r in rows if r.date[:7] == month) + micro > caps.month[month]:
        raise CallRefused("cap_month")


def reserve(
    session,
    turn,
    worst_case_usd,
    now,
    model,
    source_region,
    region_reason,
    *,
    ai_home=None,
    caps=CONSOLE_CAPS,
) -> Reservation:
    """Check every cap of `caps` and book the worst case, in one short flock. Raises CallRefused.

    `caps` is the console set by default. Only the eval route passes EVAL_CAPS. Both sets count
    the same ledger rows, so an eval row uses the console month room.
    """
    _check_text(session, turn, model, source_region, region_reason)
    micro = to_micro(worst_case_usd)
    if micro < 0:
        raise _refuse()
    day = _day(now)
    home = _home(ai_home)
    with _locked(home) as fd:
        data = _heal_torn_tail(fd, home, _read_all(fd))
        rows = _parse(data)
        _check_seal(home, data, day)
        _check_caps(rows, session, turn, micro, day, day[:7], caps)
        line = _row_line("reserve", micro, day, session, turn, model, source_region, region_reason)
        _append(fd, line, len(data))
        _write_seal(home, len(rows) + 1, _line_hash(line[:-1]), day)
    return Reservation(session, turn, micro, day, model, source_region, region_reason, home)


def settle(res: Reservation, usage_usd=None) -> None:
    """Book the actual cost minus the reserve. None books the worst case (a zero change)."""
    if res.settled:
        raise RuntimeError("a reservation is settled once")
    actual = res.micro if usage_usd is None else to_micro(usage_usd)
    if actual < 0:
        raise _refuse()
    delta = actual - res.micro
    with _locked(res.home, create=False) as fd:
        data = _heal_torn_tail(fd, res.home, _read_all(fd))
        rows = _parse(data)  # a bad ledger books nothing
        _check_seal(res.home, data, res.date)
        line = _row_line(
            "settle",
            delta,
            res.date,
            res.session,
            res.turn,
            res.model,
            res.source_region,
            res.region_reason,
        )
        _append(fd, line, len(data))
        _write_seal(res.home, len(rows) + 1, _line_hash(line[:-1]), res.date)
    res.settled = True


def eval_lock_held(ai_home=None) -> bool:
    """True while an eval sweep holds the lock on `<ai_home>/ai-spend.jsonl`.

    The file is opened read-only and never created. A missing file means no lock. Any error
    other than not-found means held (fail closed). A file that is not a regular file (a FIFO, a
    device) means held too, and O_NONBLOCK keeps the open from waiting on a FIFO.
    """
    path = _home(ai_home) / EVAL_LEDGER_NAME
    try:
        # O_NONBLOCK: a FIFO must not block the open here; fstat refuses it below
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return False
    except OSError:
        return True
    try:
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                return True
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return True
        fcntl.flock(fd, fcntl.LOCK_UN)
        return False
    finally:
        os.close(fd)
