"""The security snapshot: data contract, gate and generator (ADR 0037 amendment, step 21.9f).

    python -m cerberus_landing.security --pip-audit FILE ... [--bun-audit FILE]
        [--codeql FILE] [--playwright FILE] [--tool-version NAME=V] [--tool-exit NAME=N]
        [--states FILE] [--id-key-file FILE] --commit-sha SHA [--date ISO] [--out FILE] [--check]
    (make security-snapshot)

Writes observability/showcase/security.json from tool result files. Offline: it reads only the
files named on the command line and runs no program. The Makefile passes the commit sha. Nothing
auto-commits. A tool with no input file is recorded as `ran: false`; a result is never invented.

Rules (the amendment, decisions D6 and D13):
- The wording is ours. A scanner's title, message or description never enters the snapshot. Only
  fixed-shape fields are taken: rule id, severity, an advisory id (GHSA or CVE only), a package
  name, and, for a fixed or accepted finding, a repo-relative path and a line.
- The repository is public, so an open finding carries NO location, NO package and NO advisory
  id (owner rule, 2026-12-11). They appear only once the finding is fixed or accepted.
- A finding `id` is HMAC-SHA256 (tool, rule, location) under an owner-local key. It is opaque:
  nobody without the key can confirm a guess, and the gate cannot check it beyond its shape. The
  key is read from `--id-key-file` (default ~/.config/cerberus/security-id.key). It is never
  committed. The file must be mode 0600 and hold at least 32 bytes (base64 or raw). Create it:
  mkdir -p ~/.config/cerberus && head -c 32 /dev/urandom | base64 > \
    ~/.config/cerberus/security-id.key && chmod 600 ~/.config/cerberus/security-id.key
  The states file keeps these ids. If the key is lost, the ids change and the states-file mapping
  breaks: back the key up. `--check` and `make verify` do not need the key.
- `gate()` has the shape of explorer.gate: a field allowlist, showcase._scan_doc, then extra
  rules. It fails closed (raises RedactionError) in the generator, in `make verify` and when the
  app server loads the file.
- Zero findings mean "the tool reported 0". The snapshot never says "clean" or "secure".
"""

import argparse
import base64
import binascii
import hashlib
import hmac
import json
import os
import re
import sys
import tempfile
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

from cerberus_landing import explorer, showcase
from cerberus_landing.showcase import RedactionError, ShowcaseError

REPO = Path(__file__).resolve().parents[2]
DEFAULT_OUT = REPO / "observability" / "showcase"
FILE = "security.json"
STATES_FILE = "security-states.json"
DEFAULT_KEY_FILE = Path("~/.config/cerberus/security-id.key")
KEY_MIN_BYTES = 32
KEY_HELP = (
    "the id key is missing or not usable. Create it: mkdir -p ~/.config/cerberus && "
    "head -c 32 /dev/urandom | base64 > ~/.config/cerberus/security-id.key && "
    "chmod 600 ~/.config/cerberus/security-id.key"
)

SCHEMA_VERSION = 1
MAX_FINDINGS = 500
MAX_FILE_BYTES = 262144
MAX_INPUT_BYTES = 8 * 1024 * 1024
MAX_PR = 99999

TOOLS = ("codeql", "pip-audit", "bun-audit", "playwright-csp")
SEVERITIES = ("critical", "high", "medium", "low", "unknown")
SEVERITY_KEYS = SEVERITIES  # the counts file uses the same five keys
# Why a tool did not run. `not_collected`: no result file was given. The rest come from the
# bun-audit counts file (bun_audit.py). A tool that ran has no reason.
TOOL_REASONS = ("not_collected", "missing", "failed", "timeout", "bad_output")
BUN_REASONS = TOOL_REASONS[1:]
STATES = ("open", "fixed", "accepted")
ACCEPTED_REASONS = (
    "false_positive",
    "not_reachable",
    "dev_only",
    "no_fix_available",
    "risk_accepted",
)
# The fixed text keys. The screen (21.9g) owns the wording for each key.
TEXT_KEYS = (
    "tool_reported",
    "tool_not_run",
    "open_findings",
    "fixed_findings",
    "accepted_findings",
)
# Repo-relative locations are allowed only under these top-level directories.
PATH_ROOTS = (
    ".github",
    "agents",
    "console",
    "docs",
    "observability",
    "orchestration",
    "terraform",
    "tools",
    "transform",
)

