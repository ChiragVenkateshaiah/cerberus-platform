"""The security snapshot: data contract, gate and generator (ADR 0037 amendment, step 21.9f).

    python -m cerberus_landing.security --pip-audit FILE ... [--npm-audit FILE]
        [--codeql FILE] [--playwright FILE] [--tool-version NAME=V] [--tool-exit NAME=N]
        [--states FILE] --commit-sha SHA [--date ISO] [--out FILE] [--check]
    (make security-snapshot)

Writes observability/showcase/security.json from tool result files. Offline: it reads only the
files named on the command line and runs no program. The Makefile passes the commit sha. Nothing
auto-commits. A tool with no input file is recorded as `ran: false`; a result is never invented.

Rules (the amendment, decisions D6 and D13):
- The wording is ours. A scanner's title, message or description never enters the snapshot. Only
  fixed-shape fields are taken: rule id, severity, an advisory id (GHSA or CVE only), a package
  name, and, for a fixed or accepted finding, a repo-relative path and a line.
- An open finding carries no location. The repository is public.
- `gate()` has the shape of explorer.gate: a field allowlist, showcase._scan_doc, then extra
  rules. It fails closed (raises RedactionError) in the generator, in `make verify` and when the
  app server loads the file.
- Zero findings mean "the tool reported 0". The snapshot never says "clean" or "secure".
"""

import argparse
import hashlib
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

SCHEMA_VERSION = 1
MAX_FINDINGS = 500
MAX_FILE_BYTES = 262144
MAX_INPUT_BYTES = 8 * 1024 * 1024
MAX_PR = 99999

TOOLS = ("codeql", "pip-audit", "npm-audit", "playwright-csp")
SEVERITIES = ("critical", "high", "medium", "low", "unknown")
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
        if ran.get(f["tool"]) is not True:
            problems.append(f"security.json: a finding from a tool that did not run at {where}")
    finding_ids = set(ids)
    for i, s in enumerate(doc["summary"]):
        if any(x not in finding_ids for x in s["finding_ids"]):
            problems.append(f"security.json: summary cites an unknown finding at summary[{i}]")
    for t in doc["tools"]:
        if not t["ran"] and t["exit_code"] is not None:
            problems.append("security.json: a tool that did not run has an exit code")
    if doc["counts"] != _counts(findings, doc["counts"].get("dropped", 0)):
        problems.append("security.json: counts do not equal the findings")


def gate(doc) -> None:
    """Fail closed: raise RedactionError unless `doc` passes every rule.

    Order: the field allowlist, then showcase._scan_doc, then the extra rules (no absolute path,
    no URL, no 12-digit id, the explorer text rules, the length caps in the patterns, no location
    on an open finding, counts equal to the findings). Every stage runs, so a message lists all the
    rules that fail. Messages hold rule names and paths only, never a value.
    """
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


def finding_id(tool: str, rule_id: str, location_key: str) -> str:
    return hashlib.sha256(f"{tool}\0{rule_id}\0{location_key}".encode()).hexdigest()


def _raw(tool, rule_id, severity, *, advisory=None, package=None, location=None, state="open"):
    # One shape for every tool. `location_key` feeds the id only; `location` is kept for a
    # finding that is fixed or accepted.
    where = f"{location[0]}:{location[1]}" if location else f"{package}@{advisory}"
    return {
        "id": finding_id(tool, rule_id, where),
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


def parse_npm_audit(doc) -> tuple[list[dict], int]:
    """Findings from `npm audit --json` (report version 2). Only the `via` objects count."""
    vulns = doc.get("vulnerabilities") if isinstance(doc, dict) else None
    if not isinstance(vulns, dict):
        raise ShowcaseError("the npm audit file has no vulnerabilities object")
    out, dropped = [], 0
    for entry in vulns.values():
        for via in entry.get("via", []) if isinstance(entry, dict) else []:
            if not isinstance(
                via, dict
            ):  # a string names another package: its own entry has the advisory
                continue
            package = _package(via.get("name"))
            if package is None:
                dropped += 1
                continue
            out.append(
                _raw(
                    "npm-audit",
                    "vulnerable-dependency",
                    _sev(via.get("severity")),
                    advisory=_advisory(via.get("url"), via.get("source")),
                    package=package,
                )
            )
    return out, dropped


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
                row["id"] = finding_id(
                    "codeql", rule_id, f"alert{number}" if type(number) is int else "alert"
                )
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
    npm_audit=None,
    codeql: list | None = None,
    playwright=None,
    versions: dict | None = None,
    exits: dict | None = None,
    states: dict | None = None,
) -> dict:
    """The snapshot document. Pure: no clock, no file. Raises RedactionError if the gate fails."""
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
        if c is not None and (type(c) is not int or not 0 <= c <= 255):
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
        }
    )
    if npm_audit is not None:
        found, d = parse_npm_audit(npm_audit)
        rows += found
        dropped += d
    tools.append(
        {
            "name": "npm-audit",
            "version": ver("npm-audit"),
            "ran": npm_audit is not None,
            "exit_code": code("npm-audit") if npm_audit is not None else None,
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
        }
    )
    if playwright is not None:
        pw_version, pw_code = playwright
        tools.append(
            {"name": "playwright-csp", "version": pw_version, "ran": True, "exit_code": pw_code}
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
            {"name": "playwright-csp", "version": "unknown", "ran": False, "exit_code": None}
        )
    tools.sort(key=lambda t: TOOLS.index(t["name"]))

    unique: dict[str, dict] = {}
    for row in rows:
        unique.setdefault(row["id"], row)
    findings = []
    for row in sorted(
        unique.values(), key=lambda r: (TOOLS.index(r["tool"]), r["rule_id"], r["id"])
    ):
        loc, state = row["_location"], row["state"]
        fixed_in_pr = accepted_reason = None
        mark = states.get(row["id"])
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
            "advisory_id": row["advisory_id"],
            "package": row["package"],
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
    parser.add_argument("--npm-audit", type=Path)
    parser.add_argument("--codeql", type=Path)
    parser.add_argument("--playwright", type=Path)
    parser.add_argument("--tool-version", action="append", default=[])
    parser.add_argument("--tool-exit", action="append", default=[])
    parser.add_argument("--states", type=Path, default=DEFAULT_OUT / STATES_FILE)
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
        sha = args.commit_sha or ""  # the Makefile passes it; an empty value fails the gate
        date = args.date or datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        doc = build(
            commit_sha=sha,
            generated_at=date,
            pip_audit=[_read_json(p, "pip-audit") for p in args.pip_audit] or None,
            npm_audit=_read_json(args.npm_audit, "npm audit") if args.npm_audit else None,
            codeql=_read_json(args.codeql, "code-scanning", many=True) if args.codeql else None,
            playwright=parse_playwright(_read_json(args.playwright, "playwright"))
            if args.playwright
            else None,
            versions=_kv(args.tool_version, "--tool-version"),
            exits=_kv(args.tool_exit, "--tool-exit"),
            states=read_states(args.states),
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
