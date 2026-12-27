"""Prepare the role PR that enables `cerberus-ops-agent` (build plan section 3).

The script edits two files on the working tree, with --write:

- `terraform/envs/dev-standing/main.tf`: module `ops_agent_role` gets `enabled = true`, the
  profile id and the routed Regions, and a new comment above the module.
- `console/tests/test_ops_agent_role.py`: the test that pins the disabled state is replaced by
  the checks of build plan section 3, and the employment-line check is added.

It never runs terraform, never calls AWS and never merges. It prints the owner commands in order.
The owner runs them. Agents never run them.

Example (placeholders; never paste a real profile id into chat):

  python3 tools/ops/role_pr.py --profile-id us.<PROFILE_ID> \\
    --regions us-east-1,<OTHER_REGION> --check
"""

import argparse
import difflib
import re
import sys
from pathlib import Path

from ops_common import (
    EXIT_REFUSED,
    ROOT,
    Refused,
    check_profile,
    check_regions,
    has_account_number,
    refuse,
)

MAIN_TF = ROOT / "terraform" / "envs" / "dev-standing" / "main.tf"
TEST_PY = ROOT / "console" / "tests" / "test_ops_agent_role.py"
MODULE_HEAD = 'module "ops_agent_role" {'
ANTHROPIC_PREFIX = "us.anthropic."  # the test of the enabled role checks the same prefix
OLD_COMMENT_START = "  # 14.3b-2 (ADR 0025, decision 6)"
NEW_COMMENT = (
    "  # 14.3b-2 (ADR 0025, decision 6): the Bedrock-only role for the AI\n"
    "  # operations agents. On: the owner set the profile id and the routed\n"
    "  # Regions by PR (ADR 0041 D6, option B). Standing, $0 idle. Rollback:\n"
    "  # `enabled = false` (terraform/modules/ops_agent_role/README.md).\n"
)
OLD_TEST_NAME = "def test_dev_standing_keeps_the_module_disabled_with_no_profile"
NEW_TESTS = """def test_dev_standing_enables_the_module_with_one_profile_and_no_wildcard():
    call = block(hcl_text(STANDING), r'module\\s+"ops_agent_role"')
    assert attr(call, "enabled") == "true"
    profile = one_string(attr(call, "inference_profile_id"))
    assert profile.startswith("us.") and "*" not in profile
    assert not re.search(r"[0-9]{12}", profile)
    regions = strings(attr(call, "routed_regions"))
    assert regions and "us-east-1" in regions and "*" not in regions
    assert not re.search(r"[0-9]{12}", call)


def test_an_enabled_role_needs_the_employment_check_and_the_anthropic_profile():
    call = block(hcl_text(STANDING), r'module\\s+"ops_agent_role"')
    if attr(call, "enabled") != "true":
        return
    lines = (ROOT / "docs" / "lab" / "README.md").read_text(encoding="utf-8").splitlines()
    employment = [line for line in lines if "Employment-agreement check" in line]
    assert employment and all("pending" not in line for line in employment)
    assert one_string(attr(call, "inference_profile_id")).startswith("us.anthropic.")
"""
OWNER_STEPS = [
    "export AWS_PROFILE=<aws-cli-profile>",
    "make standing-init",
    "make standing-plan",
    "# Read the plan. Expect exactly 2 additions: aws_iam_role.ops_agent[0] and",
    "# aws_iam_role_policy.ops_agent[0]. Expect 0 changes and 0 destroys. The trust principal",
    "# must be user/cerberus-admin for 3600 seconds. Stop if anything else changes.",
    "# Merge the PR on the owner's word only.",
    "make standing-apply   # type yes when Terraform asks",
    "# Then run README step 5 (terraform/modules/ops_agent_role/README.md): the allowed call and",
    "# the denied call. Clear the screen and unset the three variables afterwards.",
]


def module_span(text: str) -> tuple[int, int]:
    """The start and end index of the `ops_agent_role` module body, through its closing brace."""
    if text.count(MODULE_HEAD) != 1:
        refuse("main.tf must hold one ops_agent_role module")
    start = text.index(MODULE_HEAD)
    end = text.find("\n}\n", start)
    if end == -1:
        refuse("the ops_agent_role module has no closing brace")
    return start, end + 3


