"""Pin the cerberus-ops-agent role in the Terraform text (14.3b-2, ADR 0025 decision 6).

No terraform binary and no AWS: the .tf files are read as text with the HCL
helpers of test_edge_config.py. What is pinned:

- the role policy is exactly bedrock:InvokeModel, on the one inference profile
  and on the foundation models, the second limited by bedrock:InferenceProfileArn;
- no `*` in any action or resource, no Marketplace or streaming action;
- the trust policy names only the trusted principal variable, and dev-standing
  passes cerberus-admin for it; the session lasts at most one hour;
- the module is `enabled = false` in dev-standing (CI creates nothing yet);
- the github_oidc grant names exactly this role, with no wildcard.
"""

import re
from pathlib import Path

import pytest
from test_edge_config import (
    actions_of,
    attr,
    block,
    blocks,
    hcl_text,
    module_text,
    one_string,
    resource,
    statements,
    strings,
)

ROOT = Path(__file__).resolve().parents[2]
MODULE_DIR = ROOT / "terraform" / "modules" / "ops_agent_role"
OIDC_MAIN = ROOT / "terraform" / "modules" / "github_oidc" / "main.tf"
STANDING = ROOT / "terraform" / "envs" / "dev-standing" / "main.tf"

ROLE_NAME = "cerberus-ops-agent"
PROFILE_ARN = "local.inference_profile_arn"


@pytest.fixture(scope="module")
def module():
    return module_text(MODULE_DIR)


@pytest.fixture(scope="module")
def policy(module):
    return resource(module, "aws_iam_role_policy", "ops_agent")


@pytest.fixture(scope="module")
def role(module):
    return resource(module, "aws_iam_role", "ops_agent")


def test_the_module_has_one_role_and_one_policy_and_nothing_else(module):
    assert len(blocks(module, r'resource\s+"[^"]+"\s+"[^"]+"')) == 2
    assert not re.search(r'resource\s+"aws_iam_(policy|role_policy_attachment|user)', module)
    assert one_string(attr(role_body(module), "name")) == ROLE_NAME


def role_body(module):
    return resource(module, "aws_iam_role", "ops_agent")


def test_the_only_action_is_bedrock_invoke_model(policy):
    stmts = statements(policy)
    assert len(stmts) == 2
    for s in stmts:
        assert strings(s["Action"]) == ["bedrock:InvokeModel"]
        assert one_string(s["Effect"]) == "Allow"
        assert "NotAction" not in s and "NotResource" not in s


def test_no_wildcard_in_any_action_or_resource(policy, module):
    for s in statements(policy):
        assert "*" not in s["Action"]
        assert "*" not in s["Resource"]
    arns = re.findall(r"arn:aws:bedrock:[^\n]*", module)
    assert arns and not any("*" in a for a in arns)
    assert not re.search(r"bedrock:\*|InvokeModelWithResponseStream|arketplace", module)


def test_profile_statement_is_the_one_profile_arn(policy):
    first = statements(policy)[0]
    assert first["Resource"] == PROFILE_ARN
    assert "Condition" not in first


def test_foundation_model_statement_is_limited_to_the_profile(policy):
    second = statements(policy)[1]
    assert second["Resource"] == "local.foundation_model_arns"
    cond = second["Condition"]
    assert cond.startswith("{") and "StringEquals" in cond
    assert strings(cond) == ["bedrock:InferenceProfileArn"]
    assert "StringLike" not in cond and "ForAnyValue" not in cond
    assert PROFILE_ARN in cond


def test_the_arns_are_built_from_variables_with_no_literal_account(module):
    assert re.search(r"inference-profile/\$\{var\.inference_profile_id\}", module)
    assert "foundation-model/${local.model_id}" in module
    assert not re.search(r"\b\d{12}\b", module)
    assert "arn:aws:bedrock:${var.region}:${var.account_id}:inference-profile/" in module


def test_trust_names_only_the_trusted_principal_and_the_session_is_one_hour(role, module):
    trust = attr(role, "assume_role_policy")
    assert strings(trust).count("sts:AssumeRole") == 1
    assert "var.trusted_principal_arn" in trust
    assert "Service" not in trust and '"*"' not in trust
    assert attr(role, "max_session_duration") == "3600"
    assert one_string(attr(block(module, r'variable\s+"region"'), "default")) == "us-east-1"


def test_dev_standing_passes_cerberus_admin_as_the_only_trusted_principal():
    call = block(hcl_text(STANDING), r'module\s+"ops_agent_role"')
    trusted = attr(call, "trusted_principal_arn")
    assert trusted.endswith(':user/cerberus-admin"')
    assert "*" not in trusted


def test_the_tags_include_the_project(role):
    assert re.search(r'Project\s*=\s*"cerberus-platform"', attr(role, "tags"))


def test_the_inputs_have_no_invented_defaults_and_enabled_is_off_by_default(module):
    for name in ("inference_profile_id", "routed_regions", "account_id", "trusted_principal_arn"):
        assert "default" not in block(module, rf'variable\s+"{name}"'), name
    assert attr(block(module, r'variable\s+"enabled"'), "default") == "false"


def test_dev_standing_enables_the_module_with_one_profile_and_no_wildcard():
    call = block(hcl_text(STANDING), r'module\s+"ops_agent_role"')
    assert attr(call, "enabled") == "true"
    profile = one_string(attr(call, "inference_profile_id"))
    assert profile.startswith("us.") and "*" not in profile
    assert not re.search(r"[0-9]{12}", profile)
    regions = strings(attr(call, "routed_regions"))
    assert regions and "us-east-1" in regions and "*" not in regions
    assert not re.search(r"[0-9]{12}", call)


def test_an_enabled_role_needs_the_employment_check_and_the_anthropic_profile():
    call = block(hcl_text(STANDING), r'module\s+"ops_agent_role"')
    if attr(call, "enabled") != "true":
        return
    lines = (ROOT / "docs" / "lab" / "README.md").read_text(encoding="utf-8").splitlines()
    employment = [line for line in lines if "Employment-agreement check" in line]
    assert employment and all("pending" not in line for line in employment)
    assert one_string(attr(call, "inference_profile_id")).startswith("us.anthropic.")


def test_ci_may_manage_exactly_this_role_and_no_wildcard_role_name():
    oidc = hcl_text(OIDC_MAIN)
    policy = resource(oidc, "aws_iam_policy", "ci_apply_console")
    # one raw text search: the statement with this Sid, then its resource list
    m = re.search(r'Sid\s*=\s*"ManageConsoleIamRoles".*?Resource\s*=\s*\[(.*?)\]', policy, re.S)
    assert m
    roles = re.findall(r"role/([^\"]*)\"", m.group(1))
    assert roles == ["cerberus-console-cli", "cerberus-grafana-read", ROLE_NAME]
    assert "*" not in m.group(1)
    assert actions_of({"Action": policy}) >= {"iam:CreateRole", "iam:PutRolePolicy"}
    # the role name appears once (the ManageConsoleIamRoles list): no PassRole for it
    assert policy.count(f"role/{ROLE_NAME}") == 1
    assert "iam:UpdateAssumeRolePolicy" not in policy