_HEX64 = r"[0-9a-f]{64}"
_DATE = r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"
_SHA40 = r"[0-9a-f]{40}"
_VERSION = r"[0-9A-Za-z][0-9A-Za-z.+_~-]{0,31}"
_PACKAGE = r"(@[a-z0-9][a-z0-9._-]*/)?[A-Za-z0-9][A-Za-z0-9._-]*"
_RULE = r"[A-Za-z0-9][A-Za-z0-9._/-]{0,79}"
_ADVISORY = r"GHSA(-[23456789cfghjmpqrvwx]{4}){3}|CVE-\d{4}-\d{4,7}"
_PATH = (
    r"(?:"
    + "|".join(re.escape(r) for r in PATH_ROOTS)
    + r")/(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_./-]{0,198}"
)
_VERSION_RE = re.compile(_VERSION)
_PACKAGE_RE = re.compile(_PACKAGE)
_RULE_RE = re.compile(_RULE)
_ADVISORY_RE = re.compile(_ADVISORY)
_PATH_RE = re.compile(_PATH)
_HEX64_RE = re.compile(_HEX64)
_SHA40_RE = re.compile(_SHA40)
_DATE_RE = re.compile(_DATE)
_ADVISORY_FIND = re.compile(r"GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}|CVE-\d{4}-\d{4,7}")

_STR, _ENUM, _OBJ, _LIST = showcase._str, showcase._enum, showcase._obj, showcase._list
_INT, _BOOL, _OPT = showcase._INT, showcase._BOOL, showcase._opt


def _pkg_limited():
    return _STR(r"(?=.{1,100}$)" + _PACKAGE)


def _schema():
    tool = _OBJ(
        name=_ENUM(*TOOLS),
        version=_STR(_VERSION),
        ran=_BOOL,
        exit_code=_OPT(_INT),
        reason=_OPT(_ENUM(*TOOL_REASONS)),
    )
    location = _OBJ(path=_STR(_PATH), line=_INT)
    finding = _OBJ(
        id=_STR(_HEX64),
        tool=_ENUM(*TOOLS),
        rule_id=_STR(_RULE),
        severity=_ENUM(*SEVERITIES),
        state=_ENUM(*STATES),
        advisory_id=_OPT(_STR(_ADVISORY)),
        package=_OPT(_pkg_limited()),
        location=_OPT(location),
        fixed_in_pr=_OPT(_INT),
        accepted_reason=_OPT(_ENUM(*ACCEPTED_REASONS)),
    )
    counts = _OBJ(
        total=_INT,
        open=_INT,
        fixed=_INT,
        accepted=_INT,
        open_critical=_INT,
        open_high=_INT,
        open_medium=_INT,
        open_low=_INT,
        open_unknown=_INT,
        dropped=_INT,
    )
    summary = _OBJ(
        text_key=_ENUM(*TEXT_KEYS), tool=_OPT(_ENUM(*TOOLS)), finding_ids=_LIST(_STR(_HEX64))
    )
    return _OBJ(
        schema_version=("const", SCHEMA_VERSION),
        generated_at=showcase._ISO,
        commit_sha=_STR(_SHA40),
        tools=_LIST(tool),
        findings=_LIST(finding),
        counts=counts,
        summary=_LIST(summary),
    )


# ---- the gate ---------------------------------------------------------------------------

_ABS_OR_URL = (
    ("an absolute or home path", re.compile(r"^[/~\\]|^[A-Za-z]:[\\/]|\\")),
    ("a URL", re.compile(r"://|^www\.|\bhttps?:|\bftp:", re.I)),
)
_UNSAFE = re.compile(r"[^\x20-\x7e]")


def _scrubbed(doc):
    """A copy of `doc` where the sha256 ids and the commit sha are blanked, but only where the
    whole value is exactly hex. A 64-hex id may hold a 12-digit run by chance, so scan_doc must
    not see it. A value that is not exactly hex stays and fails both the schema and the scan."""
    if not isinstance(doc, dict):
        return doc
    out = dict(doc)
    if isinstance(out.get("commit_sha"), str) and _SHA40_RE.fullmatch(out["commit_sha"]):
        out["commit_sha"] = ""
    if isinstance(out.get("findings"), list):
        out["findings"] = [
            {**f, "id": ""}
            if isinstance(f, dict) and isinstance(f.get("id"), str) and _HEX64_RE.fullmatch(f["id"])
            else f
            for f in out["findings"]
        ]
    if isinstance(out.get("summary"), list):
        fixed = []
        for s in out["summary"]:
            ids = s.get("finding_ids") if isinstance(s, dict) else None
            if isinstance(ids, list):
                s = {
                    **s,
                    "finding_ids": [
                        "" if isinstance(i, str) and _HEX64_RE.fullmatch(i) else i for i in ids
                    ],
                }
            fixed.append(s)
        out["summary"] = fixed
    return out


