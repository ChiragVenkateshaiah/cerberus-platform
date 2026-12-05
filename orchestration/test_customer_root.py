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
    assert text.count(REGION_RE) == 2  # bedrock_source_region and each routed region
    assert "alltrue([for r in var.routed_regions" in text
    for bad in ("*", "us.*", "", "us.", "global.x", "us.x*"):
        assert not re.match(PROFILE_RE, bad), bad
    for bad in ("*", "", "ca-central-*", "*-1", "us-east-*"):
        assert not re.match(REGION_RE, bad), bad
    assert re.match(PROFILE_RE, "us.example-model-v1:0")
    assert re.match(REGION_RE, "ca-central-1") and re.match(REGION_RE, "us-east-2")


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
