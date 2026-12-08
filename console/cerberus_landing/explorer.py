"""The run-explorer data builder (step 19.1a; ADR 0035 Decisions 6 and 9; ADR 0027 Decisions 3, 4).

Reads git files only and writes observability/showcase/explorer.json: the scale run records
(through showcase.load_runs), the launch run records (observability/launch/runs), the frozen
synthetic triage replay (agents/triage/frozen and its committed report) and the E1 calibration
records. No AWS, no network, no model, no clock: the same inputs give the same bytes
(`generated_at` is the newest run end).

    python -m cerberus_landing.explorer [--out observability/showcase] [--check]

Nothing is copied from a record unless a closed allowlist names it. A launch record is read
through one fixed field list per record shape; any other field is counted in `dropped` and never
kept. Raw logs, results/*.json, probe-p.json, curl.txt and *.txt files are never read. The
replay text (a model answer's note) goes through one strict filter and is dropped, never
repaired, on any hit.

Redaction is fail-closed and runs in this order: the field allowlist (showcase._matches), the
showcase scan (showcase._scan_doc: arn:, s3://, amazonaws.com, cloudfront.net, @, a 12-digit
run in a string) and the extra rules below. Messages name the rule and the JSON path, never the
value. 12-digit JSON numbers (epoch milliseconds, byte counts) are legal. The page for this file
is not part of this step (19.1b).
"""

import argparse
import json
import math
import os
import re
import sys
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

from cerberus_console import config, records
from cerberus_landing import showcase
from cerberus_landing.journey import _DT_SUFFIX
from cerberus_landing.journey import CHECKS as SCALE_CHECKS
from cerberus_landing.runs import STATES, STATUS_WORDS
from cerberus_landing.showcase import (
    _BOOL,
    _INT,
    _ISO,
    _LABEL,
    _NUM,
    _SOURCE,
    _TOKEN_SPEC,
    RedactionError,
    ShowcaseError,
    _dump,
    _enum,
    _list,
    _map,
    _matches,
    _obj,
    _opt,
    _scan_doc,
    _str,
    _walk,
    load_runs,
    scan_text,
    write_atomic,
)

REPO = Path(__file__).resolve().parents[2]
DEFAULT_OUT = REPO / "observability" / "showcase"
FILE = "explorer.json"
SCHEMA_VERSION = 1

# Input places, relative to the repository root (tests build a copy of this tree).
SCALE_REL = Path("observability/scale/runs")
LAUNCH_REL = Path("observability/launch/runs")
FROZEN_REL = Path("agents/triage/frozen")
REPORT_REL = Path("docs/eval/triage-frozen-report.json")
CALIBRATION_REL = Path("docs/engagements/e1-rtr")

# Caps (ShowcaseError past any of them). The file cap is about 2x the real size
# (see test_explorer.py: test_the_real_file_is_under_its_cap).
MAX_FILE_BYTES = 196608
MAX_RUNS = 100
MAX_WINDOWS = 8
MAX_STEPS = 40
MAX_CHECKS = 200
MAX_ROWS = 10
MAX_NUMBERS = 12
MAX_NUMBER = 1e15
ROUND = 6

# frozen.LABEL in agents/triage/frozen.py (test_explorer.py checks they are the same text).
SOURCE_LABEL = "frozen synthetic sample (8 hand-made investigations, no model call)"
RUN_LABEL = "recorded run of synthetic data"
REPLAY_LABEL = "synthetic"
PERSONA_LABEL = "(fictional)"

TYPES = ("reject_surge", "pacs002_delay", "stuck_pending", "amount_burst", "other")
GRADES = ("high", "medium", "low")
STATE_NAMES = tuple(name for name, _ in STATES)
KINDS = (*showcase.KINDS, "launch_exercise", "scenario_a", "scenario_bcd")
STATUSES = (*STATUS_WORDS, "COMPLETE", "INCOMPLETE", "RECORDED")
UNITS = (
    "events",
    "events per second",
    "seconds",
    "usd",
    "usd per million events",
    "gb",
    "minutes",
    "requests",
    "count",
    "code",
)
YES_NO = ("yes", "no")
CHECK_STATUSES = ("pass", "warn", "fail")
_RANK = {"pass": 0, "warn": 1, "fail": 2}

# The check names of the two launch data-quality reruns (observability/launch/runs/dl-*/
# dq-rerun.json). Any other name is counted, never kept.
LAUNCH_CHECKS = frozenset(
    {
        "bronze_to_silver_count",
        "event_id_unique",
        "lifecycle_valid",
        "bytes_in_range",
        "timestamps_in_window",
        "no_license_before_release",
        "gold_sessions_match_silver",
        "cdn_logs_present",
        "cdn_logs_complete",
        "no_account_or_arn_in_outputs",
    }
)

