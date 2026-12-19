"""18.5: offline checks of terraform/envs/customer-kelvora and its plan checker.

No terraform, no AWS. The .tf files are read as text. The plan checker runs on small
hand-made `terraform show -json` documents.
"""

import importlib.util
import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
ROOT = REPO / "terraform" / "envs" / "customer-kelvora"
TF_FILES = sorted(ROOT.glob("*.tf"))

spec = importlib.util.spec_from_file_location(
    "customer_plan_check", REPO / "orchestration" / "customer_plan_check.py"
)
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


def tf_text() -> dict[str, str]:
    return {p.name: p.read_text(encoding="utf-8") for p in TF_FILES}


def scanned_files():
    # Every committed text file of the root, the lock file and README included.
    return [
        p
        for p in ROOT.rglob("*")
        if p.is_file() and ".terraform" not in p.parts and ".build" not in p.parts
    ]


def test_exactly_one_provider_block_without_alias():
    blocks = [
        line
        for text in tf_text().values()
        for line in text.splitlines()
        if re.match(r'\s*provider\s+"', line)
    ]
    assert len(blocks) == 1 and blocks[0].startswith('provider "aws"')
    assert not any(
        re.match(r"\s*alias\s*=", ln) for t in tf_text().values() for ln in t.splitlines()
    )


def test_region_is_a_literal():
    text = tf_text()["provider.tf"]
    assert re.search(r'^\s*region\s*=\s*"ca-central-1"\s*$', text, re.M)
    assert "var." not in text


def test_us_east_1_only_in_the_backend_comment():
    for name, text in tf_text().items():
        for line in text.splitlines():
            if "us-east-1" in line:
                assert name == "versions.tf" and line.lstrip().startswith("#"), (name, line)


def test_default_tags_hold_engagement_e1():
    text = tf_text()["provider.tf"]
    block = re.search(r"default_tags\s*\{\s*tags\s*=\s*\{(.*?)\}", text, re.S)
    assert block and re.search(r'engagement\s*=\s*"e1"', block.group(1))
    assert re.search(r'Stack\s*=\s*"customer-kelvora"', block.group(1))


def test_no_twelve_digit_run():
    pattern = re.compile(r"(?<!\d)\d{12}(?!\d)")
    for path in scanned_files():
        for line in path.read_text(encoding="utf-8").splitlines():
            if pattern.search(line) and not re.match(r'^\s*"zh:[0-9a-f]{64}",?\s*$', line):
                pytest.fail(f"12-digit run in {path.name}")


def test_no_email_address():
    pattern = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}")
    for path in scanned_files():
        assert not pattern.search(path.read_text(encoding="utf-8")), path.name


def test_alert_email_is_sensitive_and_has_no_default():
    text = tf_text()["variables.tf"]
    block = re.search(r'variable "alert_email" \{(.*?)\n\}', text, re.S).group(1)
    assert "sensitive   = true" in block and "default" not in block


def test_agent_policy_has_no_wildcard_action_and_no_bronze():
    text = tf_text()["agent.tf"]
    assert not re.search(r'"[a-z0-9]*:\*"', text)
    assert not re.search(r'"\*"', text)  # a bare "*" action (or resource)
    assert '"bronze"' not in text


def test_agent_results_access_is_prefixed():
    # Opus security pass 2026-12-05: the agent reads and writes under agent/ only.
    text = tf_text()["agent.tf"]
    assert '"${aws_s3_bucket.this["athena_results"].arn}/*"' not in text
    assert '"${aws_s3_bucket.this["athena_results"].arn}/agent/*"' in text
    assert '"s3:prefix" = ["agent/*"]' in text
    # The bucket ARN alone is allowed only in the prefix-conditioned ListBucket
    # statement, never next to the silver and gold list.
    silver = re.search(r'Sid\s*=\s*"S3ListSilverGoldResults"(.*?)\n      \},', text, re.S).group(1)
    assert "athena_results" not in silver


def _agent_statements(text: str) -> dict[str, str]:
    body = re.search(
        r'resource "aws_iam_role_policy" "triage_agent" \{(.*?)\n\}', text, re.S
    ).group(1)
    out = {}
    for part in re.split(r"\n      \{\n", body)[1:]:
        sid = re.search(r'Sid\s*=\s*"([^"]+)"', part)
        if sid:
            out[sid.group(1)] = part
    return out


def _actions(stmt: str) -> list[str]:
    block = re.search(r"Action\s*=\s*\[(.*?)\]", stmt, re.S).group(1)
    return re.findall(r'"([a-z0-9-]+:[A-Za-z*]+)"', block)


