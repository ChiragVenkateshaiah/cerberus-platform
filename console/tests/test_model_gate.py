"""The model gate (ADR 0039 D8 as amended by ADR 0041 D6; ADR 0032 amendment of 2026-12-19).

A real model must not be reachable before the gates hold. Today the investigator offers only the
`FakeAdapter`, imports no model client, refuses any other model id, and is built only by `build()`.
These tests fail when one of those facts changes, so the author has to read this gate first.

Two guards stand in for steps that are not built. The kill switch (ADR 0039 D6, step 20.2) and the
allowlist with a passing eval row (ADR 0039 D5 and D7, step 21.11e) are asserted absent. Their
tests are meant to be replaced by the real checks, not skipped.

The import and name scans are STATIC: they read the source with `ast` and text search, and never
run it. They cannot see a name built at run time (for example `getattr(mod, "bo" + "to3")`), so
they are a tripwire for review, not a proof. Docstrings are prose and are skipped by the name scans.

No test calls a model, AWS or the network. Needs FastAPI; without it the tests skip, as in
test_investigator.py. CI and `make app-server-test` set CERBERUS_REQUIRE_APP=1.
"""

import ast
import inspect
import json
import os
import sys
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
# ruff: noqa: E402  (the imports below need the agents path)

from starlette.testclient import TestClient
from test_app_closure import INVESTIGATOR, closure

from cerberus_app import data as recorded
from cerberus_app import server
from cerberus_investigator import app as inv_app
from cerberus_investigator import schema, store
from cerberus_investigator.adapter import FakeAdapter, ModelTurn

PORT = 8765
BASE = f"http://127.0.0.1:{PORT}"
APP = REPO / "console" / "cerberus_app"
CONSOLE_PKG = REPO / "console" / "cerberus_console"
CORE = REPO / "agents" / "cerberus_core"  # built in step 20.2a; scanned for model clients
APP_SERVER = APP / "server.py"
# The server packages whose non-test files are the entry points of the static scans.
SERVER_PACKAGES = (INVESTIGATOR, APP, CONSOLE_PKG)
MODEL_CLIENTS = {
    "anthropic",
    "openai",
    "litellm",
    "cohere",
    "mistralai",
    "aiobotocore",
    "httpx",
    "requests",
    "urllib3",
    "aiohttp",
    "http",
    "socket",
    "ssl",
}
# The AWS SDK is reached only through the read-only AWS views (ADR 0041 D3): live.py and aws.py.
AWS_SDK = {"boto3", "botocore"}
AWS_SDK_FILES = {"console/cerberus_app/live.py", "console/cerberus_console/aws.py"}
# Allowed per file, each with its reason. urllib: the AMP reader (step 10.5a, test_banned_calls.py).
# socket: server.py binds the local listening socket in `_bind` (threat model row 25); it opens no
# outbound connection and holds no model client.
ALLOWED_NET = {
    "console/cerberus_console/aws.py": {"urllib"},
    "console/cerberus_app/server.py": {"socket"},
}
MODEL_CALL_MARKERS = ("bedrock-runtime", "invoke_model", "converse(", "converse_stream")
# Names and calls that load a module at run time. The scan cannot follow them, so none may appear.
DYNAMIC_IMPORTS = ("__import__", "import_module")  # importlib.import_module and the bare builtin
# Files allowed to name Bedrock in code or in a string. Empty: no scanned file names it in code.
# adapter.py names it only in its module docstring, which the scan skips.
BEDROCK_ALLOWED: set[str] = set()
KILL_SPELLINGS = ("ai_off", "ai-off", "kill_switch", "killswitch", "kill switch")
GATE_NAMES = ("employment-agreement", "cerberus_core", "role pr", "money ok")
REFUSED = "That request is not allowed."


@pytest.fixture(scope="module")
def data():
    return recorded.load()


class Counting(FakeAdapter):
    """The fake adapter with a call counter: a refused id must leave it at zero."""

    def __init__(self):
        super().__init__()
        self.calls = 0

    def complete(self, system, history, tools, max_output_tokens) -> ModelTurn:
        self.calls += 1
        return super().complete(system, history, tools, max_output_tokens)


class OtherModel:
    """A stub adapter with a model id other than `fake`, for the build() check."""

    id = "other-model"
    label = "stub"
    eval_status = "not-a-model"
    cost = ""
    serial = True

    def complete(self, system, history, tools, max_output_tokens) -> ModelTurn:
        raise AssertionError("no model call in a gate test")


def _client(data, tmp_path, inv):
    app = server.create_app(PORT, data=data, dist=tmp_path / "no-dist", investigator=inv)
    return TestClient(app, base_url=BASE, raise_server_exceptions=False)


