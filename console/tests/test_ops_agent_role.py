"""Pin the cerberus-ops-agent role in the Terraform text (14.3b-2, ADR 0025 decision 6).

No terraform binary and no AWS: the .tf files are read as text with the HCL
helpers of test_edge_config.py. What is pinned:

- the role policy is exactly bedrock:InvokeModel, on the one inference profile
  and on the foundation models, the second limited by bedrock:InferenceProfileArn;
- no `*` in any action or resource, no Marketplace or streaming action;
- the trust policy names only the trusted principal variable, and dev-standing
  passes cerberus-admin for it; the session lasts at most one hour;
- the module is `enabled = false` in dev-standing (CI creates nothing yet);
- `additional_profiles` (a second profile, for example Amazon Ergo): empty by default and unset in
  dev-standing (the Haiku-only plan is unchanged); each extra profile adds two statements with only
  bedrock:InvokeModel, the second tied to its own profile ARN; the profile id, Region and
  duplicate rules are checked as text, and each rule has a mutation proof;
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
    close_of,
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


# --- additional_profiles (ADR 0032 amendment 2026-12-07, Amazon Ergo) -----------------------

GOOD_IDS = ["us.anthropic.claude-haiku-4-5-20251001-v1:0", "us.amazon.ergo-1.0", "us.a"]
BAD_IDS = [
    "us.*",
    "us.a/b",
    "us.a?",
    "us.a b",
    "us.",
    "global.amazon.ergo-1.0",
    "eu.amazon.ergo-1.0",
    "*",
    "us.A",
    "us.-a",
    "arn:aws:bedrock:us-east-1::inference-profile/us.a",
]
GOOD_REGIONS = ["us-east-1", "us-west-2", "ca-central-1", "us-gov-west-1"]
BAD_REGIONS = [
    "*",
    "us-*-1",
    "us/east-1",
    "us-east-1 ",
    " us-east-1",
    "",
    "us-east",
    "../x",
    "us-east-1/*",
]


def _unescape(hcl_pattern):
    return hcl_pattern.replace("\\\\", "\\")


def validations(module, name):
    """The condition text of each validation block of variable `name`."""
    body = block(module, rf'variable\s+"{name}"')
    return [attr(v, "condition") for v in blocks(body, "validation")]


def patterns_of(condition):
    return [re.compile(_unescape(p)) for p in re.findall(r'regex\("((?:[^"\\]|\\.)*)"', condition)]


def check_variable_rules(module):
    """Every rule of the profile id, Region and duplicate checks. Raises AssertionError."""
    top = validations(module, "inference_profile_id")
    assert len(top) == 1 and '== ""' in top[0], (
        "inference_profile_id: empty allowed, else the pattern"
    )
    extra = validations(module, "additional_profiles")
    assert len(extra) == 3, "additional_profiles: three validations"
    routed = validations(module, "routed_regions")
    assert len(routed) == 1
    id_pats = patterns_of(top[0]) + patterns_of(extra[0])
    region_pats = patterns_of(routed[0]) + patterns_of(extra[1])
    assert len(id_pats) == 2 and len(region_pats) == 2
    for pat in id_pats:
        assert all(pat.match(i) for i in GOOD_IDS), pat.pattern
        assert not any(pat.match(i) for i in BAD_IDS), pat.pattern
    for pat in region_pats:
        assert all(pat.match(r) for r in GOOD_REGIONS), pat.pattern
        assert not any(pat.match(r) for r in BAD_REGIONS), pat.pattern
    assert "alltrue" in extra[0] and "alltrue" in extra[1]
    # every profile needs at least one Region and the requesting Region
    assert "length(p.routed_regions) > 0" in extra[2]
    assert 'contains(p.routed_regions, "us-east-1")' in extra[2]
    # no duplicate profile id and none equal to the first: a precondition on the role
    role_body = resource(module, "aws_iam_role", "ops_agent")
    assert "distinct(local.all_profile_ids)" in role_body
    assert "var.inference_profile_id" in block(module, r"locals")
    assert "p.profile_id" in attr(block(module, r"locals"), "all_profile_ids")


def extra_statements(module):
    value = attr(block(module, r"locals"), "extra_statements")
    m = re.search(r":\s*\[", value)
    assert m, "no extra statement list"
    inner = value[m.end() : close_of(value, m.end() - 1)]
    return statements(f"policy = jsonencode({{ Statement = [{inner}] }})")


def check_extra_statements(module):
    """Two statements per extra profile: one action, no wildcard, tied to its own profile."""
    stmts = extra_statements(module)
    assert len(stmts) == 2
    first, second = stmts
    for s in stmts:
        assert strings(s["Action"]) == ["bedrock:InvokeModel"]
        assert one_string(s["Effect"]) == "Allow"
        assert "NotAction" not in s and "NotResource" not in s
        assert "*" not in s["Resource"] and "*" not in s["Action"]
    assert strings(first["Sid"]) == ["InvokeProfile${p.n}"]
    assert first["Resource"] == "p.profile_arn" and "Condition" not in first
    assert strings(second["Sid"]) == ["InvokeFoundationModelViaProfile${p.n}"]
    assert second["Resource"] == "p.model_arns"
    cond = second["Condition"]
    assert strings(cond) == ["bedrock:InferenceProfileArn"]
    assert "p.profile_arn" in cond and "local.inference_profile_arn" not in cond
    assert "StringLike" not in cond and "ForAnyValue" not in cond
    locals_body = block(module, r"locals")
    assert "i + 2" in attr(locals_body, "extra_profiles") or "i + 2" in locals_body
    assert 'trimprefix(p.profile_id, "us.")' in locals_body
    assert "inference-profile/${p.profile_id}" in locals_body
    arns = re.findall(r"arn:aws:bedrock:[^\n]*", locals_body)
    assert arns and not any("*" in a for a in arns)


def check_standing_call(call):
    assert not re.search(r"^\s*additional_profiles\s*=", call, flags=re.M)


def _mutated(tmp_path, name, old, new, nth=None):
    """A temp copy of the module with one text change. nth: only that occurrence (0-based)."""
    for f in MODULE_DIR.glob("*.tf"):
        (tmp_path / f.name).write_text(f.read_text(encoding="utf-8"), encoding="utf-8")
    path = tmp_path / name
    text = path.read_text(encoding="utf-8")
    assert old in text, old
    if nth is None:
        text = text.replace(old, new)
    else:
        parts = text.split(old)
        text = old.join(parts[: nth + 1]) + new + old.join(parts[nth + 1 :])
    path.write_text(text, encoding="utf-8")
    return module_text(tmp_path)


ID_RULE = 'can(regex("^us\\\\.[a-z0-9][a-z0-9._:-]*$", p.profile_id))'
REGION_RE = "^[a-z]{2}(-[a-z]+)+-[0-9]+$"


def test_additional_profiles_is_declared_with_an_empty_default(module):
    body = block(module, r'variable\s+"additional_profiles"')
    assert attr(body, "default") == "[]"
    typ = body[body.index("type") :]
    assert "list(object(" in typ and "profile_id" in typ and "routed_regions" in typ


def test_the_variable_rules_hold_and_the_patterns_are_read_from_the_file(module):
    check_variable_rules(module)


def test_the_committed_haiku_values_pass_the_patterns(module):
    call = block(hcl_text(STANDING), r'module\s+"ops_agent_role"')
    pid = one_string(attr(call, "inference_profile_id"))
    pats = patterns_of(validations(module, "inference_profile_id")[0])
    assert all(p.match(pid) for p in pats)
    rpats = patterns_of(validations(module, "routed_regions")[0])
    assert all(p.match(r) for p in rpats for r in strings(attr(call, "routed_regions")))


def test_the_policy_joins_the_first_profile_and_the_extra_statements_with_concat(policy):
    value = attr(policy, "policy")
    assert re.search(r"Statement\s*=\s*concat\(\s*\[", value)
    assert re.search(r"\],\s*local\.extra_statements\s*\)", value)
    sids = [one_string(s["Sid"]) for s in statements(policy)]
    assert sids == ["InvokeProfile", "InvokeFoundationModelViaProfile"]


def test_each_extra_profile_adds_two_statements_with_one_action_tied_to_its_own_profile(module):
    check_extra_statements(module)


def test_dev_standing_leaves_additional_profiles_unset_so_the_haiku_plan_is_unchanged():
    call = block(hcl_text(STANDING), r'module\s+"ops_agent_role"')
    check_standing_call(call)
    raw = STANDING.read_text(encoding="utf-8")
    assert "additional_profiles: add the Ergo profile (ADR 0032 amendment 2026-12-07)" in raw


# one negative test for each rule: remove or weaken it in a temp copy and the check must fail


def test_mutation_the_profile_id_rule_of_additional_profiles_is_needed(tmp_path):
    mod = _mutated(tmp_path, "variables.tf", ID_RULE, "true")
    with pytest.raises(AssertionError):
        check_variable_rules(mod)


def test_mutation_a_loose_profile_id_pattern_is_caught(tmp_path):
    mod = _mutated(tmp_path, "variables.tf", "^us\\\\.[a-z0-9][a-z0-9._:-]*$", "^us\\\\..*$", nth=0)
    with pytest.raises(AssertionError):
        check_variable_rules(mod)


@pytest.mark.parametrize("nth", [0, 1])
def test_mutation_a_loose_region_pattern_is_caught(tmp_path, nth):
    mod = _mutated(tmp_path, "variables.tf", REGION_RE, "^.*$", nth=nth)
    with pytest.raises(AssertionError):
        check_variable_rules(mod)


def test_mutation_the_requesting_region_rule_is_needed(tmp_path):
    mod = _mutated(tmp_path, "variables.tf", ' && contains(p.routed_regions, "us-east-1")', "")
    with pytest.raises(AssertionError):
        check_variable_rules(mod)


def test_mutation_the_duplicate_profile_precondition_is_needed(tmp_path):
    mod = _mutated(tmp_path, "main.tf", "distinct(local.all_profile_ids)", "local.all_profile_ids")
    with pytest.raises(AssertionError):
        check_variable_rules(mod)


def test_mutation_the_empty_or_pattern_rule_of_the_first_profile_is_needed(tmp_path):
    mod = _mutated(tmp_path, "variables.tf", 'var.inference_profile_id == "" || ', "")
    with pytest.raises(AssertionError):
        check_variable_rules(mod)


def test_mutation_a_second_action_in_an_extra_statement_is_caught(tmp_path):
    mod = _mutated(
        tmp_path,
        "main.tf",
        'Action   = ["bedrock:InvokeModel"]\n        Resource = p.profile_arn',
        'Action   = ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]'
        "\n        Resource = p.profile_arn",
    )
    with pytest.raises(AssertionError):
        check_extra_statements(mod)


def test_mutation_a_condition_on_another_profile_is_caught(tmp_path):
    mod = _mutated(
        tmp_path,
        "main.tf",
        '{ "bedrock:InferenceProfileArn" = p.profile_arn }',
        '{ "bedrock:InferenceProfileArn" = local.inference_profile_arn }',
    )
    with pytest.raises(AssertionError):
        check_extra_statements(mod)


def test_mutation_a_wildcard_resource_in_an_extra_statement_is_caught(tmp_path):
    mod = _mutated(tmp_path, "main.tf", "Resource = p.model_arns", 'Resource = ["*"]')
    with pytest.raises(AssertionError):
        check_extra_statements(mod)


def test_mutation_a_dev_standing_call_that_sets_additional_profiles_is_caught():
    call = block(hcl_text(STANDING), r'module\s+"ops_agent_role"')
    with pytest.raises(AssertionError):
        check_standing_call(
            call
            + '\n  additional_profiles = [{ profile_id = "us.x", '
            + 'routed_regions = ["us-east-1"] }]\n'
        )
