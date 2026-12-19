"""The helpers of make verify (orchestration/verify_lib.sh): the lock, the step lines, the skips.

No AWS, no network. The lock tests use a lock file in a tmp folder (VERIFY_LOCK_FILE), so the
real .git/cerberus-verify.lock is never taken. Bash and flock are needed (CI has both).
"""

import os
import re
import subprocess
import time
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
LIB = REPO / "orchestration" / "verify_lib.sh"
GIT = ["git", "-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "commit.gpgsign=false"]

pytestmark = pytest.mark.skipif(
    subprocess.run(["which", "flock"], capture_output=True).returncode != 0,
    reason="flock is not installed",
)


def clean_env(extra=None):
    """The environment of a lib test: the caller's verify variables are removed."""
    base = {k: v for k, v in os.environ.items() if not k.startswith("VERIFY_")}
    base.pop("CERBERUS_VERIFY_HELD", None)
    base.pop("PYTEST_ADDOPTS", None)
    base.update(extra or {})
    return base


def run_bash(script, env=None, cwd=None):
    """Run bash with the lib sourced."""
    return subprocess.run(
        ["bash", "-c", f'. "{LIB}"\n{script}'],
        capture_output=True,
        text=True,
        env=clean_env(env),
        cwd=cwd or REPO,
        check=False,
    )


def holder(lock, ready, seconds):
    """A process that takes the lock, signals `ready`, and holds the lock for `seconds`."""
    script = f'. "{LIB}"; verify_lock && touch "{ready}" && sleep {seconds}'
    return subprocess.Popen(
        ["bash", "-c", script],
        cwd=REPO,
        env=clean_env({"VERIFY_LOCK_FILE": str(lock)}),
    )


def wait_for(path):
    for _ in range(200):
        if path.exists():
            return
        time.sleep(0.05)
    raise AssertionError(f"{path} was not created")


def test_step_lines_keep_the_prefix_and_add_the_time(tmp_path):
    res = run_bash(
        "verify_init\n"
        "check 'fake good' true\n"
        "check 'fake bad' false\n"
        "verify_finish\n"
        'exit "$fail"',
    )
    lines = res.stdout.splitlines()
    assert re.search(r"^ok    fake good \(\d+s\)$", res.stdout, re.M), res.stdout
    assert re.search(r"^FAIL  fake bad \(\d+s\)$", res.stdout, re.M), res.stdout
    assert res.returncode == 1
    assert lines[-1] == "verify: FAILED"
    summary = lines.index("slowest steps:")
    assert lines[summary + 1].startswith("  ")
    assert lines[summary + 3].startswith("total: ")


def test_pass_prints_the_exact_final_line():
    res = run_bash("verify_init\ncheck 'fake good' true\nverify_finish\nexit \"$fail\"")
    assert res.returncode == 0
    assert res.stdout.splitlines()[-1] == "verify: all checks passed"
    assert "verify: all checks passed" in res.stdout


def test_slowest_steps_are_the_five_longest():
    script = (
        "verify_init\n"
        "TIMES=($'9\\tslow nine' $'1\\tfast one' $'7\\tslow seven' $'3\\tthree' "
        "$'5\\tfive' $'8\\teight' $'2\\ttwo')\n"
        "verify_finish\n"
    )
    res = run_bash(script)
    block = res.stdout.split("slowest steps:\n")[1].split("total:")[0]
    names = [line.strip().split("  ", 1)[1] for line in block.strip().splitlines()]
    assert names == ["slow nine", "eight", "slow seven", "five", "three"]


def test_skip_fails_the_run_without_allow():
    res = run_bash("verify_init\nskip_ci 'fake tool' 'tool missing'\nverify_finish\nexit \"$fail\"")
    assert res.returncode == 1
    assert "SKIPPED  fake tool (tool missing)" in res.stdout
    assert "skipped:\n  fake tool (tool missing)" in res.stdout
    assert res.stdout.splitlines()[-1] == "verify: FAILED"


def test_skip_passes_with_allow_and_plain_skip_never_fails():
    allowed = run_bash(
        "verify_init\nskip_ci 'fake tool' 'tool missing'\nverify_finish\nexit \"$fail\"",
        env={"VERIFY_ALLOW_SKIP": "1"},
    )
    assert allowed.returncode == 0
    assert "SKIPPED  fake tool" in allowed.stdout
    plain = run_bash("verify_init\nskip 'not here' 'not on this branch'\nexit \"$fail\"")
    assert plain.returncode == 0
    assert "skip  not here (not on this branch)" in plain.stdout


def test_pytest_skip_in_a_strict_step_fails_without_allow():
    script = (
        "verify_init\n"
        "check_strict 'fake app' bash -c 'echo \"SKIPPED [1] tests/x.py:3: no fastapi\"'\n"
        'exit "$fail"'
    )
    res = run_bash(script)
    assert res.returncode == 1
    assert "SKIPPED  fake app (pytest skipped tests, see skipped:)" in res.stdout
    allowed = run_bash(script, env={"VERIFY_ALLOW_SKIP": "1"})
    assert allowed.returncode == 0


def test_pytest_skip_in_a_plain_step_is_listed_not_failed():
    script = (
        "verify_init\n"
        "check 'fake plain' bash -c 'echo \"SKIPPED [1] tests/x.py:3: no fastapi\"'\n"
        "verify_finish\n"
        'exit "$fail"'
    )
    res = run_bash(script)
    assert res.returncode == 0
    assert "ok    fake plain (" in res.stdout
    assert "skipped:\n  fake plain: SKIPPED [1] tests/x.py:3: no fastapi" in res.stdout


def test_lock_waits_then_times_out_with_a_fixed_message(tmp_path):
    lock = tmp_path / "fake.lock"
    ready = tmp_path / "ready"
    holder_proc = holder(lock, ready, 4)
    try:
        wait_for(ready)
        res = run_bash(
            'verify_lock; echo "rc=$?"',
            env={"VERIFY_LOCK_FILE": str(lock), "VERIFY_LOCK_WAIT": "0"},
        )
        assert (
            res.stdout.count(
                "verify: waiting for another verify run (lock: .git/cerberus-verify.lock)"
            )
            == 1
        )
        assert "gave up after 0s waiting for another verify run" in res.stdout
        assert "rc=1" in res.stdout
    finally:
        holder_proc.wait(timeout=30)


def test_second_run_waits_for_the_first_and_then_passes(tmp_path):
    lock = tmp_path / "fake.lock"
    ready = tmp_path / "ready"
    holder_proc = holder(lock, ready, 2)
    try:
        wait_for(ready)
        res = run_bash(
            'verify_lock; echo "rc=$?"',
            env={"VERIFY_LOCK_FILE": str(lock), "VERIFY_LOCK_WAIT": "30"},
        )
        assert res.stdout.count("verify: waiting for another verify run (lock:") == 1
        assert "rc=0" in res.stdout
    finally:
        holder_proc.wait(timeout=30)


def test_no_lock_bypasses_a_held_lock(tmp_path):
    lock = tmp_path / "fake.lock"
    ready = tmp_path / "ready"
    holder_proc = holder(lock, ready, 3)
    try:
        wait_for(ready)
        res = run_bash(
            'verify_lock; echo "rc=$?"',
            env={"VERIFY_LOCK_FILE": str(lock), "VERIFY_LOCK_WAIT": "0", "VERIFY_NO_LOCK": "1"},
        )
        assert "rc=0" in res.stdout
        assert "waiting" not in res.stdout
    finally:
        holder_proc.wait(timeout=30)


def test_nested_verify_does_not_wait_for_its_parent(tmp_path):
    lock = tmp_path / "fake.lock"
    ready = tmp_path / "ready"
    holder_proc = holder(lock, ready, 3)
    try:
        wait_for(ready)
        res = run_bash(
            'verify_lock; echo "rc=$?"',
            env={
                "VERIFY_LOCK_FILE": str(lock),
                "VERIFY_LOCK_WAIT": "0",
                "CERBERUS_VERIFY_HELD": "1",
            },
        )
        assert "rc=0" in res.stdout
        assert "waiting" not in res.stdout
    finally:
        holder_proc.wait(timeout=30)


def test_lock_file_is_in_the_shared_git_directory_of_a_worktree(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    subprocess.run(["git", "init", "-q", str(repo)], check=True)
    subprocess.run([*GIT, "-C", str(repo), "commit", "-q", "--allow-empty", "-m", "x"], check=True)
    wt = tmp_path / "wt"
    subprocess.run(["git", "-C", str(repo), "worktree", "add", "-q", str(wt)], check=True)
    # Only the path is read here: the real lock is never taken by a test.
    res = run_bash("verify_lock_path", cwd=wt)
    assert res.stdout.strip() == str((repo / ".git" / "cerberus-verify.lock").resolve())
