"""Cerberus 18.6 PR C -- the E1 data-residency check (ADR 0032 Decision 6).

OWNER-RUN, READ-ONLY. It proves, from AWS reads only, that the Kelvora engagement data sits
in ca-central-1 and that none of it leaked to the us-east-1 platform buckets:

  1. S3 list_buckets: every cerberus-kelvora- bucket is in ca-central-1; there are exactly
     four (bronze, silver, gold, athena-results); the three env buckets are among them.
  2. Platform buckets (cerberus-platform-, region from BucketRegion, else s3:GetBucketLocation;
     AccessDenied or no region means FAIL) hold no key under rtr_bulk/ or a kelvora prefix
     (list_objects_v2, MaxKeys 1). GetBucketLocation is granted on the named platform buckets
     only, so a new platform bucket without BucketRegion fails closed until the policy lists it.
  3. Glue database kelvora: every table Location bucket, and every Iceberg metadata_location
     bucket, is in the E1 bucket set.
  4. Athena workgroup cerberus_kelvora: the OutputLocation bucket is in the E1 set.
  5. Lambda get_function (the name comes from KELVORA_FRAUD_FUNCTION; the default is the
     name in terraform/envs/customer-kelvora/fraud_api.tf): the ARN region is ca-central-1.
     It never lists functions.
  6. API Gateway v2 get_apis tagged engagement=e1: the endpoint is in ca-central-1.
  7. Tagging sweep, tag engagement=e1: every ARN in ca-central-1 has region ca-central-1 or
     none (S3, IAM), then zero resources in us-east-1, us-east-2, us-west-2, eu-west-1 and
     ca-west-1. A swept region that EC2 reports as not-opted-in is skipped and named.
     A skip proves nothing about resources made before a region was disabled.
     ARNs of global services (GLOBAL_SERVICES) are not counted there. Other regions are
     sampled, not exhaustive: the sweep proves nothing about them.
  8. inference_region_declared (local file, no AWS): the source_region of the primary and
     secondary rows of agents/triage/FROZEN.json is ca-central-1 or us-east-1. A us-east-1
     row is the owner's declared fallback (2026-12-19): Bedrock is called with the us. profile
     and the data stays in ca-central-1. A missing secondary row passes. The placeholder
     UNSET passes only in a draft file ("not set yet (draft freeze)", no Region printed); in a
     frozen, unknown or missing state it fails. Outside a draft, a us-east-1 row also needs a
     non-empty region_reason (the placeholder does not count); the text is never printed.
     An unreadable or malformed file fails with a fixed message.
     The file content is never printed.

The output is PASS or FAIL per check with counts only. No bucket name, ARN or account id is
printed. AccessDenied exits 3 and names the action only.

Unverified: the actions s3:ListAllMyBuckets and tag:GetResources are not in the E1 policy
(iam/cerberus-admin/policies/cerberus-admin-e1.json). They exist account-wide in
cerberus-admin-storage.json and cerberus-admin-iam-and-governance.json. That those policies
are attached to the owner's role is not verified. s3:ListBucket on the platform buckets is
also assumed. ec2:DescribeRegions (used only after a swept region fails) is in the
console-host policy file, not in the E1 policy.
The list of "kelvora prefixes" (KELVORA_KEY_PREFIXES) is a choice of this file.

Exit codes: 0 all pass, 3 a check failed or AccessDenied, 2 usage or config error.
"""

import argparse
import json
import os
import sys
from pathlib import Path

