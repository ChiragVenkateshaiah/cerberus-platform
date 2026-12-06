"""The triage eval report (plan 18.8): stable bytes, every miss and every false finding shown.

`markdown(report, label)` and `json_text(report)` are pure: the same report gives the same
bytes (sorted keys, floats rounded by the scorer, no clock, no path, no code fence). A miss is
published, never hidden (ADR 0032 Decision 9).
"""

from . import triage_score

CIRCULARITY = (
    "Circularity. One author wrote the generator, the two baselines and the agent prompt. "
    "The incident definition and the three decoy classes in the prompt are the generator's own "
    "design, and B0 and B1 were calibrated on the generator before the agent was built. A score "
    "here shows that the agent can read the planted effects that the generator makes. It does "
    "not show accuracy on real payment traffic. Do not quote it as accuracy. The truth start "
    "equals the core start (from + 60 min) in every window because the pad is fixed; an answer "
    "of from + 60 would match the start on every incident. A random asymmetric pad would remove "
    "this but also changes the B0 and B1 cores and needs a calibration re-run; this is an owner "
    "decision before the live run."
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
