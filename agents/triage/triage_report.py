"""The triage eval report (plan 18.8): stable bytes, every miss and every false finding shown.

`markdown(report, label)` and `json_text(report)` are pure: the same report gives the same
bytes (sorted keys, floats rounded by the scorer, no clock, no path, no code fence). A miss is
published, never hidden (ADR 0032 Decision 9).

Entry point: `PYTHONPATH=agents:console:transform/rtr python -m triage.triage_report --run-id <id>
--truth <file>` reads the records under ~/.cerberus/e1-answers/<run_id>/ (and row-secondary/ when
it holds records), scores them and prints the report. Offline: no model, no AWS. With a secondary
row it prints the two-row report and fills a never-run window of either row as stopped.
"""

import json
import sys
from pathlib import Path

from . import triage_score

CIRCULARITY = (
    "Circularity. One author wrote the generator, the two baselines and the agent prompt. "
    "The incident definition and the three decoy classes in the prompt are the generator's own "
    "design, and B0 and B1 were calibrated on the generator before the agent was built. A score "
    "here shows that the agent can read the planted effects that the generator makes. It does "
    "not show accuracy on real payment traffic. Do not quote it as accuracy. The truth start "
    "equals the core start (from + 60 min) in every window because the pad is fixed; an answer "
    "of from + 60 would match the start on every incident. A random asymmetric pad would remove "
    "this but also changes the B0 and B1 cores and needs a calibration re-run; owner decided: "
    "fixed pad kept, disclosed."
)
DEVIATION = (
    "Deviation from ADR 0032 Decision 8: the Lambda log-statistics tool is not in v0. The "
    "agent has the Athena tools only (owner answer, 2026-12-05)."
)
UNVERIFIED = (
    "Unverified (U): the Bedrock prices ($1 in, $5 out per million tokens, plus a premium), "
    "the chars-per-token estimate of the input cap, Haiku tool use over Converse, and Athena "
    "ExecutionParameters, until the first live run."
)


def json_text(report):
    return triage_score.dumps(report)


def _row(name, s, applicable_note=""):
    err = s["start_error_min"]
    return (
        f"| {name} | {s['correct']} | {s['correct_high']} | {s['false_findings']} | "
        f"{err['median']} | {err['max']} |{applicable_note}"
    )


def markdown(report, label):
    c, bar, extra = report["counts"], report["bar"], report["agent_extra"]
    lines = [
        f"# Triage agent eval: {label}",
        "",
        f"Windows: {c['incidents']} incidents ({c['high_incidents']} high grade) and "
        f"{c['clean_windows']} clean.",
        "",
    ]
    if bar["applicable"]:
        lines.append(
            f"Bar (24 of 30, at most 1 false finding): **{'PASS' if bar['passed'] else 'FAIL'}**"
        )
    else:
        lines.append(
            "Bar: not applicable to this sample (the bar is defined on 30 incidents and 5 clean)."
        )
    for key in sorted(bar["flags"]):
        lines.append(f"- {key}: {'yes' if bar['flags'][key] else 'no'}")
    lines += [
        "",
        "## Agent, B0 and B1 on the same windows",
        "",
        "| Method | Correct | Correct (high) | False findings | Median start error (min) "
        "| Max start error (min) |",
        "| --- | --- | --- | --- | --- | --- |",
        _row("agent", report["agent"]),
        _row("B0 (detector rule)", report["b0"]),
        _row("B1 (CUSUM reference)", report["b1"]),
        "",
        "The start error is the detector lag: minutes between the stated start and the truth "
        "start, over the answers with the right issuer.",
        "",
        "## Agent detail",
        "",
        f"- answered: {extra['answered']}; stopped: {len(extra['stopped'])}",
        f"- uncited rate before the validator: {extra['uncited_rate_before_validator']}",
        f"- numbers dropped: {extra['numbers_dropped']}; note digit runs dropped: "
        f"{extra['note_digits_dropped']}",
        f"- findings that failed the issuer or start citation (counted as misses): "
        f"{extra['citation_failures']}",
        f"- root-cause type correct, of the findings on incident windows: "
        f"{extra['type_correct_of_findings']} (reported, no bar)",
        "",
        "## Every agent miss",
        "",
    ]
    if report["agent_misses"]:
        lines += [
            "| Window | Truth issuer | Type | Grade | Reason |",
            "| --- | --- | --- | --- | --- |",
        ]
        lines += [
            f"| {m['window']} | {m['issuer']} | {m['type']} | {m['grade']} | {m['reason']} |"
            for m in report["agent_misses"]
        ]
    else:
        lines.append("None.")
    lines += ["", "## Every agent false finding", ""]
    if report["agent_false_findings"]:
        lines += ["| Window | Issuer named |", "| --- | --- |"]
        lines += [f"| {f['window']} | {f['issuer']} |" for f in report["agent_false_findings"]]
    else:
        lines.append("None.")
    lines += ["", "## Stopped investigations (a miss, never re-run)", ""]
    if extra["stopped"]:
        lines += [f"- {s['window']}: {s['reason']}" for s in extra["stopped"]]
    else:
        lines.append("None.")
    rep = report["repeat"]
    lines += ["", "## Repeat (temperature-0 determinism)", ""]
    lines.append(
        "No repeat in this report."
        if rep is None
        else f"{rep['same_answer']} of {rep['windows']} repeated windows gave the same answer."
    )
    lines += ["", CIRCULARITY, "", DEVIATION, "", UNVERIFIED, ""]
    return "\n".join(lines)