REGION = "ca-central-1"
# Not resolved: a symlink at this path must stay visible to the check.
FROZEN_PATH = Path(__file__).absolute().parents[2] / "agents/triage/FROZEN.json"
FROZEN_MAX_BYTES = 65536
INFERENCE_REGIONS = ("ca-central-1", "us-east-1")
FALLBACK_TEXT = "declared fallback, data stays in ca-central-1"
FROZEN_MALFORMED = "FROZEN.json unreadable or malformed"
PLACEHOLDER = "UNSET"  # agents/triage/freeze.py PLACEHOLDER
DRAFT_STATE = "draft"  # agents/triage/freeze.py DRAFT
DRAFT_TEXT = "not set yet (draft freeze)"
E1_PREFIX = "cerberus-kelvora-"
E1_KINDS = ("bronze", "silver", "gold", "athena-results")
PLATFORM_PREFIX = "cerberus-platform-"
KELVORA_KEY_PREFIXES = ("rtr_bulk/", "kelvora/")
BUCKET_ENVS = ("KELVORA_BRONZE_BUCKET", "KELVORA_SILVER_BUCKET", "KELVORA_GOLD_BUCKET")
DATABASE = "kelvora"
WORKGROUP = "cerberus_kelvora"
FUNCTION_ENV = "KELVORA_FRAUD_FUNCTION"
DEFAULT_FUNCTION = "cerberus-kelvora-fraud-api"  # terraform/envs/customer-kelvora/fraud_api.tf
# Services whose ARNs are global: the tagging API shows them in any region, so they are not
# strays in a swept region. s3 is not in this list on purpose: an S3 ARN has no region, and
# (unverified) the tagging API returns a bucket only in the bucket's own region, so an
# e1-tagged bucket seen in a swept region is counted as a stray. If that is wrong the check
# fails closed and the owner sees it.
GLOBAL_SERVICES = frozenset(
    {
        "iam",
        "cloudfront",
        "route53",
        "route53domains",
        "organizations",
        "globalaccelerator",
        "waf",
        "budgets",  # account-global, no region in the ARN; the E1 budget holds no E1 data
    }
)
# OWNER DECISION (2026-12-06): these five regions, nothing more. A region the account never
# enabled is skipped and named in the output.
SWEEP_REGIONS = ("us-east-1", "us-east-2", "us-west-2", "eu-west-1", "ca-west-1")


class Denied(Exception):
    """An AWS call that failed closed. `action` is the IAM action only."""

    def __init__(self, action: str, kind: str = "AccessDenied"):
        super().__init__(action)
        self.action, self.kind = action, kind


class RegionError(Exception):
    """The tagging client of one region failed (for example the region is not enabled)."""

    def __init__(self, region: str, kind: str):
        super().__init__(region)
        self.region, self.kind = region, kind


def call(action: str, fn, **kwargs):
    try:
        return fn(**kwargs)
    except Exception as exc:
        code = ""
        response = getattr(exc, "response", None)
        if isinstance(response, dict):
            code = str(response.get("Error", {}).get("Code", ""))
        if code.startswith("AccessDenied") or code == "UnauthorizedOperation":
            raise Denied(action) from None
        raise Denied(action, type(exc).__name__) from None


def not_opted_in(ec2, region: str) -> bool:
    """True only when EC2 reports the region as not enabled for this account."""
    found = call(
        "ec2:DescribeRegions", ec2.describe_regions, RegionNames=[region], AllRegions=True
    ).get("Regions", [])
    return [(r.get("RegionName"), r.get("OptInStatus")) for r in found] == [
        (region, "not-opted-in")
    ]


def bucket_of(url) -> str:
    """The bucket of an s3:// URL, or '' when it is not one."""
    if not isinstance(url, str) or not url.startswith("s3://"):
        return ""
    return url[len("s3://") :].split("/", 1)[0]


def list_all_buckets(s3) -> list:
    """Every bucket of the account; follows ContinuationToken when the API pages."""
    buckets, token = [], None
    while True:
        kwargs = {"ContinuationToken": token} if token else {}
        page = call("s3:ListAllMyBuckets", s3.list_buckets, **kwargs)
        buckets += page.get("Buckets", [])
        token = page.get("ContinuationToken")
        if not token:
            return buckets