def _package_files() -> list[Path]:
    return sorted(INVESTIGATOR.rglob("*.py"))


def _non_test(root: Path) -> list[Path]:
    """The non-test .py files under `root`; empty when the folder does not exist."""
    return sorted(p for p in root.rglob("*.py") if not p.name.startswith("test_"))


def _server_files() -> list[Path]:
    """The entry points of the static scans: every non-test file of the server packages."""
    return [p for pkg in SERVER_PACKAGES for p in _non_test(pkg)]


def _top_names(path: Path) -> set[str]:
    """The top-level module names a file imports, from its AST."""
    names: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            names |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
            names.add(node.module.split(".")[0])
    return names


def _docstring_ids(tree: ast.AST) -> set[int]:
    """The ids of the docstring nodes of a module, class or function."""
    ids: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Module | ast.ClassDef | ast.FunctionDef | ast.AsyncFunctionDef):
            body = node.body
            if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant):
                if isinstance(body[0].value.value, str):
                    ids.add(id(body[0].value))
    return ids


def _names_and_strings(path: Path) -> list[tuple[int, str]]:
    """Identifiers and string constants of a file, from its AST. Docstrings and comments are out."""
    tree = ast.parse(path.read_text())
    docs = _docstring_ids(tree)
    found: list[tuple[int, str]] = []
    for node in ast.walk(tree):
        line = getattr(node, "lineno", 0)
        if isinstance(node, ast.Name):
            found.append((line, node.id))
        elif isinstance(node, ast.Attribute):
            found.append((line, node.attr))
        elif isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            found.append((line, node.name))
        elif isinstance(node, ast.arg | ast.alias):
            found.append((line, node.arg if isinstance(node, ast.arg) else node.name))
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            if id(node) not in docs:
                found.append((line, node.value))
    return found


def _dynamic_import_lines(path: Path) -> list[int]:
    """The lines that name `__import__` or `import_module`, as a name or an attribute."""
    lines = []
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Name) and node.id in DYNAMIC_IMPORTS:
            lines.append(node.lineno)
        elif isinstance(node, ast.Attribute) and node.attr in DYNAMIC_IMPORTS:
            lines.append(node.lineno)
    return lines


def _scoped(tree: ast.AST, scope: str = ""):
    """Yield (node, scope) for every node. `scope` is the dotted name of the enclosing def/class."""
    for child in ast.iter_child_nodes(tree):
        yield child, scope
        inner = scope
        if isinstance(child, ast.ClassDef | ast.FunctionDef | ast.AsyncFunctionDef):
            inner = f"{scope}.{child.name}" if scope else child.name
        yield from _scoped(child, inner)


def _adapter_writes(path: Path) -> list[tuple[int, str]]:
    """Each place a file sets or deletes an attribute `adapter`, with the enclosing scope."""
    writes = []
    for node, scope in _scoped(ast.parse(path.read_text())):
        line = getattr(node, "lineno", 0)
        if isinstance(node, ast.Attribute) and node.attr == "adapter":
            if isinstance(node.ctx, ast.Store | ast.Del):
                writes.append((line, scope))
        elif isinstance(node, ast.Call):
            func = node.func
            name = func.id if isinstance(func, ast.Name) else getattr(func, "attr", "")
            if name in ("setattr", "__setattr__") and len(node.args) >= 2:
                arg = node.args[1]
                if isinstance(arg, ast.Constant) and arg.value == "adapter":
                    writes.append((line, scope))
        elif isinstance(node, ast.Subscript) and isinstance(node.ctx, ast.Store):
            key = node.slice
            if isinstance(key, ast.Constant) and key.value == "adapter":
                writes.append((line, scope))  # vars(obj)["adapter"] or __dict__ writes
    return writes


def _rel(path: Path) -> str:
    return path.relative_to(REPO).as_posix()


def test_only_the_fake_adapter_is_offered(data, tmp_path):
    """The offered list and the adapter in use hold the fake model and nothing else."""
    inv = inv_app.build(tmp_path / "state")
    token = (tmp_path / "state" / store.TOKEN_FILE).read_text()
    client = _client(data, tmp_path, inv)
    resp = client.get("/api/inv/models", headers={schema.TOKEN_HEADER: token})
    assert resp.status_code == 200
    assert [m["id"] for m in resp.json()["models"]] == ["fake"], "a second model id: read this gate"
    assert type(inv.adapter) is FakeAdapter, "build() must start the FakeAdapter only"