# ---- the two-row report (ADR 0032 amendment 2026-12-07, a pre-registered second model row) ----
# New code only: `markdown` and `json_text` above and the committed single-row report are
# unchanged. Used when records exist for the secondary row. Counts and the stated facts only: no
# transcript, no raw answer, no note.

PRIMARY_LABEL = "primary"
SECONDARY_LABEL = "secondary, not the E1 result"
NOT_RUN = "not_run"
DISCLOSURE = (
    "Both rows used the same prompt v1, tool specs, scorer, token caps, temperature 0, one "
    "attempt, the same windows and the same bar. Only the primary row decides pass or miss "
    "against the bar. The secondary row is scored against the same bar and is not the E1 result. "
    "If the secondary row scores higher, Haiku stays primary for E1: a model switch needs a new "
    "decision and a new sealed set, because this set is spent.",
    "Prompt v1 was tuned on the Haiku dev run. This is a known bias against the secondary model.",
    "AWS benchmark claims about a model are self-reported and are not evidence.",
    "Both rows are published in full, with every miss, false finding and stop. Nothing is "
    "cherry-picked. A window that was never run in a stopped row counts as a miss.",
    "The salt and the truth are published only after both rows are scored.",
)


def fill_missing(records, windows, make_record, reason=NOT_RUN):
    """`records` plus a `stopped` record (reason `not_run`) for each window with no record.

    A stopped row is published as stopped, with each remaining window a miss (ADR 0032 Decision
    9). `make_record` is triage_run.make_record, passed in so this module imports no run code.
    """
    stub = {"status": "stopped", "stop_reason": reason, "raw_answer": None, "transcript": [],
            "usage": {"calls": 0, "input_tokens": 0, "output_tokens": 0}}  # fmt: skip
    return {
        w["id"]: records[w["id"]] if w["id"] in records else make_record(w, stub, 0.0)
        for w in windows
    }


def _model(models, row):
    for m in models:
        if m.get("row") == row:
            return m
    return None


def _model_lines(name, model):
    if model is None:
        return [f"- {name}: not listed in FROZEN.json"]
    regions = ", ".join(model["routed_regions"]) or "none"
    return [
        f"- {name}: model id {model['model_id']}; profile id {model['profile_id']}; "
        f"source Region {model['source_region']}; routed Regions {regions}"
    ]


def _row_lines(name, label, report, decides):
    c, bar, extra = report["counts"], report["bar"], report["agent_extra"]
    agent = report["agent"]
    lines = [f"## Row {name} ({label})", ""]
    if bar["applicable"]:
        verdict = "PASS" if bar["passed"] else "FAIL"
        lines.append(
            f"Bar (24 of 30, at most 1 false finding): **{verdict}**"
            + ("" if decides else " (same bar; this row is not the E1 result)")
        )
    else:
        lines.append("Bar: not applicable to this sample.")
    lines += [
        "",
        f"- windows: {c['incidents']} incidents ({c['high_incidents']} high grade) and "
        f"{c['clean_windows']} clean",
        f"- correct: {agent['correct']}; correct (high): {agent['correct_high']}; "
        f"false findings: {agent['false_findings']}",
        f"- answered: {extra['answered']}; stopped: {len(extra['stopped'])}",
        f"- numbers dropped: {extra['numbers_dropped']}; findings that failed the citation: "
        f"{extra['citation_failures']}",
        "",
        "Every miss:",
        "",
    ]
    if report["agent_misses"]:
        lines += [
            "| Window | Truth issuer | Type | Grade | Reason |",
            "| --- | --- | --- | --- | --- |",
        ]
        lines += [
            f"| {m['window']} | {m['issuer']} | {m['type']} | {m['grade']} | {m['reason']} |"
            for m in report["agent_misses"]
        ]
    else:
        lines.append("None.")
    lines += ["", "Every false finding:", ""]
    if report["agent_false_findings"]:
        lines += ["| Window | Issuer named |", "| --- | --- |"]
        lines += [f"| {f['window']} | {f['issuer']} |" for f in report["agent_false_findings"]]
    else:
        lines.append("None.")
    lines += ["", "Stopped investigations (a miss, never re-run):", ""]
    if extra["stopped"]:
        lines += [f"- {s['window']}: {s['reason']}" for s in extra["stopped"]]
    else:
        lines.append("None.")
    return lines + [""]


