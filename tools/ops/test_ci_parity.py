"""Tests of tools/ops/ci_parity.py: the workflow reader, the plan of each job and the run.

Offline: no test installs a package, and no test needs uv. The real-file tests read
.github/workflows/code-ci.yml and check its plans against independent regular expressions on the
raw text. The run tests use temp workflows and short shell steps. Nothing here needs PyYAML.
"""

from __future__ import annotations

import re
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ci_parity as cp  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github" / "workflows" / "code-ci.yml"

FIXTURE = """\
name: fixture

on:
  pull_request:
    paths:
      - "tools/**"

jobs:
  demo:
    runs-on: ubuntu-latest
    env:
      PYTHONPATH: "agents:console"
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1

      - uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0
        with:
          python-version: "3.10"

      - name: block step
        run: |
          echo one
          pytest tools/ops/test_x.py
        env:
          CERBERUS_REQUIRE_APP: "1"
        with:
          fetch-depth: 0

      - name: needs docker
        run: docker build .

      - name: conditional
        if: steps.changed.outputs.image == 'true'
        run: echo skipped

      - name: install and test
        run: pip install --quiet sqlglot==30.35.0 && pytest tools/ops/test_y.py

  other:
    runs-on: ubuntu-latest
    steps:
      - name: folded
        run: >-
          echo a &&
          echo b
"""

SETUP = (
    "      - uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0\n"
    "        with:\n"
    '          python-version: "3.12"\n'
)


def real_jobs() -> dict[str, dict]:
    return cp.parse_jobs(WORKFLOW.read_text(encoding="utf-8"))


def job_text(name: str) -> str:
    """The raw text of one job of the workflow, from its header to the next job header."""
    text = WORKFLOW.read_text(encoding="utf-8").split("\njobs:\n", 1)[1]
    match = re.search(rf"^  {re.escape(name)}:\n(.*?)(?=^  \S|\Z)", text, re.M | re.S)
    assert match, f"no job text for {name}"
    return match.group(1)


def jobs_from(steps: str, extra: str = "") -> dict[str, dict]:
    """A one-job workflow: `extra` holds job keys (indent 4) and `steps` holds the step list."""
    return cp.parse_jobs(f"jobs:\n  j:\n{extra}    steps:\n{SETUP}{steps}")


def run_job_steps(steps: str, root: Path, extra: str = "") -> int:
    jobs = jobs_from(steps, extra)
    return cp.execute(cp.plan_job("j", jobs), root, None)


def test_fixture_is_read_as_jobs_steps_env_and_with():
    jobs = cp.parse_jobs(FIXTURE)
    assert list(jobs) == ["demo", "other"]
    assert jobs["demo"]["env"] == {"PYTHONPATH": "agents:console"}
    block = jobs["demo"]["steps"][2]
    assert block["keys"]["run"] == "echo one\npytest tools/ops/test_x.py"
    assert block["keys"]["env"] == ""
    assert block["env"] == {"CERBERUS_REQUIRE_APP": "1"}
    assert block["with"] == {"fetch-depth": "0"}
    assert "fetch-depth" not in block["keys"]
    assert block["continued"] == []
    assert jobs["other"]["steps"][0]["keys"]["run"] == "echo a && echo b"


def test_fixture_plan_names_each_skipped_run_step_with_its_reason():
    plan = cp.plan_job("demo", cp.parse_jobs(FIXTURE))
    assert [s["kind"] for s in plan["steps"]] == ["setup", "setup", "run", "skip", "skip", "run"]
    assert "Docker" in plan["steps"][3]["reason"]
    assert plan["steps"][4]["reason"] == "conditional step (if:), cannot run here"


def test_pip_segment_of_a_chain_is_dropped_and_the_test_kept():
    run = "pip install --quiet sqlglot==30.35.0 && pytest transform/rtr/tests/test_dbt_rtr.py"
    assert cp.command_lines(run) == ["pytest transform/rtr/tests/test_dbt_rtr.py"]
    assert cp.command_lines("pip install --quiet -r requirements-dev.txt") == []
    assert cp.split_run(run)[1] == [["--quiet", "sqlglot==30.35.0"]]