def test_no_model_client_module_in_the_investigator_package():
    """No file the server reaches imports a model client, names a model call or loads by name.

    The scan starts from every non-test file of the investigator, cerberus_app and cerberus_console
    packages (ADR 0039 D5, 21.11a) and follows the imports from there. In each reached file it
    bans the model SDKs and the HTTP clients (anthropic, openai, ...), the model call names, the
    dynamic loaders (`__import__`, `import_module`), and the name or string `bedrock` (outside
    docstrings). boto3 and botocore are allowed only in live.py and aws.py. The scan is static:
    it cannot see a name built at run time, so a review still reads any new import.
    """
    files = _server_files()
    assert len(files) >= 10, "the server package scan found too few files"
    reached = closure(files)
    assert (REPO / "agents" / "cerberus_agents" / "tools.py").resolve() in reached
    assert APP_SERVER.resolve() in reached, "the scan does not reach server.py"
    aws_files = set()
    for path in sorted(reached):
        rel = _rel(path)
        names = _top_names(path)
        found = (names & MODEL_CLIENTS) - ALLOWED_NET.get(rel, set())
        assert not found, f"{rel} imports a model or network client: {found}"
        if names & AWS_SDK:
            aws_files.add(rel)
        text = path.read_text().lower()
        hits = [m for m in MODEL_CALL_MARKERS if m in text]
        assert not hits, f"{rel} names a model call ({hits}): step 21.11e only, behind the gates"
        dynamic = _dynamic_import_lines(path)
        assert not dynamic, f"{rel} loads a module by name at lines {dynamic}: not allowed"
        if rel not in BEDROCK_ALLOWED:
            bedrock = [line for line, s in _names_and_strings(path) if "bedrock" in s.lower()]
            assert not bedrock, f"{rel} names Bedrock at lines {bedrock}: step 21.11e only"
    third = aws_files - AWS_SDK_FILES
    assert not third, f"boto3 or botocore in a third file: {sorted(third)}"
    assert aws_files == AWS_SDK_FILES, f"the AWS SDK moved: {sorted(aws_files)}"


def test_adapter_is_assigned_only_in_investigator_init():
    """The attribute `adapter` is set only in `Investigator.__init__` (ADR 0039 D8).

    The scan reads the non-test files of cerberus_app and cerberus_investigator. It finds each
    assignment, augmented or annotated assignment, deletion, `setattr`, and subscript write of
    the name `adapter`, with its enclosing def or class. `inv.adapter = X` after build() fails.
    Static: a write built at run time (for example through a name variable) is not seen.
    """
    expected = ("console/cerberus_investigator/app.py", "Investigator.__init__")
    sites = []
    for path in [*_non_test(APP), *_non_test(INVESTIGATOR)]:
        sites += [(_rel(path), scope) for _line, scope in _adapter_writes(path)]
    assert sites == [expected], f"the adapter is set outside Investigator.__init__: {sites}"


def test_unknown_model_id_is_refused_with_fixed_text(data, tmp_path):
    """A model id that is not offered gets the fixed 400 text, and no adapter call is made."""
    adapter = Counting()
    inv = inv_app.Investigator("a1" * 32, store.Store(tmp_path / "state"), adapter)
    client = _client(data, tmp_path, inv)
    headers = {schema.TOKEN_HEADER: "a1" * 32, "content-type": "application/json"}
    ok = client.post("/api/inv/sessions", content=b'{"model":"fake"}', headers=headers)
    assert ok.status_code == 201, "control: the offered id is accepted"
    refused = client.post("/api/inv/sessions", content=b'{"model":"gpt-x"}', headers=headers)
    assert refused.status_code == 400
    assert refused.json() == {"ok": False, "error": "refused", "text": REFUSED}
    sid = ok.json()["session_id"]
    body = json.dumps({"message": "why?", "model": "gpt-x"}).encode()
    turn = client.post(f"/api/inv/sessions/{sid}/turns", content=body, headers=headers)
    assert turn.status_code == 400 and turn.json()["text"] == REFUSED
    assert adapter.calls == 0, "a refused model id must not reach the adapter"


