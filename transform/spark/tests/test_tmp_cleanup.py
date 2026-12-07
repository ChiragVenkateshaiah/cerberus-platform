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

# mktemp files that these scripts handle another way. Each entry needs a precise reason.
NO_TRAP_ALLOWED = {
    # Sourced helper: an EXIT trap here would replace the caller's trap. The seen-file
    # is removed by the caller (exercise.sh teardown); a test below checks every caller.
    "orchestration/annotate.sh",
    "orchestration/lib/launch_common.sh",  # the word appears in a comment only
}

# Found by the stricter scan (the trap must remove the variable). Do not add to this
# set; fix the script instead.
KNOWN_UNFIXED = {
    # False positive: DIR is made under WORK, and the cleanup trap runs rm -rf on WORK.
    "observability/grafana/console/stage_artifacts.sh",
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


def test_every_script_that_sources_annotate_removes_its_seen_file():
    callers = []
    for path in REPO.rglob("*.sh"):
        rel = path.relative_to(REPO)
        if SKIP_DIRS & set(rel.parts):
            continue
        text = path.read_text(errors="replace")
        if re.search(r"^\s*source\s+.*annotate\.sh", text, re.M):
            callers.append((rel.as_posix(), _removes(text, "ANNOTATE_SEEN_FILE")))
    assert callers, "no caller of annotate.sh found: the scan is wrong"
    assert [c for c, ok in callers if not ok] == []


# observability/grafana/token.sh: a token-bearing temp file must not outlive a failure.
TOKEN_SH = REPO / "observability" / "grafana" / "token.sh"
CURL_STUB = """#!/usr/bin/env bash
case "$*" in
  *api/health*) ;;
  *"-X GET"*serviceaccounts/search*)
    echo '{"serviceAccounts":[{"name":"cerberus-exercise","id":7}]}' ;;
  *"-X GET"*/tokens*) echo '[]' ;;
  *"-X POST"*/tokens*) echo '{"key":"SECRETTOKEN"}' ;;
esac
"""
# Records the mode of the temp file, then fails when STUB_FAIL names this command
# (chmod: on the second call, after the token is in the file).
WRAP_STUB = """#!/usr/bin/env bash
name="$(basename "$0")"
target="$2"; [[ "$name" == mv ]] && target="$1"
echo "$name $(stat -c %a "$target")" >>"$STUB_LOG"
if [[ "$STUB_FAIL" == "$name" ]]; then
  n=$(($(cat "$STUB_LOG.$name" 2>/dev/null || echo 0) + 1)); echo "$n" >"$STUB_LOG.$name"
  [[ "$name" == mv || "$n" -ge 2 ]] && exit 1
fi
PATH="$REAL_PATH" exec "$name" "$@"
"""


def run_token(tmp_path, fail):
    grafana = tmp_path / "grafana"
    grafana.mkdir()
    (grafana / "token.sh").write_bytes(TOKEN_SH.read_bytes())
    env_file = grafana / ".env"
    env_file.write_text("GF_SECURITY_ADMIN_PASSWORD=pw\nOTHER=1\nGRAFANA_ANNOTATE_TOKEN=old\n")
    env_file.chmod(0o600)
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (bin_dir / "curl").write_text(CURL_STUB)
    for name in ("chmod", "mv"):
        (bin_dir / name).write_text(WRAP_STUB)
    for f in bin_dir.iterdir():
        f.chmod(0o755)
    env = {
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "REAL_PATH": os.environ["PATH"],
        "HOME": str(tmp_path),
        "STUB_LOG": str(tmp_path / "calls.log"),
        "STUB_FAIL": fail,
    }
    done = subprocess.run(
        ["bash", str(grafana / "token.sh")], env=env, capture_output=True, text=True
    )
    log = tmp_path / "calls.log"
    modes = log.read_text().splitlines() if log.exists() else []
    return done, grafana, modes


def test_token_success_keeps_env_content_and_mode(tmp_path):
    done, grafana, modes = run_token(tmp_path, "")
    assert done.returncode == 0, done.stderr + done.stdout
    assert (grafana / ".env").read_text() == (
        "GF_SECURITY_ADMIN_PASSWORD=pw\nOTHER=1\nGRAFANA_ANNOTATE_TOKEN=SECRETTOKEN\n"
    )
    assert stat.S_IMODE((grafana / ".env").stat().st_mode) == 0o600
    assert sorted(p.name for p in grafana.iterdir()) == [".env", "token.sh"]
    assert "SECRETTOKEN" not in done.stdout + done.stderr


@pytest.mark.parametrize("fail", ["chmod", "mv"])
def test_token_failure_after_mktemp_leaves_no_temp_file(tmp_path, fail):
    done, grafana, modes = run_token(tmp_path, fail)
    assert done.returncode != 0
    assert sorted(p.name for p in grafana.iterdir()) == [".env", "token.sh"]
    assert "GRAFANA_ANNOTATE_TOKEN=old" in (grafana / ".env").read_text()
    assert modes, "the stubs were not called"
    assert {m.split()[1] for m in modes} == {"600"}  # never group- or world-readable
    assert "SECRETTOKEN" not in done.stdout + done.stderr
