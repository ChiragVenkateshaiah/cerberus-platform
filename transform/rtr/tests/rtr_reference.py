"""18.6: a pure-Python reference of the rtr silver, gold, reconciliation and data-quality
rules in transform/dbt_rtr. The tests run it on a small generator sample and on corrupted
copies. It is a model of the SQL, not the SQL: the (U) items in the dbt models stay
unproved until the owner runs them on Athena.

Counts and invariants only. Nothing here depends on a generator byte, so a generator change
(pass 5) does not break it.
"""

import json
import re
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

# The same literals as the dbt tests (tests/assert_rtr_event_formats.sql, schema.yml). The
# test file checks that the SQL and YAML still contain them.
UETR_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
PURPOSE_RE = re.compile(r"^[A-Z]{4}$")
PURPOSE_CODES = frozenset({"SUPP", "GDDS", "SALA", "RENT", "BEXP", "TRAD", "OTHR"})
EVENT_TYPES = frozenset({"pacs.008", "pacs.002"})
STATUSES = frozenset({"ACSC", "RJCT", "PDNG"})
WINDOW_FIRST = date(2026, 11, 22)
WINDOW_LAST = date(2026, 12, 6)

# ADR 0032 payload keys (Amendment), copied as a literal list on purpose.
PAYLOAD_KEYS = {
    "pacs.008": frozenset(
        {
            "message_id",
            "end_to_end_id",
            "amount",
            "currency",
            "debtor_agent",
            "creditor_agent",
            "debtor_account",
            "creditor_account",
            "remittance_text",
            "uetr",
            "interbank_settlement_date",
            "purpose_code",
        }
    ),
}
PAYLOAD_KEYS["pacs.002"] = PAYLOAD_KEYS["pacs.008"] | {"status", "reason_code"}
ENVELOPE_KEYS = frozenset(
    {
        "event_id",
        "event_family",
        "event_type",
        "occurred_at",
        "ingested_at",
        "schema_version",
        "payload",
    }
)


def _ts(text: str) -> datetime:
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%S.%fZ")


# --- Bronze and the load gate ---------------------------------------------------
def read_bronze(run_dir) -> list:
    """Every bronze row of a run, with run_id and dt taken from the path (as the table does)."""
    run_dir = Path(run_dir)
    run_id = run_dir.name.split("=", 1)[1]
    rows = []
    for path in sorted(run_dir.glob("dt=*/part-*.json")):
        dt = path.parent.name.split("=", 1)[1]
        for line in path.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            row["_run_id"], row["_dt"] = run_id, dt
            rows.append(row)
    return rows


def load_gate(run_dir) -> list:
    """The load gate (rtr_load.py in PR B): the manifest must exist and match the files.

    Returns a list of problems; an empty list means the run may load.
    """
    run_dir = Path(run_dir)
    manifest_path = run_dir / "_manifest.json"
    if not manifest_path.is_file():
        return ["no _manifest.json"]
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    problems = []
    listed = {f["path"]: f for f in manifest["files"]}
    found = {f"{p.parent.name}/{p.name}": p for p in run_dir.glob("dt=*/part-*.json")}
    if set(listed) != set(found):
        problems.append("file list differs from the manifest")
    for name in sorted(set(listed) & set(found)):
        if found[name].stat().st_size != listed[name]["bytes"]:
            problems.append(f"bytes differ for {name}")
        lines = found[name].read_text(encoding="utf-8").count("\n")
        if lines != listed[name]["events"]:
            problems.append(f"event count differs for {name}")
    if sum(f["events"] for f in manifest["files"]) != manifest["events"]["total"]:
        problems.append("manifest events do not add up")
    return problems