def bucket_region(s3, bucket: dict) -> str:
    """BucketRegion from list_buckets when present, else s3:GetBucketLocation.

    list_buckets may not return BucketRegion, so the check never relies on it. A us-east-1
    bucket has an empty LocationConstraint; the legacy value EU means eu-west-1. The E1 policy
    and cerberus-admin-storage.json allow s3:GetBucketLocation on the E1 and platform buckets.
    """
    region = bucket.get("BucketRegion")
    if region:
        return region
    loc = call("s3:GetBucketLocation", s3.get_bucket_location, Bucket=bucket["Name"])
    value = loc.get("LocationConstraint") or "us-east-1"
    return "eu-west-1" if value == "EU" else value


def region_of_arn(arn: str) -> str:
    parts = arn.split(":")
    return parts[3] if len(parts) > 3 else ""


def service_of_arn(arn: str) -> str:
    parts = arn.split(":")
    return parts[2] if len(parts) > 2 else ""


def _pages(fn, action, key, token_in, token_out, **kwargs):
    """Yield every item of a paged call."""
    token = None
    while True:
        args = dict(kwargs)
        if token:
            args[token_in] = token
        page = call(action, fn, **args)
        yield from page.get(key, [])
        token = page.get(token_out)
        if not token:
            return


def _has_reason(reason) -> bool:
    """True for a non-empty text reason that is not the placeholder. The text is never printed."""
    return isinstance(reason, str) and bool(reason.strip()) and reason != PLACEHOLDER


def _row_text(name: str, region: str, draft: bool, reason=None) -> tuple:
    """(ok, text) for one row. The placeholder prints no Region. A us-east-1 row needs a reason
    once the file is not a draft (ADR 0032 amendment 2026-12-19, item 3); the reason is never
    printed."""
    if region == PLACEHOLDER:
        if draft:
            return True, f"{name}={DRAFT_TEXT}"
        return False, f"{name}=placeholder not allowed"
    if region == "us-east-1":
        if not draft and not _has_reason(reason):
            return False, f"{name}=us-east-1 reason missing"
        return True, f"{name}=us-east-1 ({FALLBACK_TEXT})"
    if region in INFERENCE_REGIONS:
        return True, f"{name}={region}"
    return False, f"{name}=not-allowed"


def inference_region(path) -> tuple:
    """(ok, detail) for the Bedrock Region declared in FROZEN.json. Fails closed.

    Reads the local file only. The path is tested before any resolve: a symlink, a directory or
    anything that is not a regular file fails. The file is read up to FROZEN_MAX_BYTES; a larger
    file fails. A malformed file gives the fixed FROZEN_MALFORMED text: the file content and the
    exception text are never printed. The placeholder passes only in a draft file; in a frozen,
    unknown or missing state it fails. A us-east-1 row passes outside a draft only with a
    non-empty region_reason (the reason is never printed). A non-string state is malformed.
    """
    p = Path(path)
    if p.is_symlink() or not p.is_file():
        return False, FROZEN_MALFORMED
    try:
        with open(p, "rb") as handle:
            raw = handle.read(FROZEN_MAX_BYTES + 1)
        if len(raw) > FROZEN_MAX_BYTES:
            raise ValueError("file too large")
        data = json.loads(raw.decode("utf-8"))
        rows = data["models"]
        if not isinstance(rows, list):
            raise ValueError("models is not a list")
        if "state" in data and not isinstance(data["state"], str):
            raise ValueError("state is not a string")
        by_row = {}
        for row in rows:
            name = row.get("row") if isinstance(row, dict) else None
            if name not in ("primary", "secondary") or name in by_row:
                raise ValueError("unknown or repeated row")
            if not isinstance(row.get("source_region"), str):
                raise ValueError("source_region is not a string")
            by_row[name] = (row["source_region"], row.get("region_reason"))
        if "primary" not in by_row:
            raise ValueError("no primary row")
    except (OSError, ValueError, TypeError, KeyError, RecursionError, MemoryError):
        return False, FROZEN_MALFORMED
    draft = data.get("state") == DRAFT_STATE
    results = [
        _row_text(name, by_row[name][0], draft, by_row[name][1])
        if name in by_row
        else (True, f"{name}=absent")
        for name in ("primary", "secondary")
    ]
    ok = all(row_ok for row_ok, _ in results)
    return ok, " ".join(text for _, text in results)


