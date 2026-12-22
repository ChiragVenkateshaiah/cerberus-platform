"""Cerberus 18.6 PR C -- the rtr reconciliation: manifest, bronze, silver, gold (ADR 0032).

OWNER-RUN, READ-ONLY (S3 get and list for the manifest gate, Athena SELECT). For each
run_id it compares the layers and puts every difference in a class. Only the classes in
EXPLAINED may be explained; every other class with a count above 0 is unexplained and
fails the run (exit 3).

  L0a manifest_vs_s3        the rtr_load.check_run gate against S3 (files, bytes, events)
  L0b manifest_vs_athena    manifest events per dt against Athena rows per dt (shortfall);
                            dt_outside_projection for a dt outside the table's projection
                            range; athena_short_in_range when Athena is short for a dt inside
                            the range while the S3 gate passed (manifest_vs_athena when it
                            failed)
  L0c bronze_dup_or_extra   Athena rows above the manifest
  L1  bronze_vs_silver      bronze minus silver; only the event_family filter drop is explained
  L2  silver_vs_gold        the diff columns of kelvora.fct_rtr_reconciliation

The report <report-dir>/reconciliation-<run_id>.json holds counts only (no id other than
the run_id, no bucket, no ARN). It is written when every query succeeded, even when a break
is unexplained. The output is counts and class names only.

Exit codes: 0 pass (a WARN for an explained filter drop is still a pass), 3 an unexplained
break or a failed query, 2 usage or config error.
"""

import argparse
import json
import os
import sys
from decimal import Decimal
from pathlib import Path

import rtr_athena
import rtr_load

REGION = "ca-central-1"
BUCKET_ENV = "KELVORA_BRONZE_BUCKET"
DEFAULT_REPORT_DIR = "docs/engagements/e1-rtr"

# OWNER DECISION (2026-12-06): the explained list is this one entry and nothing else.
EXPLAINED = {
    "event_family_filter_drop": "silver keeps only event_family = 'rtr' (ADR 0032 Decision 4); "
    "the dropped rows are counted per run_id",
}

# Must equal projection.dt.range in terraform/envs/customer-kelvora/bronze_tables.tf.
PROJECTION_FIRST = "2026-11-01"
PROJECTION_LAST = "2027-01-31"

# Class name -> level. Every class is unexplained unless it is a key of EXPLAINED.
CLASSES = {
    "manifest_vs_s3": "L0a",
    "manifest_vs_athena": "L0b",
    "athena_short_in_range": "L0b",
    "dt_outside_projection": "L0b",
    "bronze_dup_or_extra": "L0c",
    "event_family_filter_drop": "L1",
    "bronze_vs_silver": "L1",
    "silver_exceeds_bronze": "L1",
    "gold_row_missing": "L2",
    "gold_row_invalid": "L2",
    "payments_diff": "L2",
    "participant_day_008_diff": "L2",
    "participant_day_002_diff": "L2",
    "orphan_status_count": "L2",
    "payments_without_status": "L2",
    "amount_diff": "L2",
}
L2_INT_COLUMNS = (
    "payments_diff",
    "participant_day_008_diff",
    "participant_day_002_diff",
    "orphan_status_count",
    "payments_without_status",
)


def build_queries(run_ids) -> dict:
    ids = rtr_athena.run_id_list(run_ids)
    return {
        "bronze_by_run_dt": (
            "-- check:bronze_by_run_dt\n"
            "select run_id, dt, count(*) as n,\n"
            "  count_if(event_family <> 'rtr' or event_family is null) as dropped\n"
            f"from kelvora.bronze_rtr_events\nwhere run_id in ({ids})\ngroup by run_id, dt"
        ),
        "silver_by_run": (
            "-- check:silver_by_run\n"
            f"select run_id, count(*) as n\nfrom kelvora.rtr_events\nwhere run_id in ({ids})\n"
            "group by run_id"
        ),
        "gold_reconciliation": (
            "-- check:gold_reconciliation\n"
            "select run_id, silver_events, gold_payments, gold_with_status, payments_diff,\n"
            "  participant_day_008_diff, participant_day_002_diff, orphan_status_count,\n"
            "  payments_without_status, amount_diff\n"
            f"from kelvora.fct_rtr_reconciliation\nwhere run_id in ({ids})"
        ),
    }


