#!/usr/bin/env python3
"""Fail when the Rust oracle (rust/cerberus-core, ADR 0049) breaks its zero-crate rules.

While the crate count is zero, this check stands in for cargo-deny, cargo-audit and Dependabot
cargo (ADR 0049 D4). It fails when:

- Cargo.lock lists any package with a `source` line, or lists other than the one root package;
- Cargo.toml has a dependency table (dependencies, dev, build, target), workspace, patch, replace
  or features; a [package] build or links key; a path or proc-macro on a lib, bin, test, bench or
  example target. The [lints] table is allowed: it sets lint levels and runs no code;
- rust-toolchain.toml does not pin an exact x.y.z channel;
- build.rs exists in the crate root, a .cargo directory exists under rust/, a Rust file under
  rust/ lies outside src/, or rust/Cargo.toml exists;
- a file under rust/cerberus-core/src names std::fs, std::net, std::process, std::os, unsafe,
  std::env, an env read, include!, #[path, extern crate, a renamed or bare std import, or a
  grouped std import. The grep reads the whole file, and spaces around `::` and `!` do not hide
  a match. The exceptions are the exact texts `std::env::args_os(` and
  `use std::process::ExitCode;`, both in src/main.rs (the argument and the exit code; neither
  spawns or reads a file).

This check is a tripwire against mistakes, not a sandbox. Code review is the real control.

It also fails when a file under agents/ or console/, outside agents/tests/, names the Rust
crate (ADR 0049 D10: shipped code never names the oracle).

Usage: python3 tools/ops/check_rust_deps.py [--root DIR]
Standard library only. No network, no writes.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
import tomllib
from pathlib import Path

CRATE = Path("rust") / "cerberus-core"
RUST_ROOT = Path("rust")
CRATE_NAME = "cerberus-core-rs"
MAIN_RS = Path("main.rs")  # relative to the src directory
# The only text allowed in src/main.rs. Each is blanked from the file text before the rules run.
MAIN_EXCEPTIONS = ("std::env::args_os(", "use std::process::ExitCode;")
DEPENDENCY_TABLES = ("dependencies", "dev-dependencies", "build-dependencies")
# Top-level tables that are not allowed. [lints] is not listed: it only sets lint levels.
FORBIDDEN_TABLES = (*DEPENDENCY_TABLES, "workspace", "patch", "replace", "features")
FORBIDDEN_PACKAGE_KEYS = ("build", "links")
# Target tables that may not set a path. Target code lives under src/ only.
PATH_TARGETS = ("lib", "bin", "test", "bench", "example")
SRC_RULES: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(r"\bstd\s*::\s*(fs|net|process|os)\b"),
        "std::fs, std::net, std::process and std::os are not allowed",
    ),
    (re.compile(r"\bunsafe\b"), "unsafe is not allowed"),
    (
        re.compile(r"\benv\b|\boption_env\s*!"),
        "an environment read (std::env, env!, option_env!) is not allowed",
    ),
    (
        re.compile(r"\binclude(_str|_bytes)?\s*!"),
        "include! reads files at build time and is not allowed",
    ),
    (
        re.compile(r"\bstd\s*::\s*\{|\buse\s+std\s*::\s*\{"),
        "a grouped std import hides the module name",
    ),
    (
        re.compile(r"#\s*!?\s*\[\s*path\b"),
        "#[path] points a module at another file and is not allowed",
    ),
    (re.compile(r"\bextern\s+crate\b"), "extern crate is not allowed"),
    (
        re.compile(r"\buse\s+(::\s*)?std\s*(;|as\b)"),
        "a renamed or bare std import (use std as, use std;) is not allowed",
    ),
]
SCAN_DIRS = ("agents", "console")
SKIP_DIRS = {".git", "node_modules", "__pycache__"}
SKIP_PREFIXES = (".venv",)


def load_toml(path: Path, problems: list[str]) -> dict | None:
    rel = path.as_posix()
    if not path.is_file():
        problems.append(f"missing file: {rel}")
        return None
    try:
        return tomllib.loads(path.read_text(encoding="utf-8"))
    except (tomllib.TOMLDecodeError, UnicodeDecodeError):
        problems.append(f"cannot parse as TOML: {rel}")
        return None


def manifest_problems(root: Path) -> list[str]:
    problems: list[str] = []
    data = load_toml(root / CRATE / "Cargo.toml", problems)
    if data is None:
        return problems
    for key in FORBIDDEN_TABLES:
        if key in data:
            problems.append(f"Cargo.toml has a forbidden table: {key} (zero crates, ADR 0049 D4)")
    for name, tbl in data.get("target", {}).items():
        for key in DEPENDENCY_TABLES:
            if key in tbl:
                problems.append(
                    f"Cargo.toml has a dependency table: target.{name}.{key} (ADR 0049 D4)"
                )
    package = data.get("package", {})
    for key in FORBIDDEN_PACKAGE_KEYS:
        if key in package:
            problems.append(
                f"Cargo.toml [package] sets {key} (no build script or link, ADR 0049 D4)"
            )
    for key in PATH_TARGETS:
        value = data.get(key, {})
        for target in value if isinstance(value, list) else [value]:
            if "path" in target:
                problems.append(
                    f"Cargo.toml [{key}] sets path (target code lives in src/, ADR 0049 D4)"
                )
            if target.get("proc-macro"):
                problems.append(f"Cargo.toml [{key}] sets proc-macro (ADR 0049 D4)")
    return problems


def lock_problems(root: Path) -> list[str]:
    problems: list[str] = []
    data = load_toml(root / CRATE / "Cargo.lock", problems)
    if data is None:
        return problems
    packages = data.get("package", [])
    for pkg in packages:
        if "source" in pkg:
            name = pkg.get("name", "?")
            problems.append(f"Cargo.lock: package {name} has a source (zero crates, ADR 0049 D4)")
    if len(packages) != 1:
        problems.append(f"Cargo.lock lists {len(packages)} packages, expected 1 (the root crate)")
    return problems


def toolchain_problems(root: Path) -> list[str]:
    problems: list[str] = []
    data = load_toml(root / CRATE / "rust-toolchain.toml", problems)
    if data is None:
        return problems
    channel = str(data.get("toolchain", {}).get("channel", ""))
    if not re.fullmatch(r"\d+\.\d+\.\d+", channel):
        problems.append(f"rust-toolchain.toml does not pin an exact x.y.z channel: {channel!r}")
    return problems


def layout_problems(root: Path) -> list[str]:
    """Files and directories that can change the build or hide Rust code outside src/."""
    problems: list[str] = []
    if (root / RUST_ROOT / "Cargo.toml").exists():
        problems.append("rust/Cargo.toml exists: the crate is rust/cerberus-core (ADR 0049 D4)")
    if (root / CRATE / "build.rs").exists():
        problems.append(f"{(CRATE / 'build.rs').as_posix()} exists: no build script (ADR 0049 D4)")
    rust = root / RUST_ROOT
    if not rust.is_dir():
        return problems
    src = root / CRATE / "src"
    for dirpath, dirnames, filenames in os.walk(rust):
        here = Path(dirpath)
        if here == root / CRATE:
            dirnames[:] = [d for d in dirnames if d != "target"]  # cargo output, not source
        if ".cargo" in dirnames:
            rel = (here / ".cargo").relative_to(root).as_posix()
            problems.append(f"{rel} exists: cargo config can change the build (ADR 0049 D4)")
        for name in filenames:
            path = here / name
            if name.endswith(".rs") and not path.is_relative_to(src):
                rel = path.relative_to(root).as_posix()
                problems.append(f"{rel} is a Rust file outside src/ (ADR 0049 D4)")
    return problems


def source_problems(root: Path) -> list[str]:
    problems: list[str] = []
    src = root / CRATE / "src"
    if not src.is_dir():
        return [f"missing directory: {(CRATE / 'src').as_posix()}"]
    for path in sorted(src.rglob("*.rs")):
        rel = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8")
        if path.relative_to(src) == MAIN_RS:
            for allowed in MAIN_EXCEPTIONS:
                # Blank the exact text with spaces of the same length, so line numbers hold.
                text = text.replace(allowed, " " * len(allowed))
        for pattern, why in SRC_RULES:
            for match in pattern.finditer(text):
                number = text.count("\n", 0, match.start()) + 1
                problems.append(f"{rel}:{number}: {why}")
    return problems


def mention_problems(root: Path) -> list[str]:
    problems: list[str] = []
    for top in SCAN_DIRS:
        base = root / top
        if not base.is_dir():
            continue
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = [
                d for d in dirnames if d not in SKIP_DIRS and not d.startswith(SKIP_PREFIXES)
            ]
            for name in filenames:
                path = Path(dirpath) / name
                rel = path.relative_to(root).as_posix()
                if rel.startswith("agents/tests/"):
                    continue
                try:
                    text = path.read_text(encoding="utf-8")
                except (UnicodeDecodeError, OSError):
                    continue
                if CRATE_NAME in text:
                    problems.append(
                        f"{rel} names {CRATE_NAME} (ADR 0049 D10: only agents/tests/ may)"
                    )
    return problems


def check(root: Path) -> list[str]:
    return (
        manifest_problems(root)
        + lock_problems(root)
        + toolchain_problems(root)
        + layout_problems(root)
        + source_problems(root)
        + mention_problems(root)
    )


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=str(Path(__file__).resolve().parents[2]))
    args = ap.parse_args(argv)
    problems = check(Path(args.root).resolve())
    if problems:
        for p in problems:
            print(p)
        print(f"check_rust_deps: {len(problems)} problem(s)")
        return 1
    print("check_rust_deps: ok, zero crates, exact toolchain pin, no forbidden std use")
    return 0


if __name__ == "__main__":
    sys.exit(main())
