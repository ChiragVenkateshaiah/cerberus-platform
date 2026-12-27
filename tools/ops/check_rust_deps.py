#!/usr/bin/env python3
"""Fail when the Rust oracle (rust/cerberus-core, ADR 0049) breaks its zero-crate rules.

While the crate count is zero, this check stands in for cargo-deny, cargo-audit and Dependabot
cargo (ADR 0049 D4). It fails when:

- Cargo.lock lists any package with a `source` line, or lists other than the one root package;
- Cargo.toml has any dependency table (dependencies, dev, build, target, workspace, patch);
- rust-toolchain.toml does not pin an exact x.y.z channel;
- a file under rust/cerberus-core/src names std::fs, std::net, std::process, std::os, unsafe,
  std::env, an env read, include!, or a grouped std import. The one exception is the exact
  text `std::env::args(` and `use std::process::ExitCode;`, both in src/main.rs (the argument
  and the exit code; neither spawns or reads a file).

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
CRATE_NAME = "cerberus-core-rs"
MAIN_RS = Path("main.rs")  # relative to the src directory
# The only text allowed in src/main.rs. Each is removed from its line before the grep rules run.
MAIN_EXCEPTIONS = ("std::env::args(", "use std::process::ExitCode;")
DEPENDENCY_TABLES = ("dependencies", "dev-dependencies", "build-dependencies", "workspace", "patch")
SRC_RULES: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(r"\bstd::(fs|net|process|os)\b"),
        "std::fs, std::net, std::process and std::os are not allowed",
    ),
    (re.compile(r"\bunsafe\b"), "unsafe is not allowed"),
    (
        re.compile(r"\benv\b|\boption_env!"),
        "an environment read (std::env, env!, option_env!) is not allowed",
    ),
    (
        re.compile(r"\binclude(_str|_bytes)?!"),
        "include! reads files at build time and is not allowed",
    ),
    (re.compile(r"\bstd::\{|\buse\s+std::\{"), "a grouped std import hides the module name"),
]
SCAN_DIRS = ("agents", "console")
SKIP_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    ".terraform",
    ".claude",
    "target",
}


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
    found = [key for key in DEPENDENCY_TABLES if key in data]
    found += [
        f"target.{name}.dependencies"
        for name, tbl in data.get("target", {}).items()
        if "dependencies" in tbl
    ]
    for key in found:
        problems.append(f"Cargo.toml has a dependency table: {key} (zero crates, ADR 0049 D4)")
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


def source_problems(root: Path) -> list[str]:
    problems: list[str] = []
    src = root / CRATE / "src"
    if not src.is_dir():
        return [f"missing directory: {(CRATE / 'src').as_posix()}"]
    for path in sorted(src.rglob("*.rs")):
        rel = path.relative_to(root).as_posix()
        is_main = path.relative_to(src) == MAIN_RS
        for number, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            line = raw
            if is_main:
                for allowed in MAIN_EXCEPTIONS:
                    line = line.replace(allowed, "")
            for pattern, why in SRC_RULES:
                if pattern.search(line):
                    problems.append(f"{rel}:{number}: {why}")
    return problems


def mention_problems(root: Path) -> list[str]:
    problems: list[str] = []
    for top in SCAN_DIRS:
        base = root / top
        if not base.is_dir():
            continue
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".venv")]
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