def test_every_job_in_the_workflow_is_seen_by_the_reader():
    # Every `  name:` line under the top-level jobs key must be a parsed job, so no job is missed.
    text = WORKFLOW.read_text(encoding="utf-8")
    jobs_part = text.split("\njobs:\n", 1)[1]
    headers = re.findall(r"^  ([A-Za-z0-9_-]+):\s*$", jobs_part, re.M)
    assert headers, "no job headers found"
    assert sorted(headers) == sorted(real_jobs())


def test_every_job_is_run_here_or_excluded_with_a_reason():
    lines = cp.describe(real_jobs())
    assert not [line for line in lines if line.startswith("UNCLASSIFIED")]
    for name in cp.RUNNABLE_JOBS + tuple(cp.EXCLUDED_JOBS):
        assert name in real_jobs(), f"classified job is not in the workflow: {name}"
    assert not set(cp.RUNNABLE_JOBS) & set(cp.EXCLUDED_JOBS)
    assert all(reason for reason in cp.EXCLUDED_JOBS.values())


def test_mutation_an_unclassified_job_is_reported(monkeypatch):
    # Mutation proof: take ops-tests out of RUNNABLE_JOBS. The classification must then fail.
    monkeypatch.setattr(cp, "RUNNABLE_JOBS", tuple(j for j in cp.RUNNABLE_JOBS if j != "ops-tests"))
    lines = cp.describe(real_jobs())
    assert "UNCLASSIFIED ops-tests: add it to RUNNABLE_JOBS or EXCLUDED_JOBS" in lines


def test_traceability_job_runs_its_four_commands_in_order():
    plan = cp.plan_job("traceability", real_jobs())
    commands = [line for step in plan["steps"] for line in step.get("commands", [])]
    assert commands == [
        "pytest tools/traceability",
        "python tools/traceability/generate.py --check",
        "pytest tools/version",
        "make version-check",
    ]


def test_ops_job_keeps_its_own_pythonpath_and_the_app_job_sets_require_app():
    jobs = real_jobs()
    ops = [
        s
        for s in jobs["ops-tests"]["steps"]
        if s["keys"].get("name") == "pytest ops, orchestration and demo"
    ]
    assert len(ops) == 1
    assert ops[0]["env"] == {"PYTHONPATH": "agents:console"}
    app = [
        s
        for s in jobs["console-app-tests"]["steps"]
        if s["keys"].get("name") == "pytest app server"
    ]
    assert len(app) == 1
    assert app[0]["env"] == {"CERBERUS_REQUIRE_APP": "1"}


def test_build_env_removes_an_inherited_pythonpath_then_applies_the_workflow_env():
    inherited = {"PYTHONPATH": "/leak", "HOME": "/h"}
    assert "PYTHONPATH" not in cp.build_env(inherited, {}, {})
    assert (
        cp.build_env(inherited, {"PYTHONPATH": "agents:console"}, {})["PYTHONPATH"]
        == "agents:console"
    )
    assert cp.build_env(inherited, {}, {"CERBERUS_REQUIRE_APP": "1"})["CERBERUS_REQUIRE_APP"] == "1"
    assert cp.build_env(inherited, {}, {})["HOME"] == "/h"


def test_run_passes_and_fails_on_the_exit_code_of_a_step(tmp_path, monkeypatch):
    monkeypatch.setenv("PYTHONPATH", "/leak")
    workflow = tmp_path / "wf.yml"
    workflow.write_text(
        "jobs:\n"
        "  ok:\n"
        "    env:\n"
        '      FLAG: "yes"\n'
        "    steps:\n"
        "      - uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0\n"
        "        with:\n"
        '          python-version: "3.12"\n'
        "      - name: env and no inherited PYTHONPATH\n"
        '        run: test "$FLAG" = yes && test -z "${PYTHONPATH-}"\n'
        "  bad:\n"
        "    steps:\n"
        "      - uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0\n"
        "        with:\n"
        '          python-version: "3.12"\n'
        "      - name: fails\n"
        "        run: exit 3\n",
        encoding="utf-8",
    )
    jobs = cp.parse_jobs(workflow.read_text(encoding="utf-8"))
    assert cp.execute(cp.plan_job("ok", jobs), tmp_path, None) == 0
    assert cp.execute(cp.plan_job("bad", jobs), tmp_path, None) == 1


