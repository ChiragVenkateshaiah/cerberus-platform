#!/usr/bin/env python3
"""Run the test steps of one job of .github/workflows/code-ci.yml the way CI runs them.

The commands come from the workflow file, so no file list is copied here. For each runnable job:
- a venv is built with the job's own python-version (its setup-python step), under
  $XDG_CACHE_HOME/cerberus-ci-parity (else ~/.cache/cerberus-ci-parity). It is rebuilt on each run.
- each `pip install` segment is run in that venv as `uv pip install` with the same arguments
  (the same -r files, --require-hashes and pins). A step's installs run before its other commands.
- the other commands of a step run in `bash -e -c`, which is GitHub's default for `run:` with no
  `shell:` (no pipefail). The venv bin directory is first on PATH, PYTHONPATH is removed from the
  inherited environment, and then the job's `env:` and the step's `env:` are applied.
- a `git fetch` segment is dropped and printed. The script it guards still runs.
- the names MAKEFLAGS, MFLAGS, PYTEST_ADDOPTS and AWS_* are removed from the inherited environment.
- with the e1-prompt-freeze tag absent from this clone, a read-only `git ls-remote --tags origin`
  checks the remote. No tag on the remote: one line, exit 0. Tag on the remote: `NOT verified`
  and exit 1. ls-remote fails or times out: `NOT verified` and exit 1.

Refused (exit 2, nothing runs): a runnable job with `shell:`, `defaults`, `continue-on-error`,
`strategy` or a multi-line plain `run:`, an action other than actions/checkout and
actions/setup-python, or no single setup-python step. Also refused: an inline `env:` or `with:`
map, a comment after an env value, a pip command that does not start an && segment, and a
workflow-level `env:` or `defaults:`.

Failed (exit 1, nothing runs): a run step that cannot run here: `if:`, a GitHub expression, or
Docker, Terraform, cargo, rustup, dbt or sqlfluff. A skipped run step is never a pass.

Not covered: the Bun jobs of .github/workflows/console-bun.yml. Use `make console-bun-check`.
Not covered: the job of .github/workflows/rust-oracle.yml.
Not run here: the jobs in EXCLUDED_JOBS (Docker, Terraform, dbt or lint).

The first run needs the network: uv may fetch Python, and the job's packages come from PyPI.

The workflow file is read with a small reader for the layout code-ci.yml uses (two-space job
names, `- name:` steps, `env:` and `with:` maps, `|` and `>` block scalars). It is not a full YAML
parser. A job that is in neither RUNNABLE_JOBS nor EXCLUDED_JOBS fails the wiring test in
tools/ops/test_ci_parity.py, so a new job must be classified.

Usage: python3 tools/ops/ci_parity.py --list
       python3 tools/ops/ci_parity.py --job NAME [--dry-run] [--workflow PATH]
Exit: 0 all run steps passed, 1 a step failed or a run step cannot run here, 2 usage, an unknown
job or a refused construct. Standard library only; uv on PATH. Makefile: make ci-parity JOB=<name>.
"""

from __future__ import annotations

import argparse
import os
import re
import shlex
import shutil
import subprocess
import sys
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github" / "workflows" / "code-ci.yml"

# Jobs whose steps run here. Each is a test job with pytest or plain test commands only.
RUNNABLE_JOBS = (
    "exporter-tests",
    "status-tests",
    "grafana-console-tests",
    "console-tests",
    "console-app-tests",
    "console-bedrock-runtime",
    "traceability",
    "ops-tests",
)

# Jobs that are not run here, with the reason. Each one needs Docker, Terraform or dbt, or is a lint
# job. CI runs them.
EXCLUDED_JOBS = {
    "python-lint": "lint job (ruff), not a test job; make verify runs ruff",
    "status-e2e": "Docker (a throwaway Prometheus)",
    "alert-rules": "Docker (promtool and amtool)",
    "console-image": "Docker (image build, smoke test and scan)",
    "launch-edge": "Terraform and shellcheck",
    "customer-root": "Terraform fmt and validate",
    "dbt-validate": "dbt and sqlfluff",
}