def _semantic(doc, problems) -> None:
    """Rules that need the whole document. Run only when the shape is right."""
    findings = doc["findings"]
    if len(findings) > MAX_FINDINGS:
        problems.append(f"security.json: more than {MAX_FINDINGS} findings")
    ids = [f["id"] for f in findings]
    if len(set(ids)) != len(ids):
        problems.append("security.json: a finding id is repeated")
    names = [t["name"] for t in doc["tools"]]
    if len(set(names)) != len(names):
        problems.append("security.json: a tool is listed twice")
    ran = {t["name"]: t["ran"] for t in doc["tools"]}
    for i, f in enumerate(findings):
        where = f"findings[{i}]"
        if f["state"] == "open" and f["location"] is not None:
            problems.append(f"security.json: an open finding carries a location at {where}")
        if f["state"] == "fixed" and (
            f["fixed_in_pr"] is None or not 1 <= f["fixed_in_pr"] <= MAX_PR
        ):
            problems.append(f"security.json: a fixed finding needs fixed_in_pr at {where}")
        if f["state"] != "fixed" and f["fixed_in_pr"] is not None:
            problems.append(f"security.json: fixed_in_pr on a finding that is not fixed at {where}")
        if (f["state"] == "accepted") != (f["accepted_reason"] is not None):
            problems.append(f"security.json: accepted_reason does not match the state at {where}")
        if f["state"] == "open" and (f["package"] is not None or f["advisory_id"] is not None):
            problems.append(
                f"security.json: an open finding carries a package or advisory at {where}"
            )
        if ran.get(f["tool"]) is not True:
            problems.append(f"security.json: a finding from a tool that did not run at {where}")
    finding_ids = set(ids)
    for i, s in enumerate(doc["summary"]):
        where = f"summary[{i}]"
        if any(x not in finding_ids for x in s["finding_ids"]):
            problems.append(f"security.json: summary cites an unknown finding at {where}")
        key, tool = s["text_key"], s["tool"]
        if key in ("tool_reported", "tool_not_run"):
            if tool is None or tool not in ran:
                problems.append(f"security.json: a tool summary names no listed tool at {where}")
                continue
            if (key == "tool_reported") != (ran[tool] is True):
                problems.append(
                    f"security.json: summary key does not match the tool run at {where}"
                )
            want = sorted(f["id"] for f in findings if f["tool"] == tool)
        else:
            if tool is not None:
                problems.append(f"security.json: a state summary names a tool at {where}")
            state = key.removesuffix("_findings")
            want = sorted(f["id"] for f in findings if f["state"] == state)
        if sorted(s["finding_ids"]) != want:
            problems.append(f"security.json: summary ids differ from the findings at {where}")
    for t in doc["tools"]:
        if not t["ran"] and t["exit_code"] is not None:
            problems.append("security.json: a tool that did not run has an exit code")
        if t["ran"] and type(t["exit_code"]) is not int:
            problems.append("security.json: a tool that ran has no integer exit code")
        if t["ran"] and t["reason"] is not None:
            problems.append(f"security.json: a tool that ran has a reason: {t['name']}")
        if not t["ran"] and t["reason"] is None:
            problems.append(f"security.json: a tool that did not run has no reason: {t['name']}")
    if doc["counts"] != _counts(findings, doc["counts"].get("dropped", 0)):
        problems.append("security.json: counts do not equal the findings")


_SAFE_KEY = re.compile(r"[^A-Za-z0-9_.\[\]-]")


def _clean_keys(value):
    """A copy where every dict key has its unsafe characters replaced by `?`, so a hostile key
    cannot put a newline or a `::` workflow command into a message that names its path."""
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            name = _SAFE_KEY.sub("?", k) if isinstance(k, str) else "?"
            while name in out:
                name += "?"
            out[name] = _clean_keys(v)
        return out
    if isinstance(value, list):
        return [_clean_keys(v) for v in value]
    return value