def run_checks(client: dict, env) -> list:
    """Return [(name, ok, detail)]. Raises Denied on any failed call."""
    results = []

    def add(name, ok, detail):
        results.append((name, bool(ok), detail))

    # 1. buckets
    buckets = list_all_buckets(client["s3"])
    e1 = [b for b in buckets if b["Name"].startswith(E1_PREFIX)]
    e1_names = {b["Name"] for b in e1}
    kinds_ok = all(
        sum(1 for n in e1_names if n.startswith(f"{E1_PREFIX}{k}-")) == 1 for k in E1_KINDS
    )
    add("e1_bucket_count", len(e1) == 4 and kinds_ok, f"{len(e1)} buckets, expect 4")
    outside = 0
    for b in e1:
        outside += bucket_region(client["s3"], b) != REGION
    add("e1_bucket_region", outside == 0 and bool(e1), f"{outside} of {len(e1)} outside {REGION}")
    env_missing = sum(1 for v in BUCKET_ENVS if env.get(v) not in e1_names)
    add("env_buckets_in_e1_set", env_missing == 0, f"{env_missing} of {len(BUCKET_ENVS)} outside")

    # 2. platform buckets hold no customer keys
    platform = [b for b in buckets if b["Name"].startswith(PLATFORM_PREFIX)]
    unknown = looked_up = leaked = 0
    for b in platform:
        looked_up += not b.get("BucketRegion")
        unknown += not bucket_region(client["s3"], b)
        for prefix in KELVORA_KEY_PREFIXES:
            found = call(
                "s3:ListBucket",
                client["s3"].list_objects_v2,
                Bucket=b["Name"],
                Prefix=prefix,
                MaxKeys=1,
            )
            leaked += bool(found.get("KeyCount") or found.get("Contents"))
    add(
        "platform_bucket_region_known",
        unknown == 0,
        f"{unknown} of {len(platform)} unknown, {looked_up} read with GetBucketLocation",
    )
    add("platform_buckets_hold_no_customer_keys", leaked == 0, f"{leaked} hit(s)")

    # 3. Glue tables
    call("glue:GetDatabase", client["glue"].get_database, Name=DATABASE)
    tables = list(
        _pages(
            client["glue"].get_tables,
            "glue:GetTables",
            "TableList",
            "NextToken",
            "NextToken",
            DatabaseName=DATABASE,
        )
    )
    bad = 0
    for t in tables:
        urls = [
            t.get("StorageDescriptor", {}).get("Location"),
            t.get("Parameters", {}).get("metadata_location"),
        ]
        for url in urls:
            if url and bucket_of(url) not in e1_names:
                bad += 1
    add("glue_locations_in_e1_set", bad == 0, f"{bad} location(s) outside, {len(tables)} tables")

    # 4. Athena workgroup output
    wg = call("athena:GetWorkGroup", client["athena"].get_work_group, WorkGroup=WORKGROUP)
    out = wg["WorkGroup"]["Configuration"]["ResultConfiguration"].get("OutputLocation")
    add("athena_output_in_e1_set", bucket_of(out) in e1_names, "workgroup output checked")

    # 5. Lambda
    name = env.get(FUNCTION_ENV) or DEFAULT_FUNCTION
    fn = call("lambda:GetFunction", client["lambda"].get_function, FunctionName=name)
    arn = fn["Configuration"]["FunctionArn"]
    add("lambda_region", region_of_arn(arn) == REGION, "function region checked")

    # 6. API Gateway v2
    apis = list(
        _pages(client["apigatewayv2"].get_apis, "apigateway:GET", "Items", "NextToken", "NextToken")
    )
    e1_apis = [a for a in apis if (a.get("Tags") or {}).get("engagement") == "e1"]
    off = sum(1 for a in e1_apis if f".{REGION}." not in a.get("ApiEndpoint", ""))
    add("apigw_endpoint_region", off == 0, f"{off} of {len(e1_apis)} tagged APIs outside")

    # 7. tagging sweep
    flt = [{"Key": "engagement", "Values": ["e1"]}]

    def tagged(region):
        try:
            c = client["tagging"](region)
            return [
                m["ResourceARN"]
                for m in _pages(
                    c.get_resources,
                    "tag:GetResources",
                    "ResourceTagMappingList",
                    "PaginationToken",
                    "PaginationToken",
                    TagFilters=flt,
                )
            ]
        except Denied as exc:
            if exc.kind == "AccessDenied":
                raise
            raise RegionError(region, exc.kind) from None
        except Exception as exc:
            raise RegionError(region, type(exc).__name__) from None

    home = tagged(REGION)
    wrong = sum(1 for a in home if region_of_arn(a) not in ("", REGION))
    add("tag_sweep_home_region", wrong == 0, f"{wrong} of {len(home)} ARNs in another region")
    stray = 0
    disabled = []
    for region in SWEEP_REGIONS:
        try:
            arns = tagged(region)
        except RegionError:
            # A region the account never enabled rejects the credentials. Skip it only when
            # EC2, asked from the home region, says so; anything else stays a failure.
            if not not_opted_in(client["ec2"], region):
                raise
            disabled.append(region)
            continue
        stray += sum(1 for a in arns if service_of_arn(a) not in GLOBAL_SERVICES)
    detail = f"{stray} tagged resource(s) in {len(SWEEP_REGIONS) - len(disabled)} regions"
    if disabled:
        detail += f"; not enabled for the account, not swept: {', '.join(disabled)}"
    add("tag_sweep_other_regions", stray == 0, detail)

    # 8. declared inference Region (local file, not AWS)
    ok, detail = inference_region(FROZEN_PATH)
    add("inference_region_declared", ok, detail)
    return results