# A run step whose command matches one of these words cannot run here, so the job fails.
EXCLUDED_STEP_RE = re.compile(r"\b(docker|terraform|cargo|rustup|dbt|sqlfluff)\b")
PIP_SEGMENT_RE = re.compile(r"^\s*pip3?\s+install\b")
# `pip` as a word of its own, so pip_audit or requirements-pip do not match.
PIP_WORD_RE = re.compile(r"(?<![\w.-])pip3?(?![\w.-])")
GIT_FETCH_RE = re.compile(r"^\s*git\s+fetch\b")
FREEZE_TAG = "e1-prompt-freeze"
REMOTE = "origin"
# Seconds the read-only ls-remote may run. Past this the tag check is NOT verified.
LS_REMOTE_TIMEOUT_S = 30
BLOCK_MARKS = ("|", "|-", ">", ">-")
# Keys of a job or a step that change how CI runs it. This runner does not model them.
REFUSED_KEYS = ("shell", "defaults", "continue-on-error", "strategy")
# Keys of the workflow file that change every job. The reader stops at them.
WORKFLOW_REFUSED_KEYS = ("env", "defaults")
# Names that the inherited environment must not carry into a step: make and pytest flags, and AWS.
DROPPED_ENV = ("MAKEFLAGS", "MFLAGS", "PYTEST_ADDOPTS")
DROPPED_ENV_PREFIX = "AWS_"
ALLOWED_ACTIONS = ("actions/checkout@", "actions/setup-python@")


def _kv(text: str) -> tuple[str, str]:
    """Split `key: value` at the first colon. The value is stripped; a trailing comment stays."""
    key, _, value = text.partition(":")
    return key.strip(), value.strip()


def _scalar(value: str) -> tuple[str, bool]:
    """The value of an env or with entry, and whether this reader reads it the way YAML does.

    A quoted value must end at its closing quote. An unquoted value must not hold a comment.
    """
    if value[:1] in ("'", '"'):
        end = value.find(value[0], 1)
        return (value[1:end] if end > 0 else value), end > 0 and end == len(value) - 1
    return value, " #" not in value and not value.startswith("#")


def _block(lines: list[str], i: int, key_indent: int) -> tuple[str, int]:
    """The text of a `|` or `>` block: the lines indented more than the key, then the next index.

    The common indentation is removed, so the relative indentation of the lines is kept.
    """
    body: list[str] = []
    while i < len(lines):
        raw = lines[i]
        if raw.strip() == "":
            body.append("")
            i += 1
            continue
        if len(raw) - len(raw.lstrip(" ")) <= key_indent:
            break
        body.append(raw)
        i += 1
    while body and body[-1] == "":
        body.pop()
    return textwrap.dedent("\n".join(body)), i


def _next_is_deeper(lines: list[str], i: int, key_indent: int) -> bool:
    """True when the next non-blank line is indented more than the key (a plain value runs on)."""
    for raw in lines[i:]:
        if raw.strip():
            return len(raw) - len(raw.lstrip(" ")) > key_indent
    return False


def parse_jobs(text: str) -> dict[str, dict]:
    """Return {job name: {"keys", "env", "steps"}} for the jobs block.

    "keys" holds the job's other keys with their value text. A step has "keys", "env" and "with"
    maps, and "continued": the keys whose plain value runs on to the next line (refused).
    "unsupported" holds the notes of the constructs refused by refusals(). A workflow-level
    `env:` or `defaults:` raises ValueError, because every job would be wrong.
    """
    lines = text.splitlines()
    jobs: dict[str, dict] = {}
    in_jobs = False
    job: dict | None = None
    section: str | None = None
    step: dict | None = None
    sub: str | None = None
    i = 0
    while i < len(lines):
        raw = lines[i]
        i += 1
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip(" "))
        if indent == 0:
            key, _ = _kv(stripped)
            if key in WORKFLOW_REFUSED_KEYS:
                raise ValueError(f"workflow-level `{key}:` is not supported here")
            in_jobs = stripped == "jobs:"
            job, section, step, sub = None, None, None, None
            continue
        if not in_jobs:
            continue
        if indent == 2:
            name = stripped[:-1] if stripped.endswith(":") and " " not in stripped else None
            new_job = {"keys": {}, "env": {}, "steps": [], "unsupported": []}
            job = jobs.setdefault(name, new_job) if name else None
            section, step, sub = None, None, None
            continue
        if job is None:
            continue
        if indent == 4:
            key, value = _kv(stripped)
            if key == "env" and value:
                job["unsupported"].append("job `env:` with an inline value is not supported here")
            section = key if key in ("env", "steps") else None
            if section is None:
                job["keys"][key] = value
            step, sub = None, None
            continue
        if section == "env" and indent == 6:
            key, value = _kv(stripped)
            job["env"][key], clean = _scalar(value)
            if not clean:
                job["unsupported"].append(f"env `{key}:` has a comment or an open quote")
            continue
        if section != "steps":
            continue
        if indent == 6 and stripped.startswith("- "):
            step = {"keys": {}, "env": {}, "with": {}, "continued": [], "unsupported": []}
            job["steps"].append(step)
            stripped, indent = stripped[2:].strip(), 8
            sub = None
        if step is None:
            continue
        if indent == 8:
            key, value = _kv(stripped)
            sub = key if key in ("env", "with") and value == "" else None
            if key in ("env", "with") and value:
                step["unsupported"].append(f"`{key}:` with an inline value is not supported here")
            if value in BLOCK_MARKS:
                block, i = _block(lines, i, 8)
                if value.startswith(">"):
                    block = " ".join(part.strip() for part in block.splitlines() if part.strip())
                value = block
            elif sub is None and _next_is_deeper(lines, i, 8):
                step["continued"].append(key)
            step["keys"][key] = value
        elif indent >= 10 and sub:
            key, value = _kv(stripped)
            step[sub][key], clean = _scalar(value)
            if not clean:
                step["unsupported"].append(f"`{sub}: {key}` has a comment or an open quote")
    return jobs