def test_a_failure_in_the_middle_of_a_block_stops_the_block(tmp_path):
    # The line after the failing one must not run: it would write the marker file.
    marker = tmp_path / "after"
    steps = (
        "      - name: block fails in the middle\n"
        "        run: |\n"
        "          echo one\n"
        "          false\n"
        f"          touch {marker}\n"
    )
    assert run_job_steps(steps, tmp_path) == 1
    assert not marker.exists()


def test_run_text_uses_bash_e_without_pipefail(tmp_path):
    # GitHub's default for run: with no shell: is bash -e. A failure inside a pipe is not seen.
    steps = "      - name: pipe\n        run: false | true\n"
    assert run_job_steps(steps, tmp_path) == 0


def test_block_keeps_relative_indentation():
    run = "if true; then\n  echo x\nfi\n"
    assert cp.command_lines(run) == ["if true; then", "  echo x", "fi"]
    jobs = cp.parse_jobs(
        "jobs:\n  j:\n    steps:\n      - name: indented\n        run: |\n"
        "          if true; then\n            echo x\n          fi\n"
    )
    assert jobs["j"]["steps"][0]["keys"]["run"] == "if true; then\n  echo x\nfi"


def test_working_directory_is_applied_to_the_step(tmp_path):
    sub = tmp_path / "sub"
    sub.mkdir()
    steps = (
        "      - name: in sub\n"
        "        working-directory: sub\n"
        '        run: test "$(basename "$PWD")" = sub\n'
    )
    assert run_job_steps(steps, tmp_path) == 0


@pytest.mark.parametrize(
    "extra, steps",
    [
        (
            "    strategy:\n      matrix:\n        x: [1]\n",
            "      - name: a\n        run: echo a\n",
        ),
        (
            "    defaults:\n      run:\n        shell: bash\n",
            "      - name: a\n        run: echo a\n",
        ),
        ("", "      - name: a\n        shell: bash\n        run: echo a\n"),
        ("", "      - name: a\n        continue-on-error: true\n        run: echo a\n"),
        ("", "      - name: a\n        run:\n          echo a\n"),
        ("", "      - name: a\n        run: echo a\n          echo b\n"),
    ],
)
def test_unknown_constructs_are_refused_and_nothing_runs(tmp_path, capsys, extra, steps):
    jobs = jobs_from(steps, extra)
    assert cp.plan_job("j", jobs)["problems"], "the construct must be refused"
    marker = tmp_path / "ran"
    jobs = jobs_from(steps.replace("run: echo a", f"run: touch {marker}"), extra)
    assert cp.run_job("j", jobs, tmp_path, dry_run=False) == 2
    assert not marker.exists()


def test_an_unsupported_action_is_refused():
    jobs = jobs_from("      - uses: actions/cache@v4\n        with:\n          path: x\n")
    assert any("actions/cache" in p for p in cp.plan_job("j", jobs)["problems"])


def test_a_job_without_setup_python_is_refused():
    jobs = cp.parse_jobs("jobs:\n  j:\n    steps:\n      - name: a\n        run: echo a\n")
    assert any("setup-python" in p for p in cp.plan_job("j", jobs)["problems"])


def test_a_run_step_that_cannot_run_fails_the_job_before_any_step(tmp_path):
    marker = tmp_path / "ran"
    steps = (
        f"      - name: first\n        run: touch {marker}\n"
        "      - name: docker\n        run: docker build .\n"
    )
    jobs = jobs_from(steps)
    assert cp.run_job("j", jobs, tmp_path, dry_run=False) == 1
    assert not marker.exists()


