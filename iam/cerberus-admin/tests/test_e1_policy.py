"""18.5 PR2: offline checks of iam/cerberus-admin/policies/cerberus-admin-e1.json.

No AWS. The policy is read as text and JSON. It is a temporary policy (ADR 0032
Action 10): when it is removed at teardown, delete this test with it and drop the
line in orchestration/verify.sh.
"""

import json
import re
from pathlib import Path

POLICY = Path(__file__).resolve().parents[1] / "policies" / "cerberus-admin-e1.json"
LIMIT = 6144  # IAM counts non-whitespace characters of a managed policy
REGION = "ca-central-1"
# The only iam: actions (owner answer 2026-12-05): tag changes and the tag read on
# the E1 roles, which IamRoleMgmt grants only for other prefixes.
ALLOWED_IAM = {"iam:UntagRole", "iam:ListRoleTags"}


def doc():
    return json.loads(POLICY.read_text(encoding="utf-8"))


def statements():
    return doc()["Statement"]


def as_list(value):
    return value if isinstance(value, list) else [value]


def test_valid_json_and_version():
    assert doc()["Version"] == "2012-10-17"
    assert statements()


def test_sids_are_unique():
    sids = [s["Sid"] for s in statements()]
    assert len(sids) == len(set(sids))


def test_size_within_the_managed_policy_limit():
    compact = json.dumps(doc(), separators=(",", ":"))
    assert len(re.sub(r"\s", "", compact)) <= LIMIT


def test_only_allow_and_no_not_elements():
    for s in statements():
        assert s["Effect"] == "Allow", s["Sid"]
        assert not {"NotAction", "NotResource", "Principal"} & set(s), s["Sid"]


def test_no_star_actions_and_no_forbidden_services():
    for s in statements():
        for a in as_list(s["Action"]):
            assert a != "*" and not a.endswith(":*") and "*" not in a, (s["Sid"], a)
            assert not a.startswith("bedrock:"), (s["Sid"], a)
            assert not a.startswith("iam:") or a in ALLOWED_IAM, (s["Sid"], a)
            assert a != "s3:*", (s["Sid"], a)


# Resource values that carry no Region, each with its reason. Anything else must
# name ca-central-1.
NO_REGION_IN_ARN = {
    # S3 ARNs have no Region part. Every S3 statement also holds the Region
    # condition; CreateBucket also holds s3:LocationConstraint.
    "arn:aws:s3:::cerberus-kelvora-*-<ACCOUNT_ID>",
    "arn:aws:s3:::cerberus-kelvora-*-<ACCOUNT_ID>/*",
    # Budgets is a global service. The budget is one fixed name, tag actions only.
    "arn:aws:budgets::<ACCOUNT_ID>:budget/cerberus-kelvora-e1",
    # IAM is a global service. The role tag actions are limited to E1 role names.
    "arn:aws:iam::<ACCOUNT_ID>:role/cerberus-kelvora-*",
}
# execute-api:Invoke is signed by the caller of the API, not by an AWS API call
# with a Region context key, so its statement has no Region condition. Its ARN
# names the Region.
NO_REGION_CONDITION = {"E1ExecuteApiScore", "E1BudgetTags", "E1RoleTags"}


def region_condition(s):
    return s.get("Condition", {}).get("StringEquals", {}).get("aws:RequestedRegion") == REGION


def test_every_resource_names_the_region_or_is_allowlisted():
    for s in statements():
        for r in as_list(s["Resource"]):
            assert r != "*", s["Sid"]  # no action of this policy needs "*"
            if REGION in r:
                continue
            else:
                assert r in NO_REGION_IN_ARN, (s["Sid"], r)


def test_region_condition_on_every_regional_statement():
    for s in statements():
        if s["Sid"] in NO_REGION_CONDITION:
            continue
        assert region_condition(s), s["Sid"]


def test_s3_create_bucket_is_pinned_to_the_location():
    create = [s for s in statements() if "s3:CreateBucket" in as_list(s["Action"])]
    assert len(create) == 1
    assert create[0]["Condition"]["StringEquals"]["s3:LocationConstraint"] == REGION
    assert len(as_list(create[0]["Action"])) == 1


def test_every_resource_is_scoped_to_e1_names():
    names = ("cerberus-kelvora", "cerberus_kelvora", "kelvora", "score")
    for s in statements():
        for r in as_list(s["Resource"]):
            # The Glue catalog ARN and the Athena default data catalog have no E1
            # name: both services check them next to the database, table and
            # workgroup ARNs (the existing analytics policy does the same).
            if r == "*" or r.endswith((":catalog", ":datacatalog/AwsDataCatalog")):
                continue
            assert any(n in r for n in names) or "/apis" in r or "/tags/" in r, (s["Sid"], r)


