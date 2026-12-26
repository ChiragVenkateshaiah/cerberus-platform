"""Tests of tools/ops/wip_scan.py on throwaway git repositories (no network, no real repository)."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

SCAN = Path(__file__).with_name("wip_scan.py")


def _git(repo: Path, *args: str) -> None:
    env = {
        **os.environ,
        "GIT_AUTHOR_NAME": "t",
        "GIT_AUTHOR_EMAIL": "t@example.invalid",
        "GIT_COMMITTER_NAME": "t",
        "GIT_COMMITTER_EMAIL": "t@example.invalid",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_SYSTEM": os.devnull,
    }
    subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True, env=env)


@pytest.fixture
def repo(tmp_path):
    _git(tmp_path, "init", "-q", "-b", "main")
    (tmp_path / "README.md").write_text("base\n", encoding="utf-8")
    _git(tmp_path, "add", "-A")
    _git(tmp_path, "commit", "-q", "-m", "base")
    _git(tmp_path, "checkout", "-q", "-b", "lane")
    return tmp_path


def _commit(repo: Path, files: dict[str, str | bytes]) -> None:
    for name, body in files.items():
        path = repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(body, bytes):
            path.write_bytes(body)
        else:
            path.write_text(body, encoding="utf-8")
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", "wip")


def _scan(repo: Path) -> tuple[int, str]:
    done = subprocess.run(
        [sys.executable, str(SCAN), "lane", "--base", "main"],
        cwd=repo,
        capture_output=True,
        text=True,
        check=False,
    )
    return done.returncode, done.stdout


def test_a_clean_branch_passes(repo):
    _commit(repo, {"src/a.py": "x = 1\n", "docs/n.md": "text\n"})
    code, out = _scan(repo)
    assert code == 0 and "clean" in out


@pytest.mark.parametrize(
    ("line", "kind"),
    [
        ("key = 'AKIA" + "ABCDEFGHIJKLMNOP'\n", "aws-access-key-id"),
        ("token = 'ghp_" + "a" * 30 + "'\n", "github-token"),
        ("-----BEGIN RSA " + "PRIVATE KEY-----\n", "private-key-block"),
        ("arn = 'arn:aws:iam::" + "111122223333:role/x'\n", "arn-with-account"),
        ("account = '" + "444455556666'\n", "twelve-digit-number"),
    ],
)
def test_secret_shapes_are_found_and_masked(repo, line, kind):
    _commit(repo, {"src/config.py": line})
    code, out = _scan(repo)
    assert code == 1 and kind in out
    assert "src/config.py:1" in out
    assert "..." in out or kind == "private-key-block"  # a match is masked


def test_fake_twelve_digit_numbers_are_allowed_in_tests_and_by_value(repo):
    _commit(
        repo, {"tests/test_a.py": "x = '" + "444455556666'\n", "src/b.py": "y = '123456789012'\n"}
    )
    code, _ = _scan(repo)
    assert code == 0


@pytest.mark.parametrize(
    "name", ["demo/out/video.mp4", "v/voice.onnx", "id_rsa", ".env", "a/state.tfstate"]
)
def test_an_arn_with_the_documentation_fake_account_is_allowed_but_another_is_not(repo):
    _commit(repo, {"tests/fake.py": "a = 'arn:aws:iam::" + "123456789012:role/r'\n"})
    assert _scan(repo)[0] == 0
    _commit(repo, {"tests/real.py": "a = 'arn:aws:iam::" + "555566667777:role/r'\n"})
    code, out = _scan(repo)
    assert code == 1 and "arn-with-account" in out and "tests/real.py" in out


def test_files_that_are_not_source_are_blocked(repo, name):
    _commit(repo, {name: "data\n"})
    code, out = _scan(repo)
    assert code == 1 and "blocked-file-type" in out


def test_a_large_file_is_blocked(repo):
    _commit(repo, {"src/big.txt": b"x" * (2 * 1024 * 1024 + 1)})
    code, out = _scan(repo)
    assert code == 1 and "large-file" in out


def test_a_deleted_file_is_not_scanned(repo):
    _commit(repo, {"src/old.py": "x = 1\n"})
    _git(repo, "checkout", "-q", "main")
    _commit(repo, {"src/old.py": "x = 1\n"})
    _git(repo, "checkout", "-q", "lane")
    _git(repo, "rm", "-q", "src/old.py")
    _git(repo, "commit", "-q", "-m", "rm")
    assert _scan(repo)[0] == 0


def test_an_unknown_branch_is_an_error(repo):
    done = subprocess.run(
        [sys.executable, str(SCAN), "nope", "--base", "main"],
        cwd=repo,
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 1 or done.returncode == 2
    assert "clean" not in done.stdout