def manifest_dt_events(s3, bucket: str, run_id: str):
    """{dt: events} from the manifest file list, or None when the manifest is unreadable."""
    key = f"{rtr_load.PREFIX}run_id={run_id}/_manifest.json"
    try:
        manifest = json.loads(s3.get_object(Bucket=bucket, Key=key)["Body"].read())
        out = {}
        for f in manifest["files"]:
            dt = f["path"].split("/", 1)[0].removeprefix("dt=")
            out[dt] = out.get(dt, 0) + int(f["events"])
        return out
    except Exception:
        return None


def _in_range(dt: str) -> bool:
    return PROJECTION_FIRST <= dt <= PROJECTION_LAST


def reconcile_run(run_id, gate_ok, manifest_dt, bronze_rows, silver_total, gold_row) -> dict:
    """Pure function: the layer counts of one run in, the report dict out."""
    counts = dict.fromkeys(CLASSES, 0)
    counts["manifest_vs_s3"] = 0 if gate_ok else 1

    athena_dt = {r["dt"]: int(r["n"]) for r in bronze_rows}
    dropped = sum(int(r["dropped"]) for r in bronze_rows)
    bronze_total = sum(athena_dt.values())
    manifest_total = sum((manifest_dt or {}).values())

    if manifest_dt is not None:
        short_out = short_in = excess = 0
        for dt in set(manifest_dt) | set(athena_dt):
            m, a = manifest_dt.get(dt, 0), athena_dt.get(dt, 0)
            if m > a:
                if _in_range(dt):
                    short_in += m - a
                else:
                    short_out += m - a
            excess += max(a - m, 0)
        counts["dt_outside_projection"] = short_out  # only dts outside the projection range
        if gate_ok:
            counts["athena_short_in_range"] = short_in  # S3 has the files, Athena lacks rows
        else:
            counts["manifest_vs_athena"] = short_in
        counts["bronze_dup_or_extra"] = excess

    gap = bronze_total - silver_total
    counts["event_family_filter_drop"] = dropped if gap == dropped else 0
    counts["bronze_vs_silver"] = abs(gap - dropped)
    counts["silver_exceeds_bronze"] = max(-gap, 0)

    levels = {
        "L0_manifest": {"events": manifest_total, "s3_gate_passed": 1 if gate_ok else 0},
        "L0_athena": {"events": bronze_total, "dts": len(athena_dt)},
        "L1_silver": {"events": silver_total},
    }
    if gold_row is None:
        counts["gold_row_missing"] = 1
        levels["L2_gold"] = {"payments": None, "with_status": None}
    else:
        try:
            gold = {col: abs(int(gold_row[col])) for col in L2_INT_COLUMNS}
            amount = Decimal(gold_row["amount_diff"])
            level = {
                "payments": int(gold_row["gold_payments"]),
                "with_status": int(gold_row["gold_with_status"]),
                "amount_diff": str(amount),
            }
        except (TypeError, ValueError, ArithmeticError, KeyError):
            # A NULL or non-numeric gold column is a break, not a crash.
            counts["gold_row_invalid"] = 1
            levels["L2_gold"] = {"payments": None, "with_status": None}
        else:
            counts.update(gold)
            counts["amount_diff"] = 1 if amount != 0 else 0  # a flag; the amount is in the level
            levels["L2_gold"] = level

    classes = {
        name: {
            "count": counts[name],
            "class": "explained" if name in EXPLAINED else "unexplained",
        }
        for name in CLASSES
    }
    unexplained = sum(c["count"] for c in classes.values() if c["class"] == "unexplained")
    return {
        "run_id": run_id,
        "levels": levels,
        "classes": classes,
        "filter_dropped": dropped,
        "verdict": "pass" if unexplained == 0 else "fail",
    }


