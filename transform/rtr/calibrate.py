"""Cerberus 18.4 pass B -- the calibration tool for the E1 rtr generator.

Generates the dev set and three throwaway sealed-shaped sets (cal-1..cal-3) at full
volume, runs the baselines (B0, B1) on the bronze of each, scores them against the
truth of that run, and writes docs/engagements/e1-rtr/calibration.json. The throwaway
salts below are literals made for this tool; they are not the owner's salt. The JSON
holds scores and two file hashes only, no truth detail.

Slow (about 6 minutes a 2M set, 25 to 30 minutes for the whole run), local, no AWS. A
run's bronze goes to a work dir on disk and is deleted after it is scored. The scorer
reads the truth from a path.

    python3 transform/rtr/calibrate.py [--work DIR] [--out FILE] [--payments N]
"""

import argparse
import hashlib
import json
import shutil
import sys
import time
from pathlib import Path

import baselines as b
import generate_rtr as g

HERE = Path(__file__).resolve().parent
DEFAULT_OUT = HERE.parents[1] / "docs" / "engagements" / "e1-rtr" / "calibration.json"
DEFAULT_WORK = Path.home() / ".cache" / "cerberus-rtr-cal"
TOLERANCE_MIN = 5  # an answer is correct when the issuer matches and the start is this close
# Throwaway calibration salts (literals; never the owner's salt).
RUNS = (
    ("dev", "dev", None),
    ("cal-1", "sealed", "calibration-throwaway-salt-1"),
    ("cal-2", "sealed", "calibration-throwaway-salt-2"),
    ("cal-3", "sealed", "calibration-throwaway-salt-3"),
)


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def minute_of(text: str) -> int:
    return (g.parse_ms(text) - g.window_start_ms()) // b.MINUTE


REASONS = ("no_finding", "wrong_issuer", "start_off")
HIGH = ("high", "G3")
DAY_MINUTES = (7 * 60, 19 * 60)  # an incident starting 07:00-19:00 is a day start
# Pass 5 splits (the plan note, Reporting): issuer-share tercile by DEBTOR_WEIGHTS (3 largest,
# 2 middle, 3 smallest) and a Saturday or Sunday start against a weekday start.
TERCILES = {
    "large": ("p01", "p02", "p03"),
    "middle": ("p04", "p05"),
    "small": ("p06", "p07", "p08"),
}


def miss_reason(answer, want):
    """None when correct, else why the answer misses."""
    if answer is None:
        return "no_finding"
    if answer[0] != want[0]:
        return "wrong_issuer"
    if abs(answer[1] - want[1]) > TOLERANCE_MIN * b.MINUTE:
        return "start_off"
    return None


def median(values: list):
    if not values:
        return None
    values = sorted(values)
    mid = len(values) // 2
    return values[mid] if len(values) % 2 else (values[mid - 1] + values[mid]) / 2


