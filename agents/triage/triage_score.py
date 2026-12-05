"""The triage scorer (plan 18.8, ADR 0032 Decision 9).

Scores the agent, B0 and B1 on the SAME windows (30 incidents and 5 clean in the live run).
`miss_reason` and `TOLERANCE_MIN` come from transform/rtr/calibrate.py, loaded by file path
(as cerberus_agents/evidence.py loads series.py), so the 5-minute rule has one definition.

Rules:
- an answer is correct when the issuer matches and the start is within 5 minutes;
- a stopped investigation, a bad reply and a finding whose issuer or start fails the citation
  check each count as a miss on an incident window (owner answers, 2026-12-05);
- a finding on a clean window is a false finding, whatever its citation;
- the stored answer is validated AGAIN here against its stored transcript, so a record cannot
  claim a citation it does not have;
- a missing or malformed record or input raises ScoreError. An error is never a pass.
The bar flags are computed only for the 30 + 5 set (`applicable`); a smaller sample, such as
the CI frozen sample, shows the counts and no pass.
"""

import importlib.util
import json
import sys
from pathlib import Path

from . import triage_answer

RTR_DIR = Path(__file__).resolve().parents[2] / "transform" / "rtr"


def _load_calibrate():
    """calibrate.py by file path. Its own imports (baselines, generate_rtr) sit in the same dir."""
    spec = importlib.util.spec_from_file_location(
        "cerberus_rtr_calibrate", RTR_DIR / "calibrate.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.path.insert(0, str(RTR_DIR))
    try:
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
    finally:
        sys.path.remove(str(RTR_DIR))
    return module


cal = _load_calibrate()
b = cal.b
MINUTE = b.MINUTE
TOLERANCE_MIN = cal.TOLERANCE_MIN
miss_reason = cal.miss_reason

BAR_CORRECT = 24  # of 30 sealed incidents (ADR 0032 Decision 9)
BAR_INCIDENTS = 30
BAR_CLEAN = 5
BAR_FALSE_FINDINGS = 1  # at most
PAD_MIN = b.PAD_MIN
STATUSES = ("answered", "bad_reply", "stopped")
RECORD_KEYS = {"schema", "window_id", "status", "stop_reason", "raw_answer", "transcript", "usage"}
SCHEMA = 1


class ScoreError(ValueError):
    """An input of the scorer is malformed or missing. Raised, never scored."""


def _minute(text):
    """Minutes since the window start of a UTC time string (the generator's own function)."""
    short = triage_answer.minute_text(text)
    if short is None:
        raise ValueError("not a time")
    return cal.minute_of(short + ":00Z")


def load_truth(path):
    try:
        truth = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ScoreError(f"cannot read the truth file: {type(exc).__name__}") from exc
    if not isinstance(truth, dict) or not all(
        isinstance(truth.get(k), list) for k in ("incidents", "clean_windows")
    ):
        raise ScoreError("the truth file has no incidents or clean_windows list")
    return truth


def load_records(directory, window_ids):
    """The record of each window id from <directory>/<id>.json. Missing: ScoreError."""
    out = {}
    for wid in window_ids:
        path = Path(directory) / f"{wid}.json"
        try:
            out[wid] = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise ScoreError(f"{wid}: missing or unreadable record: {type(exc).__name__}") from exc
    return out


def check_record(record, wid):
    if not isinstance(record, dict) or set(record) != RECORD_KEYS:
        raise ScoreError(f"{wid}: the record keys are not exactly the schema")
    if record["schema"] != SCHEMA or record["window_id"] != wid:
        raise ScoreError(f"{wid}: the record schema or window id is wrong")
    if record["status"] not in STATUSES:
        raise ScoreError(f"{wid}: the record status is unknown")
    if not isinstance(record["transcript"], list) or not isinstance(record["usage"], dict):
        raise ScoreError(f"{wid}: the record transcript or usage is malformed")
    if record["status"] == "answered" and not isinstance(record["raw_answer"], dict):
        raise ScoreError(f"{wid}: an answered record has no answer")
    return record


def _truth_rows(truth, windows):
    """(window, kind, truth row) for each window, matched by the padded range."""
    pad = PAD_MIN * MINUTE
    by_range = {}
    for kind, rows in (("incident", truth["incidents"]), ("clean", truth["clean_windows"])):
        need = ("issuer", "start", "end") + (("type", "grade") if kind == "incident" else ())
        for row in rows:
            if not isinstance(row, dict) or not all(isinstance(row.get(k), str) for k in need):
                raise ScoreError(f"a {kind} truth row is missing issuer, start, end, type or grade")
            try:
                key = (_minute(row["start"]) * MINUTE - pad, _minute(row["end"]) * MINUTE + pad)
            except (KeyError, TypeError, ValueError) as exc:
                raise ScoreError("a truth row has no usable start and end") from exc
            if key in by_range:
                raise ScoreError("two truth rows have the same range")
            by_range[key] = (kind, row)
    out = []
    for w in windows:
        try:
            key = (_minute(w["from"]) * MINUTE, _minute(w["to"]) * MINUTE)
        except (KeyError, TypeError, ValueError) as exc:
            raise ScoreError(f"{w.get('id')}: the window time is malformed") from exc
        if key not in by_range:
            raise ScoreError(f"{w['id']}: no truth row matches this window")
        out.append((w, *by_range.pop(key)))
    if by_range:
        raise ScoreError("a truth row has no window")
    return out


def _agent_answer(record, window):
    """(answer tuple or None, reason hint, validation or None) of the agent for one window."""
    if record["status"] == "stopped":
        return None, "stopped", None
    if record["status"] == "bad_reply":
        return None, "bad_reply", None
    try:
        validation = triage_answer.validate(record["raw_answer"], record["transcript"], window)
    except triage_answer.AnswerError as exc:
        raise ScoreError(f"{window['id']}: the stored answer is malformed") from exc
    answer = validation["answer"]
    if not answer["finding"]:
        return None, None, validation
    if not (validation["issuer_cited"] and validation["start_cited"]):
        return None, "citation_failure", validation
    return (answer["issuer"], _minute(answer["start"]) * MINUTE), None, validation


def _stats(name, rows):
    errors = [e for e in rows["errors"] if e is not None]
    return {
        "correct": rows["correct"],
        "correct_high": rows["correct_high"],
        "false_findings": rows["false_findings"],
        "start_error_min": {
            "median": cal.median(errors) if errors else None,
            "max": max(errors) if errors else None,
            "n": len(errors),
        },
        "misses_by_reason": dict(sorted(rows["reasons"].items())),
    }


def score(truth, windows, records, b0_findings, survivors, repeat_records=None):
    """Score the agent, B0 and B1. All inputs are plain data. Returns the report dict."""
    for key, value in (("b0_findings", b0_findings), ("survivors", survivors)):
        if not isinstance(value, list):
            raise ScoreError(f"{key} must be a list")
    if not isinstance(windows, list) or not windows:
        raise ScoreError("the windows must be a non-empty list")
    ids = [w.get("id") for w in windows]
    if set(records) != set(ids):
        raise ScoreError("the records do not match the windows exactly")
    rows = {m: {"correct": 0, "correct_high": 0, "false_findings": 0, "errors": [], "reasons": {}}
            for m in ("agent", "b0", "b1")}  # fmt: skip
    n_inc = n_clean = n_high = 0
    misses, false_findings, stopped, per_window = [], [], [], []
    totals = {"numbers_in": 0, "numbers_dropped": 0, "note_digits": 0, "note_digits_dropped": 0,
              "citation_failures": 0, "answered": 0, "type_correct": 0,
              "published_uncited": 0}  # fmt: skip
    for window, kind, row in _truth_rows(truth, windows):
        wid = window["id"]
        record = check_record(records[wid], wid)
        core_start = _minute(window["from"]) + PAD_MIN
        core_end = _minute(window["to"]) - PAD_MIN
        if kind == "incident":
            n_inc += 1
            n_high += row["grade"] in cal.HIGH
            want = (row["issuer"], _minute(row["start"]) * MINUTE)
        else:
            n_clean += 1
            want = None
        agent, hint, validation = _agent_answer(record, window)
        if validation:
            totals["answered"] += 1
            for k in (
                "numbers_in",
                "numbers_dropped",
                "note_digits",
                "note_digits_dropped",
                "published_uncited",
            ):
                totals[k] += validation[k]
            if hint == "citation_failure":
                totals["citation_failures"] += 1
        if hint == "stopped":
            stopped.append({"window": wid, "reason": record["stop_reason"]})
        answers = {
            "agent": agent,
            "b0": b.b0_answer(b0_findings, core_start, core_end),
            "b1": b.b1_answer(survivors, core_start, core_end),
        }
        flagged = {
            "agent": bool(validation and validation["answer"]["finding"]),
            "b0": b.b0_findings_in(b0_findings, core_start, core_end) > 0,
            "b1": b.b1_findings_in(survivors, core_start, core_end) > 0,
        }
        outcome = {"window": wid, "kind": kind}
        for name, answer in answers.items():
            if kind == "clean":
                if flagged[name]:
                    rows[name]["false_findings"] += 1
                    if name == "agent":
                        false_findings.append({"window": wid, "issuer": row["issuer"]})
                outcome[name] = "false_finding" if flagged[name] else "ok"
                continue
            reason = (hint if name == "agent" and hint else None) or miss_reason(answer, want)
            if answer is not None and answer[0] == want[0]:
                rows[name]["errors"].append(abs(answer[1] - want[1]) / MINUTE)
            if reason is None:
                rows[name]["correct"] += 1
                rows[name]["correct_high"] += row["grade"] in cal.HIGH
            else:
                rows[name]["reasons"][reason] = rows[name]["reasons"].get(reason, 0) + 1
                if name == "agent":
                    misses.append({"window": wid, "issuer": row["issuer"], "type": row["type"],
                                   "grade": row["grade"], "reason": reason})  # fmt: skip
            outcome[name] = reason or "correct"
        if kind == "incident" and validation and validation["answer"]["finding"]:
            totals["type_correct"] += validation["answer"]["type"] == row["type"]
        per_window.append(outcome)
    denom = totals["numbers_in"] + totals["note_digits"]
    uncited = totals["numbers_dropped"] + totals["note_digits_dropped"]
    agent = _stats("agent", rows["agent"])
    applicable = (n_inc, n_clean) == (BAR_INCIDENTS, BAR_CLEAN)
    flags = {
        "primary_correct_ge_24": agent["correct"] >= BAR_CORRECT,
        "published_numbers_all_cited": totals["published_uncited"] == 0,
        "false_findings_le_1": agent["false_findings"] <= BAR_FALSE_FINDINGS,
    }
    report = {
        "schema": SCHEMA,
        "counts": {"incidents": n_inc, "high_incidents": n_high, "clean_windows": n_clean},
        "bar": {
            "applicable": applicable,
            "flags": flags,
            "passed": applicable and all(flags.values()),
        },  # fmt: skip
        "agent": agent,
        "b0": _stats("b0", rows["b0"]),
        "b1": _stats("b1", rows["b1"]),
        "agent_extra": {
            "answered": totals["answered"],
            "stopped": sorted(stopped, key=lambda s: s["window"]),
            "type_correct_of_findings": totals["type_correct"],
            "uncited_rate_before_validator": round(uncited / denom, 3) if denom else 0.0,
            "numbers_dropped": totals["numbers_dropped"],
            "note_digits_dropped": totals["note_digits_dropped"],
            "citation_failures": totals["citation_failures"],
        },
        "agent_misses": sorted(misses, key=lambda m: m["window"]),
        "agent_false_findings": sorted(false_findings, key=lambda m: m["window"]),
        "per_window": sorted(per_window, key=lambda o: o["window"]),
        "repeat": _repeat(records, repeat_records),
    }
    return report


def _key(record):
    """The comparable core of a stored answer: (status, finding, issuer, start)."""
    raw = record.get("raw_answer") if record["status"] == "answered" else None
    if raw is None:
        return (record["status"], None, None, None)
    return ("answered", raw.get("finding"), raw.get("issuer"), raw.get("start"))


def _repeat(records, repeat_records):
    """Temperature-0 determinism on the repeated windows, or None when there is no repeat."""
    if repeat_records is None:
        return None
    unknown = set(repeat_records) - set(records)
    if unknown:
        raise ScoreError("a repeat record has no first-pass window")
    same = 0
    for wid in sorted(repeat_records):
        check_record(repeat_records[wid], wid)
        same += _key(records[wid]) == _key(repeat_records[wid])
    return {"windows": len(repeat_records), "same_answer": same}


def dumps(report):
    return json.dumps(report, sort_keys=True, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