def split_run(run: str) -> tuple[list[str], list[list[str]], list[str]]:
    """Split a run text into (commands, pip installs, dropped git fetch segments).

    A pip install segment of a `&&` chain becomes its argument list, without `pip install`.
    Leading indentation of each line is kept. A line left with no segment is removed.
    """
    commands: list[str] = []
    installs: list[list[str]] = []
    dropped: list[str] = []
    for line in run.splitlines():
        if not line.strip():
            continue
        indent = line[: len(line) - len(line.lstrip())]
        kept: list[str] = []
        for segment in (s.strip() for s in line.split(" && ")):
            if PIP_SEGMENT_RE.match(segment):
                installs.append(shlex.split(segment)[2:])
            elif GIT_FETCH_RE.match(segment):
                dropped.append(segment)
            elif segment:
                kept.append(segment)
        if kept:
            commands.append(indent + " && ".join(kept))
    return commands, installs, dropped


def command_lines(run: str) -> list[str]:
    """The commands of a `run:` text, without the pip install and git fetch segments."""
    return split_run(run)[0]


def build_env(
    inherited: dict[str, str], job_env: dict[str, str], step_env: dict[str, str]
) -> dict[str, str]:
    """The environment of one step: PYTHONPATH, the flags and AWS_* are removed from the inherited
    environment. Then the job's and the step's env go on top, as the workflow writes them.
    """
    env = {
        key: value
        for key, value in inherited.items()
        if key != "PYTHONPATH" and key not in DROPPED_ENV and not key.startswith(DROPPED_ENV_PREFIX)
    }
    env.update(job_env)
    env.update(step_env)
    return env


def refusals(job: dict) -> list[str]:
    """The constructs of a runnable job this runner does not model. Any one refuses the job."""
    problems = [
        f"job key `{key}:` is not supported here" for key in REFUSED_KEYS if key in job["keys"]
    ]
    problems += job["unsupported"]
    setups = 0
    for step in job["steps"]:
        keys = step["keys"]
        label = keys.get("name", "(unnamed step)")
        problems += [
            f"{label}: `{key}:` is not supported here" for key in REFUSED_KEYS if key in keys
        ]
        problems += [
            f"{label}: `{key}:` runs on to the next line (use a block)" for key in step["continued"]
        ]
        problems += [f"{label}: {note}" for note in step["unsupported"]]
        if "uses" in keys:
            if keys["uses"].startswith("actions/setup-python@"):
                setups += 1
                if "python-version" not in step["with"]:
                    problems.append(f"{label}: setup-python has no python-version")
            elif not keys["uses"].startswith(ALLOWED_ACTIONS):
                problems.append(f"{label}: action `{keys['uses']}` is not supported here")
        elif "run" not in keys:
            problems.append(f"{label}: no run: text")
        elif any(PIP_WORD_RE.search(line) for line in split_run(keys["run"])[0]):
            problems.append(f"{label}: a pip command does not start an && segment (refused)")
    if setups != 1:
        problems.append(f"needs one setup-python step for the python version, found {setups}")
    return problems


def python_version(job: dict) -> str:
    """The python-version of the job's setup-python step. refusals() has checked it exists."""
    for step in job["steps"]:
        if step["keys"].get("uses", "").startswith("actions/setup-python@"):
            return step["with"]["python-version"]
    raise ValueError("no setup-python step")


