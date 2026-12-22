"""`python -m agent_eval`: replay the cases and print the report.

Run it with PYTHONPATH=agents:console from the repo root. `--write` writes the report files
(report.md and report.json) in the docs/eval folder; `--answers FILE` scores stored answers
instead of the echo answerer. Exit code 0 when the ADR 0025 bar is met (this includes cited
validity of 100%), 1 when it is not, 2 when a case file, an answers file or an answer is bad
(fail closed). Offline: no model, no AWS, no boto3. A live sweep file (docs/eval/answers) is
scored once per repeat; a partial sweep or a repeat with an error exits 2.
"""

import argparse
import json
import sys
from pathlib import Path

from . import live, score
from .answerers import ANSWERERS
from .cases import CaseError, load_cases

OUT_DIR = Path(__file__).resolve().parents[2] / "docs" / "eval"


def write(report, answerer_name, out_dir=None):
    out_dir = OUT_DIR if out_dir is None else Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "report.md").write_text(score.markdown(report, answerer_name), encoding="utf-8")
    (out_dir / "report.json").write_text(score.dumps(report), encoding="utf-8")


def load_answers(path):
    """The stored answers, a {case_id: answer} map. Raises score.ScoreError on a bad file."""
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:  # includes UnicodeDecodeError and JSONDecodeError
        raise score.ScoreError(f"cannot read the answers file: {type(exc).__name__}") from exc


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python -m agent_eval", description=__doc__)
    parser.add_argument("--json", action="store_true", help="print the report as JSON")
    parser.add_argument("--answerer", choices=sorted(ANSWERERS), default="echo")
    parser.add_argument(
        "--answers", metavar="FILE", help="score the stored answers in this JSON file"
    )
    parser.add_argument("--write", action="store_true", help="write docs/eval/report.{md,json}")
    args = parser.parse_args(argv)
    if args.write and args.answers:
        parser.error("--write is for the committed echo report; it cannot be used with --answers")
    try:
        cases = load_cases()
    except CaseError as exc:
        print(f"case error: {exc}", file=sys.stderr)
        return 2
    try:
        if args.answers:
            name = "stored answers"
            stored = load_answers(args.answers)
            if live.is_sweep_file(stored):  # a live sweep file: score each repeat separately
                summary = live.score_sweep_file(stored, cases)
                sys.stdout.write(
                    json.dumps(summary, sort_keys=True, indent=2) + "\n"
                    if args.json
                    else live.summary_markdown(summary)
                )
                if not summary["passed"]:
                    print("agent eval: the ADR 0025 bar FAILED", file=sys.stderr)
                return 0 if summary["passed"] else 1
            report = score.run_answers(stored, cases)
        else:
            name = args.answerer
            report = score.run(ANSWERERS[name], cases)
    except (score.ScoreError, CaseError) as exc:
        print(f"score error: {exc}", file=sys.stderr)
        return 2
    if args.write:
        write(report, name)
    else:
        sys.stdout.write(score.dumps(report) if args.json else score.markdown(report, name))
    if not report["bar"]["passed"]:
        print("agent eval: the ADR 0025 bar FAILED", file=sys.stderr)
    return 0 if report["bar"]["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
