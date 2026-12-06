"""`python -m triage.frozen`: the frozen-sample replay of the triage eval (plan 18.8, like 14.3c).

Replays 8 hand-made SYNTHETIC investigations (agents/triage/frozen/: a synthetic truth, windows,
baseline answers and one stored record each, with its tool transcript) through the real
validator and scorer. No model, no AWS, no boto3, no sealed truth, no ~/.cerberus path. The
fixtures test the harness, not the agent: the real frozen sample from the dev run replaces them
in PR C.

    PYTHONPATH=agents:console python -m triage.frozen            # replay and compare
    PYTHONPATH=agents:console python -m triage.frozen --write    # write the committed report

The committed report is docs/eval/triage-frozen-report.{md,json}. Without --write the fresh
report must equal the committed one byte for byte (exit 1 on drift). Exit 2 on a malformed
fixture (fail closed).
"""

import argparse
import json
import sys
from pathlib import Path

from . import triage_report, triage_score

DIR = Path(__file__).resolve().parent / "frozen"
OUT_DIR = Path(__file__).resolve().parents[2] / "docs" / "eval"
LABEL = "frozen synthetic sample (8 hand-made investigations, no model call)"
REPORT_MD = "triage-frozen-report.md"
REPORT_JSON = "triage-frozen-report.json"


def _load(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise triage_score.ScoreError(f"cannot read a fixture: {type(exc).__name__}") from exc


def run(directory=DIR):
    """The fresh report dict for the fixtures in `directory`."""
    directory = Path(directory)
    truth = triage_score.load_truth(directory / "truth.json")
    wins = _load(directory / "windows.json")
    base = _load(directory / "baselines.json")
    if not isinstance(wins, dict) or not isinstance(wins.get("windows"), list):
        raise triage_score.ScoreError("the windows fixture is malformed")
    windows = wins["windows"]
    records = triage_score.load_records(directory / "records", [w["id"] for w in windows])
    return triage_score.score(truth, windows, records, base["b0_findings"], base["survivors"])


def texts(report):
    return triage_report.markdown(report, LABEL), triage_report.json_text(report)


def write(report, out_dir=OUT_DIR):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    md, js = texts(report)
    (out_dir / REPORT_MD).write_text(md, encoding="utf-8")
    (out_dir / REPORT_JSON).write_text(js, encoding="utf-8")


def main(argv=None, directory=DIR, out_dir=OUT_DIR):
    parser = argparse.ArgumentParser(prog="python -m triage.frozen", description=__doc__)
    parser.add_argument("--write", action="store_true", help="write the committed report")
    args = parser.parse_args(argv)
    try:
        report = run(directory)
    except triage_score.ScoreError as exc:
        print(f"triage frozen: score error: {exc}", file=sys.stderr)
        return 2
    if args.write:
        write(report, out_dir)
        print(f"triage frozen: wrote {REPORT_MD} and {REPORT_JSON}")
        return 0
    md, js = texts(report)
    try:
        same = (Path(out_dir) / REPORT_MD).read_text(encoding="utf-8") == md and (
            Path(out_dir) / REPORT_JSON
        ).read_text(encoding="utf-8") == js
    except OSError:
        same = False
    if not same:
        print("triage frozen: the committed report differs from a fresh run "
              "(make triage-eval-frozen)", file=sys.stderr)  # fmt: skip
        return 1
    print("triage frozen: replay ok, report matches the committed one")
    return 0


if __name__ == "__main__":
    sys.exit(main())