def gate(doc) -> None:
    """Fail closed: raise RedactionError unless `doc` passes every rule.

    Order: the field allowlist, then showcase._scan_doc, then the extra rules (no absolute path,
    no URL, no 12-digit id, the explorer text rules, the length caps in the patterns, no location,
    package or advisory on an open finding, honest summaries, counts equal to the findings).
    Every stage runs, so a message lists all the rules that fail.
    Messages hold rule names and paths only, never a value.
    """
    doc = _clean_keys(doc)  # only the printed path text changes: an unsafe key stays an extra key
    problems: list[str] = []
    structural: list[str] = []
    showcase._matches(doc, _schema(), (), structural)
    if structural:
        problems.append(
            f"security.json: {len(structural)} field allowlist violation(s), first: {structural[0]}"
        )
    if not structural:
        _semantic(doc, problems)
    scan = _scrubbed(doc)
    problems += showcase._scan_doc("security.json", scan)
    account_id = explorer._account_id()
    for path, _last, is_key, text in showcase._walk(scan):
        rules = [name for name, pattern in _ABS_OR_URL if pattern.search(text)]
        if _UNSAFE.search(text):
            rules.append("a character outside printable ASCII")
        # A repo path is pattern-checked and may hold 32 or more token-like characters.
        is_path = (
            not is_key
            and len(path) == 4
            and path[0] == "findings"
            and path[2:] == ("location", "path")
        )
        rules += [
            r
            for r in explorer.extra_rules(text, account_id, long_run=not is_path)
            if r not in rules
        ]
        for rule in rules:
            kind = "key" if is_key else "value"
            problems.append(f"security.json: {rule} in a {kind} at {showcase._path_text(path)}")
    if problems:
        unique = list(dict.fromkeys(problems))
        shown = "; ".join(unique[:12])
        more = f" (and {len(unique) - 12} more)" if len(unique) > 12 else ""
        raise RedactionError(f"redaction gate failed: {shown}{more}")


# ---- reading inputs ---------------------------------------------------------------------


def _no_constant(_name):
    raise ValueError("not finite")


def _read_json(path: Path, what: str, *, many: bool = False):
    """Parsed JSON. With `many`, several concatenated JSON values (gh --paginate) become a list."""
    try:
        path = Path(path)
        if not path.is_file() or path.stat().st_size > MAX_INPUT_BYTES:
            raise ValueError("unreadable")
        text = path.read_bytes().decode("utf-8")
        decoder = json.JSONDecoder(parse_constant=_no_constant)
        value, end = decoder.raw_decode(text.lstrip())
        rest = text.lstrip()[end:].strip()
        if not many:
            if rest:
                raise ValueError("trailing data")
            return value
        values = [value]
        while rest:
            value, end = decoder.raw_decode(rest)
            values.append(value)
            rest = rest[end:].strip()
        return values
    except (OSError, ValueError, RecursionError):
        raise ShowcaseError(f"cannot read the {what} file") from None


def _sev(value) -> str:
    table = {
        "critical": "critical",
        "high": "high",
        "moderate": "medium",
        "medium": "medium",
        "low": "low",
        "info": "low",
    }
    return table.get(value.lower(), "unknown") if isinstance(value, str) else "unknown"


def _advisory(*candidates) -> str | None:
    """The first GHSA or CVE id found in the candidates. Only the id is kept, never the rest."""
    for c in candidates:
        if isinstance(c, str):
            m = _ADVISORY_FIND.search(c)
            if m and _ADVISORY_RE.fullmatch(m.group(0)):
                return m.group(0)
    return None


def _package(name) -> str | None:
    if isinstance(name, str) and len(name) <= 100 and _PACKAGE_RE.fullmatch(name):
        return name
    return None


def finding_id(key: bytes, tool: str, rule_id: str, location_key: str) -> str:
    """HMAC-SHA256 under the owner-local key: opaque, so a guess cannot be confirmed."""
    return hmac.new(key, f"{tool}\0{rule_id}\0{location_key}".encode(), hashlib.sha256).hexdigest()


def load_id_key(path: Path) -> bytes:
    """The owner-local key. Refuse (fixed message) if missing, not 0600, or under 32 bytes."""
    try:
        path = Path(path).expanduser()
        st = path.stat()
        if not path.is_file() or st.st_mode & 0o077:
            raise ValueError("unusable")
        text = path.read_bytes().strip()
        try:
            key = base64.b64decode(text, validate=True)
        except (binascii.Error, ValueError):
            key = text
        if len(key) < KEY_MIN_BYTES:
            raise ValueError("short")
    except (OSError, ValueError):
        raise ShowcaseError(KEY_HELP) from None
    return key


