"""Cerberus 18.6 PR B -- the rtr load gate (ADR 0032 Decisions 2 and 4).

Before a run_id goes to dbt, compare the bronze objects in S3 with the run's
_manifest.json (written last by the generator): the set of part files, the file
count, every file's size, the byte sum and the event counts. Any difference stops
the load. Only after every run_id passes does it write the vars file that
`make rtr-silver` hands to dbt ({"rtr_run_ids": [...]}).

An empty run (no files, zero events or zero payments) and a count that is not a
non-negative integer (a float, a bool, a string) fail the gate.

Read-only S3: one get on _manifest.json and a list per run_id. It never reads a part
file. The bucket comes from the environment (KELVORA_BRONZE_BUCKET) and is never
printed. The output is counts only.

Exit codes: 0 pass, 3 gate failure, 2 usage or config error.
"""

import argparse
import json
import os
import re
import sys

REGION = "ca-central-1"
BUCKET_ENV = "KELVORA_BRONZE_BUCKET"
PREFIX = "rtr_bulk/"
# The same pattern as transform/dbt_rtr/macros/rtr_run_id_list.sql.
RUN_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
PART_RE = re.compile(r"^dt=\d{4}-\d{2}-\d{2}/part-\d{5}\.json$")
DEFAULT_VARS_OUT = "/tmp/rtr_run_ids.json"


class GateFailure(Exception):
    pass


def _count(v):
    """A manifest count: a non-negative int. Not a bool, float, string or NaN."""
    if isinstance(v, bool) or not isinstance(v, int) or v < 0:
        raise TypeError("not a non-negative integer")
    return v


def check_run(s3, bucket: str, run_id: str) -> dict:
    """Return {run_id, files, bytes, events} or raise GateFailure."""
    prefix = f"{PREFIX}run_id={run_id}/"
    try:
        body = s3.get_object(Bucket=bucket, Key=prefix + "_manifest.json")["Body"].read()
        manifest = json.loads(body)
    except Exception as exc:  # missing key, bad JSON, no access: all fail the gate
        raise GateFailure(f"{run_id}: manifest not readable ({type(exc).__name__})") from None
    if not isinstance(manifest, dict):
        raise GateFailure(f"{run_id}: manifest is not an object")
    if manifest.get("run_id") != run_id:
        raise GateFailure(f"{run_id}: manifest run_id differs from the requested id")

    try:
        expected = {f["path"]: (_count(f["bytes"]), _count(f["events"])) for f in manifest["files"]}
        events = manifest["events"]
        total, n008, n002 = (_count(events[k]) for k in ("total", "pacs.008", "pacs.002"))
        payments, mbytes = _count(manifest["payments"]), _count(manifest["bytes"])
    except (KeyError, TypeError, ValueError):
        raise GateFailure(f"{run_id}: manifest is missing a field or has a wrong type") from None
    if len(expected) != len(manifest["files"]):
        raise GateFailure(f"{run_id}: manifest lists a path twice")
    # Fail closed: an empty run (no files, no events, no payments) is not a pass.
    if not expected or total == 0 or payments == 0:
        raise GateFailure(f"{run_id}: manifest describes an empty run")

    actual = {}
    token = None
    while True:
        kwargs = {"Bucket": bucket, "Prefix": prefix}
        if token:
            kwargs["ContinuationToken"] = token
        page = s3.list_objects_v2(**kwargs)
        for obj in page.get("Contents", []):
            rel = obj["Key"][len(prefix) :]
            if PART_RE.match(rel):
                actual[rel] = int(obj["Size"])
        if not page.get("IsTruncated"):
            break
        token = page.get("NextContinuationToken")

    missing = set(expected) - set(actual)
    extra = set(actual) - set(expected)
    if missing or extra:
        raise GateFailure(
            f"{run_id}: part files differ ({len(missing)} missing, {len(extra)} extra)"
        )
    if len(actual) != len(expected):
        raise GateFailure(f"{run_id}: file count differs")
    wrong = [p for p in expected if actual[p] != expected[p][0]]
    if wrong:
        raise GateFailure(f"{run_id}: {len(wrong)} file(s) differ in size from the manifest")
    byte_sum = sum(actual.values())
    if byte_sum != sum(b for b, _ in expected.values()) or byte_sum != mbytes:
        raise GateFailure(f"{run_id}: byte total differs from the manifest")
    event_sum = sum(e for _, e in expected.values())
    if not (event_sum == total == n008 + n002 and n008 == n002 == payments):
        raise GateFailure(f"{run_id}: event counts are not consistent")
    return {"run_id": run_id, "files": len(actual), "bytes": byte_sum, "events": event_sum}


def main(argv=None, s3=None, env=None) -> int:
    env = os.environ if env is None else env
    parser = argparse.ArgumentParser(description="Check rtr bronze in S3 against its manifests.")
    parser.add_argument("--run-id", action="append", default=[], dest="run_ids")
    parser.add_argument("--region", default=REGION)
    parser.add_argument("--vars-out", default=DEFAULT_VARS_OUT)
    try:
        args = parser.parse_args(argv)
    except SystemExit:
        return 2

    if args.region != REGION:
        print(f"rtr_load: region must be {REGION}", file=sys.stderr)
        return 2
    bucket = env.get(BUCKET_ENV, "")
    if not bucket:
        print(f"rtr_load: set {BUCKET_ENV} in the environment", file=sys.stderr)
        return 2
    if not args.run_ids:
        print("rtr_load: give at least one --run-id", file=sys.stderr)
        return 2
    for rid in args.run_ids:
        if not RUN_ID_RE.match(rid):
            print("rtr_load: invalid run id", file=sys.stderr)
            return 2

    if s3 is None:
        import boto3  # lazy: the tests inject a fake client

        s3 = boto3.client("s3", region_name=REGION)

    results = []
    for rid in args.run_ids:
        try:
            results.append(check_run(s3, bucket, rid))
        except GateFailure as exc:
            print(f"rtr_load: GATE FAILED {exc}", file=sys.stderr)
            # A vars file from an earlier pass must not outlive a failed gate.
            if os.path.exists(args.vars_out):
                os.unlink(args.vars_out)
            return 3
    for res in results:
        print(json.dumps(res, sort_keys=True))
    with open(args.vars_out, "w", encoding="utf-8") as fh:
        json.dump({"rtr_run_ids": [r["run_id"] for r in results]}, fh)
        fh.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