def edit_main(text: str, profile: str, regions: tuple) -> str:
    """The main.tf text with the module enabled. Refuses unless it is in the disabled shape."""
    start, end = module_span(text)
    body = text[start:end]
    if body.count("  enabled = false\n") != 1 or body.count("  # 14.3b-2") != 1:
        refuse("the ops_agent_role module is not in the disabled shape on this base")
    if not re.search(r'^  inference_profile_id\s*=\s*""$', body, re.M):
        refuse("inference_profile_id is not empty on this base")
    if not re.search(r"^  routed_regions\s*=\s*\[\]$", body, re.M):
        refuse("routed_regions is not empty on this base")
    comment_at = body.index(OLD_COMMENT_START)
    enabled_at = body.index("  enabled = false\n")
    new_body = body[:comment_at] + NEW_COMMENT + body[enabled_at:]
    new_body = new_body.replace("  enabled = false\n", "  enabled = true\n", 1)
    new_body = re.sub(
        r'^(  inference_profile_id\s*=\s*)""$',
        lambda m: m.group(1) + f'"{profile}"',
        new_body,
        count=1,
        flags=re.M,
    )
    listed = ", ".join(f'"{r}"' for r in regions)
    new_body = re.sub(
        r"^(  routed_regions\s*=\s*)\[\]$",
        lambda m: m.group(1) + f"[{listed}]",
        new_body,
        count=1,
        flags=re.M,
    )
    return text[:start] + new_body + text[end:]


def edit_test(text: str) -> str:
    """The test file with the disabled-state test replaced. The anchor must appear once."""
    if text.count(OLD_TEST_NAME) != 1:
        refuse("the test file must hold the disabled-state test exactly once")
    start = text.index(OLD_TEST_NAME)
    boundary = text.find("\n\n\ndef ", start)
    if boundary == -1:
        refuse("the disabled-state test has no following function")
    new_text = text[:start] + NEW_TESTS + text[boundary + 1 :]
    compile(new_text, str(TEST_PY), "exec")  # the edited file must still be Python
    return new_text


def plan(profile: str, regions_text: str, main_text: str, test_text: str):
    check_profile(profile)
    if not profile.startswith(ANTHROPIC_PREFIX):
        refuse(f"the role profile id must start with {ANTHROPIC_PREFIX} (build plan section 3)")
    regions = check_regions(regions_text)
    if has_account_number(profile):
        refuse("the profile id holds an account number")
    try:
        new_main = edit_main(main_text, profile, regions)
        new_test = edit_test(test_text)
    except SyntaxError:
        refuse("the edited test file does not parse")
    return new_main, new_test, regions


def diff(old: str, new: str, name: str) -> str:
    return "".join(
        difflib.unified_diff(
            old.splitlines(keepends=True),
            new.splitlines(keepends=True),
            fromfile=f"a/{name}",
            tofile=f"b/{name}",
        )
    )


def write_pair(pairs):
    """Write each file through a temp file. Nothing is replaced until every file is ready."""
    temps = []
    for path, text in pairs:
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        temps.append((tmp, path))
    for tmp, path in temps:
        tmp.replace(path)


def main(argv=None, main_tf: Path = MAIN_TF, test_py: Path = TEST_PY) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--profile-id", required=True)
    parser.add_argument("--regions", required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="print the diff only (default)")
    mode.add_argument("--write", action="store_true", help="edit the two files on this tree")
    args = parser.parse_args(argv)
    try:
        new_main, new_test, regions = plan(
            args.profile_id,
            args.regions,
            main_tf.read_text(encoding="utf-8"),
            test_py.read_text(encoding="utf-8"),
        )
        if args.write:
            write_pair([(main_tf, new_main), (test_py, new_test)])
    except Refused as exc:
        print(f"role_pr: refused: {exc}", file=sys.stderr)
        return EXIT_REFUSED
    if not args.write:
        main_name = "terraform/envs/dev-standing/main.tf"
        test_name = "console/tests/test_ops_agent_role.py"
        print(diff(main_tf.read_text(encoding="utf-8"), new_main, main_name), end="")
        print(diff(test_py.read_text(encoding="utf-8"), new_test, test_name), end="")
        print(f"routed Regions: {','.join(regions)}")
        print("--check: no file changed. Add --write to edit the two files.")
        return 0
    print("wrote main.tf and test_ops_agent_role.py. Nothing was applied and nothing was merged.")
    print("Owner commands, in this order (agents never run them):")
    for step in OWNER_STEPS:
        print(f"  {step}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
