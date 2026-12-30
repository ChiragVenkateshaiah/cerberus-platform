"""Tests for tools/ops/role_pr.py. Edits run on copies in tmp_path, never on the repo."""

import ast
import re
import shutil
import subprocess
import sys

import pytest
import role_pr
from ops_common import ROOT

ACCOUNT = "9" * 12  # a 12-digit placeholder, built in code so no account number is written

REAL_MAIN = ROOT / "terraform" / "envs" / "dev-standing" / "main.tf"
REAL_TEST = ROOT / "console" / "tests" / "test_ops_agent_role.py"
# The role_pr tests run on fixed copies of the module in its DISABLED shape (the base the script is
# written for), so they do not depend on the state of the real tree: once the owner enables the
# module, the real main.tf is no longer in that shape (the first PR that enabled it broke these).
FIXTURES = ROOT / "tools" / "ops" / "fixtures"
MAIN_FIXTURE = FIXTURES / "main_disabled.tf.txt"
TEST_FIXTURE = FIXTURES / "test_ops_agent_role_disabled.py.txt"
PROFILE = "us.anthropic.example-haiku-v1:0"
REGIONS = ("us-east-1", "us-east-2")


def module_of(text):
    start, end = role_pr.module_span(text)
    return text[start:end]


def test_the_edit_enables_the_module_and_changes_nothing_else():
    original = MAIN_FIXTURE.read_text(encoding="utf-8")
    new_main, _, regions = role_pr.plan(
        PROFILE, "us-east-1,us-east-2", original, TEST_FIXTURE.read_text(encoding="utf-8")
    )
    body = module_of(new_main)
    assert regions == REGIONS
    assert "  enabled = true\n" in body and "  enabled = false" not in body
    assert f'  inference_profile_id = "{PROFILE}"\n' in body
    assert '  routed_regions       = ["us-east-1", "us-east-2"]\n' in body
    assert "stays" not in body and "Off until" not in body
    before_start, _ = role_pr.module_span(original)
    after_start, _ = role_pr.module_span(new_main)
    assert original[:before_start] == new_main[:after_start]  # the text before the module is kept
    assert (
        original[role_pr.module_span(original)[1] :] == new_main[role_pr.module_span(new_main)[1] :]
    )


def test_the_comment_above_the_module_is_replaced_not_kept():
    new_main = role_pr.edit_main(MAIN_FIXTURE.read_text(encoding="utf-8"), PROFILE, REGIONS)
    assert "Off until the owner sets" not in new_main
    assert role_pr.NEW_COMMENT in new_main
    assert re.search(r"[0-9]{12}", module_of(new_main)) is None


def test_the_new_test_text_compiles_and_replaces_the_disabled_test():
    new_test = role_pr.edit_test(TEST_FIXTURE.read_text(encoding="utf-8"))
    ast.parse(new_test)
    assert role_pr.OLD_TEST_NAME not in new_test
    assert "def test_dev_standing_enables_the_module_with_one_profile_and_no_wildcard" in new_test
    assert "def test_an_enabled_role_needs_the_employment_check" in new_test
    assert "def test_ci_may_manage_exactly_this_role_and_no_wildcard_role_name" in new_test


@pytest.mark.parametrize(
    "profile",
    [
        f"arn:aws:bedrock:us-east-1:{ACCOUNT}:inference-profile/us.x",
        "global.anthropic.example-haiku-v1:0",
        f"us.anthropic.example-haiku-{ACCOUNT}",
        "us.anthropic.example-1234.5678.9012",
        "",
        "eu.anthropic.example-haiku-v1:0",
        "us.example-profile-v1",
    ],
)
def test_an_invalid_profile_is_refused(profile):
    with pytest.raises(role_pr.Refused):
        role_pr.plan(profile, "us-east-1", MAIN_FIXTURE.read_text(encoding="utf-8"), "")


@pytest.mark.parametrize(
    "regions",
    ["us-east-2", "*", "", "us-east-1,us-east-1", "us-east-1,us-west-1", "us-east-1, us-east-2"],
)
def test_invalid_regions_are_refused(regions):
    with pytest.raises(role_pr.Refused):
        role_pr.plan(PROFILE, regions, MAIN_FIXTURE.read_text(encoding="utf-8"), "")


def test_a_module_that_is_already_enabled_is_refused():
    enabled = MAIN_FIXTURE.read_text(encoding="utf-8").replace(
        "  enabled = false\n", "  enabled = true\n", 1
    )
    with pytest.raises(role_pr.Refused, match="disabled shape"):
        role_pr.edit_main(enabled, PROFILE, REGIONS)


def test_a_missing_module_is_refused():
    with pytest.raises(role_pr.Refused, match="one ops_agent_role module"):
        role_pr.edit_main('module "other" {\n}\n', PROFILE, REGIONS)