def plan_step(step: dict) -> dict:
    """The plan of one step. kind is setup, install, run or skip; skip makes the job fail."""
    keys = step["keys"]
    label = keys.get("name", "(unnamed step)")
    cwd = keys.get("working-directory", ".")
    if "uses" in keys:
        return {"kind": "setup", "label": label, "reason": "action (uses:), not a shell step"}
    if "if" in keys:
        return {"kind": "skip", "label": label, "reason": "conditional step (if:), cannot run here"}
    if "${{" in keys["run"] or any("${{" in value for value in step["env"].values()):
        return {"kind": "skip", "label": label, "reason": "GitHub expression, cannot run here"}
    commands, installs, dropped = split_run(keys["run"])
    if EXCLUDED_STEP_RE.search("\n".join(commands)):
        reason = "needs Docker, Terraform, cargo, rustup, dbt or sqlfluff, cannot run here"
        return {"kind": "skip", "label": label, "reason": reason}
    if not commands and not installs:
        return {"kind": "skip", "label": label, "reason": "no command is left to run"}
    return {
        "kind": "run" if commands else "install",
        "label": label,
        "commands": commands,
        "installs": installs,
        "dropped": dropped,
        "cwd": cwd,
        "env": step["env"],
    }


def plan_job(name: str, jobs: dict[str, dict]) -> dict:
    """The plan of one job: its problems (refused), its python version and one plan per step."""
    job = jobs[name]
    problems = refusals(job)
    if problems:
        return {"job": name, "problems": problems, "python": None, "env": {}, "steps": []}
    return {
        "job": name,
        "problems": [],
        "python": python_version(job),
        "env": job["env"],
        "steps": [plan_step(step) for step in job["steps"]],
    }


def describe(jobs: dict[str, dict]) -> list[str]:
    """One line per job: runnable, or excluded with the reason."""
    lines = []
    for name in jobs:
        if name in RUNNABLE_JOBS:
            lines.append(f"run      {name}")
        elif name in EXCLUDED_JOBS:
            lines.append(f"excluded {name}: {EXCLUDED_JOBS[name]}")
        else:
            lines.append(f"UNCLASSIFIED {name}: add it to RUNNABLE_JOBS or EXCLUDED_JOBS")
    return lines


def venv_dir(name: str, version: str) -> Path:
    cache = os.environ.get("XDG_CACHE_HOME", "")
    base = Path(cache) if Path(cache).is_absolute() else Path.home() / ".cache"
    return base / "cerberus-ci-parity" / f"{name}-py{version}"


def freeze_tag_missing(plan: dict, root: Path) -> bool:
    """True when a dropped git fetch names the freeze tag and this clone does not have the tag."""
    if not any(FREEZE_TAG in seg for step in plan["steps"] for seg in step.get("dropped", [])):
        return False
    found = subprocess.run(
        ["git", "-C", str(root), "rev-parse", "-q", "--verify", f"refs/tags/{FREEZE_TAG}"],
        capture_output=True,
        check=False,
    )
    return found.returncode != 0


def remote_tag_state(root: Path, runner=subprocess.run) -> str:
    """'present' or 'absent' when origin answers the read-only ls-remote; 'unknown' when it fails.

    'unknown' covers a non-zero exit, a timeout and an OS error. The runner is injected by tests.
    """
    argv = ["git", "-C", str(root), "ls-remote", "--tags", REMOTE, FREEZE_TAG]
    try:
        done = runner(
            argv, capture_output=True, text=True, check=False, timeout=LS_REMOTE_TIMEOUT_S
        )
    except (subprocess.TimeoutExpired, OSError):
        return "unknown"
    if done.returncode != 0:
        return "unknown"
    wanted = {f"refs/tags/{FREEZE_TAG}", f"refs/tags/{FREEZE_TAG}^{{}}"}
    refs = {line.partition("\t")[2].strip() for line in done.stdout.splitlines()}
    return "present" if refs & wanted else "absent"


def make_venv(name: str, version: str) -> Path | None:
    """Build a fresh venv with the job's python version. None when uv fails."""
    venv = venv_dir(name, version)
    result = subprocess.run(
        ["uv", "venv", "--clear", "--quiet", "--python", version, str(venv)], check=False
    )
    return venv if result.returncode == 0 else None