def test_git_fetch_line_is_dropped_and_its_script_still_runs():
    jobs = real_jobs()
    steps = [
        s for s in cp.plan_job("console-tests", jobs)["steps"] if s["label"] == "triage freeze tag"
    ]
    assert len(steps) == 1
    assert steps[0]["commands"] == ["orchestration/check_freeze_tag.sh"]
    assert len(steps[0]["dropped"]) == 1
    assert steps[0]["dropped"][0].startswith(
        "git fetch --no-tags --depth=1 origin tag e1-prompt-freeze"
    )


def test_a_pip_install_runs_in_the_job_venv_with_the_venv_first_on_path(tmp_path, monkeypatch):
    calls = []

    def fake_run(command, cwd=None, env=None, check=False):
        calls.append((command, env))
        return subprocess.CompletedProcess(command, 0)

    monkeypatch.setattr(cp.subprocess, "run", fake_run)
    monkeypatch.setenv("PYTHONPATH", "/leak")
    steps = (
        "      - name: install and test\n"
        '        run: pip install --quiet pytest==9.2.0 && test -z "${PYTHONPATH-}"\n'
    )
    plan = cp.plan_job("j", jobs_from(steps))
    venv = tmp_path / "venv"
    assert cp.execute(plan, tmp_path, venv) == 0
    install, bash = calls
    assert install[0] == [
        "uv",
        "pip",
        "install",
        "--python",
        str(venv / "bin" / "python"),
        "--quiet",
        "pytest==9.2.0",
    ]
    assert bash[0][:3] == ["bash", "-e", "-c"]
    assert bash[1]["PATH"].split(":")[0] == str(venv / "bin")
    assert "PYTHONPATH" not in bash[1]


def test_the_venv_lives_in_the_xdg_cache_not_the_repo(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path))
    venv = cp.venv_dir("ops-tests", "3.12")
    assert venv == tmp_path / "cerberus-ci-parity" / "ops-tests-py3.12"
    assert ROOT not in venv.parents


@pytest.mark.parametrize("name", cp.RUNNABLE_JOBS)
def test_runnable_job_has_no_refused_construct(name):
    assert cp.refusals(real_jobs()[name]) == []


@pytest.mark.parametrize("name", cp.RUNNABLE_JOBS)
def test_python_version_per_job_matches_the_workflow_text(name):
    expected = re.findall(r'python-version: "([0-9.]+)"', job_text(name))
    assert len(expected) == 1, f"{name} must state one python-version"
    assert cp.plan_job(name, real_jobs())["python"] == expected[0]


def test_the_two_older_interpreters_are_the_ones_the_workflow_names():
    assert cp.plan_job("grafana-console-tests", real_jobs())["python"] == "3.9"
    assert cp.plan_job("exporter-tests", real_jobs())["python"] == "3.10"


@pytest.mark.parametrize("name", cp.RUNNABLE_JOBS)
def test_pip_lines_per_job_match_the_workflow_text(name):
    expected = [shlex.split(m)[2:] for m in re.findall(r"pip install[^\n&]*", job_text(name))]
    plan = cp.plan_job(name, real_jobs())
    got = [
        args
        for step in plan["steps"]
        if step["kind"] != "setup"
        for args in step.get("installs", [])
    ]
    assert got == expected


@pytest.mark.parametrize("name", cp.RUNNABLE_JOBS)
def test_skipped_steps_per_runnable_job_are_only_the_setup_steps(name):
    # Derived: each uses: line of the job is one setup step; every other run step must run.
    plan = cp.plan_job(name, real_jobs())
    setup_labels = [s["label"] for s in plan["steps"] if s["kind"] == "setup"]
    assert len(setup_labels) == len(re.findall(r"^\s*-\s+uses:", job_text(name), re.M))
    assert not [s for s in plan["steps"] if s["kind"] == "skip"]
    assert all(s["cwd"] == "." for s in plan["steps"] if s["kind"] != "setup")


