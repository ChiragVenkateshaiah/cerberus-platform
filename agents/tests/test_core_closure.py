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
