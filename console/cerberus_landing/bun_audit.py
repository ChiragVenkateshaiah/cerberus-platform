"""The bun-audit parser for the security snapshot (lane D). Pure: it runs no program.

`bun audit --json` prints a report that maps each package name to a list of advisories. This
module turns that text into the counts-only document that `security.parse_bun_counts` accepts:
the tool version, the UTC date, the exit code and the count per severity. Package names,
advisory ids, titles and URLs are read only to count them. They never reach the document.

The collector that runs `bun` is orchestration/bun_audit_collect.py (the console never runs a
program, ADR 0024 rule 5).
"""

import json

from cerberus_landing import security

REASONS = security.BUN_REASONS


def failed(version: str, date: str, reason: str) -> dict:
    """A `ran: false` document with a fixed reason. No count, no exit code."""
    return {"ran": False, "version": version, "date": date, "reason": reason}


def summarize(text: str, exit_code: int, version: str, date: str) -> dict:
    """Counts from the `bun audit --json` text.

    Exit 0 means no findings and exit 1 means findings; both are results. Any other exit is a
    failed run. A report that is not JSON, or is not an object of lists, is `bad_output`. A list
    entry that is not an object is counted as dropped.
    """
    if exit_code not in (0, 1):
        return failed(version, date, "failed")
    try:
        report = json.loads(text, parse_constant=security._no_constant)
    except (ValueError, RecursionError):
        return failed(version, date, "bad_output")
    if not isinstance(report, dict) or not all(isinstance(v, list) for v in report.values()):
        return failed(version, date, "bad_output")
    counts = dict.fromkeys(security.SEVERITY_KEYS, 0)
    dropped = 0
    for advisories in report.values():
        for advisory in advisories:
            if not isinstance(advisory, dict):
                dropped += 1
                continue
            counts[security._sev(advisory.get("severity"))] += 1
    return {
        "ran": True,
        "version": version,
        "date": date,
        "exit_code": exit_code,
        "counts": counts,
        "dropped": dropped,
    }
