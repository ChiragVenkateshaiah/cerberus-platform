"""Cerberus 10.4/10.5 -- SLO 1 from the run records (ADR 0021 amendment, 2026-11-28).

Offline: standard library only, no AWS, no network. Reads the top-level `status`
and `start` of every observability/scale/runs/*.json and prints

  * the trailing-20 share: the SLO 1 value (docs/slo.md), objective 95%;
  * the 90-day share: runs that started in the 90 days before the NEWEST
    record's start (not before today, so the output never changes by itself).

Terminal states only: SUCCEEDED is a pass; FAILED, TIMED_OUT and ABORTED are
failures. A RUNNING record is skipped with a note. It FAILS CLOSED (exit 1)
on an unknown status, a missing or unparsable `start`, or unreadable JSON: a
record is never counted silently.

    python3 observability/scale/slo_report.py [--runs DIR] [--json]
"""

import argparse
import json
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent

PASS = "SUCCEEDED"
FAIL = ("FAILED", "TIMED_OUT", "ABORTED")
NON_TERMINAL = ("RUNNING",)

OBJECTIVE_PERCENT = 95
OBJECTIVE = OBJECTIVE_PERCENT / 100
TRAILING = 20
WINDOW_DAYS = 90


class RecordError(Exception):
    """A record that cannot be counted. The report must stop."""


def parse_start(value, name):
    if not isinstance(value, str) or not value:
        raise RecordError(f"{name}: missing or non-text 'start'")
    try:
        start = datetime.fromisoformat(value)
    except ValueError:
        raise RecordError(f"{name}: unparsable 'start' {value!r}") from None
    if start.tzinfo is None:
        raise RecordError(f"{name}: 'start' {value!r} has no UTC offset")
    return start.astimezone(UTC)


def load_runs(directory):
    """(runs, skipped). Each run is (start, file name, id, passed), sorted."""
    files = sorted(Path(directory).glob("*.json"))
    if not files:
        raise RecordError(f"{directory}: no run records (*.json)")
    runs, skipped = [], []
    for path in files:
        try:
            record = json.loads(path.read_text())
        except (OSError, ValueError) as exc:
            raise RecordError(f"{path.name}: unreadable JSON ({exc})") from None
        if not isinstance(record, dict):
            raise RecordError(f"{path.name}: top level is not an object")
        status = record.get("status")
        if status in NON_TERMINAL:
            skipped.append((path.name, status))
            continue
        if status != PASS and status not in FAIL:
            raise RecordError(f"{path.name}: unknown status {status!r}")
        start = parse_start(record.get("start"), path.name)
        run_id = record.get("execution") or path.stem
        runs.append((start, path.name, str(run_id), status == PASS))
    runs.sort(key=lambda r: (r[0], r[1]))
    return runs, skipped


def share(runs):
    passed = sum(1 for r in runs if r[3])
    total = len(runs)
    return {
        "passed": passed,
        "total": total,
        "share": round(passed / total, 4) if total else None,
        "failed_runs": sorted(r[2] for r in runs if not r[3]),
    }


def report(runs, skipped):
    trailing = share(runs[-TRAILING:])
    trailing["objective"] = OBJECTIVE
    # Exact integer test of passed/total >= 95%; the printed share is rounded.
    trailing["met"] = (
        bool(trailing["total"])
        and trailing["passed"] * 100 >= OBJECTIVE_PERCENT * trailing["total"]
    )
    window_end = runs[-1][0] if runs else None
    if window_end is None:
        window = share([])
    else:
        window = share([r for r in runs if r[0] >= window_end - timedelta(days=WINDOW_DAYS)])
    window["window_days"] = WINDOW_DAYS
    window["window_end"] = window_end.isoformat() if window_end else None
    return {
        "trailing_20": trailing,
        "window_90d": window,
        "records_counted": len(runs),
        "records_skipped": [{"file": n, "status": s} for n, s in skipped],
    }


def pct(part):
    return "n/a" if part["share"] is None else f"{part['share'] * 100:.1f}%"


def render(result):
    t, w = result["trailing_20"], result["window_90d"]
    lines = []
    for item in result["records_skipped"]:
        lines.append(f"note: skipped {item['file']} (status {item['status']}, not terminal)")
    verdict = "met" if t["met"] else "NOT met"
    lines.append(
        f"SLO 1, trailing {TRAILING} runs: {t['passed']}/{t['total']} = {pct(t)} "
        f"(objective {OBJECTIVE * 100:.0f}%: {verdict})"
    )
    lines.append(f"  failed runs: {', '.join(t['failed_runs']) or 'none'}")
    lines.append(
        f"{WINDOW_DAYS}-day share: {w['passed']}/{w['total']} = {pct(w)} "
        f"(runs starting in the {WINDOW_DAYS} days before the newest record, {w['window_end']}; "
        "not before today, so the output is deterministic)"
    )
    lines.append(f"  failed runs: {', '.join(w['failed_runs']) or 'none'}")
    return "\n".join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--runs", default=str(HERE / "runs"), help="directory of run records")
    parser.add_argument("--json", action="store_true", help="print a machine-readable object")
    args = parser.parse_args(argv)
    try:
        runs, skipped = load_runs(args.runs)
    except RecordError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    result = report(runs, skipped)
    print(json.dumps(result, indent=2, sort_keys=True) if args.json else render(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