def _raw(tool, rule_id, severity, *, advisory=None, package=None, location=None, state="open"):
    # One shape for every tool. `_where` feeds the id (in build, with the key) only; `location`,
    # `package` and `advisory` are published only for a finding that is fixed or accepted.
    where = f"{location[0]}:{location[1]}" if location else f"{package}@{advisory}"
    return {
        "_where": where,
        "tool": tool,
        "rule_id": rule_id,
        "severity": severity,
        "state": state,
        "advisory_id": advisory,
        "package": package,
        "_location": location,
    }


def parse_pip_audit(docs) -> tuple[list[dict], int]:
    """Findings from `pip-audit -f json` documents, and a count of dropped entries."""
    out, dropped = [], 0
    for doc in docs:
        deps = doc.get("dependencies") if isinstance(doc, dict) else None
        if not isinstance(deps, list):
            raise ShowcaseError("the pip-audit file has no dependency list")
        for dep in deps:
            vulns = dep.get("vulns") if isinstance(dep, dict) else None
            if not isinstance(vulns, list):
                continue
            package = _package(dep.get("name"))
            for v in vulns:
                ids = [v.get("id")] if isinstance(v, dict) else []
                if isinstance(v, dict) and isinstance(v.get("aliases"), list):
                    ids += v["aliases"]
                advisory = _advisory(*sorted(i for i in ids if isinstance(i, str)))
                if package is None:
                    dropped += 1
                    continue
                out.append(
                    _raw(
                        "pip-audit",
                        "vulnerable-dependency",
                        "unknown",
                        advisory=advisory,
                        package=package,
                    )
                )
    return out, dropped