def main(argv=None, client=None, env=None) -> int:
    """client is {"s3": ..., "athena": ...}; None builds both with boto3."""
    env = os.environ if env is None else env
    parser = argparse.ArgumentParser(description="Reconcile rtr manifest, bronze, silver, gold.")
    parser.add_argument("--run-id", action="append", default=[], dest="run_ids")
    parser.add_argument("--report-dir", default=DEFAULT_REPORT_DIR)
    parser.add_argument("--region", default=REGION)
    try:
        args = parser.parse_args(argv)
    except SystemExit:
        return 2
    if args.region != REGION:
        print(f"reconcile: region must be {REGION}", file=sys.stderr)
        return 2
    bucket = env.get(BUCKET_ENV, "")
    if not bucket:
        print(f"reconcile: set {BUCKET_ENV} in the environment", file=sys.stderr)
        return 2
    if not args.run_ids:
        print("reconcile: give at least one --run-id", file=sys.stderr)
        return 2
    if not all(rtr_athena.RUN_ID_RE.match(r) for r in args.run_ids):
        print("reconcile: invalid run id", file=sys.stderr)
        return 2

    if client is None:
        import boto3  # lazy: the tests inject fake clients

        client = {
            "s3": boto3.client("s3", region_name=REGION),
            "athena": boto3.client("athena", region_name=REGION),
        }
    s3, athena = client["s3"], client["athena"]

    gates = {}
    for rid in args.run_ids:
        try:
            rtr_load.check_run(s3, bucket, rid)
            gates[rid] = (True, manifest_dt_events(s3, bucket, rid))
        except rtr_load.GateFailure:
            gates[rid] = (False, manifest_dt_events(s3, bucket, rid))
        except Exception as exc:
            print(f"reconcile: FAIL S3 {rtr_athena.describe_error(exc)}", file=sys.stderr)
            return 3
    try:
        res = rtr_athena.run_queries(athena, build_queries(args.run_ids))
        bronze, silver, gold = (
            res["bronze_by_run_dt"],
            {r["run_id"]: int(r["n"]) for r in res["silver_by_run"]},
            {r["run_id"]: r for r in res["gold_reconciliation"]},
        )
    except rtr_athena.AthenaError as exc:
        print(f"reconcile: FAIL {exc}", file=sys.stderr)
        return 3
    except Exception as exc:
        print(f"reconcile: FAIL {rtr_athena.describe_error(exc)}", file=sys.stderr)
        return 3

    report_dir = Path(args.report_dir)
    report_dir.mkdir(parents=True, exist_ok=True)
    code = 0
    for i, rid in enumerate(args.run_ids, 1):
        gate_ok, manifest_dt = gates[rid]
        try:
            report = reconcile_run(
                rid,
                gate_ok,
                manifest_dt,
                [r for r in bronze if r["run_id"] == rid],
                silver.get(rid, 0),
                gold.get(rid),
            )
        except (TypeError, ValueError, ArithmeticError, KeyError):
            print(
                "reconcile: FAIL an Athena result had a NULL or a non-numeric count",
                file=sys.stderr,
            )
            return 3
        path = report_dir / f"reconciliation-{rid}.json"
        path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        print(f"run {i}: {report['verdict'].upper()}")
        for name, c in report["classes"].items():
            if c["count"] and c["class"] == "unexplained":
                print(f"  FAIL {CLASSES[name]} {name} {c['count']}")
            elif c["count"]:
                print(f"  WARN {CLASSES[name]} {name} {c['count']} (explained: {EXPLAINED[name]})")
        if report["verdict"] != "pass":
            code = 3
    print(f"reconcile: {len(args.run_ids)} run(s), exit {code}")
    return code


if __name__ == "__main__":
    sys.exit(main())