# --- Silver ----------------------------------------------------------------------
def silver_rows(bronze: list, run_ids) -> list:
    """The silver select: rtr rows of the given run ids, flattened (no remittance_text)."""
    out = []
    for r in bronze:
        if r["event_family"] != "rtr" or r["_run_id"] not in run_ids:
            continue
        p = r["payload"]
        out.append(
            {
                "event_id": r["event_id"],
                "run_id": r["_run_id"],
                "event_date": date.fromisoformat(r["_dt"]),
                "event_type": r["event_type"],
                "occurred_at": _ts(r["occurred_at"]),
                "ingested_at": _ts(r["ingested_at"]),
                "message_id": p.get("message_id"),
                "end_to_end_id": p.get("end_to_end_id"),
                "uetr": p.get("uetr"),
                "amount": Decimal(p["amount"]),
                "currency": p.get("currency"),
                "debtor_agent": p.get("debtor_agent"),
                "creditor_agent": p.get("creditor_agent"),
                "debtor_account": p.get("debtor_account"),
                "creditor_account": p.get("creditor_account"),
                "interbank_settlement_date": date.fromisoformat(p["interbank_settlement_date"]),
                "purpose_code": p.get("purpose_code"),
                "status": p.get("status"),
                "reason_code": p.get("reason_code"),
            }
        )
    return out


def silver_merge(table: dict, bronze: list, run_ids) -> int:
    """One incremental run: skip run ids already in the table, merge on event_id.

    `table` maps event_id to row. Returns the number of rows the merge changed or added.
    """
    done = {row["run_id"] for row in table.values()}
    todo = [r for r in run_ids if r not in done]
    if not run_ids:
        raise ValueError("var rtr_run_ids is empty")
    changed = 0
    for row in silver_rows(bronze, set(todo)):
        if table.get(row["event_id"]) != row:
            changed += 1
        table[row["event_id"]] = row
    return changed


# --- Gold -------------------------------------------------------------------------
def gold_payments(silver: list) -> list:
    p2 = {(r["run_id"], r["end_to_end_id"]): r for r in silver if r["event_type"] == "pacs.002"}
    out = []
    for r in silver:
        if r["event_type"] != "pacs.008":
            continue
        s = p2.get((r["run_id"], r["end_to_end_id"]))
        out.append(
            {
                "run_id": r["run_id"],
                "end_to_end_id": r["end_to_end_id"],
                "uetr": r["uetr"],
                "message_id_008": r["message_id"],
                "message_id_002": s["message_id"] if s else None,
                "interbank_settlement_date": r["interbank_settlement_date"],
                "debtor_agent": r["debtor_agent"],
                "creditor_agent": r["creditor_agent"],
                "debtor_account": r["debtor_account"],
                "creditor_account": r["creditor_account"],
                "amount": r["amount"],
                "purpose_code": r["purpose_code"],
                "submitted_at": r["occurred_at"],
                "status_at": s["occurred_at"] if s else None,
                "status": s["status"] if s else None,
                "reason_code": s["reason_code"] if s else None,
            }
        )
    return out


def gold_participant_day(payments: list) -> list:
    groups = defaultdict(list)
    for p in payments:
        groups[(p["run_id"], p["debtor_agent"], p["interbank_settlement_date"])].append(p)
    out = []
    for (run_id, participant, day), ps in sorted(groups.items()):
        rejected = sum(1 for p in ps if p["status"] == "RJCT")
        out.append(
            {
                "run_id": run_id,
                "participant": participant,
                "interbank_settlement_date": day,
                "pacs008_count": len(ps),
                "pacs002_count": sum(1 for p in ps if p["message_id_002"] is not None),
                "accepted_count": sum(1 for p in ps if p["status"] == "ACSC"),
                "rejected_count": rejected,
                "pending_count": sum(1 for p in ps if p["status"] == "PDNG"),
                "no_status_count": sum(1 for p in ps if p["message_id_002"] is None),
                "amount_sent": sum((p["amount"] for p in ps), Decimal(0)),
                "reject_rate": rejected / len(ps),
            }
        )
    return out


def gold_debtor_profile(payments: list) -> list:
    groups = defaultdict(list)
    for p in payments:
        groups[(p["run_id"], p["debtor_account"])].append(p)
    out = []
    for (run_id, account), ps in sorted(groups.items()):
        amounts = [p["amount"] for p in ps]
        rejected = sum(1 for p in ps if p["status"] == "RJCT")
        out.append(
            {
                "run_id": run_id,
                "debtor_account": account,
                "payment_count": len(ps),
                "mean_amount": sum(amounts, Decimal(0)) / len(ps),
                "max_amount": max(amounts),
                "distinct_creditors": len({p["creditor_account"] for p in ps}),
                "rejected_count": rejected,
                "reject_rate": rejected / len(ps),
            }
        )
    return out