def two_row_markdown(primary, secondary, models, label, dropped_reason=None):
    """The two-row report as text. `secondary` None (with a reason) reports a dropped row."""
    lines = [f"# Triage agent eval: {label}", "", "## Model rows", ""]
    lines += _model_lines(PRIMARY_LABEL, _model(models, "primary"))
    lines += _model_lines(SECONDARY_LABEL, _model(models, "secondary"))
    lines += [""]
    lines += _row_lines("primary", PRIMARY_LABEL, primary, True)
    if secondary is None:
        lines += ["## Row secondary", "", f"Dropped: {dropped_reason or 'no reason given'}", ""]
    else:
        lines += _row_lines("secondary", SECONDARY_LABEL, secondary, False)
    lines += ["## Disclosure", ""] + [f"- {t}" for t in DISCLOSURE]
    lines += ["", CIRCULARITY, "", DEVIATION, "", UNVERIFIED, ""]
    return "\n".join(lines)


def two_row_json(primary, secondary, models, dropped_reason=None):
    """The two-row report as stable JSON text (the same writer as `json_text`)."""
    keys = ("row", "model_id", "profile_id", "source_region", "routed_regions")
    return triage_score.dumps(
        {
            "primary": primary,
            "secondary": secondary,
            "secondary_dropped_reason": dropped_reason if secondary is None else None,
            "models": [{k: m[k] for k in keys} for m in models],
        }
    )


# ---- the entry point: `python -m triage.triage_report` ---------------------------------------


def _present(directory, windows):
    """The ids of `windows` that have a record file in `directory`."""
    return [w["id"] for w in windows if (directory / f"{w['id']}.json").exists()]


def _models(root):
    """The model rows of FROZEN.json, or an empty list when it cannot be read."""
    try:
        from . import freeze

        return freeze.load(freeze.ROOT if root is None else root)["models"]
    except (ImportError, ValueError):  # transform/rtr not on the path, or no usable file
        return []


def run_report(run_id, truth_path, baselines_path=None, home=None, root=None, label=None):
    """(markdown, json text) of the records of a run id, read from ~/.cerberus (or `home`).

    No record folder for the secondary row: the single-row report, from the same builder as the
    frozen replay (a missing primary record is an error, as before). A secondary folder with
    records: the two-row report, and a window of EITHER row with no record is filled as stopped
    (`not_run`), a miss.
    """
    from agent_eval import live

    from . import triage_run, triage_windows

    env = None if home is None else {live.HOME_ENV: str(home)}
    windows = triage_windows.load_windows(run_id, home=live.ai_home(env))
    truth = triage_score.load_truth(truth_path)
    base = {"b0_findings": [], "survivors": []}
    if baselines_path is not None:
        try:
            base = json.loads(Path(baselines_path).read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise triage_score.ScoreError("cannot read the baselines file") from exc
    label = label or f"run {run_id}"
    dir_p = triage_run.answers_dir(run_id, env, "primary")
    dir_s = triage_run.answers_dir(run_id, env, "secondary")

    def score_of(directory, fill):
        records = triage_score.load_records(directory, _present(directory, windows))
        if fill:
            records = fill_missing(records, windows, triage_run.make_record)
        return triage_score.score(truth, windows, records, base["b0_findings"], base["survivors"])

    if not (dir_s.is_dir() and _present(dir_s, windows)):
        report = score_of(dir_p, False)
        return markdown(report, label), json_text(report)
    models = _models(root)
    primary, secondary = score_of(dir_p, True), score_of(dir_s, True)
    return (
        two_row_markdown(primary, secondary, models, label),
        two_row_json(primary, secondary, models),
    )


def main(argv=None, home=None, root=None):
    import argparse

    from . import triage_windows

    parser = argparse.ArgumentParser(prog="python -m triage.triage_report", description=__doc__)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--truth", required=True, help="the truth file of the run")
    parser.add_argument("--baselines", default=None, help="JSON: b0_findings and survivors")
    parser.add_argument("--out-dir", default=None, help="also write triage-report.{md,json}")
    args = parser.parse_args(argv)
    try:
        md, js = run_report(args.run_id, args.truth, args.baselines, home, root)
    except (triage_score.ScoreError, triage_windows.WindowsFileError) as exc:
        print(f"triage report refused: {exc}", file=sys.stderr)
        return 2
    print(md)
    if args.out_dir:
        out = Path(args.out_dir)
        out.mkdir(parents=True, exist_ok=True)
        (out / "triage-report.md").write_text(md, encoding="utf-8")
        (out / "triage-report.json").write_text(js, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