@pytest.mark.parametrize("name", cp.RUNNABLE_JOBS)
def test_runnable_job_has_no_working_directory_key(name):
    # No runnable job sets working-directory, so every step runs at the repo root.
    assert "working-directory:" not in job_text(name)


def make_git_repo(path: Path, tag: str | None = None) -> None:
    """A throwaway git repo at path, with one commit and an optional tag on it."""
    subprocess.run(["git", "init", "-q", str(path)], check=True)
    if tag:
        commit = ["git", "-C", str(path), "-c", "commit.gpgsign=false"]
        ident = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
        subprocess.run([*commit, *ident, "commit", "-q", "--allow-empty", "-m", "x"], check=True)
        subprocess.run(["git", "-C", str(path), "tag", tag], check=True)


FETCH_STEP = (
    "      - name: freeze tag\n"
    "        run: |\n"
    "          git fetch --no-tags --depth=1 origin tag e1-prompt-freeze || true\n"
    "          true\n"
)


def test_a_clone_with_the_freeze_tag_is_not_refused_by_the_tag_check(tmp_path):
    make_git_repo(tmp_path, tag="e1-prompt-freeze")
    assert run_job_steps(FETCH_STEP, tmp_path) == 0


class FakeLsRemote:
    """A stand-in for subprocess.run that records each call and returns a canned result."""

    def __init__(self, stdout="", returncode=0, exc=None):
        self.stdout, self.returncode, self.exc = stdout, returncode, exc
        self.calls = []

    def __call__(self, argv, **kwargs):
        self.calls.append((argv, kwargs))
        if self.exc is not None:
            raise self.exc
        return subprocess.CompletedProcess(argv, self.returncode, stdout=self.stdout)


def run_fetch_plan(root: Path, runner: FakeLsRemote) -> int:
    plan = cp.plan_job("j", jobs_from(FETCH_STEP))
    return cp.execute(plan, root, None, remote_runner=runner)


def test_freeze_tag_present_locally_never_asks_the_remote(tmp_path, capsys):
    make_git_repo(tmp_path, tag="e1-prompt-freeze")
    runner = FakeLsRemote()
    assert run_fetch_plan(tmp_path, runner) == 0
    assert runner.calls == []
    assert "NOT verified" not in capsys.readouterr().out


def test_freeze_tag_absent_on_both_passes_with_one_line(tmp_path, capsys):
    make_git_repo(tmp_path)
    runner = FakeLsRemote(stdout="")
    assert run_fetch_plan(tmp_path, runner) == 0
    argv, kwargs = runner.calls[0]
    assert argv == ["git", "-C", str(tmp_path), "ls-remote", "--tags", "origin", "e1-prompt-freeze"]
    assert kwargs["timeout"] == cp.LS_REMOTE_TIMEOUT_S
    out = capsys.readouterr().out
    assert "nothing to check" in out
    assert "NOT verified" not in out


def test_freeze_tag_only_on_the_remote_is_not_verified(tmp_path, capsys):
    make_git_repo(tmp_path)
    runner = FakeLsRemote(stdout="a1b2c3\trefs/tags/e1-prompt-freeze\n")
    assert run_fetch_plan(tmp_path, runner) == 1
    assert "NOT verified: freeze tag e1-prompt-freeze is on origin" in capsys.readouterr().out


def test_annotated_freeze_tag_on_the_remote_is_not_verified(tmp_path):
    make_git_repo(tmp_path)
    stdout = "a1b2c3\trefs/tags/e1-prompt-freeze\nd4e5f6\trefs/tags/e1-prompt-freeze^{}\n"
    assert run_fetch_plan(tmp_path, FakeLsRemote(stdout=stdout)) == 1


def test_a_tag_with_the_same_tail_on_the_remote_is_not_the_freeze_tag(tmp_path):
    make_git_repo(tmp_path)
    runner = FakeLsRemote(stdout="a1b2c3\trefs/tags/other/e1-prompt-freeze\n")
    assert run_fetch_plan(tmp_path, runner) == 0