# Launch record shapes. Per shape: the field names that make the run entry (IDENT) and the
# facts. A fact is field -> (label, unit, how to read it). Any other field is counted
# (`unknown_field`) and never kept. `promote` (free text) is one of them on purpose.
DL_IDENT = ("kind", "run_id", "started", "stage")
DL_KINDS = {"exercise": "launch_exercise"}
# The stage words orchestration/launch_exercise.sh writes. Any other word drops the run, counted.
DL_STAGES = {"failed": "FAILED", "done": "RECORDED", "silver_done": "RECORDED"}
DL_FACTS = {
    "events_requested": ("Events requested", "events", "num"),
    "cluster_seconds": ("Cluster seconds", "seconds", "num"),
    "dbt_exit": ("dbt exit code", "code", "code"),
    "data_quality_exit": ("Data quality exit code", "code", "code"),
    "cdn_models_built": ("CDN models built", None, "yn"),
    "cdn_logs_collected": ("CDN logs collected", None, "yn"),
}
DQ_KEYS = ("passed", "errors", "warnings", "checks", "run_id", "bytes_scanned", "seconds")
S_IDENT = ("run_id", "scenario", "window_start_ms", "window_end_ms", "k6_requests_by_type")
S_SCENARIOS = {"a": "scenario_a", "bcd": "scenario_bcd"}
S_FACTS = {
    "minutes": ("Planned minutes", "minutes", "num"),
    "hold": ("Release held", None, "yn"),
    "planned_gb": ("Planned gigabytes", "gb", "numstr"),
    "budget_bytes": ("Budget", "gb", "bytes"),
    "k6_requests": ("k6 requests", "requests", "num?"),
    "k6_complete": ("k6 complete", None, "yn"),
    "curl_requests": ("curl requests", "requests", "num"),
    "cloudwatch_bytes_downloaded": ("CloudWatch downloaded", "gb", "bytes?"),
    "cdn_logs_collected": ("CDN logs collected", None, "yn"),
}
S_K6_TYPES = ("build", "patch", "licence", "manifest")
DL_NAME = re.compile(r"dl-\d{1,12}-\d{8}t\d{6}z")
S_NAME = re.compile(r"s\d{10}-[a-z]{1,8}")
_STARTED = re.compile(r"(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z")
_CODE = re.compile(r"\d{1,3}")
_GB = re.compile(r"\d{1,6}(?:\.\d{1,3})?")

# The replay. A tool name and, per tool, the argument and result fields that are kept.
# Anything else in a transcript step (a tool result's `note_text`, for one) is counted.
ISSUER = re.compile(r"[a-z][a-z0-9]{1,15}")
MINUTE = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z")
CITE = re.compile(r"t\d{1,2}:[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+){0,7}")
WORD = re.compile(r"[a-z][a-z0-9_]{0,39}")
WINDOW_ID = re.compile(r"[a-z][a-z0-9]{0,15}")
TRUTH_ID = re.compile(r"[a-z][a-z0-9-]{0,23}")
TEXT = re.compile(r"[A-Za-z0-9 .,:%()_/-]{1,80}")
TOOLS = {
    "window_overview": {
        "args": (),
        "issuer": False,
        "rows": {"issuer": "issuer", "reject_rate": "num", "volume": "num"},
        "sort": "issuer",
    },
    "series": {
        "args": ("issuer",),
        "issuer": True,
        "rows": {"minute": "minute", "reject_rate": "num"},
        "sort": "minute",
    },
}
_TIME = re.compile(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d{1,3})?)?Z")
_BANNED_TEXT = ("javascript:", "data:", "vbscript:")

_DIGITS_12 = re.compile(r"\d{12}")
_SAFE_KEY = re.compile(r"[A-Za-z0-9_.-]{1,64}")
_LONG_RUN = re.compile(r"[A-Za-z0-9+/_-]{32,}")
# The extra redaction rules (ADR 0035 Decision 9; showcase.scan_text is not edited).
_EXTRA_RULES = (
    (
        "a UUID",
        re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I),
    ),
    ("a local path", re.compile(r"/home/|/users/|/tmp/|c:\\|file://", re.I)),
    ("an AWS access key ID", re.compile(r"(?:AKIA|ASIA)[A-Z0-9]{16}")),
    ("a GitHub token", re.compile(r"ghp_")),
    ("a Slack token", re.compile(r"xox[a-z]-", re.I)),
    ("a bearer token", re.compile(r"bearer ", re.I)),
    ("a JWT", re.compile(r"eyJ[A-Za-z0-9_=-]{4,}")),
    ("a host in a URL", re.compile(r"://")),
    (".amazonaws", re.compile(r"\.amazonaws", re.I)),
    ("an IPv4 address", re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")),
)