def test_a_non_fake_adapter_cannot_be_built_without_the_gates(tmp_path):
    """The server chooses the adapter in code, never from a request or a flag (CURRENT state).

    build() takes no adapter argument, and only build() constructs the Investigator in the
    server packages. The Investigator constructor itself accepts any adapter object and has no
    gate; that is a finding for the owner. Step 20.2 and step 21.11e must add the gate.
    """
    assert "adapter" not in inspect.signature(inv_app.build).parameters, (
        "build() gained an adapter argument: the model gate (ADR 0039 D8) must be read first"
    )
    with pytest.raises(TypeError):
        inv_app.build(tmp_path / "state", adapter=OtherModel())
    assert "adapter" not in APP_SERVER.read_text().lower(), "the server must not name an adapter"
    sites = []
    for path in sorted((REPO / "console" / "cerberus_app").rglob("*.py")) + _package_files():
        tree = ast.parse(path.read_text())
        owner = {}  # id of a call -> the innermost function that holds it ("" at module level)
        for fn in [
            n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef | ast.AsyncFunctionDef)
        ]:
            for node in ast.walk(fn):
                owner[id(node)] = fn.name
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "Investigator":
                sites.append((path.name, owner.get(id(node), "")))
    assert sites == [("app.py", "build")], f"only build() may construct the Investigator: {sites}"


def test_kill_switch_state():
    """The kill switch (ADR 0039 D6) lives in agents/cerberus_core, not in the server (20.2a).

    Step 20.2a added the switch in agents/cerberus_core/killswitch.py. Step 20.2b wires it into the
    call path and must REPLACE this test with real tests: the env var and the file block a call,
    a file created between two calls blocks the second, the fake adapter is exempt. Until then
    the scan reads the identifiers and string constants (not docstrings or comments) of the
    non-test files of cerberus_investigator, cerberus_app and cerberus_console and fails on any
    case-insensitive spelling: ai_off, ai-off, kill_switch, killswitch or "kill switch". The server
    must not hold its own copy of the switch: it must call the core one (20.2b).
    """
    core = CORE / "killswitch.py"
    assert core.is_file(), "agents/cerberus_core/killswitch.py is the one kill switch (20.2a)"
    for path in _server_files():
        for line, text in _names_and_strings(path):
            low = text.lower()
            for spelling in KILL_SPELLINGS:
                assert spelling not in low, (
                    f"{_rel(path)}:{line} names the kill switch {spelling!r}. The switch lives in "
                    "agents/cerberus_core/killswitch.py: call it (step 20.2b) and replace this "
                    "test with the real kill-switch tests (ADR 0039 D6)."
                )


def test_allowlist_needs_a_passing_eval_row():
    """No allowlist or eval-status file exists in the package today (ADR 0039 D5 and D7).

    Step 21.11e must add the allowlist and replace this test with the real check: an offered
    model needs a passing eval row next to it, and CI fails without one. Until then, an allowlist
    file is a failure here, so it cannot land without that check.
    """
    names = sorted(
        p.name
        for p in INVESTIGATOR.rglob("*")
        if p.is_file() and ("allow" in p.name.lower() or "eval" in p.name.lower())
    )
    assert not names, (
        f"found {names}. Step 21.11e must replace this test with the real check: a passing eval "
        "row must exist next to each allowlist entry (ADR 0039 D5 and D7)."
    )


def _cells(row: str) -> list[str]:
    return [c.strip() for c in row.strip().strip("|").split("|")]


def _gate_rows(text: str) -> list[str]:
    """The body rows of the first table whose header has a `Gate` and a `Status` column."""
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if line.startswith("|") and [c.lower() for c in _cells(line)][:1] == ["gate"]:
            if "status" in [c.lower() for c in _cells(line)]:
                rows = []
                for row in lines[i + 1 :]:
                    if not row.startswith("|"):
                        break
                    if not set(row) <= set("|-: "):  # skip the separator line
                        rows.append(row)
                return rows
    return []


def test_gate_text_is_not_stale():
    """The gate wording stays in the lab README and in the milestone gate table (ADR 0041 D6).

    The milestone file is found by its name pattern, so a new date does not break the test. The
    table is found by its header (`Gate`, `Status`), not by a heading. The test checks six or more
    gate rows with a status, and the four named gates as case-insensitive substrings of the table.
    It is intentionally strict about the gates only: a reword of any other text does not fail it.
    """
    lab = (REPO / "docs" / "lab" / "README.md").read_text()
    assert "employment-agreement check" in lab, (
        "docs/lab/README.md lost the employment-agreement line"
    )
    plans = sorted((REPO / "docs" / "plans").glob("*console-milestones.md"))
    names = [p.name for p in plans]
    assert len(plans) == 1, f"expected one *console-milestones.md plan, found {names}"
    rows = _gate_rows(plans[0].read_text())
    assert rows, "no gate table with a Gate and a Status column in the milestone file"
    with_status = [r for r in rows if len(_cells(r)) >= 2 and _cells(r)[1]]
    assert len(with_status) >= 6, f"the gate table has {len(with_status)} rows: six gates expected"
    table = "\n".join(rows).lower()
    for name in GATE_NAMES:
        assert name in table, f"the gate table lost the gate: {name} (gate text only is checked)"