def execute(plan: dict, root: Path, venv: Path | None, remote_runner=subprocess.run) -> int:
    """Run the plan: installs with uv in the venv, then each step's commands in bash -e."""
    inherited = dict(os.environ)
    if venv is not None:
        inherited["PATH"] = f"{venv / 'bin'}{os.pathsep}{inherited.get('PATH', '')}"
        inherited["VIRTUAL_ENV"] = str(venv)
    ran = installed = setups = 0
    for step in plan["steps"]:
        print(f"== {step['label']}")
        if step["kind"] == "setup":
            setups += 1
            print("   setup (uses:), not run here")
            continue
        for segment in step["dropped"]:
            print(f"   dropped: {segment} (network; the script it guards still runs)")
        env = build_env(inherited, plan["env"], step["env"])
        cwd = root / step["cwd"]
        for args in step["installs"]:
            print(f"   uv pip install {' '.join(args)}")
            if venv is None:
                print("ci-parity: no venv for the installs")
                return 1
            command = ["uv", "pip", "install", "--python", str(venv / "bin" / "python"), *args]
            result = subprocess.run(command, cwd=cwd, env=env, check=False)
            if result.returncode != 0:
                print(f"ci-parity: install failed: {step['label']} (exit {result.returncode})")
                return 1
            installed += 1
        if step["commands"]:
            print(textwrap.indent("\n".join(step["commands"]), "   $ "))
            result = subprocess.run(
                ["bash", "-e", "-c", "\n".join(step["commands"])], cwd=cwd, env=env, check=False
            )
            ran += 1
            if result.returncode != 0:
                print(f"ci-parity: step failed: {step['label']} (exit {result.returncode})")
                return 1
    print(f"ci-parity: job {plan['job']}: {ran} run, {installed} install, {setups} setup not run")
    if freeze_tag_missing(plan, root):
        state = remote_tag_state(root, remote_runner)
        if state == "absent":
            print(f"freeze tag {FREEZE_TAG} is not in this clone or on {REMOTE}: nothing to check")
            return 0
        if state == "present":
            print(f"NOT verified: freeze tag {FREEZE_TAG} is on {REMOTE} but not in this clone")
            return 1
        print(
            f"NOT verified: ls-remote of {REMOTE} for freeze tag {FREEZE_TAG} failed or timed out"
        )
        return 1
    return 0


def show(plan: dict) -> None:
    """Print the plan without running it (--dry-run)."""
    for step in plan["steps"]:
        print(f"== {step['label']}")
        if step["kind"] == "setup":
            print("   setup (uses:), not run here")
            continue
        for segment in step["dropped"]:
            print(f"   dropped: {segment} (network)")
        for args in step["installs"]:
            print(f"   uv pip install {' '.join(args)}")
        if step["commands"]:
            print(textwrap.indent("\n".join(step["commands"]), "   $ "))


def run_job(name: str, jobs: dict[str, dict], root: Path, dry_run: bool) -> int:
    plan = plan_job(name, jobs)
    if plan["problems"]:
        for problem in plan["problems"]:
            print(f"ci-parity: refused {name}: {problem}")
        return 2
    cannot = [s for s in plan["steps"] if s["kind"] == "skip"]
    if cannot:
        for step in cannot:
            print(f"ci-parity: cannot run {name}: {step['label']}: {step['reason']}")
        return 1
    print(f"ci-parity: job {name} (python {plan['python']}, PYTHONPATH unset, workflow env on top)")
    if dry_run:
        show(plan)
        return 0
    if shutil.which("uv") is None:
        print("ci-parity: uv is not on PATH. Install uv; the first run needs the network.")
        return 2
    venv = make_venv(name, plan["python"])
    if venv is None:
        print(f"ci-parity: could not build the venv for python {plan['python']}")
        return 1
    print(f"ci-parity: venv {venv}")
    return execute(plan, root, venv)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--job", help="the job name in code-ci.yml to run")
    ap.add_argument(
        "--list", action="store_true", help="list the jobs and whether each one runs here"
    )
    ap.add_argument("--dry-run", action="store_true", help="print the plan without running it")
    ap.add_argument(
        "--workflow", default=str(WORKFLOW), help="the workflow file (default code-ci.yml)"
    )
    args = ap.parse_args(argv)
    try:
        jobs = parse_jobs(Path(args.workflow).read_text(encoding="utf-8"))
    except ValueError as err:
        print(f"ci-parity: refused: {err}")
        return 2
    if args.list or not args.job:
        print("\n".join(describe(jobs)))
        return 0 if args.list else 2
    if args.job not in jobs:
        print(f"ci-parity: no job named {args.job} in {args.workflow}")
        return 2
    if args.job not in RUNNABLE_JOBS:
        reason = EXCLUDED_JOBS.get(args.job, "not classified")
        print(f"ci-parity: job {args.job} is not run here: {reason}")
        return 2
    return run_job(args.job, jobs, ROOT, args.dry_run)


if __name__ == "__main__":
    sys.exit(main())
