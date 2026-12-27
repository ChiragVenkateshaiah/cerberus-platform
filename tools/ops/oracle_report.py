"""Run the Rust oracle fuzz for a time budget and print a small JSON evidence report.

ADR 0049 D8: stage 1 is done at 1,000,000 cases with zero open differences. This tool runs the
fuzz entry points of agents/tests/test_diff_core_rs.py (echo, masking, money and rows, hostile)
for the given seeds and a total time budget, and prints one JSON report: cases per op, the seeds,
the number of differences, the versions and the git commit. It writes a file only with --write,
and only to observability/runs/rust-oracle-<date>.json.

A "case" is one request that the Rust binary answered and the Python model checked. The masking
fuzz sends each text through three ops, so it counts three cases per text.

Needs cargo (the pinned toolchain), pytest (the harness imports it) and Python 3.12 for the Unicode
tables. No network, no AWS. Exit: 0 no differences, 1 a difference or a Python raise, 2 usage or a
build failure.

Usage:
    PYTHONPATH=agents:console python3 tools/ops/oracle_report.py --seeds 101,202 --budget 120
    PYTHONPATH=agents:console python3 tools/ops/oracle_report.py --budget 600 --write
"""

from __future__ import annotations

import argparse
import datetime
import json
import platform
import subprocess
import sys
import tempfile
import time
import unicodedata
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
RUNS = Path("observability") / "runs"
CRATE = ROOT / "rust" / "cerberus-core"
STAGE1_TARGET = 1_000_000
DEFAULT_SEEDS = (101, 202, 303, 404)
PHASES = ("echo", "mask", "money", "hostile")
# The share of the budget for each phase. Hostile cases are slow to check and few; they test
# robustness, not volume.
PHASE_WEIGHTS = {"echo": 0.2, "mask": 0.3, "money": 0.35, "hostile": 0.15}


def parse_seeds(text: str) -> list[int]:
    seeds = [int(part) for part in text.split(",") if part.strip()]
    if not seeds:
        raise ValueError("no seeds")
    return seeds


def slice_seconds(budget: float, seeds: list[int], phase: str) -> float:
    """The time of one (seed, phase) run: the budget shared by weight, then evenly by seed."""
    return budget * PHASE_WEIGHTS[phase] / len(seeds)


def _run(args: list[str], cwd: Path) -> str:
    try:
        done = subprocess.run(
            args, cwd=cwd, capture_output=True, text=True, check=False, timeout=60
        )
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    return done.stdout.strip() if done.returncode == 0 else "unknown"


def versions(binary: Path | None) -> dict[str, str]:
    commit = _run(["git", "rev-parse", "HEAD"], ROOT)
    dirty = _run(["git", "status", "--porcelain", "--untracked-files=no"], ROOT)
    return {
        "git_commit": commit,
        "git_tree": "dirty" if dirty not in ("", "unknown") else "clean",
        "python": platform.python_version(),
        "unicode": unicodedata.unidata_version,
        "rustc": _run(["rustc", "--version"], CRATE),
        "cargo": _run(["cargo", "--version"], CRATE),
        "crate": _run([str(binary), "--version"], ROOT) if binary else "unknown",
    }


def _load_harness() -> Any:
    for sub in ("agents/tests", "agents", "console"):
        path = str(ROOT / sub)
        if path not in sys.path:
            sys.path.insert(0, path)
    import test_diff_core_rs  # noqa: PLC0415 - the harness needs pytest and the paths above

    return test_diff_core_rs


def build_report(
    seeds: list[int], budget: float, binary: Path | None = None, home: Path | None = None
) -> dict[str, Any]:
    """Run every phase for every seed. The report is a plain dict (JSON-ready)."""
    harness = _load_harness()
    if binary is None:
        binary = harness.build_binary()
    own_home = None
    if home is None:
        own_home = tempfile.TemporaryDirectory(prefix="oracle_home_")
        home = Path(own_home.name)
    total = harness.FuzzResult()
    started = time.monotonic()
    for seed in seeds:
        for phase in PHASES:
            total.merge(
                harness.FUZZ_RUNNERS[phase](binary, home, seed, slice_seconds(budget, seeds, phase))
            )
    elapsed = time.monotonic() - started
    if own_home is not None:
        own_home.cleanup()
    return {
        "report": "rust-oracle",
        "date": datetime.datetime.now(datetime.UTC).date().isoformat(),
        "adr": "docs/adr/0049-rust-differential-oracle-for-the-money-core.md",
        "seeds": seeds,
        "budget_seconds": budget,
        "elapsed_seconds": round(elapsed, 1),
        "cases_total": total.total,
        "cases_by_op": dict(sorted(total.cases.items())),
        "hostile_cases_by_kind": dict(sorted(total.kinds.items())),
        "differences": len(total.diffs),
        "difference_samples": total.diffs[:5],
        "python_raises": dict(sorted(total.raises.items())),
        "peak_rss_kb": total.peak_rss_kb,
        "stage1_target_cases": STAGE1_TARGET,
        "stage1_target_met": total.total >= STAGE1_TARGET and not total.diffs,
        **versions(binary),
    }


def report_path(report: dict[str, Any]) -> Path:
    return ROOT / RUNS / f"rust-oracle-{report['date']}.json"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--seeds", default=",".join(str(s) for s in DEFAULT_SEEDS))
    ap.add_argument("--budget", type=float, default=120.0, help="total seconds for all runs")
    ap.add_argument(
        "--write", action="store_true", help=f"also write {RUNS}/rust-oracle-<date>.json"
    )
    args = ap.parse_args(argv)
    try:
        seeds = parse_seeds(args.seeds)
    except ValueError as exc:
        print(f"oracle_report: bad --seeds: {exc}", file=sys.stderr)
        return 2
    if args.budget <= 0:
        print("oracle_report: --budget must be positive", file=sys.stderr)
        return 2
    try:
        report = build_report(seeds, args.budget)
    except RuntimeError as exc:
        print(f"oracle_report: {exc}", file=sys.stderr)
        return 2
    text = json.dumps(report, indent=2, sort_keys=True) + "\n"
    print(text, end="")
    if args.write:
        path = report_path(report)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        print(f"oracle_report: wrote {path.relative_to(ROOT)}", file=sys.stderr)
    return 1 if report["differences"] or report["python_raises"] else 0


if __name__ == "__main__":
    sys.exit(main())
