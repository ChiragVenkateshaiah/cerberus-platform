"""Tests of tools/ops/check_test_wiring.py, with mutation proofs on a temp copy."""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_test_wiring as ctw  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "tools" / "ops" / "check_test_wiring.py"


def write(path: Path, text: str = "") -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def tree(tmp_path: Path, makefile: str, tests: list[str]) -> Path:
    write(tmp_path / "Makefile", makefile)
    for t in tests:
        write(tmp_path / t, "def test_x():\n    pass\n")
    return tmp_path


def test_real_repo_passes() -> None:
    assert ctw.check(ROOT) == []


def test_cli_passes_on_repo() -> None:
    r = subprocess.run(
        [sys.executable, str(SCRIPT)], capture_output=True, text=True, stdin=subprocess.DEVNULL
    )
    assert r.returncode == 0, r.stdout
    assert "ok" in r.stdout


def test_cli_wrong_root_is_an_error(tmp_path: Path) -> None:
    r = subprocess.run(
        [sys.executable, str(SCRIPT), "--root", str(tmp_path)],
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
    )
    assert r.returncode == 2


def test_directory_target_covers_files(tmp_path: Path) -> None:
    root = tree(tmp_path, "t:\n\tpython -m pytest -q a/tests\n", ["a/tests/test_one.py"])
    assert ctw.check(root, {}) == []


def test_unwired_file_fails(tmp_path: Path) -> None:
    root = tree(
        tmp_path, "t:\n\tpython -m pytest -q a/tests\n", ["a/tests/test_one.py", "b/test_two.py"]
    )
    assert ctw.check(root, {}) == ["not run by any step: b/test_two.py"]


def test_ignore_removes_a_file(tmp_path: Path) -> None:
    mk = "t:\n\tpython -m pytest -q a/tests --ignore=a/tests/test_one.py\n"
    root = tree(tmp_path, mk, ["a/tests/test_one.py", "a/tests/test_two.py"])
    assert ctw.check(root, {}) == ["not run by any step: a/tests/test_one.py"]


def test_cd_prefix_and_relative_ignore(tmp_path: Path) -> None:
    mk = "t:\n\tcd a && python -m pytest -q tests --ignore=tests/test_one.py\n"
    root = tree(tmp_path, mk, ["a/tests/test_one.py", "a/tests/test_two.py"])
    assert ctw.check(root, {}) == ["not run by any step: a/tests/test_one.py"]


def test_continuation_lines_are_joined(tmp_path: Path) -> None:
    mk = "t:\n\tpython -m pytest -q \\\n\t  a/test_one.py \\\n\t  a/test_two.py\n"
    root = tree(tmp_path, mk, ["a/test_one.py", "a/test_two.py"])
    assert ctw.check(root, {}) == []


def test_commented_command_does_not_count(tmp_path: Path) -> None:
    root = tree(tmp_path, "# python -m pytest -q a\n", ["a/test_one.py"])
    assert ctw.check(root, {}) == ["not run by any step: a/test_one.py"]


def test_direct_script_run_counts(tmp_path: Path) -> None:
    root = tree(tmp_path, "t:\n\tpython3 demo/test_x.py\n", ["demo/test_x.py"])
    assert ctw.check(root, {}) == []


def test_pytest_variable_counts(tmp_path: Path) -> None:
    root = tree(tmp_path, "", ["a/test_x.py"])
    write(root / "a" / "run.sh", "$PYTEST -q a/test_x.py\n")
    assert ctw.check(root, {}) == []


def test_workflow_command_counts(tmp_path: Path) -> None:
    root = tree(tmp_path, "", ["a/test_x.py"])
    write(root / ".github" / "workflows" / "ci.yml", "      - name: p\n        run: pytest a\n")
    assert ctw.check(root, {}) == []


def test_suffix_test_files_are_found(tmp_path: Path) -> None:
    root = tree(tmp_path, "", ["a/thing_test.py"])
    assert ctw.check(root, {}) == ["not run by any step: a/thing_test.py"]


def test_allowlist_needs_a_reason_and_a_file(tmp_path: Path) -> None:
    root = tree(tmp_path, "", ["a/test_x.py"])
    assert ctw.check(root, {"a/test_x.py": "needs a GPU"}) == []
    assert any("without a reason" in p for p in ctw.check(root, {"a/test_x.py": " "}))
    assert any("stale" in p for p in ctw.check(root, {"a/test_gone.py": "gone"}))


