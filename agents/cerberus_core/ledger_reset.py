"""The owner's reset of a deleted or renamed spend ledger (ADR 0039 D6). Stdlib only. Owner-run.

`python -m cerberus_core.ledger_reset --from <old file> --month YYYY-MM --reason <code>`
Optional: `--carry-usd <USD>`. The server never imports this module (a test checks it).

The reset writes a new ledger: the header and ONE reserve row that carries the month total. It
also writes the seal to match. It refuses when the ledger exists, and when there is no seal (a
first start needs no reset). The old file is read only. It is the audit trail: keep it.

The month total comes from the old file (schema 2 or 3, read tolerantly: only `cost_usd` and
`date` per row). When the old file cannot be read, `--carry-usd` is required. Both given: the
larger of the two counts, so a reset never lowers the carry. A duplicate key in the old file is
unreadable.

`--month` must be the current UTC month unless `--allow-other-month` is given. The carry row is
dated `<month>-01`. A reset in the middle of a month does NOT carry today's day total or the
session totals, and the day cap sees the carry only on the 1st.
"""

import argparse
import contextlib
import json
import os
import re
import stat
import sys
import tempfile
from datetime import UTC, datetime
from decimal import ROUND_CEILING, Decimal, InvalidOperation, localcontext

from . import ledger
from .errors import CallRefused
from .killswitch import default_home

MONTH = re.compile(r"[0-9]{4}-(?:0[1-9]|1[0-2])")
REASON = re.compile(r"[a-z0-9_-]{1,64}")
AMOUNT = re.compile(r"-?[0-9]{1,40}(?:\.[0-9]{1,40})?")  # a stored amount: a settle may be negative
PLAIN_AMOUNT = re.compile(r"[0-9]{1,40}(?:\.[0-9]{1,40})?")  # a typed amount: never negative
CARRY_SESSION = "reset-carry"
CARRY_MODEL = "reset"
CARRY_SOURCE = "none"
OLD_SCHEMAS = (2, 3)
OLD_HEADER_NAME = "cerberus-ai-spend"


class ResetError(Exception):
    """The reset is refused. The message is fixed text: no path and no amount from the old file."""


def _micro(text: str) -> int:
    """A typed USD amount as integer micro-dollars, rounded up.

    Refuses NaN, infinity, a sign and a non-number: the owner's --carry-usd is 0 or more.
    """
    if not isinstance(text, str) or PLAIN_AMOUNT.fullmatch(text) is None:
        raise ResetError("the amount is not a number")
    try:
        value = Decimal(text)
    except (InvalidOperation, ValueError) as exc:
        raise ResetError("the amount is not a number") from exc
    if not value.is_finite() or value >= 10**12:
        raise ResetError("the amount is not a number")
    return _round_up_micro(value)


def _round_up_micro(value: Decimal) -> int:
    """A USD decimal as integer micro-dollars, rounded up at 100 digits (not the default 28)."""
    with localcontext() as ctx:
        ctx.prec = 100
        return int((value * ledger.MICRO).to_integral_value(rounding=ROUND_CEILING))


def _read_old(path: str, month: str):
    """The month total of an old ledger file, or None when the file cannot be read (read only)."""
    try:
        # O_NONBLOCK: a FIFO must not block the open here; the S_ISREG check below refuses it
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_size > ledger.MAX_BYTES:
            return None
        data = os.read(fd, ledger.MAX_BYTES + 1)
    except OSError:
        return None
    finally:
        os.close(fd)
    if len(data) > ledger.MAX_BYTES:
        return None
    try:
        text = data.decode("utf-8")
        if not text.endswith("\n"):
            return None
        lines = text[:-1].split("\n")
        header = _loads(lines[0])
        if not isinstance(header, dict) or set(header) != {"ledger_header", "schema"}:
            return None
        if header["ledger_header"] != OLD_HEADER_NAME or type(header["schema"]) is not int:
            return None
        if header["schema"] not in OLD_SCHEMAS:
            return None
        total = 0
        for line in lines[1:]:
            row = _loads(line)
            if not isinstance(row, dict):
                return None
            date, cost = row.get("date"), row.get("cost_usd")
            if not (isinstance(date, str) and ledger._DATE.fullmatch(date)):
                return None
            if not isinstance(cost, str) or AMOUNT.fullmatch(cost) is None:
                return None
            if date[:7] == month:
                value = Decimal(cost)
                if not value.is_finite():
                    return None
                total += _round_up_micro(value)
    except (
        UnicodeDecodeError,
        ValueError,
        TypeError,
        KeyError,
        RecursionError,
        ArithmeticError,
        CallRefused,
    ):
        return None
    return total