@pytest.mark.parametrize(
    "runner",
    [
        FakeLsRemote(stdout="", returncode=128),
        FakeLsRemote(exc=subprocess.TimeoutExpired(cmd="git", timeout=30)),
        FakeLsRemote(exc=OSError("git not found")),
    ],
    ids=["non-zero exit", "timeout", "os error"],
)
def test_ls_remote_failure_is_not_verified(tmp_path, capsys, runner):
    make_git_repo(tmp_path)
    assert run_fetch_plan(tmp_path, runner) == 1
    assert "NOT verified: ls-remote of origin" in capsys.readouterr().out


@pytest.mark.parametrize(
    "run",
    [
        "X=1 pip install --quiet pytest==9.2.0",
        "echo a; pip install --quiet pytest==9.2.0",
        "true && python -m pip install pytest",
    ],
)
def test_a_pip_command_that_does_not_start_a_segment_is_refused(run):
    jobs = jobs_from(f"      - name: pip\n        run: {run}\n")
    assert any("pip" in p for p in cp.plan_job("j", jobs)["problems"])


def test_names_that_contain_pip_are_not_refused():
    jobs = jobs_from("      - name: names\n        run: pytest tools/pip_audit_test.py\n")
    assert cp.plan_job("j", jobs)["problems"] == []


@pytest.mark.parametrize("key", ["env", "defaults"])
def test_a_workflow_level_key_is_refused_when_the_file_is_read(tmp_path, capsys, key):
    wf = tmp_path / "wf.yml"
    wf.write_text(f"{key}:\n  A: b\njobs:\n  j:\n    steps:\n", encoding="utf-8")
    with pytest.raises(ValueError, match=f"workflow-level `{key}:`"):
        cp.parse_jobs(wf.read_text(encoding="utf-8"))
    assert cp.main(["--workflow", str(wf), "--list"]) == 2


@pytest.mark.parametrize(
    "extra, steps",
    [
        ("    env: {A: '1'}\n", "      - name: a\n        run: echo a\n"),
        ("", "      - name: a\n        env: {A: '1'}\n        run: echo a\n"),
        ("", "      - name: a\n        with: {fetch-depth: 0}\n        run: echo a\n"),
    ],
)
def test_an_inline_env_or_with_map_is_refused(extra, steps):
    assert cp.plan_job("j", jobs_from(steps, extra))["problems"]


@pytest.mark.parametrize("value", ['"1" # note', "'1' # note", "1 # note"])
def test_a_comment_after_an_env_value_is_refused(value):
    steps = f"      - name: a\n        env:\n          FLAG: {value}\n        run: echo a\n"
    assert cp.plan_job("j", jobs_from(steps))["problems"]


def test_a_quoted_env_value_without_a_comment_is_still_read():
    steps = '      - name: a\n        env:\n          FLAG: "1"\n        run: echo a\n'
    jobs = jobs_from(steps)
    assert cp.plan_job("j", jobs)["problems"] == []
    assert jobs["j"]["steps"][1]["env"] == {"FLAG": "1"}


def test_build_env_drops_make_pytest_and_aws_names_from_the_inherited_environment():
    inherited = {
        "MAKEFLAGS": "-j8",
        "MFLAGS": "-s",
        "PYTEST_ADDOPTS": "-x",
        "AWS_PROFILE": "p",
        "AWS_ACCESS_KEY_ID": "x",
        "HOME": "/h",
    }
    assert cp.build_env(inherited, {}, {}) == {"HOME": "/h"}


def test_a_relative_xdg_cache_home_is_ignored(monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", "relative/cache")
    venv = cp.venv_dir("ops-tests", "3.12")
    assert venv == Path.home() / ".cache" / "cerberus-ci-parity" / "ops-tests-py3.12"


def test_make_passes_job_as_one_quoted_argument(tmp_path):
    # Mutation proof: an unquoted JOB would run the `touch` after the `;` in the shell.
    marker = tmp_path / "ran"
    job = f"ops-tests; touch {marker}"
    done = subprocess.run(
        ["make", "-C", str(ROOT), "ci-parity", f"JOB={job}"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 2
    assert not marker.exists()