class _Drop(Exception):
    """A record that cannot be read safely. `reason` is a fixed word, counted in `dropped`."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


# ---- the redaction rules --------------------------------------------------------------


def extra_rules(text: str, account_id: str | None = None, *, long_run: bool = True) -> list[str]:
    """Names of the extra rules `text` breaks (and the exact account ID). Never the text.

    `long_run=False` skips the long token-like run rule, for a git blob SHA and a
    repository path in generated_from.
    """
    found = [name for name, pattern in _EXTRA_RULES if pattern.search(text)]
    if long_run and _LONG_RUN.search(text):
        found.append("a long token-like run")
    if account_id is not None and "the exact account ID" in scan_text(text, account_id):
        found.append("the exact account ID")
    return found


def text_rules(text: str, account_id: str | None = None) -> list[str]:
    """Every rule for a free text: showcase.scan_text, a 12-digit run and the extra rules."""
    found = scan_text(text, account_id)
    if _DIGITS_12.search(text):
        found.append("a 12-digit run in a string")
    return found + [r for r in extra_rules(text) if r not in found]


def clean_text(text) -> str | None:
    """`text` if it is safe free text, else None. A hit is never repaired (the caller counts it)."""
    if not isinstance(text, str) or TEXT.fullmatch(text) is None:
        return None
    if any(frag in text.lower() for frag in _BANNED_TEXT) or text_rules(text):
        return None
    return text


def _clean_keys(node, path, problems):
    """A copy of `node` where every key that breaks a rule is replaced by a placeholder.

    The paths in a message then never hold a hostile key. Each such key is reported at the
    path of its parent object.
    """
    if isinstance(node, dict):
        out = {}
        for i, (key, item) in enumerate(node.items()):
            where = showcase._path_text(path)
            if not isinstance(key, str) or _SAFE_KEY.fullmatch(key) is None:
                problems.append(f"explorer.json: a key outside the allowed characters in {where}")
                key = f"<key{i}>"
            else:
                for rule in text_rules(key):
                    problems.append(f"explorer.json: {rule} in a key of {where}")
                    key = f"<key{i}>"
            out[key] = _clean_keys(item, path + (key,), problems)
        return out
    if isinstance(node, list):
        return [_clean_keys(item, path + (i,), problems) for i, item in enumerate(node)]
    return node


# ---- the field allowlist --------------------------------------------------------------

_MINUTE_SPEC = _str(MINUTE.pattern)
_TEXT_SPEC = _str(TEXT.pattern)
_FLAGS = {"synthetic": ("const", True), "fictional": ("const", True)}


def _schema():
    fact = _obj(
        label=_LABEL,
        value=("oneof", (_NUM, _enum(*YES_NO))),
        unit=_opt(_enum(*UNITS)),
    )
    run = _obj(
        id=_TOKEN_SPEC,
        family=_enum("scale", "launch"),
        kind=_enum(*KINDS),
        status=_enum(*STATUSES),
        start=_opt(_ISO),
        end=_opt(_ISO),
        size_events=_opt(_NUM),
        run_seconds=_opt(_NUM),
        events_per_second=_opt(_NUM),
        cost_usd=_opt(_NUM),
        cost_estimated=_opt(_BOOL),
        dq=_obj(passed=_opt(_BOOL), errors=_opt(_NUM), warnings=_opt(_NUM)),
        steps=_list(_obj(state=_enum(*STATE_NAMES), seconds=_opt(_NUM))),
        detail_ref=_TOKEN_SPEC,
    )
    detail = _obj(
        facts=_list(fact),
        checks=_list(_obj(name=_str(r"[a-z][a-z0-9_]{1,63}"), status=_enum(*CHECK_STATUSES))),
    )
    row = (
        "oneof",
        (
            _obj(issuer=_str(ISSUER.pattern), reject_rate=_NUM, volume=_NUM),
            _obj(minute=_MINUTE_SPEC, reject_rate=_NUM),
        ),
    )
    step = _obj(
        n=_INT,
        tool=_enum(*TOOLS),
        args_summary=_str(r"[A-Za-z0-9 =,_-]{1,80}"),
        result_summary=_obj(issuer=_opt(_str(ISSUER.pattern)), row_count=_INT, rows=_list(row)),
    )
    answer = _obj(
        finding=_BOOL,
        issuer=_opt(_str(ISSUER.pattern)),
        type=_opt(_enum(*TYPES)),
        start=_opt(_MINUTE_SPEC),
        note=_opt(_TEXT_SPEC),
        numbers=_list(_obj(label=_TEXT_SPEC, value=_NUM, cite=_str(CITE.pattern))),
    )
    truth = _obj(
        id=_str(TRUTH_ID.pattern),
        kind=_enum("incident", "clean"),
        issuer=_str(ISSUER.pattern),
        type=_opt(_enum(*TYPES)),
        grade=_opt(_enum(*GRADES)),
        start=_MINUTE_SPEC,
        end=_MINUTE_SPEC,
    )
    window = _obj(
        id=_str(WINDOW_ID.pattern),
        **{"from": _MINUTE_SPEC, "to": _MINUTE_SPEC},
        truth=_list(truth),
        status=_enum("answered", "stopped"),
        stop_reason=_opt(_str(WORD.pattern)),
        steps=_list(step),
        answer=_opt(answer),
        **_FLAGS,
    )
    stats = _obj(
        correct=_INT,
        correct_high=_INT,
        false_findings=_INT,
        misses_by_reason=_map(WORD.pattern, _INT),
        start_error_min=_obj(max=_opt(_NUM), median=_opt(_NUM), n=_INT),
    )
    miss = _obj(
        window=_str(WINDOW_ID.pattern),
        issuer=_str(ISSUER.pattern),
        type=_enum(*TYPES),
        grade=_enum(*GRADES),
        reason=_str(WORD.pattern),
        **_FLAGS,
    )
    calibration = _obj(
        name=_str(r"[a-z][a-z0-9-]{0,39}"),
        payments=_INT,
        b0_high_rate=_NUM,
        preregistered_met=_map(r"[a-z][a-z0-9_-]{1,63}", _BOOL),
        **_FLAGS,
    )
    return _obj(
        schema_version=("const", SCHEMA_VERSION),
        generated_from=_list(_SOURCE),
        generated_at=_ISO,
        labels=_obj(
            run=("const", RUN_LABEL),
            replay=("const", REPLAY_LABEL),
            persona=("const", PERSONA_LABEL),
        ),
        runs=_list(run),
        detail=_map(r"[A-Za-z0-9][A-Za-z0-9-]{0,63}", detail),
        replay=_obj(
            label=("const", REPLAY_LABEL),
            persona_label=("const", PERSONA_LABEL),
            source_label=("const", SOURCE_LABEL),
            windows=_list(window),
            report=_obj(
                counts=_obj(clean_windows=_INT, high_incidents=_INT, incidents=_INT),
                agent=stats,
                b0=stats,
                b1=stats,
                misses=_list(miss),
            ),
            calibration=_list(calibration),
        ),
        e1_live=_obj(published=("const", False)),
        dropped=_map(r"[a-z_]{1,40}", _INT),
    )


def gate(doc, account_id: str | None = None) -> None:
    """Fail closed: raise RedactionError unless `doc` passes every rule.

    Order: the field allowlist, then showcase._scan_doc, then the extra rules. Every stage
    runs, so a message lists all the rules that fail. Messages hold rule names and paths only.
    """
    problems: list[str] = []
    structural: list[str] = []
    _matches(doc, _schema(), (), structural)
    if structural:
        problems.append(
            f"explorer.json: {len(structural)} field allowlist violation(s), first: {structural[0]}"
        )
    clean = _clean_keys(doc, (), problems)
    problems += _scan_doc("explorer.json", clean)
    for path, _last, is_key, text in _walk(clean):
        is_source = (
            not is_key
            and len(path) == 3
            and path[0] == "generated_from"
            and isinstance(path[1], int)
            and path[2] in ("sha", "path")
        )
        for rule in extra_rules(text, account_id, long_run=not is_source):
            problems.append(f"explorer.json: {rule} at {showcase._path_text(path)}")
    if problems:
        unique = list(dict.fromkeys(problems))
        shown = "; ".join(unique[:12])
        more = f" (and {len(unique) - 12} more)" if len(unique) > 12 else ""
        raise RedactionError(f"redaction gate failed: {shown}{more}")


# ---- reading inputs -------------------------------------------------------------------


def _no_constant(_name):
    raise ValueError("not finite")


def _read(path: Path, root: Path):
    """(parsed JSON, source entry). Raises _Drop('unreadable'). NaN and Infinity are refused."""
    try:
        if not path.is_file() or path.stat().st_size > config.MAX_RECORD_BYTES:
            raise ValueError("unreadable")
        data = path.read_bytes()
        doc = json.loads(data.decode("utf-8"), parse_constant=_no_constant)
    except (OSError, ValueError, RecursionError):  # UnicodeDecodeError is a ValueError
        raise _Drop("unreadable") from None
    return doc, showcase._source(path, root, data)


def _must_read(path: Path, root: Path, what: str):
    try:
        return _read(path, root)
    except _Drop:
        raise ShowcaseError(f"cannot read {what}") from None


def _num(value, *, signed: bool = False) -> bool:
    return (
        type(value) in (int, float)
        and math.isfinite(value)
        and abs(value) <= MAX_NUMBER
        and (signed or value >= 0)
    )


def _count_unknown(rec: dict, known, counts: Counter) -> None:
    counts["unknown_field"] += sum(1 for key in rec if key not in known)


def _iso_from(dt: datetime) -> str:
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _minute(text) -> str | None:
    """`YYYY-MM-DDTHH:MMZ` for a UTC timestamp text (seconds allowed), else None."""
    if not isinstance(text, str):
        return None
    match = _TIME.fullmatch(text)
    if not match:
        return None
    y, mo, d, h, mi = (int(x) for x in match.groups())
    try:
        datetime(y, mo, d, h, mi)
    except ValueError:
        return None
    return f"{y:04d}-{mo:02d}-{d:02d}T{h:02d}:{mi:02d}Z"


def _when(minute: str) -> datetime:
    return datetime.strptime(minute, "%Y-%m-%dT%H:%MZ").replace(tzinfo=UTC)


# ---- checks ---------------------------------------------------------------------------


def _check_entries(entries, allowed, counts: Counter) -> list[dict]:
    """[{name, status}] sorted by name: the worst status for a name wins.

    A name not in `allowed` (after a [dt=...] suffix is removed) is counted and not kept.
    """
    worst: dict[str, str] = {}
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict):
            counts["bad_check"] += 1
            continue
        name = entry.get("name")
        stripped = _DT_SUFFIX.sub("", name) if isinstance(name, str) else None
        if stripped is None or stripped not in allowed:
            counts["unknown_check_name"] += 1
            continue
        if entry.get("passed") is True:
            status = "pass"
        elif entry.get("severity") in ("warn", "warning"):
            status = "warn"
        else:
            status = "fail"
        if _RANK[status] >= _RANK[worst.get(stripped, "pass")]:
            worst[stripped] = status
    if len(worst) > MAX_CHECKS:
        raise ShowcaseError("a run has more checks than the cap")
    return [{"name": name, "status": worst[name]} for name in sorted(worst)]


# ---- the runs -------------------------------------------------------------------------

_SCALE_FACTS = (
    ("Events processed", "events", "events_processed"),
    ("Events per second", "events per second", "events_per_second"),
    ("Run seconds", "seconds", "run_seconds"),
    ("Cost", "usd", "cost_usd"),
    ("Cost per million events", "usd per million events", "cost_usd_per_million_events"),
    ("Data check errors", "count", "dq_errors"),
    ("Data check warnings", "count", "dq_warnings"),
)


def _scale(rec: dict, row: dict, counts: Counter):
    facts = [
        {"label": label, "value": row[key], "unit": unit}
        for label, unit, key in _SCALE_FACTS
        if row[key] is not None
    ]
    entries = records.dig(rec, "data_quality", "checks")
    run = {
        "id": row["execution"],
        "family": "scale",
        "kind": row["kind"],
        "status": row["status"],
        "start": row["start"],
        "end": row["end"],
        "size_events": row["events_processed"],
        "run_seconds": row["run_seconds"],
        "events_per_second": row["events_per_second"],
        "cost_usd": row["cost_usd"],
        "cost_estimated": row["cost_estimated"],
        "dq": {
            "passed": row["dq_passed"],
            "errors": row["dq_errors"],
            "warnings": row["dq_warnings"],
        },
        "steps": [{"state": s["state"], "seconds": s["seconds"]} for s in row["steps"]],
        "detail_ref": row["execution"],
    }
    detail = {"facts": facts, "checks": _check_entries(entries, SCALE_CHECKS, counts)}
    return run, detail


def _fact(rec: dict, field: str, spec, counts: Counter):
    """The value of one launch fact, or raise _Drop('bad_field'). None: an optional gap."""
    _label, _unit, how = spec
    value = rec.get(field)
    if value is None and how.endswith("?"):
        return None
    if how in ("num", "num?"):
        ok = _num(value) and type(value) is not bool
    elif how in ("bytes", "bytes?"):
        # Shown in decimal gigabytes: an exact byte count can be a bare 12-digit run, which
        # orchestration/verify_scan.py reads as a possible account ID.
        ok = _num(value) and type(value) is not bool
        value = value / 1e9 if ok else None
    elif how == "yn":
        ok = type(value) is bool
        value = "yes" if value else "no"
    elif how == "code":
        ok = (type(value) is int and 0 <= value <= 255) or (
            isinstance(value, str) and _CODE.fullmatch(value) is not None
        )
        value = int(value) if ok else None
    elif how == "numstr":
        ok = isinstance(value, str) and _GB.fullmatch(value) is not None
        value = float(value) if ok else None
    else:  # a bug in this file, not in the data
        raise AssertionError(how)
    if not ok:
        raise _Drop("bad_field")
    return value


def _facts(rec: dict, table: dict, counts: Counter) -> list[dict]:
    out = []
    for field, spec in table.items():
        value = _fact(rec, field, spec, counts)
        if value is not None:
            out.append({"label": spec[0], "value": value, "unit": spec[1]})
    return out


def _launch_dq(directory: Path, name: str, root: Path, counts: Counter, sources: list):
    """(dq, facts, checks) from dq-rerun.json, or an empty result. Never drops the run."""
    empty = ({"passed": None, "errors": None, "warnings": None}, [], [])
    path = directory / "dq-rerun.json"
    if not path.exists():
        return empty
    try:
        rec, source = _read(path, root)
    except _Drop:
        counts["unreadable"] += 1
        return empty
    if not isinstance(rec, dict):
        counts["unreadable"] += 1
        return empty
    if rec.get("run_id") != name:
        counts["id_mismatch"] += 1
        return empty
    _count_unknown(rec, DQ_KEYS, counts)
    passed, errors, warnings = rec.get("passed"), rec.get("errors"), rec.get("warnings")
    if (
        type(passed) is not bool
        or not all(_num(v) and type(v) is not bool for v in (errors, warnings))
        or not all(
            _num(rec.get(k)) and type(rec.get(k)) is not bool for k in ("bytes_scanned", "seconds")
        )
    ):
        counts["bad_field"] += 1
        return empty
    sources.append(source)
    facts = [
        {"label": "Data check scanned", "value": rec["bytes_scanned"] / 1e9, "unit": "gb"},
        {"label": "Data check seconds", "value": rec["seconds"], "unit": "seconds"},
    ]
    return (
        {"passed": passed, "errors": errors, "warnings": warnings},
        facts,
        _check_entries(rec.get("checks"), LAUNCH_CHECKS, counts),
    )


def _launch_run(directory: Path, root: Path, counts: Counter, sources: list):
    name = directory.name
    if DL_NAME.fullmatch(name):
        shape = "dl"
    elif S_NAME.fullmatch(name):
        shape = "s"
    else:
        raise _Drop("unknown_shape")
    if _DIGITS_12.search(name):
        raise _Drop("id_digit_run")
    rec, source = _read(directory / "run.json", root)
    if not isinstance(rec, dict):
        raise _Drop("unreadable")
    if rec.get("run_id") != name:
        raise _Drop("id_mismatch")
    if shape == "dl":
        run, detail = _launch_dl(rec, name, directory, root, counts, sources)
    else:
        run, detail = _launch_s(rec, name, counts)
    sources.append(source)
    return run, detail


def _launch_dl(rec, name, directory, root, counts, sources):
    kind = DL_KINDS.get(rec.get("kind")) if isinstance(rec.get("kind"), str) else None
    if kind is None:
        raise _Drop("unknown_kind")
    status = DL_STAGES.get(rec.get("stage")) if isinstance(rec.get("stage"), str) else None
    if status is None:
        raise _Drop("unknown_status")
    started = rec.get("started")
    match = _STARTED.fullmatch(started) if isinstance(started, str) else None
    if match is None:
        raise _Drop("bad_timestamp")
    try:
        start = _iso_from(datetime(*(int(x) for x in match.groups()), tzinfo=UTC))
    except ValueError:
        raise _Drop("bad_timestamp") from None
    facts = _facts(rec, DL_FACTS, counts)
    _count_unknown(rec, (*DL_IDENT, *DL_FACTS), counts)
    dq, dq_facts, checks = _launch_dq(directory, name, root, counts, sources)
    run = {
        "id": name,
        "family": "launch",
        "kind": kind,
        "status": status,
        "start": start,
        "end": None,
        "size_events": rec["events_requested"],
        "run_seconds": None,
        "events_per_second": None,
        "cost_usd": None,
        "cost_estimated": None,
        "dq": dq,
        "steps": [],
        "detail_ref": name,
    }
    return run, {"facts": facts + dq_facts, "checks": checks}


def _ms_to_iso(value) -> str:
    if type(value) is not int or not 10**12 <= value < 10**13:
        raise _Drop("bad_timestamp")
    return _iso_from(datetime.fromtimestamp(value // 1000, UTC))


def _launch_s(rec, name, counts):
    scenario = (
        S_SCENARIOS.get(rec.get("scenario")) if isinstance(rec.get("scenario"), str) else None
    )
    if scenario is None:
        raise _Drop("unknown_kind")
    start_ms, end_ms = rec.get("window_start_ms"), rec.get("window_end_ms")
    start, end = _ms_to_iso(start_ms), _ms_to_iso(end_ms)
    if end_ms < start_ms:
        raise _Drop("bad_timestamp")
    if type(rec.get("k6_complete")) is not bool:
        raise _Drop("bad_field")
    by_type = rec.get("k6_requests_by_type")
    if not isinstance(by_type, dict) or list(by_type) != list(S_K6_TYPES):
        raise _Drop("bad_field")
    if not all(_num(by_type[k]) and type(by_type[k]) is int for k in S_K6_TYPES):
        raise _Drop("bad_field")
    _count_unknown(rec, (*S_IDENT, *S_FACTS), counts)
    facts: list[dict] = []
    for field, spec in S_FACTS.items():
        value = _fact(rec, field, spec, counts)
        if value is not None:
            facts.append({"label": spec[0], "value": value, "unit": spec[1]})
        if field == "k6_requests" and value is not None:
            facts += [
                {"label": f"k6 {kind} requests", "value": by_type[kind], "unit": "requests"}
                for kind in S_K6_TYPES
            ]
    facts.append(
        {"label": "Window seconds", "value": (end_ms - start_ms) / 1000, "unit": "seconds"}
    )
    run = {
        "id": name,
        "family": "launch",
        "kind": scenario,
        "status": "COMPLETE" if rec["k6_complete"] else "INCOMPLETE",
        "start": start,
        "end": end,
        "size_events": None,
        "run_seconds": None,
        "events_per_second": None,
        "cost_usd": None,
        "cost_estimated": None,
        "dq": {"passed": None, "errors": None, "warnings": None},
        "steps": [],
        "detail_ref": name,
    }
    return run, {"facts": facts, "checks": []}


def _launch_runs(root: Path, counts: Counter, sources: list):
    base = root / LAUNCH_REL
    if not base.is_dir():
        return []
    try:
        dirs = sorted(p for p in base.iterdir() if p.is_dir())
    except OSError as exc:
        raise ShowcaseError("cannot list the launch run records") from exc
    if len(dirs) > MAX_RUNS:
        raise ShowcaseError("more launch run directories than the cap")
    out = []
    for directory in dirs:
        try:
            out.append(_launch_run(directory, root, counts, sources))
        except _Drop as drop:
            counts[drop.reason] += 1
    return out


# ---- the replay -----------------------------------------------------------------------


def _row(raw, spec: dict, counts: Counter):
    if not isinstance(raw, dict):
        counts["bad_row"] += 1
        return None
    _count_unknown(raw, spec["rows"], counts)
    row = {}
    for field, how in spec["rows"].items():
        value = raw.get(field)
        if how == "issuer":
            ok = isinstance(value, str) and ISSUER.fullmatch(value) is not None
        elif how == "minute":
            ok = isinstance(value, str) and MINUTE.fullmatch(value) is not None
        else:
            ok = _num(value) and type(value) is not bool
        if not ok:
            counts["bad_row"] += 1
            return None
        row[field] = value
    return row


def _step(n: int, entry, counts: Counter):
    if not isinstance(entry, dict):
        counts["bad_step"] += 1
        return None
    name = entry.get("name")
    spec = TOOLS.get(name) if isinstance(name, str) else None
    if spec is None:
        counts["unknown_tool"] += 1
        return None
    _count_unknown(entry, ("args", "id", "name", "result"), counts)
    args = entry.get("args")
    if not isinstance(args, dict):
        counts["bad_arg"] += 1
        return None
    _count_unknown(args, spec["args"], counts)
    parts = []
    for key in spec["args"]:
        if key in args:
            value = args[key]
            if not isinstance(value, str) or ISSUER.fullmatch(value) is None:
                counts["bad_arg"] += 1
                return None
            parts.append(f"{key}={value}")
    result = entry.get("result")
    if not isinstance(result, dict) or not isinstance(result.get("rows"), list):
        counts["bad_result"] += 1
        return None
    _count_unknown(result, ("rows", "issuer") if spec["issuer"] else ("rows",), counts)
    issuer = result.get("issuer") if spec["issuer"] else None
    if issuer is not None and (not isinstance(issuer, str) or ISSUER.fullmatch(issuer) is None):
        counts["bad_result"] += 1
        issuer = None
    rows = [r for r in (_row(raw, spec, counts) for raw in result["rows"]) if r is not None]
    rows.sort(key=lambda r: r[spec["sort"]])
    counts["rows_over_cap"] += max(0, len(rows) - MAX_ROWS)
    return {
        "n": n,
        "tool": name,
        "args_summary": ", ".join(parts) or "none",
        "result_summary": {"issuer": issuer, "row_count": len(rows), "rows": rows[:MAX_ROWS]},
    }


def _answer(raw, counts: Counter):
    """The cleaned model answer, or None (counted). A rule hit in the note drops the note."""
    if raw is None:
        return None
    if not isinstance(raw, dict) or type(raw.get("finding")) is not bool:
        counts["bad_answer"] += 1
        return None
    issuer, kind, start = raw.get("issuer"), raw.get("type"), raw.get("start")
    if (
        (issuer is not None and not (isinstance(issuer, str) and ISSUER.fullmatch(issuer)))
        or (kind is not None and kind not in TYPES)
        or (start is not None and _minute(start) != start)
        or not isinstance(raw.get("numbers"), list)
    ):
        counts["bad_answer"] += 1
        return None
    note = raw.get("note")
    if note is not None:
        cleaned = clean_text(note)
        if cleaned is None:
            counts["note_rule_hit"] += 1
        note = cleaned
    numbers = []
    for item in raw["numbers"][:MAX_NUMBERS]:
        label = clean_text(item.get("label")) if isinstance(item, dict) else None
        cite = item.get("cite") if isinstance(item, dict) else None
        value = item.get("value") if isinstance(item, dict) else None
        if (
            label is None
            or not (isinstance(cite, str) and CITE.fullmatch(cite))
            or not (_num(value, signed=True) and type(value) is not bool)
        ):
            counts["bad_number"] += 1
            continue
        numbers.append({"label": label, "value": value, "cite": cite})
    counts["bad_number"] += max(0, len(raw["numbers"]) - MAX_NUMBERS)
    return {
        "finding": raw["finding"],
        "issuer": issuer,
        "type": kind,
        "start": start,
        "note": note,
        "numbers": numbers,
    }


def _truth(root: Path, counts: Counter, sources: list) -> list[dict]:
    doc, source = _must_read(root / FROZEN_REL / "truth.json", root, "the frozen truth file")
    sources.append(source)
    if not isinstance(doc, dict):
        raise ShowcaseError("the frozen truth file is malformed")
    items = []
    for kind, key in (("incident", "incidents"), ("clean", "clean_windows")):
        for raw in doc.get(key) if isinstance(doc.get(key), list) else []:
            ok = isinstance(raw, dict)
            start = _minute(raw.get("start")) if ok else None
            end = _minute(raw.get("end")) if ok else None
            item_id, issuer = (raw.get("id"), raw.get("issuer")) if ok else (None, None)
            item_type, grade = (
                (raw.get("type"), raw.get("grade")) if kind == "incident" else (None, None)
            )
            if (
                not ok
                or start is None
                or end is None
                or not isinstance(item_id, str)
                or not TRUTH_ID.fullmatch(item_id)
                or not isinstance(issuer, str)
                or not ISSUER.fullmatch(issuer)
                or (kind == "incident" and (item_type not in TYPES or grade not in GRADES))
            ):
                counts["bad_truth"] += 1
                continue
            items.append(
                {
                    "id": item_id,
                    "kind": kind,
                    "issuer": issuer,
                    "type": item_type,
                    "grade": grade,
                    "start": start,
                    "end": end,
                }
            )
    return sorted(items, key=lambda t: (t["start"], t["id"]))


def _windows(root: Path, counts: Counter, sources: list) -> list[dict]:
    frozen = root / FROZEN_REL
    doc, source = _must_read(frozen / "windows.json", root, "the frozen windows file")
    sources.append(source)
    listed = doc.get("windows") if isinstance(doc, dict) else None
    if not isinstance(listed, list):
        raise ShowcaseError("the frozen windows file is malformed")
    if len(listed) > MAX_WINDOWS:
        raise ShowcaseError("more replay windows than the cap")
    truth = _truth(root, counts, sources)
    out, seen = [], set()
    for entry in listed:
        ok = isinstance(entry, dict)
        wid = entry.get("id") if ok else None
        lo = _minute(entry.get("from")) if ok else None
        hi = _minute(entry.get("to")) if ok else None
        if not (isinstance(wid, str) and WINDOW_ID.fullmatch(wid)) or lo is None or hi is None:
            counts["bad_window_record"] += 1
            continue
        if wid in seen:
            counts["duplicate_id"] += 1
            continue
        try:
            rec, rec_source = _read(frozen / "records" / f"{wid}.json", root)
        except _Drop:
            counts["bad_window_record"] += 1
            continue
        status, stop = (
            (rec.get("status"), rec.get("stop_reason")) if isinstance(rec, dict) else (0, 0)
        )
        transcript = rec.get("transcript") if isinstance(rec, dict) else None
        if (
            not isinstance(rec, dict)
            or rec.get("window_id") != wid
            or status not in ("answered", "stopped")
            or not (stop is None or (isinstance(stop, str) and WORD.fullmatch(stop)))
            or not isinstance(transcript, list)
        ):
            counts["bad_window_record"] += 1
            continue
        if len(transcript) > MAX_STEPS:
            raise ShowcaseError("a replay window has more steps than the cap")
        seen.add(wid)
        sources.append(rec_source)
        _count_unknown(
            rec,
            ("raw_answer", "schema", "status", "stop_reason", "transcript", "usage", "window_id"),
            counts,
        )
        steps = [s for s in (_step(i + 1, e, counts) for i, e in enumerate(transcript)) if s]
        lo_t, hi_t = _when(lo), _when(hi)
        out.append(
            {
                "id": wid,
                "from": lo,
                "to": hi,
                "truth": [t for t in truth if _when(t["start"]) < hi_t and _when(t["end"]) > lo_t],
                "status": status,
                "stop_reason": stop,
                "steps": steps,
                "answer": _answer(rec.get("raw_answer"), counts),
                "synthetic": True,
                "fictional": True,
            }
        )
    return sorted(out, key=lambda w: w["id"])


def _stats(raw) -> dict:
    spread = raw["start_error_min"]
    return {
        "correct": raw["correct"],
        "correct_high": raw["correct_high"],
        "false_findings": raw["false_findings"],
        "misses_by_reason": dict(sorted(raw["misses_by_reason"].items())),
        "start_error_min": {k: spread[k] for k in ("max", "median", "n")},
    }


def _report(root: Path, sources: list) -> dict:
    doc, source = _must_read(root / REPORT_REL, root, "the frozen triage report")
    sources.append(source)
    try:
        misses = [
            {
                "window": m["window"],
                "issuer": m["issuer"],
                "type": m["type"],
                "grade": m["grade"],
                "reason": m["reason"],
                "synthetic": True,
                "fictional": True,
            }
            for m in doc["agent_misses"]
        ]
        counts = doc["counts"]
        return {
            "counts": {k: counts[k] for k in ("clean_windows", "high_incidents", "incidents")},
            "agent": _stats(doc["agent"]),
            "b0": _stats(doc["b0"]),
            "b1": _stats(doc["b1"]),
            "misses": sorted(
                misses, key=lambda m: (str(m["window"]), str(m["issuer"]), str(m["type"]))
            ),
        }
    except (KeyError, TypeError, AttributeError, ValueError) as exc:
        raise ShowcaseError("the frozen triage report is malformed") from exc


def _calibration(root: Path, counts: Counter, sources: list) -> list[dict]:
    out = []
    directory = root / CALIBRATION_REL
    files = sorted(directory.glob("calibration*.json")) if directory.is_dir() else []
    for path in files:
        try:
            rec, source = _read(path, root)
        except _Drop:
            counts["bad_calibration"] += 1
            continue
        met = rec.get("preregistered_met") if isinstance(rec, dict) else None
        payments, rate = (
            (rec.get("payments"), rec.get("b0_high_rate")) if isinstance(rec, dict) else (0, 0)
        )
        if (
            not isinstance(met, dict)
            or not all(isinstance(k, str) and type(v) is bool for k, v in met.items())
            or type(payments) is not int
            or not (_num(rate) and type(rate) is not bool)
        ):
            counts["bad_calibration"] += 1
            continue
        sources.append(source)
        out.append(
            {
                "name": path.stem,
                "payments": payments,
                "b0_high_rate": rate,
                "preregistered_met": dict(sorted(met.items())),
                "synthetic": True,
                "fictional": True,
            }
        )
    return sorted(out, key=lambda c: c["name"])


# ---- the build ------------------------------------------------------------------------


def _normalize(node):
    """Floats round to 6 digits and a whole float becomes an int, so 6104.0 equals 6104."""
    if isinstance(node, dict):
        return {k: _normalize(v) for k, v in node.items()}
    if isinstance(node, list):
        return [_normalize(v) for v in node]
    if type(node) is float:
        rounded = round(node, ROUND)
        return int(rounded) if rounded.is_integer() else rounded
    return node


def _account_id() -> str | None:
    value = os.environ.get("CERBERUS_ACCOUNT_ID")
    if not value:
        return None
    if re.fullmatch(r"\d{12}", value) is None:
        raise ShowcaseError("CERBERUS_ACCOUNT_ID must be exactly 12 digits")
    return value


def build_doc(root: Path = REPO) -> dict:
    """The explorer document. Pure: it reads git files and writes nothing."""
    root = Path(root)
    counts: Counter = Counter()
    sources: list[dict] = []
    converted, scale_sources, scale_drops = load_runs(root / SCALE_REL, root)
    if not converted:
        raise ShowcaseError("no scale run record could be converted")
    counts.update({k: v for k, v in scale_drops.items() if v})
    sources += scale_sources
    entries = [_scale(rec, row, counts) for rec, row in converted]
    entries += _launch_runs(root, counts, sources)

    runs, detail, seen = [], {}, set()
    for run, one in sorted(entries, key=lambda e: e[0]["id"]):
        if run["id"] in seen:
            counts["duplicate_id"] += 1
            continue
        seen.add(run["id"])
        runs.append(run)
        detail[run["id"]] = one
    if len(runs) > MAX_RUNS:
        raise ShowcaseError("more runs than the cap")
    # Newest first. The sort is stable, so ties stay in id order and a run with no start is last.
    runs.sort(key=lambda r: r["start"] or "", reverse=True)
    ends = [r["end"] for r in runs if r["end"] is not None]
    if not ends:
        raise ShowcaseError("no run has an end time")

    windows = _windows(root, counts, sources)
    report = _report(root, sources)
    calibration = _calibration(root, counts, sources)
    doc = {
        "schema_version": SCHEMA_VERSION,
        "generated_from": sorted({s["path"]: s for s in sources}.values(), key=lambda s: s["path"]),
        "generated_at": max(ends),
        "labels": {"run": RUN_LABEL, "replay": REPLAY_LABEL, "persona": PERSONA_LABEL},
        "runs": runs,
        "detail": dict(sorted(detail.items())),
        "replay": {
            "label": REPLAY_LABEL,
            "persona_label": PERSONA_LABEL,
            "source_label": SOURCE_LABEL,
            "windows": windows,
            "report": report,
            "calibration": calibration,
        },
        "e1_live": {"published": False},
        "dropped": dict(sorted((k, v) for k, v in counts.items() if v)),
    }
    return _normalize(doc)


def build(root: Path = REPO) -> bytes:
    """The bytes of explorer.json. Raises ShowcaseError (RedactionError for a gate failure)."""
    doc = build_doc(root)
    gate(doc, _account_id())
    try:
        data = _dump(doc)
    except ValueError as exc:  # NaN or Infinity
        raise ShowcaseError("the document holds a number that is not finite") from exc
    if len(data) > MAX_FILE_BYTES:
        raise ShowcaseError("explorer.json is over its size cap")
    return data


def is_stale(out_dir: Path, data: bytes) -> bool:
    path = Path(out_dir) / FILE
    return not path.is_file() or path.read_bytes() != data


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="cerberus_landing.explorer")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument(
        "--check", action="store_true", help="fail if the committed explorer.json is stale"
    )
    args = parser.parse_args(argv)
    try:
        data = build(REPO)
    except ShowcaseError as exc:
        print(f"explorer build failed: {exc}", file=sys.stderr)
        return 1
    if args.check:
        if is_stale(args.out, data):
            print(f"{FILE} is stale or hand-edited; run `make explorer-snapshot`", file=sys.stderr)
            return 1
        print(f"{FILE} is up to date")
        return 0
    try:
        write_atomic(args.out, {FILE: data}, prune_comparison=False)
    except OSError as exc:
        print(f"explorer write failed: {exc}", file=sys.stderr)
        return 1
    print(f"wrote {FILE} to {args.out} ({len(data)} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
