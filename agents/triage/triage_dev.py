"""`python -m triage.triage_dev`: score the DEV run records, offline (plan 18.8 PR C).

    PYTHONPATH=agents:console:transform/rtr python -m triage.triage_dev --run-id e1-dev-001 \\
        --truth <truth file>
    ... --export agents/triage/frozen_dev    # copy the dev sample for the repo

Only `e1-dev-*` run ids are accepted: the sealed run is never scored here. It reads the records
under ~/.cerberus/e1-answers/<run_id>/ and the windows under ~/.cerberus/e1-windows/<run_id>/,
keeps the truth rows of the recorded windows, and calls triage_score.score with no B0 findings
and no survivors. It prints COUNTS ONLY (status, stop reason, calls, tokens, cost, numbers
dropped, correct yes or no, totals): never a transcript, an answer, a note or an issuer. No
model, no AWS, no boto3.

--export <dir> first runs the refuse-guard on every file it would write (a UUID, an acct token,
a run of 12 or more digits, an ARN, an email, a home path, a .cerberus path). One hit refuses
the whole export and nothing is written. A directory that starts with `~` is rejected.

Exit code: 0 ok, 2 on a bad argument, a refused export or a malformed input (fail closed).
"""

import argparse
import json
import re
import sys
from pathlib import Path

from agent_eval import live

from . import triage_answer, triage_loop, triage_run, triage_score, triage_windows

PATH_HINTS = ("/home/", "/Users/", ".cerberus", "~/")


class DevError(ValueError):
    """A refused dev action. The text is fixed."""


def check_dev_id(run_id):
    triage_windows.check_run_id(run_id)
    if not triage_run.is_dev(run_id):
        raise DevError("only e1-dev-* run ids are scored here")
    return run_id


def load_recorded(run_id, home=None):
    """(windows that have a record, their records), both in windows-file order."""
    home = live.ai_home() if home is None else Path(home)
    windows = triage_windows.load_windows(run_id, home=home)
    directory = home / "e1-answers" / run_id
    recorded = [w for w in windows if (directory / f"{w['id']}.json").exists()]
    if not recorded:
        raise DevError("no record found for this run id")
    records = triage_score.load_records(directory, [w["id"] for w in recorded])
    return recorded, records


