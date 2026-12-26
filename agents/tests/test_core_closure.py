"""The closure of cerberus_core: stdlib and its own modules only, no network, no model client."""

import ast
import sys
from pathlib import Path

from cerberus_core import freeze

REPO = Path(__file__).resolve().parents[2]
CORE = REPO / "agents" / "cerberus_core"
OWN_MODULES = {"errors", "freeze", "gate", "killswitch", "ledger", "masking", "validate"}
BANNED = {
    "boto3",
    "botocore",
    "urllib",
    "socket",
    "http",
    "ssl",
    "requests",
    "httpx",
    "anthropic",
    "openai",
    "subprocess",
    "pickle",
    "marshal",
    "shelve",
    "ctypes",
}
OTHER_PACKAGES = {
    "triage",
    "agent_eval",
    "cerberus_agents",
    "agents",
    "console",
    "cerberus_console",
    "cerberus_investigator",
    "cerberus_app",
    "cerberus_live_check",
}
SERVER_GLOB = "console/cerberus_*/**/*.py"
MODULE_NAMES = {"ledger", "gate"}
# The one server file that forwards a `caps` parameter (the factory and eval_routes).
CAPS_FORWARDER = "console/cerberus_investigator/bedrock_adapter.py"
CAPS_PACKAGES = ("console/cerberus_investigator/", "console/cerberus_app/")
# Names that start with EVAL_ but are not caps: the lock name of the eval run (live_guard.py).
EVAL_NAMES_OK = {("console/cerberus_investigator/live_guard.py", "EVAL_LOCK_NAME")}


def _violations(path: Path) -> list[str]:
    """The imports of one file that are not stdlib or the package's own modules."""
    found = []
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            names = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                if node.module and node.module.split(".")[0] not in OWN_MODULES:
                    found.append(f"relative {node.module}")
                continue
            names = [node.module or ""]
        else:
            continue
        for name in names:
            top = name.split(".")[0]
            if top in BANNED or top in OTHER_PACKAGES:
                found.append(name)
            elif top not in sys.stdlib_module_names:
                found.append(name)
    return found


def _core_files():
    return sorted(CORE.glob("*.py"))


def _names_model_service(text: str) -> bool:
    """True when a source text names the model service (any case)."""
    return "bedrock" in text.lower()


def test_every_core_import_is_stdlib_or_its_own_module():
    """Each import in agents/cerberus_core is standard library or one of its own modules."""
    assert len(_core_files()) >= 8
    for path in _core_files():
        assert _violations(path) == [], path.name


def test_no_core_file_names_the_model_service():
    """No file in cerberus_core mentions the model service by name (case does not matter)."""
    for path in _core_files():
        assert not _names_model_service(path.read_text(encoding="utf-8")), path.name


def test_the_checker_flags_a_planted_network_import(tmp_path):
    """The import check fails on a planted file that imports a network module."""
    planted = tmp_path / "planted.py"
    planted.write_text("import socket\nfrom boto3 import client\n", encoding="utf-8")
    assert _violations(planted) == ["socket", "boto3"]


def test_the_checker_flags_a_planted_package_import(tmp_path):
    """The import check fails on a planted import of the triage or agent_eval package."""
    planted = tmp_path / "planted.py"
    planted.write_text(
        "from triage import triage_loop\nimport agent_eval.live\nimport cerberus_live_check\n",
        encoding="utf-8",
    )
    assert _violations(planted) == ["triage", "agent_eval.live", "cerberus_live_check"]


def test_the_checker_passes_a_clean_planted_file(tmp_path):
    """A planted file with only stdlib imports and an own module is not flagged."""
    clean = tmp_path / "clean.py"
    clean.write_text(
        "import json\nfrom pathlib import Path\nfrom .errors import X\n", encoding="utf-8"
    )
    assert _violations(clean) == []


def test_the_word_check_flags_a_planted_model_service_name():
    """The word check finds the model-service name in any case, and passes clean text."""
    assert _names_model_service('NAME = "Bedrock"\n')
    assert not _names_model_service("NAME = 'model'\n")


def test_the_core_closure_reaches_no_frozen_file():
    """The import walk from cerberus_core reaches no frozen file (ADR 0035 D4 pattern)."""
    hits = freeze.closure_hits(
        _core_files(), freeze.frozen_files(REPO), [REPO / "agents", REPO / "console"]
    )
    assert hits == []