def parse_bun_counts(doc) -> dict:
    """The bun-audit counts file (written by bun_audit.py). Counts only, and strict: any other
    shape raises ShowcaseError. It holds no package name, advisory id, title or URL."""
    if not isinstance(doc, dict) or not isinstance(doc.get("ran"), bool):
        raise ShowcaseError("the bun-audit file has no ran flag")
    version, date = doc.get("version"), doc.get("date")
    if not (isinstance(version, str) and _VERSION_RE.fullmatch(version)):
        raise ShowcaseError("the bun-audit version is not allowed")
    if not (isinstance(date, str) and _DATE_RE.fullmatch(date)):
        raise ShowcaseError("the bun-audit date is not allowed")
    try:  # the regex shape is not enough: 2026-99-99 must fail too
        datetime.strptime(date, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        raise ShowcaseError("the bun-audit date is not a real date") from None
    if doc["ran"] is False:
        if set(doc) != {"ran", "version", "date", "reason"} or doc["reason"] not in BUN_REASONS:
            raise ShowcaseError("the bun-audit file has a bad reason")
        return dict(doc)
    counts, dropped = doc.get("counts"), doc.get("dropped")
    if set(doc) != {"ran", "version", "date", "exit_code", "counts", "dropped"}:
        raise ShowcaseError("the bun-audit file has the wrong fields")
    if type(doc["exit_code"]) is not int or doc["exit_code"] not in (0, 1):
        raise ShowcaseError("the bun-audit exit code is not allowed")
    if not isinstance(counts, dict) or set(counts) != set(SEVERITY_KEYS):
        raise ShowcaseError("the bun-audit counts have the wrong keys")
    if not all(type(n) is int and 0 <= n <= MAX_FINDINGS for n in counts.values()):
        raise ShowcaseError("the bun-audit counts are not whole numbers in range")
    if sum(counts.values()) > MAX_FINDINGS:
        raise ShowcaseError("the bun-audit counts are over the finding cap")
    if type(dropped) is not int or dropped < 0:
        raise ShowcaseError("the bun-audit dropped count is not allowed")
    return dict(doc)


def parse_codeql(docs) -> tuple[list[dict], int, str | None]:
    """Findings from the code-scanning alerts JSON (gh api --paginate): rows, drops, version."""
    out, dropped, version = [], 0, None
    for page in docs:
        if not isinstance(page, list):
            raise ShowcaseError("the code-scanning file is not an alert list")
        for alert in page:
            rule = alert.get("rule") if isinstance(alert, dict) else None
            rule_id = rule.get("id") if isinstance(rule, dict) else None
            if not isinstance(rule_id, str) or not _RULE_RE.fullmatch(rule_id):
                dropped += 1
                continue
            sev = _sev(rule.get("security_severity_level") or rule.get("severity"))
            loc = None
            inst = alert.get("most_recent_instance")
            raw_loc = inst.get("location") if isinstance(inst, dict) else None
            if isinstance(raw_loc, dict):
                path, line = raw_loc.get("path"), raw_loc.get("start_line")
                if (
                    isinstance(path, str)
                    and _PATH_RE.fullmatch(path)
                    and type(line) is int
                    and line >= 0
                ):
                    loc = (path, line)
            tool = alert.get("tool")
            ver = tool.get("version") if isinstance(tool, dict) else None
            if version is None and isinstance(ver, str) and _VERSION_RE.fullmatch(ver):
                version = ver
            state = "fixed" if alert.get("state") == "fixed" else "open"
            row = _raw("codeql", rule_id, sev, location=loc, state=state)
            if loc is None:
                # No usable location, so the id would repeat. Use the alert number instead.
                number = alert.get("number")
                row["_where"] = f"alert{number}" if type(number) is int else "alert"
            out.append(row)
    return out, dropped, version


def parse_playwright(doc) -> tuple[str, int]:
    """(version, exit_code) from the e2e result file: {"version": "1.66.0", "exit_code": 0}."""
    if not isinstance(doc, dict) or set(doc) != {"version", "exit_code"}:
        raise ShowcaseError("the playwright file must hold exactly version and exit_code")
    version, code = doc["version"], doc["exit_code"]
    if not isinstance(version, str) or not _VERSION_RE.fullmatch(version):
        raise ShowcaseError("the playwright version is not allowed")
    if type(code) is not int or not 0 <= code <= 255:
        raise ShowcaseError("the playwright exit code is not allowed")
    return version, code


def read_states(path: Path | None) -> dict[str, dict]:
    """The hand-written states file: {"states": [{id, state, fixed_in_pr or accepted_reason}]}."""
    if path is None or not Path(path).exists():
        return {}
    doc = _read_json(path, "states")
    rows = doc.get("states") if isinstance(doc, dict) and set(doc) == {"states"} else None
    if not isinstance(rows, list):
        raise ShowcaseError("the states file must be an object with one key, states")
    out: dict[str, dict] = {}
    for row in rows:
        if (
            not isinstance(row, dict)
            or not isinstance(row.get("id"), str)
            or not _HEX64_RE.fullmatch(row["id"])
        ):
            raise ShowcaseError("a state entry has no valid id")
        state = row.get("state")
        if state == "fixed" and set(row) == {"id", "state", "fixed_in_pr"}:
            pr = row["fixed_in_pr"]
            if type(pr) is not int or not 1 <= pr <= MAX_PR:
                raise ShowcaseError("a fixed state entry needs a pull request number")
        elif state == "accepted" and set(row) == {"id", "state", "accepted_reason"}:
            if row["accepted_reason"] not in ACCEPTED_REASONS:
                raise ShowcaseError("an accepted state entry has an unknown reason")
        else:
            raise ShowcaseError("a state entry has the wrong fields")
        if row["id"] in out:
            raise ShowcaseError("a state entry id is repeated")
        out[row["id"]] = row
    return out


# ---- building ----------------------------------------------------------------------------


def _counts(findings, dropped: int) -> dict:
    states = Counter(f["state"] for f in findings)
    open_sev = Counter(f["severity"] for f in findings if f["state"] == "open")
    return {
        "total": len(findings),
        "open": states["open"],
        "fixed": states["fixed"],
        "accepted": states["accepted"],
        "open_critical": open_sev["critical"],
        "open_high": open_sev["high"],
        "open_medium": open_sev["medium"],
        "open_low": open_sev["low"],
        "open_unknown": open_sev["unknown"],
        "dropped": dropped,
    }


def _summary(tools, findings) -> list[dict]:
    out = []
    for t in tools:
        ids = sorted(f["id"] for f in findings if f["tool"] == t["name"])
        out.append(
            {
                "text_key": "tool_reported" if t["ran"] else "tool_not_run",
                "tool": t["name"],
                "finding_ids": ids,
            }
        )
    for key, state in (
        ("open_findings", "open"),
        ("fixed_findings", "fixed"),
        ("accepted_findings", "accepted"),
    ):
        out.append(
            {
                "text_key": key,
                "tool": None,
                "finding_ids": sorted(f["id"] for f in findings if f["state"] == state),
            }
        )
    return out


def build(
    *,
    commit_sha: str,
    generated_at: str,
    pip_audit: list | None = None,
    bun_audit: dict | None = None,
    codeql: list | None = None,
    playwright=None,
    versions: dict | None = None,
    exits: dict | None = None,
    states: dict | None = None,
    id_key: bytes,
) -> dict:
    """The snapshot document. Pure: no clock, no file. Raises RedactionError if the gate fails.
    `id_key` is the owner-local HMAC key for the finding ids (see the module docstring)."""
    if not isinstance(id_key, bytes) or len(id_key) < KEY_MIN_BYTES:
        raise ShowcaseError(KEY_HELP)
    versions, exits, states = versions or {}, exits or {}, states or {}
    rows: list[dict] = []
    tools: list[dict] = []
    dropped = 0

    def ver(name, default="unknown"):
        v = versions.get(name, default)
        if not isinstance(v, str) or not _VERSION_RE.fullmatch(v):
            raise ShowcaseError(f"the {name} version is not allowed")
        return v

    def code(name):
        c = exits.get(name)
        if c is None:
            raise ShowcaseError(f"--tool-exit {name}=N is required for a tool that ran")
        if type(c) is not int or not 0 <= c <= 255:
            raise ShowcaseError(f"the {name} exit code is not allowed")
        return c

    if pip_audit:
        found, d = parse_pip_audit(pip_audit)
        rows += found
        dropped += d
    tools.append(
        {
            "name": "pip-audit",
            "version": ver("pip-audit"),
            "ran": bool(pip_audit),
            "exit_code": code("pip-audit") if pip_audit else None,
            "reason": None if pip_audit else "not_collected",
        }
    )
    bun = parse_bun_counts(bun_audit) if bun_audit is not None else None
    if bun is not None and bun["ran"]:
        for sev in SEVERITY_KEYS:
            for i in range(bun["counts"][sev]):
                # Counts only: no package, advisory or location. The id is keyed by severity and
                # index, so a states entry never applies to a bun-audit row (see the loop below).
                row = _raw("bun-audit", "vulnerable-dependency", sev)
                row["_where"] = f"{sev}:{i}"
                rows.append(row)
        dropped += bun["dropped"]
    if bun is None:
        bun_row = ("unknown", False, None, "not_collected")
    elif bun["ran"]:
        bun_row = (bun["version"], True, bun["exit_code"], None)
    else:
        bun_row = (bun["version"], False, None, bun["reason"])
    tools.append(
        {
            "name": "bun-audit",
            "version": bun_row[0],
            "ran": bun_row[1],
            "exit_code": bun_row[2],
            "reason": bun_row[3],
        }
    )
    cq_version = None
    if codeql is not None:
        found, d, cq_version = parse_codeql(codeql)
        rows += found
        dropped += d
    tools.append(
        {
            "name": "codeql",
            "version": ver("codeql", cq_version or "unknown") if codeql is not None else "unknown",
            "ran": codeql is not None,
            "exit_code": code("codeql") if codeql is not None else None,
            "reason": None if codeql is not None else "not_collected",
        }
    )
    if playwright is not None:
        pw_version, pw_code = playwright
        tools.append(
            {
                "name": "playwright-csp",
                "version": pw_version,
                "ran": True,
                "exit_code": pw_code,
                "reason": None,
            }
        )
        if pw_code != 0:
            rows.append(
                _raw(
                    "playwright-csp",
                    "e2e-suite-failed",
                    "high",
                    location=None,
                    package=None,
                    advisory=None,
                )
            )
    else:
        tools.append(
            {
                "name": "playwright-csp",
                "version": "unknown",
                "ran": False,
                "exit_code": None,
                "reason": "not_collected",
            }
        )
    tools.sort(key=lambda t: TOOLS.index(t["name"]))

    unique: dict[str, dict] = {}
    for row in rows:
        row["id"] = finding_id(id_key, row["tool"], row["rule_id"], row["_where"])
        unique.setdefault(row["id"], row)
    findings = []
    for row in sorted(
        unique.values(), key=lambda r: (TOOLS.index(r["tool"]), r["rule_id"], r["id"])
    ):
        loc, state = row["_location"], row["state"]
        fixed_in_pr = accepted_reason = None
        # A bun-audit row is a count, not an advisory, so a states entry never names it.
        mark = None if row["tool"] == "bun-audit" else states.get(row["id"])
        if mark is not None:
            state = mark["state"]
            fixed_in_pr = mark.get("fixed_in_pr")
            accepted_reason = mark.get("accepted_reason")
        if state == "fixed" and fixed_in_pr is None:
            state = "open"  # the input says fixed but no pull request names the fix
        # A location only when the finding is fixed or accepted; open findings never carry one.
        location = {"path": loc[0], "line": loc[1]} if loc and state != "open" else None
        entry = {  # the key order is the schema order
            "id": row["id"],
            "tool": row["tool"],
            "rule_id": row["rule_id"],
            "severity": row["severity"],
            "state": state,
            # Open: no package, no advisory, no location (the repository is public).
            "advisory_id": row["advisory_id"] if state != "open" else None,
            "package": row["package"] if state != "open" else None,
            "location": location,
            "fixed_in_pr": fixed_in_pr,
            "accepted_reason": accepted_reason,
        }
        findings.append(entry)
    doc = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": generated_at,
        "commit_sha": commit_sha,
        "tools": tools,
        "findings": findings,
        "counts": _counts(findings, dropped),
        "summary": _summary(tools, findings),
    }
    gate(doc)
    return doc