def test_a_test_file_without_the_anchor_is_refused():
    with pytest.raises(role_pr.Refused, match="exactly once"):
        role_pr.edit_test("def test_other():\n    assert True\n")


def test_the_main_entry_point_writes_both_copies_and_never_runs_terraform(tmp_path, capsys):
    main_copy = tmp_path / "main.tf"
    test_copy = tmp_path / "test_ops_agent_role.py"
    shutil.copy(MAIN_FIXTURE, main_copy)
    shutil.copy(TEST_FIXTURE, test_copy)
    rc = role_pr.main(
        ["--profile-id", PROFILE, "--regions", "us-east-1,us-east-2", "--write"],
        main_tf=main_copy,
        test_py=test_copy,
    )
    out = capsys.readouterr().out
    assert rc == 0
    assert "  enabled = true" in main_copy.read_text(encoding="utf-8")
    assert "make standing-plan" in out and "make standing-apply" in out
    assert "Expect exactly 2 additions" in out
    assert sorted(p.name for p in tmp_path.iterdir()) == [
        "main.tf",
        "test_ops_agent_role.py",
    ]


def test_check_mode_changes_no_file(tmp_path, capsys):
    main_copy = tmp_path / "main.tf"
    test_copy = tmp_path / "test_ops_agent_role.py"
    shutil.copy(MAIN_FIXTURE, main_copy)
    shutil.copy(TEST_FIXTURE, test_copy)
    before = (main_copy.read_bytes(), test_copy.read_bytes())
    rc = role_pr.main(
        ["--profile-id", PROFILE, "--regions", "us-east-1", "--check"],
        main_tf=main_copy,
        test_py=test_copy,
    )
    assert rc == 0
    assert "+  enabled = true" in capsys.readouterr().out
    assert (main_copy.read_bytes(), test_copy.read_bytes()) == before


def test_the_edited_test_file_passes_on_the_edited_terraform_text(tmp_path):
    """The new tests pass on a copy of the tree with the edit applied (no AWS, no terraform)."""
    root = tmp_path / "root"
    (root / "console" / "tests").mkdir(parents=True)
    shutil.copytree(
        ROOT / "terraform",
        root / "terraform",
        ignore=shutil.ignore_patterns(
            ".terraform", "*.tfstate", "*.tfstate.*", "*.tfplan", "*.zip"
        ),
    )
    (root / "docs" / "lab").mkdir(parents=True)
    shutil.copy(ROOT / "docs" / "lab" / "README.md", root / "docs" / "lab" / "README.md")
    for name in ("test_edge_config.py", "test_ops_agent_role.py"):
        shutil.copy(ROOT / "console" / "tests" / name, root / "console" / "tests" / name)
    # Start from the disabled shape, whatever the real tree holds now.
    shutil.copy(MAIN_FIXTURE, root / "terraform" / "envs" / "dev-standing" / "main.tf")
    shutil.copy(TEST_FIXTURE, root / "console" / "tests" / "test_ops_agent_role.py")
    rc = role_pr.main(
        ["--profile-id", PROFILE, "--regions", "us-east-1,us-east-2", "--write"],
        main_tf=root / "terraform" / "envs" / "dev-standing" / "main.tf",
        test_py=root / "console" / "tests" / "test_ops_agent_role.py",
    )
    assert rc == 0
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "pytest",
            "-q",
            "-p",
            "no:cacheprovider",
            "console/tests/test_ops_agent_role.py",
        ],
        cwd=root,
        capture_output=True,
        text=True,
        timeout=300,
        env={"PYTHONDONTWRITEBYTECODE": "1", "PATH": "/usr/bin:/bin"},
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "passed" in result.stdout and "failed" not in result.stdout


def test_terraform_fmt_accepts_the_edited_main_tf(tmp_path):
    terraform = shutil.which("terraform")
    if terraform is None:
        pytest.skip("terraform is not installed here; the fmt check is not run (not a pass)")
    edited = role_pr.edit_main(MAIN_FIXTURE.read_text(encoding="utf-8"), PROFILE, REGIONS)
    (tmp_path / "main.tf").write_text(edited, encoding="utf-8")
    result = subprocess.run(
        [terraform, "fmt", "-check", "-no-color", str(tmp_path)],
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_the_real_tree_is_refused_once_the_module_is_enabled():
    """When the real main.tf already enables the module, role_pr refuses (it only enables)."""
    real = REAL_MAIN.read_text(encoding="utf-8")
    start, end = role_pr.module_span(real)
    if "  enabled = true\n" not in real[start:end]:
        pytest.skip("the real module is still disabled: nothing to refuse")
    with pytest.raises(role_pr.Refused, match="disabled shape"):
        role_pr.plan(PROFILE, "us-east-1", real, REAL_TEST.read_text(encoding="utf-8"))
