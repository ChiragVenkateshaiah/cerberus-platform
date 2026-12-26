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
HEADER exactly, so a schema 2 file is refused as a whole: a mixed file never sums. The owner
renames a refused file, as the runbook below says, and the next reserve starts a new ledger.

Runbook (owner): a bad ledger refuses every call until the owner acts. This is on purpose (fail
closed). To clear it, rename the file (for example to console-spend.bad.jsonl). The next reserve
then starts a new ledger with a header, and its caps count from zero. So check the totals of the
old file first, and keep the old file: its rows are the audit trail. Never delete it.
"""

import contextlib
import fcntl
import json
import math
import os
import re
import stat
import tempfile
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_CEILING, Decimal
from pathlib import Path

from .errors import CallRefused
from .killswitch import default_home

LEDGER_NAME = "console-spend.jsonl"
EVAL_LEDGER_NAME = "ai-spend.jsonl"  # the eval sweep's ledger: only its lock is read here
HEADER = {"ledger_header": "cerberus-ai-spend", "schema": 3}
MAX_BYTES = 1024 * 1024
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
MAX_WHOLE_DIGITS = 12  # the most whole dollars one stored amount may have: _format and _MONEY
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
        return round(value * MICRO)
    raise _refuse()


SESSION_MICRO = to_micro(SESSION_CAP)
TURN_MICRO = to_micro(TURN_CAP)
DAY_MICRO = to_micro(DAY_CAP)
MONTH_MICRO = {month: to_micro(cap) for month, cap in MONTH_CAPS.items()}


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


@contextlib.contextmanager
def _locked(home: Path, create: bool = True):
    """The ledger file open for read and write, under one exclusive flock.

    With create=False (settle) a missing ledger refuses: a settle never starts a new ledger,
    because that would book only the difference and hide the reserve.
    """
    _ensure_home(home, create)
    path = home / LEDGER_NAME
    if create:
        _ensure_file(home, path)
    elif not os.path.lexists(path):
        raise _refuse()
    try:
        fd = os.open(path, os.O_RDWR | os.O_NOFOLLOW)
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


def _parse_row(line: str) -> _Row:
    obj = json.loads(line)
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


def _parse(data: bytes) -> list[_Row]:
    """The rows of a ledger file. Every line must parse; a bad file refuses the call."""
    try:
        text = data.decode("utf-8")
        if not text.endswith("\n"):
            raise _refuse()  # a partial last line, or an empty file
        lines = text[:-1].split("\n")
        if json.loads(lines[0]) != HEADER:
            raise _refuse()
        return [_parse_row(line) for line in lines[1:]]
    except (UnicodeDecodeError, ValueError, TypeError, IndexError, RecursionError) as exc:
        raise _refuse() from exc


def _append(fd, data: bytes, current_size: int) -> None:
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
        raise _refuse() from exc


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


def _check_caps(rows, session, turn, micro, day, month) -> None:
    """Refuse when the new worst case would pass a cap. Order: session, turn, day, month."""
    if sum(r.micro for r in rows if r.session == session) + micro > SESSION_MICRO:
        raise CallRefused("cap_session")
    if sum(r.micro for r in rows if r.session == session and r.turn == turn) + micro > TURN_MICRO:
        raise CallRefused("cap_turn")
    if sum(r.micro for r in rows if r.date == day) + micro > DAY_MICRO:
        raise CallRefused("cap_day")
    if month not in MONTH_MICRO:
        raise CallRefused("cap_month")  # a month not in the table has no room
    if sum(r.micro for r in rows if r.date[:7] == month) + micro > MONTH_MICRO[month]:
        raise CallRefused("cap_month")


def reserve(
    session, turn, worst_case_usd, now, model, source_region, region_reason, *, ai_home=None
) -> Reservation:
    """Check every cap and book the worst case, in one short flock. Raises CallRefused."""
    _check_text(session, turn, model, source_region, region_reason)
    micro = to_micro(worst_case_usd)
    if micro < 0:
        raise _refuse()
    day = _day(now)
    home = _home(ai_home)
    with _locked(home) as fd:
        data = _read_all(fd)
        rows = _parse(data)
        _check_caps(rows, session, turn, micro, day, day[:7])
        line = _row_line("reserve", micro, day, session, turn, model, source_region, region_reason)
        _append(fd, line, len(data))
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
        data = _read_all(fd)
        _parse(data)  # a bad ledger books nothing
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
    res.settled = True


def eval_lock_held(ai_home=None) -> bool:
    """True while an eval sweep holds the lock on `<ai_home>/ai-spend.jsonl`.

    The file is opened read-only and never created. A missing file means no lock. Any error
    other than not-found means held (fail closed).
    """
    path = _home(ai_home) / EVAL_LEDGER_NAME
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except FileNotFoundError:
        return False
    except OSError:
        return True
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return True
        fcntl.flock(fd, fcntl.LOCK_UN)
        return False
    finally:
        os.close(fd)