def render(doc) -> bytes:
    return (json.dumps(doc, indent=2, ensure_ascii=True, allow_nan=False) + "\n").encode()


def write_atomic(path: Path, data: bytes) -> None:
    """Write beside the target, then rename: a failure leaves the old file as it was."""
    path = Path(path)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".security-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


# ---- the committed file ------------------------------------------------------------------


def check_committed(path: Path = DEFAULT_OUT / FILE) -> dict:
    """Read the committed snapshot and run the gate. Raises ShowcaseError on a failure."""
    try:
        raw = Path(path).read_bytes()
        if len(raw) > MAX_FILE_BYTES:
            raise ShowcaseError("security.json is over its size cap")
        doc = json.loads(raw, parse_constant=_no_constant)
    except (OSError, ValueError, RecursionError):
        raise ShowcaseError("cannot read security.json") from None
    gate(doc)
    return doc


# ---- the command line --------------------------------------------------------------------


def _kv(items, what):
    out = {}
    for item in items or []:
        name, sep, value = item.partition("=")
        if not sep or name not in TOOLS:
            raise ShowcaseError(f"{what} must be NAME=VALUE with a known tool name")
        out[name] = int(value) if what == "--tool-exit" and value.isdigit() else value
    return out


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="cerberus_landing.security", allow_abbrev=False)
    parser.add_argument("--pip-audit", action="append", default=[], type=Path)
    parser.add_argument("--bun-audit", type=Path)  # the counts file: make security-collect-bun
    parser.add_argument("--codeql", type=Path)
    parser.add_argument("--playwright", type=Path)
    parser.add_argument("--tool-version", action="append", default=[])
    parser.add_argument("--tool-exit", action="append", default=[])
    parser.add_argument("--states", type=Path, default=DEFAULT_OUT / STATES_FILE)
    parser.add_argument("--id-key-file", type=Path, default=DEFAULT_KEY_FILE)
    parser.add_argument("--commit-sha")
    parser.add_argument("--date")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT / FILE)
    parser.add_argument(
        "--check", action="store_true", help="gate the committed file; write nothing"
    )
    args = parser.parse_args(argv)
    try:
        if args.check:
            check_committed(args.out)
            print(f"{args.out.name}: passes the gate")
            return 0
        id_key = load_id_key(args.id_key_file)  # first: refuse before reading any input
        sha = args.commit_sha or ""  # the Makefile passes it; an empty value fails the gate
        date = args.date or datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        doc = build(
            commit_sha=sha,
            generated_at=date,
            pip_audit=[_read_json(p, "pip-audit") for p in args.pip_audit] or None,
            bun_audit=_read_json(args.bun_audit, "bun-audit") if args.bun_audit else None,
            codeql=_read_json(args.codeql, "code-scanning", many=True) if args.codeql else None,
            playwright=parse_playwright(_read_json(args.playwright, "playwright"))
            if args.playwright
            else None,
            versions=_kv(args.tool_version, "--tool-version"),
            exits=_kv(args.tool_exit, "--tool-exit"),
            states=read_states(args.states),
            id_key=id_key,
        )
        write_atomic(args.out, render(doc))
    except ShowcaseError as exc:  # RedactionError is a ShowcaseError; nothing was written
        print(f"security snapshot refused: {exc}", file=sys.stderr)
        return 1
    c = doc["counts"]
    print(f"wrote {args.out.name}: {c['total']} finding(s), {c['open']} open (nothing committed)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
