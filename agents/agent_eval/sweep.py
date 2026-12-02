"""`python -m agent_eval.sweep`: the offline threshold sweep (plan 14.3b-1).

For each threshold constant in `baselines.py` it overrides the value in memory, replays
the cases through the review core and the scorer, and records the three incident counts
and the false findings. One constant moves at a time; the others keep their committed
value. `baselines.py` is never written, and every constant is restored afterwards, also
after an error. Drift against the committed defaults only warns (exit code stays 0).

Offline: stdlib only, no model, no AWS. The report is sorted and has no clock and no
absolute path, so a second run gives the same bytes.

    PYTHONPATH=agents:console python -m agent_eval.sweep           # print the Markdown
    PYTHONPATH=agents:console python -m agent_eval.sweep --json    # print the JSON
    PYTHONPATH=agents:console python -m agent_eval.sweep --write   # write docs/eval/sweep-report.*

Exit code 0 on a report, 2 when a case file or the grid is bad (fail closed).
"""

import argparse
import json
import math
import sys
from pathlib import Path

from cerberus_agents import baselines

from . import score
from .answerers import echo_answerer
from .cases import CaseError, load_cases

# Constant name -> the values to try (plan 14.3 PR 3). Seconds for the queue limit.
GRID = {
    "STEP_SLOW_FACTOR": (1.25, 1.5, 2.0, 3.0),
    "COST_OUTLIER_FACTOR": (1.5, 2.0, 3.0),
    "ATHENA_QUEUE_LIMIT_SECONDS": (30.0, 60.0, 120.0, 200.0),
}
OUT_DIR = Path(__file__).resolve().parents[2] / "docs" / "eval"
SPLIT = ("detected", "symptom_only", "correct_negative", "false_findings")


class SweepError(ValueError):
    """The sweep input is bad (unknown constant, bad value, no cases). Raised, never scored."""


def _check_grid(grid):
    if not isinstance(grid, dict) or not grid:
        raise SweepError("the grid must be a non-empty object")
    for name, values in grid.items():
        current = getattr(baselines, name, None) if isinstance(name, str) else None
        if isinstance(current, bool) or not isinstance(current, int | float):
            raise SweepError(f"unknown or non-numeric constant: {name!r}")
        if not isinstance(values, tuple | list) or not values:
            raise SweepError(f"{name}: the values must be a non-empty list")
        for value in values:
            ok = isinstance(value, int | float) and not isinstance(value, bool)
            if not ok or not math.isfinite(value) or value <= 0:
                raise SweepError(f"{name}: a value is not a positive finite number: {value!r}")


def _measure(cases, runs_dir):
    report = score.run(echo_answerer, cases, runs_dir, repeats=1)
    inc = report["incidents"]
    return {
        "detected": inc["detected"],
        "symptom_only": inc["symptom_only"],
        "correct_negative": inc["correct_negative"],
        "false_findings": report["clean"]["false_findings"],
        "failed_cases": sorted(r["case_id"] for r in report["cases"] if r["status"] == "fail"),
    }


def sweep(cases=None, grid=None, runs_dir=None):
    """The sweep result (plain, json-ready data). Raises SweepError, ScoreError or CaseError."""
    grid = GRID if grid is None else grid
    _check_grid(grid)
    cases = load_cases(runs_dir=runs_dir) if cases is None else cases
    if not cases:
        raise SweepError("no cases to sweep")
    defaults = {name: getattr(baselines, name) for name in sorted(grid)}
    settings = []
    try:
        for name in sorted(grid):
            for value in sorted(grid[name]):
                setattr(baselines, name, value)
                row = {"constant": name, "value": value, "is_default": value == defaults[name]}
                try:
                    row.update(_measure(cases, runs_dir))
                finally:
                    setattr(baselines, name, defaults[name])  # one constant moves at a time
                settings.append(row)
    finally:
        for name, value in defaults.items():
            setattr(baselines, name, value)
    base = _measure(cases, runs_dir)
    drift = []
    for row in settings:
        row["same_as_defaults"] = all(row[k] == base[k] for k in (*SPLIT, "failed_cases"))
        if not row["same_as_defaults"]:
            drift.append(f"{row['constant']}={row['value']} differs from the committed defaults")
    for name, value in defaults.items():
        if value not in grid[name]:
            drift.append(f"{name}={value} (committed) is not in the grid")
    return {
        "cases": len(cases),
        "defaults": defaults,
        "defaults_result": base,
        "settings": settings,
        "drift": drift,
    }


def dumps(result):
    return json.dumps(result, sort_keys=True, indent=2, ensure_ascii=True, allow_nan=False) + "\n"


def markdown(result):
    base = result["defaults_result"]
    lines = [
        "# Threshold sweep",
        "",
        f"Offline replay of {result['cases']} cases with the echo answerer. One constant moves at",
        "a time; the others keep the committed value. `baselines.py` is never changed.",
        "",
        "Committed defaults: "
        + ", ".join(f"{k} = {v}" for k, v in sorted(result["defaults"].items()))
        + ".",
        "",
        f"Result at the defaults: detected {base['detected']}, symptom only "
        f"{base['symptom_only']}, correct negative {base['correct_negative']}, "
        f"false findings {base['false_findings']}, failed cases "
        f"{', '.join(base['failed_cases']) or 'none'}.",
        "",
        "| Constant | Value | Default | Detected | Symptom only | Correct negative "
        "| False findings | Failed cases | Same split as defaults |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in result["settings"]:
        lines.append(
            f"| {r['constant']} | {r['value']} | {'yes' if r['is_default'] else 'no'} "
            f"| {r['detected']} | {r['symptom_only']} | {r['correct_negative']} "
            f"| {r['false_findings']} | {', '.join(r['failed_cases']) or 'none'} "
            f"| {'yes' if r['same_as_defaults'] else 'NO'} |"
        )
    lines += ["", "## Drift against the committed defaults (warning only)", ""]
    lines += [f"- {d}" for d in result["drift"]] or ["- none"]
    lines += [
        "",
        "Failed cases are the synthetic edge cases, plus any real case a looser threshold flags",
        "(see false findings).",
        "",
        f"n = {result['cases']} cases, with 1 real queue point (230.5 s), "
        "so no value is tuned here.",
        "",
        "COST_OUTLIER_FACTOR: the replay cases do not exercise it (the same split at 1.5, 2 and",
        "3), so it is not evidence of robustness.",
        "",
        "Circularity: the labels come from the incidents the thresholds were tuned on. A",
        "setting that matches the defaults here shows only that the defaults still fit those",
        "incidents. It is not evidence that another value is worse on future runs.",
        "",
    ]
    return "\n".join(lines)


def write(result, out_dir=None):
    out_dir = OUT_DIR if out_dir is None else Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "sweep-report.md").write_text(markdown(result), encoding="utf-8")
    (out_dir / "sweep-report.json").write_text(dumps(result), encoding="utf-8")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python -m agent_eval.sweep", description=__doc__)
    parser.add_argument("--json", action="store_true", help="print the report as JSON")
    parser.add_argument("--write", action="store_true", help="write docs/eval/sweep-report.*")
    args = parser.parse_args(argv)
    try:
        result = sweep()
    except (SweepError, score.ScoreError, CaseError) as exc:
        print(f"sweep error: {exc}", file=sys.stderr)
        return 2
    for line in result["drift"]:
        print(f"warning: drift: {line}", file=sys.stderr)
    if args.write:
        write(result)
    else:
        sys.stdout.write(dumps(result) if args.json else markdown(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
