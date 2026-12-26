"""Prepare the owner's dated money OK (ADR 0039 D8 gate 3; the December exception).

The script checks the window and the budget, then prints the three things a money OK needs:

- (a) the line for `docs/adr-status.md`,
- (b) the exact one-line edit of `MONEY_OK_WINDOWS` in `model_catalog.py`,
- (c) the environment variable the eval needs.

It edits no code. `--write-adr-status` edits `docs/adr-status.md` only. The owner or the next
lane makes the `MONEY_OK_WINDOWS` edit after the F-GATE change is merged.

Example (placeholders; use your own dates and amounts):

  python3 tools/ops/money_ok.py --start <YYYY-MM-DD> --end <YYYY-MM-DD> \\
    --budget-usd <AMOUNT> --note "<one line of text>" --check

Exit codes: 0 when the OK passes, 2 when refused.
"""

import argparse
import ast
import re
import sys
from datetime import date, timedelta
from decimal import Decimal

from cerberus_core.ledger import EVAL_MONTH_CAPS
from ops_common import (
    DAY,
    DECEMBER_END,
    EXIT_REFUSED,
    ROOT,
    Refused,
    check_money,
    check_note,
    refuse,
)

CATALOG_PY = ROOT / "console" / "cerberus_investigator" / "model_catalog.py"
ADR_STATUS = ROOT / "docs" / "adr-status.md"
SECTION = "### December exception"
WINDOWS_LINE = re.compile(r"^MONEY_OK_WINDOWS: tuple = (.*)$", re.M)


def day(value: str, what: str) -> date:
    if not DAY.fullmatch(value):
        refuse(f"{what} must be a real date in YYYY-MM-DD")
    try:
        return date.fromisoformat(value)
    except ValueError:
        refuse(f"{what} must be a real date in YYYY-MM-DD")


def months_touched(first: date, last: date) -> list:
    """Every YYYY-MM from the first day to the last day, inclusive."""
    out, cursor = [], first.replace(day=1)
    while cursor <= last:
        out.append(cursor.strftime("%Y-%m"))
        cursor = (cursor + timedelta(days=32)).replace(day=1)
    return out


def table_total(first: date, last: date) -> Decimal:
    """The cap table total for the months touched (ADR 0048: December $2.00; other months $0)."""
    caps = (Decimal(str(EVAL_MONTH_CAPS.get(m, 0))) for m in months_touched(first, last))
    return sum(caps, Decimal(0))


def current_windows(catalog_text: str) -> list:
    """The windows of the one `MONEY_OK_WINDOWS` line. The line must exist once, and parse."""
    found = WINDOWS_LINE.findall(catalog_text)
    if len(found) != 1:
        refuse("model_catalog.py must hold exactly one MONEY_OK_WINDOWS line")
    try:
        value = ast.literal_eval(found[0])
    except (ValueError, SyntaxError):
        refuse("the MONEY_OK_WINDOWS value is not a plain tuple (edit it by hand)")
    if not isinstance(value, tuple):
        refuse("the MONEY_OK_WINDOWS value is not a tuple")
    windows = []
    for window in value:
        if not (isinstance(window, tuple) and len(window) == 2):
            refuse("a MONEY_OK_WINDOWS entry is not a (first, last) pair")
        windows.append((window[0], window[1]))
    return windows


def window_edit(windows: list, new: tuple) -> tuple[str, str]:
    """The old and the new `MONEY_OK_WINDOWS` line. Same tuple layout as the tests use."""
    old = (
        "MONEY_OK_WINDOWS: tuple = ("
        + ", ".join(f'("{a}", "{b}")' for a, b in windows)
        + ("," if len(windows) == 1 else "")
        + ")"
    )
    merged = windows + [new]
    inner = ", ".join(f'("{a}", "{b}")' for a, b in merged)
    comma = "," if len(merged) == 1 else ""
    return old, f"MONEY_OK_WINDOWS: tuple = ({inner}{comma})"


