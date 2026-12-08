"""18.8 PR C: the shell parts of the prompt freeze. No AWS, no network.

- orchestration/check_freeze_tag.sh against a throwaway git repo in a tmp folder;
- the guards of `make triage-dev-run` and `make triage-dev-report`. A real make run is used
  (`make -n` prints a recipe and never runs a guard). Every bad case below must stop at a
  guard, before the line that starts Python, so nothing reaches AWS.
agents/ bans subprocess (ADR 0024 rule 5), so these tests live here.
"""

import os
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
SCRIPT = REPO / "orchestration" / "check_freeze_tag.sh"
GIT = ["git", "-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "commit.gpgsign=false"]


def git(cwd, *args):
    subprocess.run([*GIT, *args], cwd=cwd, check=True, capture_output=True)


def run_script(cwd):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    return subprocess.run(
        ["bash", str(SCRIPT)], cwd=cwd, capture_output=True, text=True, env=env, check=False
    )


def tmp_repo(tmp_path, text):
    repo = tmp_path / "repo"
    (repo / "agents/triage").mkdir(parents=True)
    git(repo, "init", "-q")
    (repo / "agents/triage/FROZEN.json").write_text(text, encoding="utf-8")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "x")
    return repo


def test_the_tag_script_skips_without_a_tag_and_compares_with_one(tmp_path):
    repo = tmp_repo(tmp_path, '{"a": 1}\n')
    out = run_script(repo)
    assert out.returncode == 0 and "skip" in out.stdout
    git(repo, "tag", "e1-prompt-freeze")
    assert run_script(repo).returncode == 0
    (repo / "agents/triage/FROZEN.json").write_text('{"a": 2}\n', encoding="utf-8")
    git(repo, "commit", "-q", "-am", "y")
    out = run_script(repo)
    assert out.returncode == 1 and "differs" in out.stdout


def test_the_tag_script_fails_when_the_tag_lacks_the_file(tmp_path):
    repo = tmp_repo(tmp_path, '{"a": 1}\n')
    (repo / "other.txt").write_text("x", encoding="utf-8")
    git(repo, "rm", "-q", "agents/triage/FROZEN.json")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "z")
    git(repo, "tag", "e1-prompt-freeze")
    assert run_script(repo).returncode == 1


OK_ENV = {
    "RUN_ID": "e1-dev-001",
    "LIMIT": "2",
    "MAX_USD": "0.25",
    "TRIAGE_PROFILE_ID": "us.vendor.model-v1:0",
    "TRIAGE_REGION": "ca-central-1",
    "KELVORA_ATHENA_RESULTS_BUCKET": "placeholder-bucket",
}
BASE_ENV = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "/nonexistent")}


def make(target, env):
    return subprocess.run(
        ["make", target], cwd=REPO, env=env, capture_output=True, text=True, check=False
    )


def dev_run(**over):
    env = {**BASE_ENV, **{k: v for k, v in {**OK_ENV, **over}.items() if v is not None}}
    return make("triage-dev-run", env)


@pytest.mark.parametrize(
    "bad",
    [
        {"RUN_ID": "e1-sealed-001"},
        {"RUN_ID": "e1-dev-"},
        {"RUN_ID": "e1-dev-a b"},
        {"RUN_ID": None},
        {"ROW": "tertiary"},
        {"ROW": "primary;x"},
        {"MAX_USD": "0.60"},
        {"MAX_USD": "1.25"},
        {"MAX_USD": "0.5x"},
        {"MAX_USD": "0.1.2"},
        {"MAX_USD": "5"},
        {"MAX_USD": None},
        {"LIMIT": "9"},
        {"LIMIT": "0"},
        {"LIMIT": "12"},
        {"LIMIT": None},
        {"TRIAGE_PROFILE_ID": None},
        {"TRIAGE_REGION": None},
        {"KELVORA_ATHENA_RESULTS_BUCKET": None},
    ],
    ids=lambda d: "-".join(f"{k}={v}" for k, v in d.items()),
)
def test_triage_dev_run_guards_refuse_bad_input(bad):
    out = dev_run(**bad)
    assert out.returncode != 0
    assert "triage-dev-run:" in out.stdout


@pytest.mark.parametrize(
    "bad",
    [
        {"RUN_ID": "e1-sealed-001", "TRUTH": "/dev/null"},
        {"RUN_ID": "e1-dev-001", "TRUTH": "/nonexistent/truth.json"},
        {"TRUTH": "/dev/null"},
    ],
)
def test_triage_dev_report_guards_refuse_bad_input(bad):
    out = make("triage-dev-report", {**BASE_ENV, **bad})
    assert out.returncode != 0 and "triage-dev-report:" in out.stdout
