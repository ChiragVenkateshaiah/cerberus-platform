"""The freeze set and the import closure check (ADR 0035 D4, ADR 0036, plan 20.2). Stdlib only.

`frozen_files(repo_root)` is the set of frozen paths: every key of `files` in
agents/triage/FROZEN.json, plus every file under agents/triage/. A missing manifest raises.

`closure_hits(entries, frozen, roots)` walks the imports of `entries` (transitively, with the
ast module, never by running the code) and returns the frozen files it reaches. Runtime code
never calls it: it is for the tests.
"""

import ast
import json
from pathlib import Path

MANIFEST = Path("agents/triage/FROZEN.json")
TRIAGE_DIR = Path("agents/triage")


def frozen_files(repo_root) -> set[Path]:
    """Resolved paths of the frozen files. The manifest is read now: nothing is cached."""
    root = Path(repo_root)
    listed = json.loads((root / MANIFEST).read_text(encoding="utf-8"))["files"]
    frozen = {(root / rel).resolve() for rel in listed}
    frozen |= {p.resolve() for p in (root / TRIAGE_DIR).rglob("*") if p.is_file()}
    return frozen


def _imports(path: Path, package: str) -> set[str]:
    """Dotted names a module imports. A relative import is resolved against `package`."""
    names: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            names |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                parts = package.split(".")
                base = parts[: len(parts) - node.level + 1]
                module = ".".join([*base, *([node.module] if node.module else [])])
            else:
                module = node.module or ""
            if module:
                names.add(module)
                names |= {f"{module}.{alias.name}" for alias in node.names}
    return names


def _module_files(name: str, roots) -> list[Path]:
    """The files that importing the dotted `name` loads, under the given roots."""
    found = []
    parts = name.split(".")
    for root in roots:
        for i in range(1, len(parts) + 1):
            base = Path(root).joinpath(*parts[:i])
            for cand in (base / "__init__.py", base.with_suffix(".py")):
                if cand.is_file():
                    found.append(cand.resolve())
    return found


def _package_of(path: Path, roots) -> str:
    for root in roots:
        if path.is_relative_to(root):
            return ".".join(path.relative_to(root).with_suffix("").parts[:-1])
    return ""


def closure_hits(entries, frozen, roots) -> list[str]:
    """The frozen files reached from `entries` through imports under `roots`, sorted."""
    roots = [Path(r).resolve() for r in roots]
    frozen = {Path(f).resolve() for f in frozen}
    seen: set[Path] = set()
    todo = [Path(p).resolve() for p in entries]
    while todo:
        path = todo.pop()
        if path in seen:
            continue
        seen.add(path)
        for name in _imports(path, _package_of(path, roots)):
            todo.extend(f for f in _module_files(name, roots) if f not in seen)
    return sorted(str(p) for p in seen & frozen)