def score(truth_path, b0_findings: list, survivors: list) -> dict:
    """Score B0 and B1 against one run's truth. Reads only the truth file at the path."""
    truth = json.loads(Path(truth_path).read_text(encoding="utf-8"))
    out = {
        "incidents": len(truth["incidents"]),
        "clean_windows": len(truth["clean_windows"]),
        "b0_correct": 0,
        "b1_correct": 0,
        "high_incidents": 0,
        "b0_high_correct": 0,
        "b1_high_correct": 0,
        "b0_false_findings": 0,
        "b1_false_findings": 0,
        "misses": {"b0": {r: {"by_grade": {}, "by_period": {}} for r in REASONS}, "b1": {}},
        "incidents_by": {"tercile": {}, "weekend": {}},
        "median_start_error_min": {},
    }
    out["misses"]["b1"] = {r: {"by_grade": {}, "by_period": {}} for r in REASONS}
    for name in ("b0", "b1"):
        for slot in out["misses"][name].values():
            slot["by_tercile"], slot["by_weekend"] = {}, {}
    errors = {"b0": [], "b1": []}
    for inc in truth["incidents"]:
        start, end = minute_of(inc["start"]), minute_of(inc["end"])
        want = (inc["issuer"], start * b.MINUTE)
        period = "day" if DAY_MINUTES[0] <= start % 1440 < DAY_MINUTES[1] else "night"
        tercile = next(t for t, issuers in TERCILES.items() if inc["issuer"] in issuers)
        weekend = "weekend" if (start // 1440) % 7 in (5, 6) else "weekday"  # day 0 is a Monday
        for key, label in (("tercile", tercile), ("weekend", weekend)):
            out["incidents_by"][key][label] = out["incidents_by"][key].get(label, 0) + 1
        answers = {
            "b0": b.b0_answer(b0_findings, start, end),
            "b1": b.b1_answer(survivors, start, end),
        }
        ok = {}
        for name, answer in answers.items():
            if answer is not None and answer[0] == want[0]:
                errors[name].append(abs(answer[1] - want[1]) / b.MINUTE)
            reason = miss_reason(answer, want)
            ok[name] = reason is None
            if reason:
                slot = out["misses"][name][reason]
                slot["by_grade"][inc["grade"]] = slot["by_grade"].get(inc["grade"], 0) + 1
                slot["by_period"][period] = slot["by_period"].get(period, 0) + 1
                slot["by_tercile"][tercile] = slot["by_tercile"].get(tercile, 0) + 1
                slot["by_weekend"][weekend] = slot["by_weekend"].get(weekend, 0) + 1
        out["b0_correct"] += ok["b0"]
        out["b1_correct"] += ok["b1"]
        if inc["grade"] in HIGH:
            out["high_incidents"] += 1
            out["b0_high_correct"] += ok["b0"]
            out["b1_high_correct"] += ok["b1"]
    for name in errors:
        out["median_start_error_min"][name] = median(errors[name])
    for win in truth["clean_windows"]:
        start, end = minute_of(win["start"]), minute_of(win["end"])
        out["b0_false_findings"] += b.b0_findings_in(b0_findings, start, end) > 0
        out["b1_false_findings"] += b.b1_findings_in(survivors, start, end) > 0
    return out


def run_one(name, mode, salt, work: Path, payments: int) -> dict:
    root = work / name
    if root.exists():
        shutil.rmtree(root)
    try:
        started = time.time()
        if mode == "dev":
            seed, run_id = g.DEV_SEED, g.DEV_RUN_ID
        else:
            run_id = name
            seed = g.sealed_seed(salt, run_id)
        g.generate(
            root / "bronze", run_id, seed, g.DEFAULT_NOW, payments, root / "truth", g.PLAN[mode]
        )
        made = time.time()
        size = sum(f.stat().st_size for f in (root / "bronze").rglob("*") if f.is_file())
        data = b.ingest(g.run_dir_of(root / "bronze", run_id))
        found = b.b0_findings(data)
        survivors = b.b1_exclusions(data, b.b1_excursions(data))
        result = score(root / "truth" / "truth.json", found, survivors)
        print(
            f"[calibrate] {name}: generate {made - started:.0f}s,"
            f" baselines {time.time() - made:.0f}s,"
            f" bronze {size / 1e9:.2f} GB, {result}",
            flush=True,
        )
    finally:
        shutil.rmtree(root, ignore_errors=True)
    return result


def preregistered_flags(report: dict) -> dict:
    """Whether each pre-registered range of the plan note was met (True or False)."""
    runs = report["runs"]
    flags = {"dev_b0_in_3_7": 3 <= runs["dev"]["b0_correct"] <= 7}
    for name in ("cal-1", "cal-2", "cal-3"):
        r = runs[name]
        flags[f"{name}_b0_in_12_21"] = 12 <= r["b0_correct"] <= 21
        flags[f"{name}_b0_false_at_least_2"] = r["b0_false_findings"] >= 2
        flags[f"{name}_b1_at_least_24"] = r["b1_correct"] >= 24
        flags[f"{name}_b1_false_at_most_1"] = r["b1_false_findings"] <= 1
    flags["b0_high_at_least_90_percent"] = (report["b0_high_rate"] or 0) >= 0.9
    return flags


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Calibrate the rtr baselines.")
    parser.add_argument("--work", default=str(DEFAULT_WORK))
    parser.add_argument("--out", default=str(DEFAULT_OUT))
    parser.add_argument("--payments", type=int, default=g.DEFAULT_PAYMENTS)
    parser.add_argument("--only", default=None, help="run one named set (testing)")
    args = parser.parse_args(argv)
    hashes = {  # taken before the runs, so the file hashes are those of the code that ran
        "generator_sha256": sha256_of(HERE / "generate_rtr.py"),
        "baselines_sha256": sha256_of(HERE / "baselines.py"),
    }
    runs = {}
    for name, mode, salt in RUNS:
        if args.only and name != args.only:
            continue
        runs[name] = run_one(name, mode, salt, Path(args.work), args.payments)
    cal = [r for n, r in runs.items() if n.startswith("cal-")]
    high = sum(r["high_incidents"] for r in cal)
    report = {
        "payments": args.payments,
        **hashes,
        "runs": runs,
        "b0_high_rate": (sum(r["b0_high_correct"] for r in cal) / high) if high else None,
    }
    report["preregistered_met"] = preregistered_flags(report)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"[calibrate] wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
