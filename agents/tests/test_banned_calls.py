"""ADR 0024 rule 5 for agents/, behind ruff's S rules: no eval/exec, no way to
run a program, no serialised-object loader, no boto3 in the package (14.2a)."""

import ast
from pathlib import Path

import pytest

PKG = Path(__file__).resolve().parents[1] / "cerberus_agents"
EVAL_PKG = Path(__file__).resolve().parents[1] / "agent_eval"
FILES = sorted(PKG.glob("*.py"))
EVAL_FILES = sorted(EVAL_PKG.glob("*.py"))
# 18.8: the triage package. boto3 only in athena_reader.py (PR B), and only as a lazy import.
TRIAGE_PKG = Path(__file__).resolve().parents[1] / "triage"
TRIAGE_FILES = sorted(TRIAGE_PKG.glob("*.py"))
TRIAGE_BOTO_FILES = frozenset({"athena_reader.py"})
# 14.3b-3: the one file that may use boto3 (a lazy import inside a function only).
BOTO_FILE = "bedrock.py"
BOTO_MODULES = {"boto3", "botocore"}
BANNED_CALLS = {"eval", "exec", "compile", "__import__"}
BANNED_MODULES = {"subprocess", "pickle", "marshal", "shelve", "ctypes", "boto3", "botocore"}
BANNED_ATTRS = {("os", n) for n in ("system", "popen", "execv", "execvp", "spawnv")}


def test_package_files_found():
    assert {p.name for p in FILES} >= {"__init__.py", "review.py", "evidence.py", "baselines.py"}


def _boto_imports(tree):
    """(node, is_lazy) for each boto3/botocore import. Lazy means inside a function body."""
    found = []

    def visit(node, in_func):
        for child in ast.iter_child_nodes(node):
            inside = in_func or isinstance(child, ast.FunctionDef | ast.AsyncFunctionDef)
            if isinstance(child, ast.Import) and any(
                a.name.split(".")[0] in BOTO_MODULES for a in child.names
            ):
                found.append((child, in_func))
            if (
                isinstance(child, ast.ImportFrom)
                and child.module
                and child.module.split(".")[0] in BOTO_MODULES
            ):
                found.append((child, in_func))
            visit(child, inside)

    visit(tree, False)
    return found


@pytest.mark.parametrize("path", EVAL_FILES, ids=lambda p: p.name)
def test_eval_package_boto3_only_in_bedrock_and_lazy(path):
    tree = ast.parse(path.read_text())
    imports = _boto_imports(tree)
    if path.name != BOTO_FILE:
        assert imports == [], (path.name, "boto3 is allowed only in agent_eval/bedrock.py")
    for node, lazy in imports:
        assert lazy, (path.name, node.lineno, "the boto3 import must be inside a function")


def test_eval_package_files_found_and_bedrock_uses_boto3():
    assert {p.name for p in EVAL_FILES} >= {
        "bedrock.py",
        "live.py",
        "model_answerer.py",
        "prompt.py",
    }
    bedrock = next(p for p in EVAL_FILES if p.name == BOTO_FILE)
    assert _boto_imports(ast.parse(bedrock.read_text()))


def test_triage_package_files_found_and_free_of_boto3():
    assert {p.name for p in TRIAGE_FILES} >= {
        "athena_reader.py",
        "rtr_tools.py",
        "tool_sql.py",
        "triage_answer.py",
        "triage_loop.py",
        "triage_prompt.py",
        "triage_run.py",
        "triage_score.py",
        "triage_windows.py",
    }
    for path in TRIAGE_FILES:
        if path.name not in TRIAGE_BOTO_FILES:
            assert _boto_imports(ast.parse(path.read_text())) == [], path.name


def test_triage_boto3_is_only_in_athena_reader_and_lazy():
    holders = set()
    for path in TRIAGE_FILES:
        imports = _boto_imports(ast.parse(path.read_text()))
        if imports:
            holders.add(path.name)
        for node, lazy in imports:
            assert lazy, (path.name, node.lineno, "the boto3 import must be inside a function")
    assert holders == {"athena_reader.py"}


@pytest.mark.parametrize(
    "path", [*FILES, *EVAL_FILES, *TRIAGE_FILES], ids=lambda p: f"{p.parent.name}/{p.name}"
)
def test_no_banned_calls_or_imports(path):
    tree = ast.parse(path.read_text())
    allow_boto = (path.parent == EVAL_PKG and path.name == BOTO_FILE) or (
        path.parent == TRIAGE_PKG and path.name in TRIAGE_BOTO_FILES
    )
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            assert node.func.id not in BANNED_CALLS, (path.name, node.lineno)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if isinstance(node.func.value, ast.Name):
                assert (node.func.value.id, node.func.attr) not in BANNED_ATTRS
            assert node.func.attr != "import_module", (path.name, node.lineno)
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split(".")[0]
                assert top not in BANNED_MODULES - (BOTO_MODULES if allow_boto else set()), (
                    path.name,
                    node.lineno,
                )
        if isinstance(node, ast.ImportFrom) and node.module:
            top = node.module.split(".")[0]
            assert top not in BANNED_MODULES - (BOTO_MODULES if allow_boto else set()), (
                path.name,
                node.lineno,
            )
            if node.module == "os":
                assert not {a.name for a in node.names} & {n for _, n in BANNED_ATTRS}