def test_lambda_add_permission_only_for_api_gateway():
    by_sid = {s["Sid"]: s for s in statements()}
    pin = by_sid["E1LambdaPermissionApiGateway"]
    assert pin["Action"] == "lambda:AddPermission"
    assert pin["Condition"]["StringEquals"]["lambda:Principal"] == "apigateway.amazonaws.com"
    # A remove request has no principal, so RemovePermission sits in E1Lambda, unpinned.
    assert "lambda:RemovePermission" in as_list(by_sid["E1Lambda"]["Action"])
    for s in statements():
        if s["Sid"] != "E1LambdaPermissionApiGateway":
            assert "lambda:AddPermission" not in as_list(s["Action"]), s["Sid"]


def test_create_function_keeps_the_engagement_tag_condition():
    create = [s for s in statements() if "lambda:CreateFunction" in as_list(s["Action"])]
    assert len(create) == 1
    assert as_list(create[0]["Action"]) == ["lambda:CreateFunction"]
    assert create[0]["Condition"]["StringEquals"]["aws:RequestTag/engagement"] == "e1"


def test_actions_per_sid_are_frozen():
    # A change to an action list is a deliberate edit of FROZEN_ACTIONS (and a review).
    got = {s["Sid"]: frozenset(as_list(s["Action"])) for s in statements()}
    assert got == FROZEN_ACTIONS


def test_s3_buckets_statement_pins_the_resource_account():
    # Opus security pass 2026-12-05: closes bucket-name squatting at the IAM layer.
    s = next(s for s in statements() if s["Sid"] == "E1S3Buckets")
    assert s["Condition"]["StringEquals"]["aws:ResourceAccount"] == "<ACCOUNT_ID>"


STANDING_SIDS = {
    "cerberus-admin-console-edge.json": {"HttpApiLogDelivery"},
    "cerberus-admin-orchestration.json": {"LogsAccount", "CloudwatchAccount"},
    "cerberus-admin-iam-and-governance.json": {"IamRoleMgmt", "IamPassRole", "Sts", "Budgets"},
}


def test_standing_sids_that_e1_depends_on_are_still_present():
    # e1-derivation.md lists these. Narrowing one would break E1 without warning.
    for name, sids in STANDING_SIDS.items():
        found = {s["Sid"] for s in json.loads((POLICY.parent / name).read_text())["Statement"]}
        assert sids <= found, (name, sids - found)


def test_no_bucket_policy_or_user_policy_actions():
    for s in statements():
        for a in as_list(s["Action"]):
            assert a not in {"s3:PutBucketPolicy", "s3:DeleteBucketPolicy"}, (s["Sid"], a)


def test_placeholder_present_and_unrendered():
    text = POLICY.read_text(encoding="utf-8")
    assert "<ACCOUNT_ID>" in text
    assert not re.search(r"\d{12}", text)
    assert not re.search(r"[\w.+-]+@[\w-]+\.[\w.]+", text)