def _loads(line: str):
    """One JSON line with the seal parser's rules: a duplicate key or NaN refuses (no last-wins)."""
    return json.loads(
        line,
        object_pairs_hook=ledger._no_duplicate_keys,
        parse_constant=ledger._no_constants,
    )


def _write_new_ledger(home, row: bytes, today: str) -> None:
    """The new ledger by an exclusive link first, then the seal that matches it.

    The seal is staged in a temp file before the link, and it replaces the old seal only after the
    link has succeeded. So a ledger that appeared in the race is never left with a seal that was
    overwritten, and the reset refuses. A crash after the link and before the replace leaves a
    ledger with a stale seal: calls refuse with ledger_error until the owner removes the stale
    seal (the runbook). No call runs and no money is lost.
    """
    seal_tail = ledger._line_hash(row[:-1])
    staged = ledger._stage_seal(home, 1, seal_tail, today)
    try:
        _link_new_ledger(home, row)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(staged)
        raise
    try:
        ledger._publish_seal(home, staged)
    except CallRefused as exc:
        raise ResetError("the new ledger is written but its seal is not: see the runbook") from exc


def _link_new_ledger(home, row: bytes) -> None:
    """The header and the carry row in a temp file, then an exclusive link to the ledger name."""
    header = (json.dumps(ledger.HEADER, sort_keys=True) + "\n").encode("utf-8")
    path = home / ledger.LEDGER_NAME
    try:
        fd, tmp = tempfile.mkstemp(dir=home, prefix=".console-spend-", suffix=".tmp")
    except OSError as exc:
        raise ResetError("the new ledger could not be written") from exc
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(header + row)
            handle.flush()
            os.fsync(handle.fileno())
        os.link(tmp, path)  # fails when a ledger exists: a reset never overwrites
    except FileExistsError as exc:
        raise ResetError("the ledger exists: nothing to reset") from exc
    except OSError as exc:
        raise ResetError("the new ledger could not be written") from exc
    finally:
        with contextlib.suppress(OSError):
            os.unlink(tmp)


def run(argv, *, today=None) -> int:
    """Run the reset. Returns the exit code: 0 done, 1 refused. Prints a fixed summary."""
    parser = argparse.ArgumentParser(prog="ledger_reset", description=__doc__.split("\n")[0])
    parser.add_argument("--from", dest="source", default=None, help="the old ledger file")
    parser.add_argument("--month", required=True, help="the month to carry, YYYY-MM")
    parser.add_argument("--reason", required=True, help="a short code, [a-z0-9_-], 64 at most")
    parser.add_argument("--carry-usd", dest="carry", default=None, help="the carry in USD")
    parser.add_argument(
        "--allow-other-month",
        action="store_true",
        help="allow a --month that is not the current UTC month",
    )
    try:
        args = parser.parse_args(argv)
        return _reset(args, today)
    except ResetError as exc:
        print(f"ledger reset refused: {exc}", file=sys.stderr)
        return 1
    except CallRefused:
        print(
            "ledger reset refused: the seal or the folder is not safe, or an amount is too big",
            file=sys.stderr,
        )
        return 1


def _reset(args, today) -> int:
    if MONTH.fullmatch(args.month) is None:
        raise ResetError("the month is not YYYY-MM")
    if REASON.fullmatch(args.reason) is None:
        raise ResetError("the reason is not a short code")
    carry_micro = None if args.carry is None else _micro(args.carry)
    day = today or datetime.now(UTC).strftime("%Y-%m-%d")
    if args.month != day[:7] and not args.allow_other_month:
        raise ResetError("the month is not the current month: give --allow-other-month")
    home = default_home()
    ledger._ensure_home(home, create=False)
    if ledger._read_seal(home) is None:
        raise ResetError("there is no seal: a first start needs no reset")
    if os.path.lexists(home / ledger.LEDGER_NAME):
        raise ResetError("the ledger exists: nothing to reset")
    old_total = None if args.source is None else _read_old(args.source, args.month)
    if old_total is None and carry_micro is None:
        raise ResetError("the old file cannot be read: give --carry-usd")
    if old_total is not None and carry_micro is not None:
        carry_micro = max(old_total, carry_micro)
    elif old_total is not None:
        carry_micro = old_total
    if carry_micro < 0:
        raise ResetError("the carry is negative")
    row = ledger._row_line(
        "reserve",
        carry_micro,
        f"{args.month}-01",
        CARRY_SESSION,
        0,
        CARRY_MODEL,
        CARRY_SOURCE,
        f"reset:{args.reason}",
    )
    _write_new_ledger(home, row, day)
    print(f"ledger reset: month {args.month}, carry {ledger._format(carry_micro)} USD")
    return 0


if __name__ == "__main__":
    sys.exit(run(sys.argv[1:]))