def test_the_package_folder_holds_only_python_files():
    """The package has an empty __init__ and no other file in its folder."""
    assert (CORE / "__init__.py").read_text(encoding="utf-8") == ""
    assert all(p.suffix == ".py" for p in CORE.iterdir() if p.is_file())


def test_no_console_server_file_names_the_reset():
    """The owner-run reset is not reachable from the server: no console/cerberus_* file names it."""
    files = sorted(REPO.glob("console/cerberus_*/**/*.py"))
    assert len(files) >= 5
    for path in files:
        assert "ledger_reset" not in path.read_text(encoding="utf-8"), path.name


def test_no_console_server_file_names_the_eval_caps():
    """The eval window caps are not reachable from the server: no console/cerberus_* file names them

    The eval CLI (console/eval_inv) is the only file that passes ledger.EVAL_CAPS (owner decision
    2026-12-26). The server path always uses the console caps.
    """
    files = sorted(REPO.glob("console/cerberus_*/**/*.py"))
    assert len(files) >= 5
    for path in files:
        assert "EVAL_CAPS" not in path.read_text(encoding="utf-8"), path.name


def _identifier(node):
    """The name a Name, an Attribute or an import alias carries, or None."""
    if isinstance(node, ast.alias):
        return node.name
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return node.attr
    return None


def _forwards_caps(value) -> bool:
    """True for the forwarding of bedrock_adapter.py: the `caps` parameter or `self._caps`."""
    if isinstance(value, ast.Name):
        return value.id == "caps"
    return (
        isinstance(value, ast.Attribute)
        and value.attr == "_caps"
        and isinstance(value.value, ast.Name)
        and value.value.id == "self"
    )


def _eval_caps_hits(path: Path) -> list[str]:
    """The ways one server file reaches the eval caps, by a shallow AST scan (see the test)."""
    rel = path.relative_to(REPO).as_posix()
    found = []
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        name = _identifier(node)
        if name is not None:
            is_eval = name.startswith("EVAL_") and (rel, name) not in EVAL_NAMES_OK
            if name == "Caps" or is_eval:
                found.append(f"{name} (line {node.lineno})")
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            if node.value.startswith("EVAL_"):
                found.append(f"string {node.value!r} (line {node.lineno})")
        elif isinstance(node, ast.Call):
            func = node.func.id if isinstance(node.func, ast.Name) else None
            on_module = bool(node.args) and isinstance(node.args[0], ast.Name)
            if func in {"getattr", "setattr", "vars"} and on_module:
                if node.args[0].id in MODULE_NAMES:
                    literal = len(node.args) > 1 and _is_str(node.args[1])
                    if func == "vars" or not literal:
                        found.append(f"{func} on {node.args[0].id} (line {node.lineno})")
            if rel.startswith(CAPS_PACKAGES):
                for kw in node.keywords:
                    if kw.arg == "caps" and not (
                        rel == CAPS_FORWARDER and _forwards_caps(kw.value)
                    ):
                        found.append(f"caps= keyword (line {node.lineno})")
    return found


def _is_str(node) -> bool:
    """True for a string literal."""
    return isinstance(node, ast.Constant) and isinstance(node.value, str)


def test_no_console_server_file_reaches_the_eval_caps_by_another_route():
    """A shallow AST scan: no console/cerberus_* file reaches the eval caps by another route.

    It fails on a name or attribute `Caps` or `EVAL_*`, an import of one, a string that starts with
    `EVAL_`, getattr, setattr or vars on the ledger or gate module with a non-literal name, and a
    `caps=` keyword in cerberus_investigator or cerberus_app. Only bedrock_adapter.py may forward
    its own `caps` (by the name `caps` or as `self._caps`). The scan does not follow a value through
    a variable, an alias of a module, or a call made in another file, so it is a guard against
    mistakes, not a proof. The substring test above stays with it.
    """
    files = sorted(REPO.glob(SERVER_GLOB))
    assert len(files) >= 5
    for path in files:
        if path.name.startswith("test_") or "tests" in path.parts:
            continue
        rel = path.relative_to(REPO).as_posix()
        assert _eval_caps_hits(path) == [], rel