FROZEN_ACTIONS = {
    "E1S3CreateBucket": frozenset(
        {
            "s3:CreateBucket",
        }
    ),
    "E1S3Buckets": frozenset(
        {
            "s3:DeleteBucket",
            "s3:ListBucket",
            "s3:ListBucketVersions",
            "s3:ListBucketMultipartUploads",
            "s3:GetBucketLocation",
            "s3:GetBucketVersioning",
            "s3:PutBucketVersioning",
            "s3:GetBucketTagging",
            "s3:PutBucketTagging",
            "s3:GetLifecycleConfiguration",
            "s3:PutLifecycleConfiguration",
            "s3:GetEncryptionConfiguration",
            "s3:PutEncryptionConfiguration",
            "s3:GetBucketPublicAccessBlock",
            "s3:PutBucketPublicAccessBlock",
            "s3:GetBucketOwnershipControls",
            "s3:PutBucketOwnershipControls",
            "s3:GetBucketPolicy",
            "s3:GetAccelerateConfiguration",
            "s3:GetBucketAcl",
            "s3:GetBucketCORS",
            "s3:GetBucketLogging",
            "s3:GetBucketObjectLockConfiguration",
            "s3:GetReplicationConfiguration",
            "s3:GetBucketRequestPayment",
            "s3:GetBucketWebsite",
            "s3:GetObject",
            "s3:GetObjectVersion",
            "s3:PutObject",
            "s3:DeleteObject",
            "s3:DeleteObjectVersion",
            "s3:AbortMultipartUpload",
            "s3:ListMultipartUploadParts",
        }
    ),
    "E1Glue": frozenset(
        {
            "glue:CreateDatabase",
            "glue:GetDatabase",
            "glue:UpdateDatabase",
            "glue:DeleteDatabase",
            "glue:GetTags",
            "glue:TagResource",
            "glue:UntagResource",
            "glue:CreateTable",
            "glue:GetTable",
            "glue:GetTables",
            "glue:UpdateTable",
            "glue:DeleteTable",
            "glue:BatchDeleteTable",
            "glue:GetPartition",
            "glue:GetPartitions",
            "glue:BatchGetPartition",
            "glue:CreatePartition",
            "glue:BatchCreatePartition",
            "glue:UpdatePartition",
            "glue:DeletePartition",
            "glue:BatchDeletePartition",
            "glue:GetUserDefinedFunctions",
            "glue:GetPartitionIndexes",
            "glue:BatchUpdatePartition",
            "glue:GetDatabases",
            "glue:GetTableVersions",
            "glue:DeleteTableVersion",
        }
    ),
    "E1Athena": frozenset(
        {
            "athena:CreateWorkGroup",
            "athena:GetWorkGroup",
            "athena:UpdateWorkGroup",
            "athena:DeleteWorkGroup",
            "athena:TagResource",
            "athena:UntagResource",
            "athena:ListTagsForResource",
            "athena:StartQueryExecution",
            "athena:GetQueryExecution",
            "athena:GetQueryResults",
            "athena:StopQueryExecution",
            "athena:ListQueryExecutions",
            "athena:BatchGetQueryExecution",
            "athena:GetDatabase",
            "athena:GetTableMetadata",
            "athena:ListTableMetadata",
            "athena:ListDatabases",
            "athena:GetDataCatalog",
        }
    ),
    "E1LambdaCreate": frozenset(
        {
            "lambda:CreateFunction",
        }
    ),
    "E1Lambda": frozenset(
        {
            "lambda:GetFunction",
            "lambda:GetFunctionConfiguration",
            "lambda:GetFunctionCodeSigningConfig",
            "lambda:GetRuntimeManagementConfig",
            "lambda:ListVersionsByFunction",
            "lambda:GetPolicy",
            "lambda:UpdateFunctionConfiguration",
            "lambda:UpdateFunctionCode",
            "lambda:DeleteFunction",
            "lambda:TagResource",
            "lambda:UntagResource",
            "lambda:ListTags",
            "lambda:InvokeFunction",
            "lambda:RemovePermission",
        }
    ),
    "E1LambdaPermissionApiGateway": frozenset(
        {
            "lambda:AddPermission",
        }
    ),
    "E1ApiGatewayHttpApis": frozenset(
        {
            "apigateway:GET",
            "apigateway:POST",
            "apigateway:PATCH",
            "apigateway:DELETE",
        }
    ),
    "E1ApiGatewayTags": frozenset(
        {
            "apigateway:TagResource",
            "apigateway:UntagResource",
        }
    ),
    "E1ExecuteApiScore": frozenset(
        {
            "execute-api:Invoke",
        }
    ),
    "E1LogGroups": frozenset(
        {
            "logs:CreateLogGroup",
            "logs:DeleteLogGroup",
            "logs:PutRetentionPolicy",
            "logs:DeleteRetentionPolicy",
            "logs:TagResource",
            "logs:UntagResource",
            "logs:ListTagsForResource",
            "logs:TagLogGroup",
            "logs:ListTagsLogGroup",
            "logs:FilterLogEvents",
            "logs:GetLogEvents",
            "logs:DescribeLogStreams",
        }
    ),
    "E1RoleTags": frozenset(
        {
            "iam:UntagRole",
            "iam:ListRoleTags",
        }
    ),
    "E1Alarms": frozenset(
        {
            "cloudwatch:PutMetricAlarm",
            "cloudwatch:DeleteAlarms",
            "cloudwatch:TagResource",
            "cloudwatch:UntagResource",
            "cloudwatch:ListTagsForResource",
        }
    ),
    "E1BudgetTags": frozenset(
        {
            "budgets:TagResource",
            "budgets:UntagResource",
        }
    ),
}