def reconciliation(silver: list, payments: list, days: list) -> list:
    """The L2 diffs of fct_rtr_reconciliation, one row per run_id."""
    out = []
    for run_id in sorted({r["run_id"] for r in silver}):  # driven from silver, like the SQL
        s = [r for r in silver if r["run_id"] == run_id]
        g = [p for p in payments if p["run_id"] == run_id]
        d = [x for x in days if x["run_id"] == run_id]
        s8 = sum(1 for r in s if r["event_type"] == "pacs.008")
        s2 = sum(1 for r in s if r["event_type"] == "pacs.002")
        g2 = sum(1 for p in g if p["message_id_002"] is not None)
        out.append(
            {
                "run_id": run_id,
                "silver_events": len(s),
                "silver_pacs008": s8,
                "silver_pacs002": s2,
                "gold_payments": len(g),
                "gold_with_status": g2,
                "payments_diff": s8 - len(g),
                "orphan_status_count": s2 - g2,
                "payments_without_status": s8 - g2,
                "participant_day_008_diff": s8 - sum(x["pacs008_count"] for x in d),
                "participant_day_002_diff": s2 - sum(x["pacs002_count"] for x in d),
                "amount_diff": sum(
                    (r["amount"] for r in s if r["event_type"] == "pacs.008"), Decimal(0)
                )
                - sum((p["amount"] for p in g), Decimal(0)),
            }
        )
    return out


# --- Data-quality rules -------------------------------------------------------------
def dq_violations(silver: list) -> dict:
    """The silver data-quality rules as counts of violating rows (0 = pass)."""
    ids = [r["event_id"] for r in silver]
    pair = defaultdict(int)
    uetrs = defaultdict(set)
    for r in silver:
        pair[(r["uetr"], r["event_type"])] += 1
        uetrs[(r["run_id"], r["end_to_end_id"])].add(r["uetr"])
    return {
        "event_id_null": sum(1 for i in ids if not i),
        "event_id_duplicate": len(ids) - len(set(ids)),
        "uetr_event_type_duplicate": sum(1 for n in pair.values() if n > 1),
        "event_type_not_accepted": sum(1 for r in silver if r["event_type"] not in EVENT_TYPES),
        "purpose_code_not_accepted": sum(
            1 for r in silver if r["purpose_code"] not in PURPOSE_CODES
        ),
        "status_not_accepted": sum(
            1 for r in silver if r["status"] is not None and r["status"] not in STATUSES
        ),
        "uetr_bad_format": sum(1 for r in silver if not UETR_RE.match(r["uetr"] or "")),
        "settlement_date_outside_window": sum(
            1 for r in silver if not WINDOW_FIRST <= r["interbank_settlement_date"] <= WINDOW_LAST
        ),
        "uetr_differs_per_end_to_end_id": sum(1 for s in uetrs.values() if len(s) > 1),
        "pacs002_status_null": sum(
            1 for r in silver if r["event_type"] == "pacs.002" and r["status"] is None
        ),
    }


def gold_violations(payments: list) -> dict:
    """The gold rule of tests/assert_rtr_status_rules.sql: no negative status latency."""
    return {
        "negative_status_latency": sum(
            1 for p in payments if p["status_at"] is not None and p["status_at"] < p["submitted_at"]
        )
    }


def payload_key_violations(bronze: list) -> int:
    """Rows with an envelope or payload key outside the ADR 0032 lists (the PR C check)."""
    bad = 0
    for r in bronze:
        allowed = PAYLOAD_KEYS.get(r["event_type"])
        envelope = {k for k in r if not k.startswith("_")}
        if envelope != ENVELOPE_KEYS or allowed is None or set(r["payload"]) != allowed:
            bad += 1
    return bad