def test_agent_athena_s3_meta_and_multipart_actions():
    stmts = _agent_statements(tf_text()["agent.tf"])
    meta = stmts["S3ResultsBucketMeta"]
    assert 'Effect   = "Allow"' in meta
    assert _actions(meta) == ["s3:GetBucketLocation"]
    assert re.search(r'Resource\s*=\s*\[aws_s3_bucket\.this\["athena_results"\]\.arn\]', meta)
    assert "Condition" not in meta
    rw = stmts["S3ResultsReadWrite"]
    assert sorted(_actions(rw)) == sorted(
        ["s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
    )
    resource = re.search(r"Resource\s*=\s*\[(.*?)\n        \]", rw, re.S).group(1)
    assert resource.strip().rstrip(",") == '"${aws_s3_bucket.this["athena_results"].arn}/agent/*"'
    # ListBucket on the results bucket keeps its prefix condition.
    assert '"s3:prefix" = ["agent/*"]' in stmts["S3ListResultsAgentPrefix"]


def test_agent_s3_actions_are_in_an_allowlist_and_no_s3_star_resource():
    allow = {
        "s3:GetBucketLocation",
        "s3:ListBucket",
        "s3:GetObject",
        "s3:PutObject",
        "s3:AbortMultipartUpload",
        "s3:ListMultipartUploadParts",
    }
    for sid, stmt in _agent_statements(tf_text()["agent.tf"]).items():
        s3 = [a for a in _actions(stmt) if a.startswith("s3:")]
        assert set(s3) <= allow, (sid, set(s3) - allow)
        # Left out on purpose (Opus security review): it lists upload keys under all
        # prefixes. Remove this guard only together with a reviewed policy change.
        assert "s3:ListBucketMultipartUploads" not in s3, sid
        if s3:
            assert not re.search(r'Resource\s*=\s*(\[\s*)?"\*"', stmt), sid


def test_agent_trust_is_the_admin_user_only():
    text = tf_text()["agent.tf"]
    trust = re.search(r'resource "aws_iam_role" "triage_agent" \{(.*?)\n\}', text, re.S).group(1)
    assert "Principal = { AWS = local.trusted_principal_arn }" in trust
    assert "Service" not in trust and "Federated" not in trust
    assert "max_session_duration = 3600" in trust
    assert re.search(r'trusted_principal_arn = ".*:user/cerberus-admin"', text)


def test_agent_bedrock_condition_key_is_present():
    text = tf_text()["agent.tf"]
    assert '"bedrock:InferenceProfileArn" = local.inference_profile_arn' in text


def test_route_authorization_is_aws_iam():
    text = tf_text()["fraud_api.tf"]
    route = re.search(r'resource "aws_apigatewayv2_route" "score" \{(.*?)\n\}', text, re.S).group(1)
    assert 'route_key          = "POST /score"' in route
    assert 'authorization_type = "AWS_IAM"' in route


def test_each_bucket_has_a_public_access_block():
    text = tf_text()["storage.tf"]
    block = re.search(
        r'resource "aws_s3_bucket_public_access_block" "this" \{(.*?)\n\}', text, re.S
    ).group(1)
    assert "for_each = local.buckets" in block
    for flag in (
        "block_public_acls",
        "block_public_policy",
        "ignore_public_acls",
        "restrict_public_buckets",
    ):
        assert re.search(rf"{flag}\s*=\s*true", block)
    assert set(re.findall(r'^\s{4}(\w+)\s+= "cerberus-kelvora-', text, re.M)) == {
        "bronze",
        "silver",
        "gold",
        "athena_results",
    }


# The regexes in variables.tf, read from the file so a test cannot drift from them.
PROFILE_RE = r"^us\.[a-z0-9][a-z0-9.:-]*$"
REGION_RE = r"^[a-z]{2}(-[a-z]+)+-[0-9]$"


def test_variable_regex_validations_exist_and_reject_wildcards():
    text = tf_text()["variables.tf"]
    # In the HCL string the backslash is doubled.
    assert PROFILE_RE.replace("\\", "\\\\") in text
    assert "alltrue([for r in var.routed_regions" in text
    # The Region validations are the 2026-12-19 patterns (see the tests below); the old
    # generic Region pattern is gone from variables.tf.
    assert text.count(REGION_RE) == 0
    for bad in ("*", "us.*", "", "us.", "global.x", "us.x*"):
        assert not re.match(PROFILE_RE, bad), bad
    for bad in ("*", "", "ca-central-*", "*-1", "us-east-*"):
        assert not re.match(REGION_RE, bad), bad
    assert re.match(PROFILE_RE, "us.example-model-v1:0")
    assert re.match(REGION_RE, "ca-central-1") and re.match(REGION_RE, "us-east-2")


# Inference Region fallback (2026-12-19): bedrock_source_region is ca-central-1 or a US
# Region; routed_regions entries are us- or ca- Regions (freeze.py uses the same rule).
# The literal us-east-1 is never written in a .tf file; these tests use other names.


def _validation_regex(block_name: str, var_name: str) -> str:
    text = tf_text()["variables.tf"]
    block = re.search(rf'variable "{block_name}" \{{(.*?)\n\}}', text, re.S).group(1)
    assert "validation {" in block, block_name
    assert "error_message" in block, block_name
    match = re.search(rf'can\(regex\("(.+?)", {re.escape(var_name)}\)\)', block)
    assert match, block_name
    return match.group(1)


def checker_region_pattern() -> str:
    # freeze.py holds the same rule as ROUTED_REGION_RE; read it from there.
    freeze = (REPO / "agents" / "triage" / "freeze.py").read_text(encoding="utf-8")
    match = re.search(r're\.compile\(r"(.+?)"\)', freeze)
    assert match and "ROUTED_REGION_RE" in freeze
    return match.group(1)


def test_bedrock_source_region_and_routed_regions_validation_text():
    source = _validation_regex("bedrock_source_region", "var.bedrock_source_region")
    assert source == "^(ca-central-1|us-(east|west)-[0-9])$"
    routed = _validation_regex("routed_regions", "r")
    assert routed == "^(us|ca)-[a-z]+-[0-9]$"
    assert routed == checker_region_pattern()


def test_no_literal_us_east_1_in_variables_tf():
    assert "us-east-1" not in tf_text()["variables.tf"]


def test_bedrock_source_region_pattern_accepts_only_ca_central_or_a_us_region():
    pattern = _validation_regex("bedrock_source_region", "var.bedrock_source_region")
    for ok in ("ca-central-1", "us-east-2", "us-west-1", "us-west-2"):
        assert re.fullmatch(pattern, ok), ok
    for bad in (
        "eu-west-1",
        "global.x",
        "ap-south-1",
        "ca-west-1",
        "us-*",
        "",
        "us-east-1 ",
        "ca-central-1\n",
    ):
        assert not re.fullmatch(pattern, bad), bad


def test_routed_regions_pattern_accepts_us_and_ca_only():
    pattern = _validation_regex("routed_regions", "r")
    for ok in ("ca-central-1", "us-east-2", "us-west-1", "us-west-2"):
        assert re.fullmatch(pattern, ok), ok
    for bad in ("eu-west-1", "global.x", "ap-south-1", "us-*", "", "us.", "ca-central-1\n"):
        assert not re.fullmatch(pattern, bad), bad


# Amazon Ergo grant (ADR 0032 amendment 2) -------------------------------------

ERGO_PROFILE_RE = r"^us\.[a-z0-9][a-z0-9.:-]*$"
ERGO_REGION_RE = r"^(us|ca)-[a-z]+-[0-9]$"

# The Haiku statements, byte for byte as they were before the Ergo change.
HAIKU_SNAPSHOT = """      {
        Sid      = "InvokeProfile"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = local.inference_profile_arn
      },
      {
        # A call through the profile is also checked against the foundation
        # model in the Region that serves it. The condition limits this grant
        # to calls made through the one profile: no direct model calls.
        Sid      = "InvokeFoundationModelViaProfile"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = local.foundation_model_arns
        Condition = {
          StringEquals = { "bedrock:InferenceProfileArn" = local.inference_profile_arn }
        }
      }
      ],"""


def ergo_block(text: str) -> str:
    return text[text.index("[for s in [") :]


def test_ergo_variables_default_to_disabled():
    text = tf_text()["variables.tf"]
    for name, default in (
        ("ergo_inference_profile_id", 'default     = ""'),
        ("ergo_source_region", 'default     = ""'),
        ("ergo_routed_regions", "default     = []"),
    ):
        block = re.search(rf'variable "{name}" \{{(.*?)\n\}}', text, re.S).group(1)
        assert default in block, name
    assert ERGO_PROFILE_RE.replace("\\", "\\\\") in text
    assert ERGO_REGION_RE in text
    assert re.search(
        r'ergo_enabled\s+= var\.ergo_inference_profile_id != ""', tf_text()["agent.tf"]
    )


def test_ergo_validation_regexes():
    for ok in ("us.example-ergo-v1:0",):
        assert re.match(ERGO_PROFILE_RE, ok)
    for bad in ("*", "us.*", "global.x", "eu.x", "us."):
        assert not re.match(ERGO_PROFILE_RE, bad), bad
    for ok in ("us-east-1", "us-west-2", "ca-central-1"):
        assert re.match(ERGO_REGION_RE, ok), ok
    for bad in ("", "*", "us-*", "eu-west-1", "global.x", "us.*"):
        assert not re.match(ERGO_REGION_RE, bad), bad


def test_ergo_source_region_is_us_or_ca_only():
    text = tf_text()["variables.tf"]
    block = re.search(r'variable "ergo_source_region" \{(.*?)\n\}', text, re.S).group(1)
    assert ERGO_REGION_RE in block
    for ok in ("us-east-1", "us-west-2", "ca-central-1"):
        assert re.match(ERGO_REGION_RE, ok), ok
    for bad in ("eu-west-1", "ap-south-1", "us-*", "", "global.x"):
        assert not re.match(ERGO_REGION_RE, bad), bad


def test_ergo_cross_check_precondition_exists():
    text = tf_text()["agent.tf"]
    assert "precondition" in text
    assert 'var.ergo_source_region != ""' in text
    assert "length(var.ergo_routed_regions) > 0" in text


def test_ergo_statements_exist_once_and_are_narrow():
    text = tf_text()["agent.tf"]
    assert text.count('Sid      = "InvokeErgoProfile"') == 1
    assert text.count('Sid      = "InvokeErgoFoundationModelViaProfile"') == 1
    block = ergo_block(text)
    # The only action is bedrock:InvokeModel: two statements, two actions.
    assert re.findall(r'"bedrock:[A-Za-z*]+"', block) == ['"bedrock:InvokeModel"'] * 2 + [
        '"bedrock:InferenceProfileArn"'
    ]
    assert "*" not in re.sub(r"#.*", "", block)
    assert "global." not in block
    assert "Resource = local.ergo_profile_arn" in block
    assert "Resource = local.ergo_foundation_model_arns" in block
    assert '"bedrock:InferenceProfileArn" = local.ergo_profile_arn' in block
    assert "InvokeModelWithResponseStream" not in text


def test_haiku_statements_are_unchanged_and_come_first():
    text = tf_text()["agent.tf"]
    assert HAIKU_SNAPSHOT in text
    assert text.index(HAIKU_SNAPSHOT) < text.index("[for s in [")
    for line in (
        'model_id              = trimprefix(var.inference_profile_id, "us.")',
        "foundation_model_arns = [for r in var.routed_regions"
        ' : "arn:${local.partition}:bedrock:${r}::foundation-model/${local.model_id}"]',
    ):
        assert line in text


def test_admin_policy_still_has_no_bedrock_action():
    policy = REPO / "iam" / "cerberus-admin"
    for p in policy.rglob("*.json"):
        assert "bedrock:" not in p.read_text(encoding="utf-8"), p


def test_checker_allows_an_ergo_arn_in_another_region_in_the_agent_policy():
    ok = plan(
        [
            res(
                "aws_iam_role_policy",
                {
                    "policy": "arn:aws:bedrock:us-west-2::foundation-model/ergo-x "
                    "arn:aws:bedrock:ca-central-1:<ACCOUNT_ID>:inference-profile/us.ergo-x"
                },
            )
        ]
    )
    assert checker.check(ok) == []


# plan checker -------------------------------------------------------------


def plan(resources, providers=None):
    providers = providers or {
        "aws": {"name": "aws", "expressions": {"region": {"constant_value": "ca-central-1"}}}
    }
    return {
        "configuration": {"provider_config": providers},
        "planned_values": {"root_module": {"resources": resources}},
    }


def res(rtype, values, provider="registry.terraform.io/hashicorp/aws"):
    return {"address": f"{rtype}.x", "type": rtype, "provider_name": provider, "values": values}


def test_checker_passes_a_clean_plan():
    ok = plan([res("aws_s3_bucket", {"arn": "arn:aws:s3:::cerberus-kelvora-gold-x"})])
    assert checker.check(ok) == []


def test_checker_fails_an_alias():
    # One aws provider, right Region, but with an alias: only the alias rule can fail it.
    providers = {
        "aws.west": {
            "name": "aws",
            "alias": "west",
            "expressions": {"region": {"constant_value": "ca-central-1"}},
        },
    }
    problems = checker.check(plan([], providers))
    assert problems and any("alias" in p for p in problems)


def test_checker_passes_the_archive_provider():
    providers = {
        "aws": {"name": "aws", "expressions": {"region": {"constant_value": "ca-central-1"}}},
        "archive": {"name": "archive"},
    }
    assert checker.check(plan([], providers)) == []


def test_checker_fails_a_disallowed_provider():
    providers = {
        "aws": {"name": "aws", "expressions": {"region": {"constant_value": "ca-central-1"}}},
        "random": {"name": "random"},
    }
    problems = checker.check(plan([], providers))
    assert any("random" in p for p in problems)


def test_checker_fails_a_wrong_region():
    bad = {"aws": {"name": "aws", "expressions": {"region": {"constant_value": "us-east-1"}}}}
    assert checker.check(plan([], bad))


def test_checker_fails_an_arn_in_another_region():
    bad = plan(
        [res("aws_lambda_function", {"arn": "arn:aws:lambda:us-east-1:<ACCOUNT_ID>:function:f"})]
    )
    assert checker.check(bad)


def test_checker_allows_bedrock_arns_in_the_agent_policy():
    ok = plan(
        [res("aws_iam_role_policy", {"policy": "arn:aws:bedrock:us-east-1::foundation-model/m"})]
    )
    assert checker.check(ok) == []


def test_checker_fails_a_non_bedrock_arn_in_the_agent_policy():
    bad = plan([res("aws_iam_role_policy", {"policy": "arn:aws:s3:us-east-1::some-bucket/object"})])
    assert checker.check(bad)


def test_checker_allows_global_types():
    ok = plan([res("aws_budgets_budget", {"name": "cerberus-kelvora-e1"})])
    assert checker.check(ok) == []


# --- 18.6 PR B: the bronze rtr table and the owner-run targets --------------------
DBT_RTR = REPO / "transform" / "dbt_rtr"
STRUCT_KEYS = (
    "message_id end_to_end_id amount currency debtor_agent creditor_agent debtor_account "
    "creditor_account uetr interbank_settlement_date purpose_code status reason_code"
).split()


def bronze_table() -> str:
    text = tf_text()["bronze_tables.tf"]
    m = re.search(r'resource "aws_glue_catalog_table" "bronze_rtr_events" \{', text)
    assert m
    return text[m.start() :]


def table_columns(text: str) -> list[tuple[str, str]]:
    return re.findall(r'columns \{\s*name\s*=\s*"(\w+)"\s*type\s*=\s*"([^"]+)"', text)


def test_bronze_table_serde_and_projection():
    t = bronze_table()
    assert 'serialization_library = "org.openx.data.jsonserde.JsonSerDe"' in t
    assert re.search(r'"ignore.malformed.json"\s*=\s*"false"', t)
    assert re.search(r'table_type\s*=\s*"EXTERNAL_TABLE"', t)
    assert "database_name = aws_glue_catalog_database.kelvora.name" in t
    assert re.search(r'"projection.enabled"\s*=\s*"true"', t)
    assert re.search(r'"projection.run_id.type"\s*=\s*"injected"', t)
    assert re.search(r'"projection.dt.type"\s*=\s*"date"', t)
    assert re.search(r'"projection.dt.format"\s*=\s*"yyyy-MM-dd"', t)
    assert re.search(r'"projection.dt.range"\s*=\s*"2026-11-01,2027-01-31"', t)
    assert re.search(r'partition_keys\s*\{\s*name\s*=\s*"run_id"\s*type\s*=\s*"string"', t)
    assert re.search(r'partition_keys\s*\{\s*name\s*=\s*"dt"\s*type\s*=\s*"string"', t)


def test_bronze_table_location_references_the_bucket_resource():
    t = bronze_table()
    assert 's3://${aws_s3_bucket.this["bronze"].bucket}/rtr_bulk/"' in t
    assert "/rtr_bulk/run_id=$${run_id}/dt=$${dt}/" in t
    assert "cerberus-kelvora" not in t


def test_bronze_table_columns_and_struct_match_the_contract():
    cols = table_columns(bronze_table())
    assert [c for c, _ in cols] == [
        "event_id",
        "event_family",
        "event_type",
        "occurred_at",
        "ingested_at",
        "schema_version",
        "payload",
    ]
    types = dict(cols)
    assert types["schema_version"] == "int"
    assert types["payload"] == "struct<" + ",".join(f"{k}:string" for k in STRUCT_KEYS) + ">"
    assert "remittance_text" not in bronze_table()


def test_bronze_columns_equal_sources_yml_and_models_use_only_struct_keys():
    sources = (DBT_RTR / "models" / "sources.yml").read_text(encoding="utf-8")
    declared = re.findall(r"- name:\s*(\w+)", sources.split("columns:", 1)[1])
    tf_cols = [c for c, _ in table_columns(bronze_table())]
    partitions = re.findall(r'partition_keys\s*\{\s*name\s*=\s*"(\w+)"', bronze_table())
    assert declared == tf_cols + partitions
    used = set()
    for sql in (DBT_RTR / "models").rglob("*.sql"):
        used |= set(re.findall(r"\bb\.payload\.(\w+)", sql.read_text(encoding="utf-8")))
    assert used and used <= set(STRUCT_KEYS), used - set(STRUCT_KEYS)


def test_owner_run_rtr_targets_are_not_called_by_verify_or_workflows():
    names = re.compile(r"\brtr-(upload|load|silver|gold)\b")
    files = [REPO / "orchestration" / "verify.sh"]
    files += sorted((REPO / ".github" / "workflows").glob("*"))
    for path in files:
        if not path.is_file():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            assert not names.search(line), (path.name, line)


# 18.7 PR2: the fraud API package, the cold-start variable and the stub's removal.
def function_block() -> str:
    text = tf_text()["fraud_api.tf"]
    return re.search(r'resource "aws_lambda_function" "fraud_api" \{(.*?)\n\}\n', text, re.S).group(
        1
    )


def test_fraud_archive_reads_the_package_directory():
    text = tf_text()["fraud_api.tf"]
    block = re.search(r'data "archive_file" "fraud_api" \{(.*?)\n\}', text, re.S).group(1)
    assert re.search(r'source_dir\s*=\s*"\$\{path\.module\}/\.build/package"', block)
    assert re.search(r'output_path\s*=\s*"\$\{path\.module\}/\.build/fraud_api\.zip"', block)
    assert "__pycache__" in block
    assert "source_file" not in text


def test_the_lambda_stub_is_gone():
    assert not (ROOT / "lambda" / "handler.py").exists()
    for name, text in tf_text().items():
        assert "lambda/handler.py" not in text, name


def test_ignore_changes_environment_only_on_the_fraud_function():
    hits = [
        (name, m.start())
        for name, text in tf_text().items()
        for m in re.finditer(r"ignore_changes\s*=", text)
    ]
    assert len(hits) == 1 and hits[0][0] == "fraud_api.tf"
    assert re.search(
        r"lifecycle\s*\{\s*ignore_changes\s*=\s*\[environment\]\s*\}", function_block()
    )


def test_cold_nonce_is_the_only_environment_key_and_no_snapshot_path():
    block = function_block()
    env = re.search(r"environment\s*\{\s*variables\s*=\s*\{(.*?)\}\s*\}", block, re.S).group(1)
    assert re.findall(r"^\s*(\w+)\s*=", env, re.M) == ["COLD_NONCE"]
    assert "var.cold_nonce" in env
    assert "SNAPSHOT_PATH" not in "".join(tf_text().values())
    assert re.search(r"memory_size\s*=\s*128\b", block)
    handler = (REPO / "transform" / "rtr" / "fraud_api" / "handler.py").read_text(encoding="utf-8")
    assert "COLD_NONCE" not in handler


def test_cold_nonce_validation():
    block = re.search(r'variable "cold_nonce" \{(.*?)\n\}', tf_text()["variables.tf"], re.S).group(
        1
    )
    assert re.search(r'default\s*=\s*"0"', block) and "type        = string" in block
    pattern = re.search(r'regex\("(.*?)", var\.cold_nonce\)', block).group(1)
    assert pattern == "^[A-Za-z0-9_-]{1,32}$"
    rx = re.compile(pattern)
    assert rx.match("0") and rx.match("a_B-9" * 6)
    for bad in ("", "x" * 33, "a b", "a;b", "a$(x)", "é"):
        assert not rx.match(bad), bad


def test_readme_and_comments_no_longer_say_stub_for_the_fraud_function():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    row = next(ln for ln in readme.splitlines() if ln.startswith("| `fraud_api.tf`"))
    assert "stub" not in row.lower()
    assert "make fraud-package" in readme
    assert "stub" not in tf_text()["fraud_api.tf"].lower()
    assert "lambda/handler.py" not in tf_text()["versions.tf"]
