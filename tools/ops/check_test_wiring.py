#!/usr/bin/env python3
"""Fail when a test file is not run by any step of the repo's checks.

Every `test_*.py` and `*_test.py` file must be named (or sit under a directory that is
named) by a `pytest` command in the Makefile, orchestration/verify.sh, a workflow in
.github/workflows, or another shell script, and must not be removed there by `--ignore`.
A file that no step runs would never fail in CI, so a bug in it would stay hidden.

Some files are intentionally not run by a plain `pytest` step. They are in ALLOWLIST below,
one reason each. The checker also fails on a stale allowlist entry (file gone, or now run).

Usage: python3 tools/ops/check_test_wiring.py [--root DIR] [--verbose]
Standard library only. No network, no writes.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

# path (relative to the repo root) -> reason it is not run by a pytest step.
ALLOWLIST: dict[str, str] = {}

# Console tests that need FastAPI or boto3 skip in a plain run, so they must be in a strict
# list (CERBERUS_REQUIRE_APP=1, where a skip fails). The three app lists must match, except:
# (source file, test file) -> reason the source lacks the test.
STRICT_EXCEPTIONS: dict[tuple[str, str], str] = {
    (
        ".github/workflows/code-ci.yml",
        "console/tests/test_investigator.py",
    ): "the investigator tests run in their own CI jobs, not in the console-app-tests step",
}
STRICT_SOURCES = ("Makefile", "orchestration/verify.sh", ".github/workflows/code-ci.yml")
MARKER_RE = re.compile(
    r"importorskip|CERBERUS_REQUIRE_|^\s*(?:import|from)\s+(?:fastapi|starlette|boto3|botocore)\b",
    re.M,
)

SKIP_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    ".terraform",
    ".claude",
    "target",
}
DIRECT_RUN_PREV_OK = {"python", "python3", "python3.12", "python3.10"}
OPERATORS = {"&&", "||", ";", "|", ">", ">>", "2>&1", "&"}
# pytest options that take a separate value token.
VALUE_OPTS = {"-k", "-m", "-p", "-n", "-c", "-o", "--rootdir", "--tb", "--maxfail", "-W"}


def is_test_file(name: str) -> bool:
    return name.endswith(".py") and (name.startswith("test_") or name.endswith("_test.py"))


def find_tests(root: Path) -> list[str]:
    found = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".venv")]
        for name in filenames:
            if is_test_file(name):
                found.append(os.path.relpath(os.path.join(dirpath, name), root))
    return sorted(found)


def command_sources(root: Path) -> list[Path]:
    files = [root / "Makefile"]
    wf = root / ".github" / "workflows"
    if wf.is_dir():
        files += sorted(wf.glob("*.y*ml"))
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".venv")]
        files += [Path(dirpath) / n for n in filenames if n.endswith(".sh")]
    return [f for f in files if f.is_file()]


def joined_lines(text: str) -> list[str]:
    """Join backslash continuations and strip comment-only lines."""
    out, buf = [], ""
    for raw in text.splitlines():
        line = raw.rstrip()
        if line.lstrip().startswith("#"):
            if not buf:
                continue
        if line.endswith("\\"):
            buf += line[:-1] + " "
            continue
        out.append(buf + line)
        buf = ""
    if buf:
        out.append(buf)
    return out


def parse_commands(line: str) -> list[tuple[str, list[str], list[str]]]:
    """Return (cwd, targets, ignores) for each `pytest` invocation on a joined line."""
    cleaned = line.replace("'", " ").replace('"', " ").replace("`", " ")
    toks = cleaned.split()
    results = []
    cwd = ""
    for i, tok in enumerate(toks):
        if tok == "cd" and i + 1 < len(toks) and not toks[i + 1].startswith("$"):
            nxt = toks[i + 1]
            if i + 2 < len(toks) and toks[i + 2] == "&&":
                cwd = os.path.normpath(os.path.join(cwd, nxt))
        if (
            tok in DIRECT_RUN_PREV_OK
            and i + 1 < len(toks)
            and is_test_file(os.path.basename(toks[i + 1]))
        ):
            # `python3 demo/test_x.py`: the file runs itself (unittest main).
            results.append((cwd, [os.path.normpath(os.path.join(cwd, toks[i + 1]))], []))
            continue
        if tok not in ("pytest", "$PYTEST", "${PYTEST}"):
            continue
        targets, ignores = [], []
        j = i + 1
        while j < len(toks) and toks[j] not in OPERATORS:
            t = toks[j]
            if t.startswith("--ignore="):
                ignores.append(os.path.normpath(os.path.join(cwd, t.split("=", 1)[1])))
            elif t == "--ignore" and j + 1 < len(toks):
                j += 1
                ignores.append(os.path.normpath(os.path.join(cwd, toks[j])))
            elif t in VALUE_OPTS:
                j += 1
            elif not t.startswith("-") and not t.startswith("$") and "=" not in t:
                targets.append(os.path.normpath(os.path.join(cwd, t)))
            j += 1
        results.append((cwd, targets, ignores))
    return results


def under(path: str, base: str) -> bool:
    return path == base or path.startswith(base.rstrip("/") + "/")


def covered_by(root: Path, tests: list[str]) -> dict[str, list[str]]:
    """Map each test file to the sources that run it."""
    cmds = []  # (source name, targets, ignores)
    for src in command_sources(root):
        rel = os.path.relpath(src, root)
        text = src.read_text(encoding="utf-8", errors="replace")
        for line in joined_lines(text):
            if "pytest" not in line and "PYTEST" not in line and "python" not in line:
                continue
            for _cwd, targets, ignores in parse_commands(line):
                cmds.append((rel, targets, ignores))
    result: dict[str, list[str]] = {t: [] for t in tests}
    for test in tests:
        for rel, targets, ignores in cmds:
            if any(under(test, ig) for ig in ignores):
                continue
            if any(under(test, tg) for tg in targets) and rel not in result[test]:
                result[test].append(rel)
    return result


def strict_lists(root: Path) -> dict[str, dict[str, set[str]]]:
    """Return {kind: {source: files}} for pytest lines that set CERBERUS_REQUIRE_*.

    kind is "app" (CERBERUS_REQUIRE_APP only) or "bedrock" (also CERBERUS_REQUIRE_BEDROCK_RUNTIME).
    In a workflow the variable can be in the step's `env:`, so the flag is kept until the next step.
    """
    out: dict[str, dict[str, set[str]]] = {"app": {}, "bedrock": {}}
    for rel in STRICT_SOURCES:
        path = root / rel
        if not path.is_file():
            continue
        app = bedrock = False
        for line in joined_lines(path.read_text(encoding="utf-8", errors="replace")):
            if re.match(r"\s*- name:", line):
                app = bedrock = False
            if "pytest" not in line:
                if "CERBERUS_REQUIRE_APP" in line:
                    app = True
                if "CERBERUS_REQUIRE_BEDROCK_RUNTIME" in line:
                    bedrock = True
                continue
            is_app = app or "CERBERUS_REQUIRE_APP" in line
            is_bed = bedrock or "CERBERUS_REQUIRE_BEDROCK_RUNTIME" in line
            if not is_app:
                continue
            for _cwd, targets, _ig in parse_commands(line):
                files = {t for t in targets if t.endswith(".py")}
                if files:
                    out["bedrock" if is_bed else "app"].setdefault(rel, set()).update(files)
    return out


def plain_ignores(root: Path) -> set[str]:
    """The console files the plain verify step removes with --ignore."""
    path = root / "orchestration" / "verify.sh"
    found: set[str] = set()
    if path.is_file():
        for line in joined_lines(path.read_text(encoding="utf-8", errors="replace")):
            if "console tests" in line and "pytest" in line:
                for _cwd, _t, ignores in parse_commands(line):
                    found.update(ignores)
    return found


def strict_problems(root: Path) -> list[str]:
    problems = []
    tests_dir = root / "console" / "tests"
    if not tests_dir.is_dir():
        return problems
    lists = strict_lists(root)
    every = set()
    for kind in lists.values():
        for files in kind.values():
            every |= files
    # 1. a test that skips without FastAPI or boto3 must be in a strict list
    for f in sorted(tests_dir.glob("test_*.py")):
        rel = f"console/tests/{f.name}"
        if MARKER_RE.search(f.read_text(encoding="utf-8", errors="replace")) and rel not in every:
            problems.append(f"skips without its extras and is in no strict list: {rel}")
    # 2. the app lists must match across sources
    app = lists["app"]
    union = set().union(*app.values()) if app else set()
    for src in STRICT_SOURCES:
        if src not in app:
            problems.append(f"no strict app list in {src}")
            continue
        for missing in sorted(union - app[src]):
            if (src, missing) not in STRICT_EXCEPTIONS:
                problems.append(f"{src} strict app list lacks {missing}")
    for (src, f), _why in STRICT_EXCEPTIONS.items():
        if src in app and f in app[src]:
            problems.append(f"stale strict exception ({src} has {f})")
    # 3. every file the plain step ignores must be in the strict lists
    for ig in sorted(plain_ignores(root)):
        if ig not in every:
            problems.append(f"plain step ignores {ig} but no strict list runs it")
    return problems


# 20.11b (ADR 0049 D5): the Rust oracle harness needs cargo. Two steps run it with
# CERBERUS_RUST_ORACLE=1 and CERBERUS_REQUIRE_RUST=1 on one pytest line: the rust-oracle job of
# rust-oracle.yml and the rust step of verify.sh. A missing cargo fails those steps, so it never
# skips.
# conftest.py keeps the file out of the generic agents run, so no other step runs it.
RUST_HARNESS = "agents/tests/test_diff_core_rs.py"
RUST_CONFTEST = "agents/tests/conftest.py"
RUST_ENV = ("CERBERUS_RUST_ORACLE", "CERBERUS_REQUIRE_RUST")
# (file, job name): the job's lines only. An empty job name means the whole file.
RUST_RUNS = ((".github/workflows/rust-oracle.yml", "rust-oracle"), ("orchestration/verify.sh", ""))
JOB_HEADER_RE = re.compile(r"^  [A-Za-z0-9_-]+:\s*$")


def job_text(text: str, job: str) -> str:
    """The lines of one workflow job: from its `  name:` line to the next job header."""
    lines = text.splitlines()
    start = next((i for i, line in enumerate(lines) if line == f"  {job}:"), None)
    if start is None:
        return ""
    end = next(
        (i for i in range(start + 1, len(lines)) if JOB_HEADER_RE.match(lines[i])), len(lines)
    )
    return "\n".join(lines[start:end])


def rust_oracle_problems(root: Path) -> list[str]:
    """The harness runs with both variables in the rust-oracle job and in verify.sh (ADR 0049)."""
    harness = root / RUST_HARNESS
    if not harness.is_file():
        return []
    problems = []
    if "CERBERUS_REQUIRE_RUST" not in harness.read_text(encoding="utf-8", errors="replace"):
        problems.append(
            f"{RUST_HARNESS} has no CERBERUS_REQUIRE_RUST marker (a missing cargo must fail)"
        )
    for rel, job in RUST_RUNS:
        path = root / rel
        text = path.read_text(encoding="utf-8", errors="replace") if path.is_file() else ""
        if job:
            text = job_text(text, job)
        wired = any(
            RUST_HARNESS in line and "pytest" in line and all(var in line for var in RUST_ENV)
            for line in joined_lines(text)
        )
        if not wired:
            where = f"job {job} of {rel}" if job else rel
            problems.append(f"{where} does not run {RUST_HARNESS} with {' and '.join(RUST_ENV)}")
    conftest = root / RUST_CONFTEST
    text = conftest.read_text(encoding="utf-8", errors="replace") if conftest.is_file() else ""
    if "test_diff_core_rs.py" not in text or "CERBERUS_RUST_ORACLE" not in text:
        problems.append(f"{RUST_CONFTEST} does not leave {RUST_HARNESS} out of the generic run")
    return problems


def check(root: Path, allowlist: dict[str, str] | None = None) -> list[str]:
    allow = ALLOWLIST if allowlist is None else allowlist
    tests = find_tests(root)
    cov = covered_by(root, tests)
    problems = []
    for test in tests:
        if not cov[test] and test not in allow:
            problems.append(f"not run by any step: {test}")
    for path, reason in allow.items():
        if not reason.strip():
            problems.append(f"allowlist entry without a reason: {path}")
        if path not in cov:
            problems.append(f"stale allowlist entry (file missing): {path}")
        elif cov[path]:
            problems.append(f"stale allowlist entry (file is run by {cov[path][0]}): {path}")
    return problems + strict_problems(root) + rust_oracle_problems(root)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=str(Path(__file__).resolve().parents[2]))
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args(argv)
    root = Path(args.root).resolve()
    tests = find_tests(root)
    if not tests:
        print("check_test_wiring: no test files found; wrong --root?")
        return 2
    problems = check(root)
    if args.verbose:
        for test, srcs in covered_by(root, tests).items():
            print(f"{test}: {', '.join(srcs) or '(none)'}")
    if problems:
        for p in problems:
            print(p)
        print(f"check_test_wiring: {len(problems)} problem(s) in {len(tests)} test files")
        return 1
    print(f"check_test_wiring: ok, {len(tests)} test files, all run by a step")
    return 0


if __name__ == "__main__":
    sys.exit(main())