def filter_truth(truth, windows):
    """The truth with only the rows whose padded range matches a recorded window."""
    pad = triage_score.PAD_MIN * triage_score.MINUTE
    keys = set()
    for w in windows:
        try:
            keys.add((triage_score._minute(w["from"]) * triage_score.MINUTE,
                      triage_score._minute(w["to"]) * triage_score.MINUTE))  # fmt: skip
        except (KeyError, TypeError, ValueError) as exc:
            raise triage_score.ScoreError("a window time is malformed") from exc

    def keep(row):
        try:
            key = (
                triage_score._minute(row["start"]) * triage_score.MINUTE - pad,
                triage_score._minute(row["end"]) * triage_score.MINUTE + pad,
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise triage_score.ScoreError("a truth row has no usable start and end") from exc
        return key in keys

    return {
        **truth,
        "incidents": [r for r in truth["incidents"] if keep(r)],
        "clean_windows": [r for r in truth["clean_windows"] if keep(r)],
    }


def score_dev(run_id, truth_path, home=None):
    """(report, windows, records) of the recorded windows of a dev run."""
    check_dev_id(run_id)
    windows, records = load_recorded(run_id, home)
    truth = filter_truth(triage_score.load_truth(truth_path), windows)
    report = triage_score.score(truth, windows, records, b0_findings=[], survivors=[])
    return report, windows, records


def _token(text):
    return re.sub(r"[^A-Za-z0-9_]", "", str(text))[:30] or "-"


def counts_text(report, windows, records):
    """Counts only. No transcript, no raw answer, no note, no issuer."""
    outcomes = {o["window"]: o for o in report["per_window"]}
    lines = [
        "window  status     stop_reason       calls  in_tok  out_tok  cost_usd  dropped  correct"
    ]
    totals = {"cost": 0.0, "calls": 0, "in": 0, "out": 0}
    for w in windows:
        rec = records[w["id"]]
        usage = rec["usage"]
        dropped = "-"
        if rec["status"] == "answered":
            validation = triage_answer.validate(rec["raw_answer"], rec["transcript"], w)
            dropped = validation["numbers_dropped"]
        out = outcomes[w["id"]]["agent"]
        ok = "yes" if out in ("correct", "ok") else "no"
        cost = float(usage.get("cost_usd", 0.0))
        totals["cost"] += cost
        totals["calls"] += int(usage.get("calls", 0))
        totals["in"] += int(usage.get("input_tokens", 0))
        totals["out"] += int(usage.get("output_tokens", 0))
        lines.append(
            f"{_token(w['id']):<7} {_token(rec['status']):<10} "
            f"{_token(rec['stop_reason']):<17} {int(usage.get('calls', 0)):>5} "
            f"{int(usage.get('input_tokens', 0)):>7} {int(usage.get('output_tokens', 0)):>8} "
            f"{cost:>9.4f} {dropped!s:>8}  {ok}"
        )
    agent, extra, counts = report["agent"], report["agent_extra"], report["counts"]
    lines += [
        "",
        f"windows {len(windows)}: incidents {counts['incidents']}, clean {counts['clean_windows']}",
        f"answered {extra['answered']}, stopped {len(extra['stopped'])}",
        f"correct {agent['correct']} of {counts['incidents']}, "
        f"false findings {agent['false_findings']} of {counts['clean_windows']}",
        f"numbers dropped {extra['numbers_dropped']}, "
        f"citation failures {extra['citation_failures']}",
        f"calls {totals['calls']}, tokens in {totals['in']}, out {totals['out']}, "
        f"cost ${totals['cost']:.4f}",
        "(the 30 + 5 bar does not apply to a dev sample)",
    ]
    return "\n".join(lines)


def refuse_hits(text):
    """True when `text` holds anything the export must not carry."""
    return bool(triage_loop.REFUSE.search(text)) or any(h in text for h in PATH_HINTS)


def export(run_id, report_inputs, out_dir):
    """Write the dev sample to `out_dir`. DevError (nothing written) on any guard hit."""
    if str(out_dir).startswith("~"):
        raise DevError("the export directory must not be a ~ path")
    windows, records, truth = report_inputs
    files = {
        "windows.json": {"windows": windows},
        "truth.json": truth,
        "baselines.json": {"b0_findings": [], "survivors": []},
    }
    for wid, rec in records.items():
        files[f"records/{wid}.json"] = rec
    texts = {
        name: json.dumps(doc, sort_keys=True, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
        for name, doc in files.items()
    }
    if any(refuse_hits(t) for t in texts.values()):
        raise DevError("the refuse-guard found an id, a path or an address: nothing exported")
    out_dir = Path(out_dir)
    for name, text in texts.items():
        path = out_dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return sorted(texts)


def main(argv=None, home=None):
    parser = argparse.ArgumentParser(prog="python -m triage.triage_dev", description=__doc__)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--truth", required=True, help="the truth file of the dev run")
    parser.add_argument("--export", default=None, help="copy the dev sample to this directory")
    args = parser.parse_args(argv)
    try:
        run_id = check_dev_id(args.run_id)
        report, windows, records = score_dev(run_id, args.truth, home)
        print(counts_text(report, windows, records))
        if args.export:
            truth = filter_truth(triage_score.load_truth(args.truth), windows)
            names = export(run_id, (windows, records, truth), args.export)
            print(f"exported {len(names)} files")
    except (DevError, triage_score.ScoreError, triage_windows.WindowsFileError) as exc:
        print(f"triage dev refused: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