def main(argv=None, client=None, env=None) -> int:
    """client: dict of s3, glue, athena, lambda, apigatewayv2 clients; tagging: region to client."""
    env = os.environ if env is None else env
    parser = argparse.ArgumentParser(description="Check the E1 data residency (read-only).")
    parser.add_argument("--region", default=REGION)
    try:
        args = parser.parse_args(argv)
    except SystemExit:
        return 2
    if args.region != REGION:
        print(f"residency_check: region must be {REGION}", file=sys.stderr)
        return 2
    missing = [v for v in BUCKET_ENVS if not env.get(v)]
    if missing:
        print(f"residency_check: set {', '.join(missing)} in the environment", file=sys.stderr)
        return 2

    if client is None:
        import boto3  # lazy: the tests inject fake clients

        client = {
            "s3": boto3.client("s3", region_name=REGION),
            "glue": boto3.client("glue", region_name=REGION),
            "athena": boto3.client("athena", region_name=REGION),
            "lambda": boto3.client("lambda", region_name=REGION),
            "apigatewayv2": boto3.client("apigatewayv2", region_name=REGION),
            "tagging": lambda r: boto3.client("resourcegroupstaggingapi", region_name=r),
            "ec2": boto3.client("ec2", region_name=REGION),
        }
    try:
        results = run_checks(client, env)
    except Denied as exc:
        print(f"residency_check: FAIL {exc.kind} on {exc.action}", file=sys.stderr)
        return 3
    except RegionError as exc:
        print(
            f"residency_check: FAIL tagging sweep in {exc.region} ({exc.kind}); "
            "the region may not be enabled for this account",
            file=sys.stderr,
        )
        return 3
    failed = 0
    for name, ok, detail in results:
        print(f"{'PASS' if ok else 'FAIL'} {name} {detail}")
        failed += not ok
    print("NOTE regions other than ca-central-1 and those swept above are sampled, not exhaustive")
    print(f"residency_check: {len(results)} checks, {failed} failed")
    return 3 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
