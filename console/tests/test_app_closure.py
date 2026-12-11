"""The freeze-isolation closure test for console/cerberus_app (ADR 0035 D4; ADR 0037).

The app imports nothing from the frozen E1 files, directly or through any import chain.
A static scan: it parses source with `ast` and never imports or runs the code, so it needs
no FastAPI. It follows imports that resolve to a file under the repo roots (console, agents,
transform/rtr) and ignores everything else (standard library, third-party).

Frozen set: every path in agents/triage/FROZEN.json "files", and every file under
agents/triage/ (the triage package as a whole stays out of the app).
"""

import ast
import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ROOTS = (REPO / "console", REPO / "agents", REPO / "transform" / "rtr")
APP = REPO / "console" / "cerberus_app"


def frozen_set(repo: Path = REPO) -> set[Path]:
    listed = json.loads((repo / "agents/triage/FROZEN.json").read_text())["files"]
    frozen = {(repo / rel).resolve() for rel in listed}
    frozen |= {p.resolve() for p in (repo / "agents/triage").rglob("*") if p.is_file()}
    return frozen


def _module_files(name: str, roots) -> list[Path]:
    """The files that importing dotted `name` loads: each package __init__ and the module."""
    found = []
    for root in roots:
        parts = name.split(".")
        for i in range(1, len(parts) + 1):
            base = root.joinpath(*parts[:i])
            for cand in (base / "__init__.py", base.with_suffix(".py")):
                if cand.is_file():
                    found.append(cand.resolve())
    return found


def _imports(path: Path, package: str) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            names |= {a.name for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            if node.level:  # a relative import
                base = package.split(".")[: len(package.split(".")) - node.level + 1]
                mod = ".".join([*base, *([node.module] if node.module else [])])
            else:
                mod = node.module or ""
            if mod:
                names.add(mod)
                names |= {f"{mod}.{a.name}" for a in node.names}  # `from pkg import module`
    return names


def closure(entries, roots=ROOTS) -> set[Path]:
    seen: set[Path] = set()
    todo = [Path(p).resolve() for p in entries]
    while todo:
        path = todo.pop()
        if path in seen:
            continue
        seen.add(path)
        package = next(
            (
                ".".join(path.relative_to(r).with_suffix("").parts[:-1])
                for r in roots
                if path.is_relative_to(r)
            ),
            "",
        )
        for name in _imports(path, package):
            todo += [f for f in _module_files(name, roots) if f not in seen]
    return seen


def test_the_frozen_set_is_not_empty():
    frozen = frozen_set()
    assert len(frozen) >= 8
    assert (REPO / "agents/triage/triage_loop.py").resolve() in frozen


def test_the_app_closure_holds_no_frozen_file():
    entries = sorted(APP.rglob("*.py"))
    assert (APP / "server.py") in entries
    reached = closure(entries)
    assert (REPO / "console/cerberus_landing/explorer.py").resolve() in reached  # the scan works
    bad = sorted(str(p.relative_to(REPO)) for p in reached & frozen_set())
    assert not bad, f"console/cerberus_app reaches frozen files: {bad}"


def test_the_checker_finds_a_frozen_import_and_a_chain(tmp_path):
    (tmp_path / "agents" / "triage").mkdir(parents=True)
    (tmp_path / "agents" / "triage" / "__init__.py").write_text("")
    (tmp_path / "agents" / "triage" / "triage_loop.py").write_text("X = 1\n")
    (tmp_path / "console" / "app").mkdir(parents=True)
    (tmp_path / "console" / "app" / "direct.py").write_text("from triage import triage_loop\n")
    (tmp_path / "console" / "app" / "hop.py").write_text("import helper\n")
    (tmp_path / "console" / "helper.py").write_text("import triage.triage_loop\n")
    (tmp_path / "console" / "app" / "clean.py").write_text("import json\nfrom os import path\n")
    roots = (tmp_path / "console", tmp_path / "agents")
    frozen = {(tmp_path / "agents/triage/triage_loop.py").resolve()}
    app = tmp_path / "console" / "app"
    assert closure([app / "direct.py"], roots) & frozen
    assert closure([app / "hop.py"], roots) & frozen
    assert not closure([app / "clean.py"], roots) & frozen
