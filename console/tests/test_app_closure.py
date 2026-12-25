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
INVESTIGATOR = REPO / "console" / "cerberus_investigator"  # ADR 0039 D2: served by the app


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
    entries = sorted([*APP.rglob("*.py"), *INVESTIGATOR.rglob("*.py")])
    assert (APP / "server.py") in entries
    assert (INVESTIGATOR / "app.py") in entries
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


def test_no_dynamic_imports_in_the_app():
    for path in [*APP.rglob("*.py"), *INVESTIGATOR.rglob("*.py")]:
        tree = ast.parse(path.read_text())
        for node in ast.walk(tree):
            if isinstance(node, ast.Import | ast.ImportFrom):
                names = [a.name for a in node.names] + [getattr(node, "module", None) or ""]
                assert not any(n.split(".")[0] == "importlib" for n in names), path
            if isinstance(node, ast.Name):
                assert node.id != "__import__", path
            if isinstance(node, ast.Attribute):
                assert node.attr != "import_module", path


def test_the_investigator_imports_no_cloud_or_network_module():
    """Step 21.11a: fake model only. No AWS SDK, no outbound client, no shell."""
    banned = {"boto3", "botocore", "socket", "http", "urllib", "httpx", "requests", "subprocess"}
    banned |= {"agent_eval", "triage"}
    reached = closure(sorted(INVESTIGATOR.rglob("*.py")))
    assert (REPO / "agents" / "cerberus_agents" / "tools.py").resolve() in reached
    for path in INVESTIGATOR.rglob("*.py"):
        roots = {name.split(".")[0] for name in _imports(path, "cerberus_investigator")}
        assert not roots & banned, path
    assert not [p for p in reached if "agent_eval" in p.parts]


def test_create_app_opens_nothing_under_agents_triage(monkeypatch):
    import pytest

    pytest.importorskip("fastapi")
    from cerberus_app.server import create_app

    triage = (REPO / "agents" / "triage").resolve()
    opened = []

    def watch(original):
        def wrapper(self, *args, **kwargs):
            opened.append(Path(self).resolve())
            return original(self, *args, **kwargs)

        return wrapper

    for name in ("read_bytes", "read_text", "open"):
        monkeypatch.setattr(Path, name, watch(getattr(Path, name)))
    create_app(8765)
    assert opened  # the watch works: the data file was read
    assert not [p for p in opened if p.is_relative_to(triage)]


def test_decisions_module_not_imported_by_model_path():
    """ADR 0045: a mark never reaches the model path. Its module is outside that closure."""
    model_path = [
        INVESTIGATOR / "context.py",
        INVESTIGATOR / "loop.py",
        INVESTIGATOR / "refs.py",
        INVESTIGATOR / "adapter.py",
        INVESTIGATOR / "prompt.py",
        REPO / "agents" / "cerberus_agents" / "tools.py",
    ]
    reached = closure(model_path)
    assert (REPO / "agents" / "cerberus_agents" / "tools.py").resolve() in reached
    assert (INVESTIGATOR / "decisions.py").resolve() not in reached


def test_decisions_module_imported_only_by_list_and_route():
    """ADR 0045 Q3: `app.py` is the only non-test importer (the list and the route)."""
    importers = set()
    for path in [*APP.rglob("*.py"), *INVESTIGATOR.rglob("*.py")]:
        if "cerberus_investigator.decisions" in _imports(path, "cerberus_investigator"):
            importers.add(path.relative_to(REPO).as_posix())
    assert importers == {"console/cerberus_investigator/app.py"}


def test_policy_module_not_imported_by_model_path():
    """Card 21.20s: the policy view is outside the model path. Only `app.py` imports it."""
    model_path = [
        INVESTIGATOR / "context.py",
        INVESTIGATOR / "loop.py",
        INVESTIGATOR / "refs.py",
        INVESTIGATOR / "adapter.py",
        INVESTIGATOR / "prompt.py",
        REPO / "agents" / "cerberus_agents" / "tools.py",
    ]
    assert (INVESTIGATOR / "policy.py").resolve() not in closure(model_path)
    importers = set()
    for path in [*APP.rglob("*.py"), *INVESTIGATOR.rglob("*.py")]:
        if "cerberus_investigator.policy" in _imports(path, "cerberus_investigator"):
            importers.add(path.relative_to(REPO).as_posix())
    assert importers == {"console/cerberus_investigator/app.py"}


def test_eval_inv_is_not_imported_by_the_app_or_the_model_path():
    """Step 21.11e prework (ADR 0039 D7): the offline eval harness is not part of the server."""
    harness = (REPO / "console" / "eval_inv").resolve()
    model_path = [
        INVESTIGATOR / "context.py",
        INVESTIGATOR / "loop.py",
        INVESTIGATOR / "refs.py",
        INVESTIGATOR / "adapter.py",
        INVESTIGATOR / "prompt.py",
        REPO / "agents" / "cerberus_agents" / "tools.py",
    ]
    assert not [p for p in closure(model_path) if p.is_relative_to(harness)]
    assert not [p for p in closure(sorted(APP.rglob("*.py"))) if p.is_relative_to(harness)]
    importers = set()
    for path in [*APP.rglob("*.py"), *INVESTIGATOR.rglob("*.py")]:
        if any(name.split(".")[0] == "eval_inv" for name in _imports(path, "cerberus_app")):
            importers.add(path.relative_to(REPO).as_posix())
    assert importers == set()