def adr_line(start: str, end: str, budget: Decimal, note: str, reason: str | None) -> str:
    tail = f" Reason: {reason}." if reason else ""
    return f"- Money OK, {start} to {end}, budget ${budget:.2f}: {note}.{tail}"


def insert_adr_line(text: str, line: str) -> str:
    """Put the line in the December exception section, after the last money OK or the quote."""
    lines = text.split("\n")
    heads = [i for i, ln in enumerate(lines) if ln.startswith(SECTION)]
    if len(heads) != 1:
        refuse(f"docs/adr-status.md must hold one '{SECTION}' heading")
    head = heads[0]
    end = next((i for i in range(head + 1, len(lines)) if lines[i].startswith("### ")), len(lines))
    region = range(head + 1, end)
    if line in lines:
        refuse("this money OK line is already in docs/adr-status.md")
    money = [i for i in region if lines[i].startswith("- Money OK,")]
    quote = [i for i in region if lines[i].startswith(">")]
    if money:
        after = money[-1]
    elif quote:
        after = quote[-1]
    else:
        refuse(f"no quote or money OK line under '{SECTION}' to place the line after")
    lines[after + 1 : after + 1] = ["", line]
    return "\n".join(lines)


def plan(args, catalog_text: str, adr_text: str):
    first = day(args.start, "--start")
    last = day(args.end, "--end")
    if first > last:
        refuse("--start is after --end")
    if last > date.fromisoformat(DECEMBER_END) and not args.beyond_december:
        refuse(f"--end is after {DECEMBER_END}; pass --beyond-december and --reason")
    reason = None
    if args.beyond_december:
        if not args.reason:
            refuse("--beyond-december needs --reason")
        reason = check_note(args.reason)
    budget = check_money(args.budget_usd)
    total = table_total(first, last)
    if budget > total:
        refuse(f"the budget is above the cap table total for those months (${total:.2f})")
    note = check_note(args.note)
    windows = current_windows(catalog_text)
    window = (args.start, args.end)
    if window in windows:
        refuse("this window is already in MONEY_OK_WINDOWS")
    line = adr_line(args.start, args.end, budget, note, reason)
    old_edit, new_edit = window_edit(windows, window)
    new_adr = insert_adr_line(adr_text, line)
    return line, old_edit, new_edit, new_adr


def main(argv=None, catalog_py=CATALOG_PY, adr_status=ADR_STATUS) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--start", required=True)
    parser.add_argument("--end", required=True)
    parser.add_argument("--budget-usd", required=True)
    parser.add_argument("--note", required=True)
    parser.add_argument("--beyond-december", action="store_true")
    parser.add_argument("--reason", default=None)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="print the three edits (default)")
    mode.add_argument("--write-adr-status", action="store_true", help="add the line to adr-status")
    args = parser.parse_args(argv)
    try:
        line, old_edit, new_edit, new_adr = plan(
            args, catalog_py.read_text(encoding="utf-8"), adr_status.read_text(encoding="utf-8")
        )
        if args.write_adr_status:
            tmp = adr_status.with_name(adr_status.name + ".tmp")
            tmp.write_text(new_adr, encoding="utf-8")
            tmp.replace(adr_status)
    except Refused as exc:
        print(f"money_ok: refused: {exc}", file=sys.stderr)
        return EXIT_REFUSED
    print("(a) Add this line under 'December exception' in docs/adr-status.md:")
    print(line)
    print("(b) Edit this one line in console/cerberus_investigator/model_catalog.py:")
    print(f"    old: {old_edit}")
    print(f"    new: {new_edit}")
    print(
        "(c) The eval needs this variable. Its value is the UTC day of the run (inside the window):"
    )
    print('    CERBERUS_MONEY_OK="$(date -u +%F)"')
    print("(d) One eval needs one UTC day. A run must start by 2026-12-30 inside the December")
    print("    exception. The exception ends 2026-12-31. A run that starts later needs a new OK.")
    if args.write_adr_status:
        print("wrote docs/adr-status.md: one line added. No code was changed.")
    else:
        print("--check: no file changed. Add --write-adr-status to add the line (a).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
