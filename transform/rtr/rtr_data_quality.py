"""Cerberus 18.6 PR C -- the live data-quality checks on the rtr silver and gold (ADR 0032).

OWNER-RUN, READ-ONLY (Athena). It is a SQL mirror of the offline reference in
transform/rtr/tests/rtr_reference.py (dq_violations and payload_key_violations) on
kelvora.rtr_events (silver) and kelvora.fct_rtr_payments (gold). One query per check, each
returning one violation count. All queries start together and are polled together. A check
that cannot run fails the suite (exit 3).

Bronze payload keys: bronze_payload_key_violation checks only what the Glue struct can
show: status or reason_code non-null on a pacs.008, or status null on a pacs.002. That
"no key outside the ADR 0032 list" holds is proved OFFLINE by the generator tests, not live,
because the Glue struct hides any key it does not declare. This file never reads a part file.
It never selects remittance_text. The SQL itself is proved only by sqlglot parsing and by the
owner's first live run (unverified until then).

The output is check names and counts only. No bucket, ARN or account id is printed.
Exit codes: 0 pass, 3 a check failed or a query failed, 2 usage or config error.
"""

import argparse
import os
import sys

import rtr_athena

REGION = "ca-central-1"

# Copied from transform/rtr/tests/rtr_reference.py (UETR_RE, PURPOSE_CODES, EVENT_TYPES,
# STATUSES, WINDOW_FIRST, WINDOW_LAST). test_rtr_athena_checks.py asserts they are equal.
UETR_PATTERN = r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
PURPOSE_CODES = ("SUPP", "GDDS", "SALA", "RENT", "BEXP", "TRAD", "OTHR")
EVENT_TYPES = ("pacs.008", "pacs.002")
STATUSES = ("ACSC", "RJCT", "PDNG")
WINDOW_FIRST = "2026-11-22"
WINDOW_LAST = "2026-12-06"

SILVER = "kelvora.rtr_events"
GOLD_PAYMENTS = "kelvora.fct_rtr_payments"
BRONZE = "kelvora.bronze_rtr_events"


def _in(values) -> str:
    return ", ".join(f"'{v}'" for v in values)


def build_queries(run_ids) -> dict:
    """{check name: SQL}. Every query names run_id with an in-list of validated literals."""
    ids = rtr_athena.run_id_list(run_ids)
    where = f"where run_id in ({ids})"

    def one(name, body, table=SILVER):
        return f"-- check:{name}\nselect {body} as violations\nfrom {table}\n{where}"

    def grouped(name, inner, table=SILVER):
        return (
            f"-- check:{name}\nselect count(*) as violations from (\n"
            f"  {inner.format(table=table, where=where)}\n)"
        )

    q = {}
    q["event_id_null"] = one("event_id_null", "count_if(event_id is null or event_id = '')")
    q["event_id_duplicate"] = (
        "-- check:event_id_duplicate\n"
        "select coalesce(sum(n - 1), 0) as violations from (\n"
        f"  select count(*) as n from {SILVER} {where} group by event_id\n)"
    )
    q["uetr_event_type_duplicate"] = grouped(
        "uetr_event_type_duplicate",
        "select uetr, event_type from {table} {where} "
        "group by uetr, event_type having count(*) > 1",
    )
    q["event_type_not_accepted"] = one(
        "event_type_not_accepted",
        f"count_if(event_type is null or event_type not in ({_in(EVENT_TYPES)}))",
    )
    q["purpose_code_not_accepted"] = one(
        "purpose_code_not_accepted",
        f"count_if(purpose_code is null or purpose_code not in ({_in(PURPOSE_CODES)}))",
    )
    # A null status is allowed on a pacs.008; a null on a pacs.002 is pacs002_status_null.
    q["status_not_accepted"] = one(
        "status_not_accepted",
        f"count_if(status is not null and status not in ({_in(STATUSES)}))",
    )
    q["uetr_bad_format"] = one(
        "uetr_bad_format",
        f"count_if(uetr is null or not regexp_like(uetr, '{UETR_PATTERN}'))",
    )
    q["settlement_date_outside_window"] = one(
        "settlement_date_outside_window",
        "count_if(interbank_settlement_date is null"
        f" or interbank_settlement_date < date '{WINDOW_FIRST}'"
        f" or interbank_settlement_date > date '{WINDOW_LAST}')",
    )
    q["uetr_differs_per_end_to_end_id"] = grouped(
        "uetr_differs_per_end_to_end_id",
        "select run_id, end_to_end_id from {table} {where} "
        "group by run_id, end_to_end_id having count(distinct coalesce(uetr, '-')) > 1",
    )
    q["pacs002_status_null"] = one(
        "pacs002_status_null", "count_if(event_type = 'pacs.002' and status is null)"
    )
    q["negative_status_latency"] = one(
        "negative_status_latency",
        "count_if(status_at is not null and status_at < submitted_at)",
        table=GOLD_PAYMENTS,
    )
    q["bronze_payload_key_violation"] = one(
        "bronze_payload_key_violation",
        "count_if((event_type = 'pacs.008'"
        " and (payload.status is not null or payload.reason_code is not null))"
        " or (event_type = 'pacs.002' and payload.status is null))",
        table=BRONZE,
    )
    return q


def run_checks(athena, run_ids, **kwargs) -> dict:
    """Run every check; return {name: violation count}. Raises AthenaError (fail closed)."""
    queries = build_queries(run_ids)
    results = rtr_athena.run_queries(athena, queries, **kwargs)
    counts = {}
    for name, rows in results.items():
        if len(rows) != 1 or rows[0].get("violations") is None:
            raise rtr_athena.AthenaError(f"{name}: unexpected result shape")
        try:
            counts[name] = int(rows[0]["violations"])
        except ValueError:
            raise rtr_athena.AthenaError(f"{name}: count is not a number") from None
    return counts


def main(argv=None, client=None, env=None) -> int:
    env = os.environ if env is None else env  # no variable is needed; kept for the shared shape
    parser = argparse.ArgumentParser(description="Live data-quality checks on the rtr silver.")
    parser.add_argument("--run-id", action="append", default=[], dest="run_ids")
    parser.add_argument("--region", default=REGION)
    try:
        args = parser.parse_args(argv)
    except SystemExit:
        return 2
    if args.region != REGION:
        print(f"rtr_data_quality: region must be {REGION}", file=sys.stderr)
        return 2
    if not args.run_ids:
        print("rtr_data_quality: give at least one --run-id", file=sys.stderr)
        return 2
    for rid in args.run_ids:
        if not rtr_athena.RUN_ID_RE.match(rid):
            print("rtr_data_quality: invalid run id", file=sys.stderr)
            return 2

    if client is None:
        import boto3  # lazy: the tests inject a fake client

        client = boto3.client("athena", region_name=REGION)
    try:
        counts = run_checks(client, args.run_ids)
    except rtr_athena.AthenaError as exc:
        print(f"rtr_data_quality: FAIL {exc}", file=sys.stderr)
        return 3
    except Exception as exc:  # AccessDenied and any other client error fail closed
        print(f"rtr_data_quality: FAIL {rtr_athena.describe_error(exc)}", file=sys.stderr)
        return 3

    failed = 0
    for name, n in counts.items():
        print(f"{'PASS' if n == 0 else 'FAIL'} {name} {n}")
        failed += n != 0
    print(
        "NOTE bronze_payload_key_violation covers status and reason_code only; 'no key outside "
        "the ADR 0032 list' is proved offline by the generator tests, not live."
    )
    print(f"rtr_data_quality: {len(counts)} checks, {failed} failed")
    return 3 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