def test_allowlist_entry_for_a_wired_file_is_stale(tmp_path: Path) -> None:
    root = tree(tmp_path, "t:\n\tpytest a\n", ["a/test_x.py"])
    assert any("stale" in p for p in ctw.check(root, {"a/test_x.py": "old"}))


def test_skipped_dirs_are_not_scanned(tmp_path: Path) -> None:
    root = tree(tmp_path, "", ["real/test_x.py", "node_modules/p/test_y.py", ".venv-app/test_z.py"])
    assert ctw.find_tests(root) == ["real/test_x.py"]


def test_hostile_file_names_do_not_crash(tmp_path: Path) -> None:
    root = tree(
        tmp_path, "t:\n\tpytest a\n", ["a/test_$(x).py", "a/test_'q'.py", "a/test_sp ace.py"]
    )
    assert ctw.check(root, {}) == []


# Mutation proofs: copy the real command sources and one empty file per real test file, then
# remove one file name from a list. The checker must fail.


def mirror(tmp_path: Path) -> Path:
    for rel in ("Makefile", "orchestration/verify.sh", ".github/workflows/code-ci.yml"):
        dest = tmp_path / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(ROOT / rel, dest)
    for dirpath in ROOT.rglob("*.sh"):
        parts = dirpath.relative_to(ROOT).parts
        if (
            parts[0] in {".git", "node_modules"}
            or parts[0].startswith(".venv")
            or ".claude" in parts
        ):
            continue
        dest = tmp_path / dirpath.relative_to(ROOT)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(dirpath, dest)
    for rel in ctw.find_tests(ROOT):
        src = (ROOT / rel).read_text(encoding="utf-8", errors="replace")
        write(tmp_path / rel, src if ctw.MARKER_RE.search(src) else "")
    return tmp_path


def test_mirror_passes(tmp_path: Path) -> None:
    assert ctw.check(mirror(tmp_path)) == []


def test_mutation_remove_file_from_verify_ops_step(tmp_path: Path) -> None:
    root = mirror(tmp_path)
    v = root / "orchestration" / "verify.sh"
    text = v.read_text()
    assert "python -m pytest -q tools/ops" in text
    # name a directory that does not contain tools/ops: tools/ops tests then run nowhere
    v.write_text(text.replace("python -m pytest -q tools/ops", "python -m pytest -q tools/version"))
    # The CI job ops-tests runs tools/ops too, so name another directory there as well.
    ci = root / ".github" / "workflows" / "code-ci.yml"
    ci_text = ci.read_text()
    assert "pytest -q tools/ops orchestration demo" in ci_text
    ci.write_text(
        ci_text.replace("pytest -q tools/ops orchestration demo", "pytest -q orchestration demo")
    )
    problems = ctw.check(root)
    assert any("tools/ops/test_money_ok.py" in p for p in problems)


@pytest.mark.parametrize(
    "src", ["Makefile", "orchestration/verify.sh", ".github/workflows/code-ci.yml"]
)
def test_mutation_remove_file_from_strict_list(tmp_path: Path, src: str) -> None:
    root = mirror(tmp_path)
    f = root / src
    text = f.read_text()
    assert "tests/test_policy.py" in text
    f.write_text(text.replace(" tests/test_policy.py", "", 1))
    problems = ctw.check(root)
    assert problems, f"removing test_policy.py from {src} was not detected"


def test_mutation_new_marker_file_in_no_strict_list(tmp_path: Path) -> None:
    root = mirror(tmp_path)
    write(root / "console" / "tests" / "test_new_app.py", "import fastapi\n")
    problems = ctw.check(root)
    assert any("test_new_app.py" in p and "no strict list" in p for p in problems)


def test_mutation_plain_ignore_without_strict_entry(tmp_path: Path) -> None:
    root = mirror(tmp_path)
    v = root / "orchestration" / "verify.sh"
    v.write_text(
        v.read_text().replace("--ignore=tests/test_policy.py", "--ignore=tests/test_nope.py", 1)
    )
    problems = ctw.check(root)
    assert any("test_nope.py" in p for p in problems)
