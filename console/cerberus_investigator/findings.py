"""The findings and reviews list (approval queue, slice 1; ADR 0025 D7 and D8; ADR 0039 D2).

Read only. No model call, no write, no network. Two fixed sources in the repo:

- `agents/triage/frozen/windows.json` and `agents/triage/frozen/records/*.json`: the frozen
  triage answers (kind "triage");
- `observability/scale/runs/*.json`: the recorded run records, each one reviewed by
  `cerberus_agents.review.review` against all of them (kind "review").

Rules: no symlink is followed (O_NOFOLLOW), each file has a size cap, a bad name or a damaged
file is skipped and counted, and the list has a total cap. Each row is one fixed template. Only
the allowlisted fields of a file are read. Every text passes `_clean`. The status is mapped from
the record; a `status`, `approved` or `approved_by` value in a file is never read. No approval
record exists yet, so `approved` is never shown.

The triage check imports nothing from `agents/triage` (the closure test forbids it, as that
folder is the frozen set). The citation rule below is a copy of `triage_answer.resolve`.
"""

import json
import logging
import math
import os
import re
import stat
from pathlib import Path

from cerberus_investigator import context, loop, schema

log = logging.getLogger(__name__)

REPO = Path(__file__).resolve().parents[2]
FROZEN_DIR = REPO / "agents" / "triage" / "frozen"
RUNS_DIR = REPO / "observability" / "scale" / "runs"
RUN_FILES = 200  # the run files read at most (as records.load does)
WINDOWS_BYTES = 64 * 1024
TRIAGE_BYTES = 64 * 1024
RUN_BYTES = 256 * 1024
IN_CHARS = 2048  # a stored text is read at most this far before the cut (as app.HISTORY_TEXT_CHARS)
FILE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.json")
SUBJECT = re.compile(schema.SUBJECT_PATTERN)
TWELVE_DIGITS = re.compile(r"\d{12}")  # an account id shape: never a subject
CITE = re.compile(r"(t\d{1,2}):([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+){0,7})")
REL_TOL = 1e-6  # the same tolerances as triage_answer.py
ABS_TOL = 5e-4
REVIEW_OFF = "The review core is not importable. Run reviews are left out."


def subject_ok(value) -> bool:
    """A window id or a run id: the fixed shape, and no twelve-digit run."""
    return (
        isinstance(value, str)
        and SUBJECT.fullmatch(value) is not None
        and TWELVE_DIGITS.search(value) is None
    )


def _clean(value, cap: int) -> str:
    """A stored text for a row: masked, printable, escaped, one line, cut to `cap`."""
    text = context.escape(loop.bounded(value if isinstance(value, str) else "", IN_CHARS)[0])
    return " ".join(text.split())[:cap]


