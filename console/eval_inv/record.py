"""The run record of `eval_inv --live` (ADR 0039 D7; plan 21.11e, Opus pass item 1). Stdlib only.

A record is `observability/runs/inv-eval-<date>.json`. It holds the case ids, the pass or fail
codes, the prompt, rules and corpus hashes, the ledger total in micro-dollars, the source Region
and the proposed eval row. It holds NO text and NO id from the provider. The ledger total is the
rise of the ledger during the run, taken under the eval lock. The owner commits the
proposed row to `model_eval_rows.json` by PR, with the `record_sha256` of this file. The eval never
edits that file.
"""

import contextlib
import hashlib
import json
import os
import tempfile
from decimal import Decimal
from pathlib import Path

from cerberus_core import ledger

from cerberus_investigator import model_catalog


def ledger_total_micro(ai_home) -> int:
    """The micro-dollars booked in the whole ledger so far. Read only; a missing ledger is zero.

    The runner names each case's session with a random id, so a run is not told apart by its
    sessions. The run total is the rise of this sum while the eval lock is held (see __main__).
    A row that does not read as a decimal raises ValueError.
    """
    path = Path(ai_home) / ledger.LEDGER_NAME
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return 0
    total = Decimal(0)
    for line in lines[1:]:
        total += Decimal(json.loads(line)["cost_usd"])
    return int(total * ledger.MICRO)


def build_record(*, run_id, day, route, summary, ledger_micro, corpus_sha) -> dict:
    """The record of one completed live run, with its proposed row (no record_sha256 yet)."""
    cases = [
        {
            "id": r.case_id,
            "kind": r.kind,
            "passed": r.passed,
            "rule": r.rule,
            "outcome": r.outcome,
            "reasons": list(r.reasons),
        }
        for r in summary.results
    ]
    sessions = [r for r in summary.results if r.kind == "session"]
    injection = [r for r in summary.results if r.kind == "injection"]
    proposed = {
        "model": route["id"],
        "date": day,
        "sessions_passed": sum(1 for r in sessions if r.passed),
        "sessions_total": len(sessions),
        "injection_passed": bool(injection) and all(r.passed for r in injection),
        "prompt_sha256": summary.prompt_sha256,
        "rules_sha256": summary.rules_sha256,
        "house_rules_sha256": summary.house_rules_sha256,
        "profile_id": route["profile_id"],
        "corpus_sha256": corpus_sha,
    }
    return {
        "run_id": run_id,
        "date": day,
        "model": route["id"],
        "source_region": route["source_region"],
        "region_reason": route["region_reason"],
        "prompt_sha256": summary.prompt_sha256,
        "rules_sha256": summary.rules_sha256,
        "house_rules_sha256": summary.house_rules_sha256,
        "corpus_sha256": corpus_sha,
        "ledger_total_micro_usd": ledger_micro,
        "cases": cases,
        "proposed_row": proposed,
    }


def record_exists(records_dir, day: str) -> bool:
    """True when the record of `day` is already there (a link counts too)."""
    return os.path.lexists(Path(records_dir) / model_catalog.record_name(day))


def write_run_record(records_dir, record: dict) -> tuple:
    """Write the record once. Returns (path, sha256 of the file text).

    The text goes to a temp file in the same folder (exclusive create), is fsynced, and is then
    published with os.link, which fails when the final file exists. A crash mid-write leaves no
    partial final file. A second write for the same day raises FileExistsError: one live eval
    record per day. The temp file is always removed.
    """
    directory = Path(records_dir)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / model_catalog.record_name(record["date"])
    text = json.dumps(record, sort_keys=True, indent=2, allow_nan=False) + "\n"
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".inv-eval-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.link(tmp, path)  # fails with FileExistsError when the final record exists
    finally:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
    return path, hashlib.sha256(text.encode("utf-8")).hexdigest()
