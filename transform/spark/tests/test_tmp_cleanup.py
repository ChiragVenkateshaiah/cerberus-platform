"""A script that calls mktemp must remove the file it makes.

3,248 leaked manifests once filled the tmpfs. The run tests use stub aws, kubectl and
sleep on PATH and point TMPDIR at an empty directory; nothing reaches AWS. The static
test flags any *.sh file with a mktemp and no trap.
"""

import os
import re
import stat
import subprocess
from pathlib import Path

import pytest

SPARK_DIR = Path(__file__).resolve().parents[1]
REPO = Path(__file__).resolve().parents[3]
SKIP_DIRS = {".git", "node_modules", ".venv", "worktrees", "__pycache__"}

# mktemp files that these scripts handle another way (mv into place, or a comment only).
NO_TRAP_ALLOWED = {
    "observability/grafana/token.sh",  # mktemp then mv over .env
    "orchestration/annotate.sh",  # sourced helper; its seen-file lives for the session
    "orchestration/lib/launch_common.sh",  # the word appears in a comment only
}

# Found by the stricter scan (the trap must remove the variable). Not fixed in this PR:
# each is a separate script change. Do not add to this set; fix the script instead.
KNOWN_UNFIXED = {
    "observability/grafana/console/stage_artifacts.sh",  # DIR is under WORK (removed)
    "orchestration/exercise.sh",  # PLAN dir and gen_log are never removed
    "orchestration/launch_exercise.sh",  # PLAN dir, manifest, out and DQ_JSON are never removed
    "orchestration/launch_destroy.sh",  # removes dfile inline, no EXIT trap (signals are ignored)
}

STUB = """#!/usr/bin/env bash
echo "$(basename "$0") $*" >>"$STUB_LOG"
if [[ "$(basename "$0")" == kubectl && "$1" == get ]]; then echo COMPLETED; fi
if [[ "$(basename "$0")" == kubectl && "$1" == logs ]]; then echo "[generate] total=1"; fi
"""


def run(script_name, args, tmp_path):
    work = tmp_path / "spark"
    work.mkdir()
    for p in SPARK_DIR.glob("*.yaml"):
        (work / p.name).write_bytes(p.read_bytes())
    (work / script_name).write_bytes((SPARK_DIR / script_name).read_bytes())
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name in ("aws", "kubectl", "terraform", "sleep"):
        (bin_dir / name).write_text(STUB)
        (bin_dir / name).chmod(0o755 | stat.S_IEXEC)
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    env = {
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "HOME": str(tmp_path),
        "TMPDIR": str(scratch),
        "STUB_LOG": str(tmp_path / "calls.log"),
        "OPENLINEAGE_URL": "",
    }
    done = subprocess.run(
        ["bash", str(work / script_name), *args], env=env, capture_output=True, text=True
    )
    return done, scratch


def test_submit_job_removes_its_manifest(tmp_path):
    done, scratch = run("submit_job.sh", [], tmp_path)
    assert done.returncode == 0, done.stderr + done.stdout
    assert list(scratch.iterdir()) == []


def test_generate_bulk_removes_its_manifest(tmp_path):
    done, scratch = run("generate_bulk.sh", ["10", "r1", "2026-01-01T00:00:00Z"], tmp_path)
    assert done.returncode == 0, done.stderr + done.stdout
    assert list(scratch.iterdir()) == []


@pytest.mark.parametrize("name", ["submit_job.sh", "generate_bulk.sh"])
def test_trap_follows_the_mktemp(name):
    lines = (SPARK_DIR / name).read_text().splitlines()
    i = next(n for n, ln in enumerate(lines) if ln.startswith('MANIFEST="$(mktemp)"'))
    assert lines[i + 1] == "trap 'rm -f \"$MANIFEST\"' EXIT"


MKTEMP_VAR = re.compile(r'^\s*(\w+)="?\$\(mktemp\b', re.M)
# An active trap: not `trap - SIG` (reset) and not `trap '' SIG` (ignore).
ACTIVE_TRAP = re.compile(r"^\s*trap\s+(?!-|'')\S", re.M)


def _removes(text, var):
    """True if a non-comment line has `rm` and a reference to $var or ${var}."""
    ref = re.compile(r"\$\{?" + re.escape(var) + r"\b")
    return any(
        re.search(r"\brm\b", ln) and ref.search(ln)
        for ln in text.splitlines()
        if not ln.lstrip().startswith("#")
    )


def test_every_shell_script_with_mktemp_has_a_trap_that_removes_it():
    flagged = []
    for path in REPO.rglob("*.sh"):
        rel = path.relative_to(REPO)
        if SKIP_DIRS & set(rel.parts) or rel.as_posix() in NO_TRAP_ALLOWED | KNOWN_UNFIXED:
            continue
        text = path.read_text(errors="replace")
        if "mktemp" not in text:
            continue
        has_trap = bool(ACTIVE_TRAP.search(text))
        unremoved = [v for v in MKTEMP_VAR.findall(text) if not _removes(text, v)]
        if not has_trap or unremoved:
            flagged.append(f"{rel.as_posix()} trap={has_trap} unremoved={unremoved}")
    assert flagged == [], f"mktemp without a trap that removes it: {flagged}"


def test_the_scan_catches_a_trap_that_misses_the_variable():
    text = 'A="$(mktemp)"\nB="$(mktemp)"\n' + "trap 'rm -f \"$A\"' EXIT\n"
    assert _removes(text, "A") and not _removes(text, "B")