def _read(path: Path, cap: int) -> bytes | None:
    """The bytes of one regular file of at most `cap` bytes, or None. Links are refused."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as handle:
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > cap:
                return None
            raw = handle.read(cap + 1)  # a file that grew since the stat is still refused
    except OSError:
        return None
    return raw if len(raw) <= cap else None


def _names(path: Path) -> list[str] | None:
    """The entry names of a real directory (not a link), sorted, or None."""
    try:
        if not stat.S_ISDIR(os.lstat(path).st_mode):
            return None
        return sorted(os.listdir(path))
    except OSError:
        return None


def _no_constant(_name):
    raise ValueError("not finite")


def _object(raw: bytes | None) -> dict | None:
    """A JSON object from file bytes, or None (damaged, not an object, or NaN)."""
    if raw is None:
        return None
    try:
        value = json.loads(raw, parse_constant=_no_constant)
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def _text_number(value: float) -> str:
    return format(float(value), "g")


def _number(item: dict) -> str:
    """The number of a kept item as text (format 'g'): 0.064 stays 0.064."""
    return _text_number(item["value"])


def _is_num(value) -> bool:
    return not isinstance(value, bool) and isinstance(value, int | float) and math.isfinite(value)


def _resolve(transcript: list, cite) -> tuple[bool, object]:
    """(True, value) when a cite names a path inside a tool result (as triage_answer.resolve)."""
    match = CITE.fullmatch(cite) if isinstance(cite, str) else None
    if match is None:
        return False, None
    call_id, path = match.groups()
    for entry in transcript:
        if isinstance(entry, dict) and entry.get("id") == call_id:
            node = entry.get("result")
            for part in path.split("."):
                if isinstance(node, dict) and part in node:
                    node = node[part]
                elif isinstance(node, list) and part.isdigit() and int(part) < len(node):
                    node = node[int(part)]
                else:
                    return False, None
            return True, node
    return False, None


def _cited(item: dict, transcript: list) -> bool:
    """A number counts when its cite resolves and its value equals the cited value."""
    ok, found = _resolve(transcript, item.get("cite"))
    value = item.get("value")
    return (
        ok
        and _is_num(found)
        and _is_num(value)
        and math.isclose(value, found, rel_tol=REL_TOL, abs_tol=ABS_TOL)
    )


def _triage_row(window: str, record: dict, windows: set[str]) -> dict | None:
    """One triage row, or None for a record that is not a usable answer."""
    if record.get("schema") != 1 or record.get("window_id") != window or window not in windows:
        return None
    recorded = record.get("status")
    if recorded not in ("answered", "stopped"):  # any other value, forged or not, is not shown
        return None
    raw = record.get("raw_answer")
    transcript = record.get("transcript")
    transcript = transcript if isinstance(transcript, list) else []
    finding, cited, numbers, note = None, "", [], ""
    if recorded == "answered" and isinstance(raw, dict):
        finding = raw.get("finding") if isinstance(raw.get("finding"), bool) else None
        note = _clean(raw.get("note"), schema.FINDING_NOTE_CHARS)
        listed = raw.get("numbers") if isinstance(raw.get("numbers"), list) else []
        kept = [n for n in listed if isinstance(n, dict) and _cited(n, transcript)]
        cited = f"{len(kept)} of {len(listed)}"
        numbers = [
            {"label": _clean(n.get("label"), schema.FINDING_LABEL_CHARS), "value": _number(n)}
            for n in kept[: schema.FINDING_NUMBERS]
        ]
    if recorded == "stopped":
        status = "stopped"
    elif finding is None:
        status = "answered"
    else:
        status = "finding" if finding else "no_finding"
    row = {
        "id": f"triage:{window}",
        "kind": "triage",
        "title": "Triage answer",
        "status": status,
        "cited": cited,
        "subject": window,
        "numbers": numbers,
        "note": note,
    }
    if finding is not None:  # absent when no flag is recorded (the schema says so)
        row["finding"] = finding
    return row


def _review_row(core, run: dict, runs: list[dict]) -> dict | None:
    """One review row from `review()`, or None when the record cannot be reviewed."""
    execution = run.get("execution")
    if not subject_ok(execution):
        return None
    try:
        result = core.review(run, runs)
    except (KeyError, TypeError, ValueError, AttributeError, OverflowError, RecursionError):
        return None
    found = result.get("findings") if isinstance(result, dict) else None
    evidence = result.get("evidence") if isinstance(result, dict) else None
    if not isinstance(found, list) or not isinstance(evidence, list):
        return None
    rules = sorted(
        {f["rule"] for f in found if isinstance(f, dict) and isinstance(f.get("rule"), str)}
    )
    note = f"Rules: {', '.join(rules)}." if rules else "No rule fired."
    return {
        "id": f"review:{execution}",
        "kind": "review",
        "title": "Run review",
        "status": "reviewed",
        "finding": len(found) > 0,
        "cited": "",
        "subject": execution,
        "numbers": [
            {"label": "findings", "value": _text_number(len(found))},
            {"label": "evidence", "value": _text_number(len(evidence))},
        ],
        "note": _clean(note, schema.FINDING_NOTE_CHARS),
    }


def _triage(frozen: Path) -> tuple[list[dict], int]:
    """The triage rows and the count of files skipped."""
    names = _names(frozen / "records")
    if names is None:
        return [], 0
    windows_doc = _object(_read(frozen / "windows.json", WINDOWS_BYTES))
    listed = windows_doc.get("windows") if windows_doc else None
    if not isinstance(listed, list):
        return [], 1
    windows = {w["id"] for w in listed if isinstance(w, dict) and subject_ok(w.get("id"))}
    rows, skipped = [], 0
    for name in names:
        window = name[: -len(".json")] if name.endswith(".json") else ""
        if not FILE_NAME.fullmatch(name) or not subject_ok(window):
            skipped += 1
            continue
        record = _object(_read(frozen / "records" / name, TRIAGE_BYTES))
        row = _triage_row(window, record, windows) if record is not None else None
        if row is None:
            skipped += 1
        else:
            rows.append(row)
    return rows, skipped


def _runs(runs_dir: Path) -> tuple[list[dict], int]:
    """The run records that read cleanly, one per execution id, and the count skipped."""
    names = _names(runs_dir)
    if names is None:
        return [], 0
    runs, seen, skipped = [], set(), 0
    for name in names[:RUN_FILES]:
        run = _object(_read(runs_dir / name, RUN_BYTES)) if FILE_NAME.fullmatch(name) else None
        execution = run.get("execution") if run is not None else None
        if not subject_ok(execution) or execution in seen:
            skipped += 1
            continue
        seen.add(execution)
        runs.append(run)
    return runs, skipped


def _review_core():
    """The review module, or None. A lazy import: the server runs without it (fail closed)."""
    try:
        from cerberus_agents import review as core
    except ImportError:
        return None
    return core


def _reviews(runs_dir: Path) -> tuple[list[dict], int]:
    runs, skipped = _runs(runs_dir)
    core = _review_core()
    if core is None:
        log.warning(REVIEW_OFF)  # fixed text: the review rows are left out
        return [], skipped
    rows = []
    for run in runs:
        row = _review_row(core, run, runs)
        if row is None:
            skipped += 1
        else:
            rows.append(row)
    return rows, skipped


def collect(frozen_dir: Path | None = None, runs_dir: Path | None = None) -> dict:
    """The list: `{items, total, truncated, skipped}`. Triage rows first, then reviews, each sorted.

    `total` counts every row found; `items` holds at most `schema.FINDINGS_MAX` of them.
    The two directories default to the fixed repo paths (read at call time).
    """
    triage, skipped_t = _triage(frozen_dir or FROZEN_DIR)
    reviews, skipped_r = _reviews(runs_dir or RUNS_DIR)
    rows = [*triage, *reviews]
    total = len(rows)
    return {
        "items": rows[: schema.FINDINGS_MAX],
        "total": total,
        "truncated": total > schema.FINDINGS_MAX,
        "skipped": skipped_t + skipped_r,
    }
