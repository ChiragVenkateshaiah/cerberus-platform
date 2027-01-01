"""The model gate (ADR 0039 D8 as amended by ADR 0041 D6; ADR 0032 amendment of 2026-12-19).

A real model must not be reachable before the gates hold. Today the investigator offers only the
`FakeAdapter`, imports no model client, refuses any other model id, and is built only by `build()`.
These tests fail when one of those facts changes, so the author has to read this gate first.

The kill switch (ADR 0039 D6, step 20.2b) and the allowlist with a passing eval row (ADR 0039 D5
and D7) are real checks now: the gate runs in `Investigator.__init__`, and the allowlist file is
empty. A new model needs its allowlist row and its eval row, or these tests fail.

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
sys.path.insert(0, str(REPO / "console"))
# ruff: noqa: E402  (the imports below need the agents and console paths)

from cerberus_core.errors import CallRefused, GateRefused
from cerberus_core.gate import gate, load_allowlist
from fake_bedrock import TEST_DAY_EPOCH, StubRegions, StubRuntime, full_gates, pin_spend_clock
from starlette.testclient import TestClient
from test_app_closure import INVESTIGATOR, closure

from cerberus_app import data as recorded
from cerberus_app import server
from cerberus_investigator import app as inv_app
from cerberus_investigator import bedrock_adapter, model_catalog, schema, store
from cerberus_investigator.adapter import FakeAdapter, ModelTurn
from cerberus_investigator.prompt import PROMPT_SHA256
from eval_inv import runner

PORT = 8765
BASE = f"http://127.0.0.1:{PORT}"
APP = REPO / "console" / "cerberus_app"
CONSOLE_PKG = REPO / "console" / "cerberus_console"
CORE = REPO / "agents" / "cerberus_core"  # built in step 20.2a; scanned for model clients
APP_SERVER = APP / "server.py"
APP_FILE = INVESTIGATOR / "app.py"
EVAL_INV = REPO / "console" / "eval_inv"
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
# The real Bedrock runtime (plan milestone 2, item 4) is the only other file that imports the SDK.
# server.py and eval_inv import it lazily, inside a function, and the package holds one client.
AWS_SDK_FILES = {
    "console/cerberus_app/live.py",
    "console/cerberus_console/aws.py",
    "console/cerberus_bedrock_runtime/runtime.py",
}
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
# step 21.11e: the adapter, and app.py for one type check (live models are BedrockAdapterFactory
# objects, ADR 0039 D8). app.py names no provider call and imports no AWS SDK.
# server.py names the `--bedrock` flag and the lazy import of the runtime package; it names no
# provider call and imports no AWS SDK at module level (test_bedrock_runtime_wiring.py).
BEDROCK_ALLOWED = {
    "console/cerberus_investigator/bedrock_adapter.py",
    "console/cerberus_investigator/app.py",
    "console/cerberus_app/server.py",
    "console/cerberus_bedrock_runtime/runtime.py",
}
# The files that name the provider call (converse(, bedrock-runtime) are exempt from the model-call
# markers. Only the runtime package holds the client; the adapter names the call in its docstring.
MARKERS_ALLOWED = {
    "console/cerberus_investigator/bedrock_adapter.py",
    "console/cerberus_bedrock_runtime/runtime.py",
}
ALLOWLIST = INVESTIGATOR / "allowlist.json"
# The env name, the file name and the switch words. `ai_off` is not here: it is the fixed refusal
# reason, which the server and the OpenAPI enum must name (step 20.2b).
KILL_SPELLINGS = ("cerberus_ai_off", "ai-off", "kill_switch", "killswitch", "kill switch")
GATE_NAMES = ("employment-agreement", "cerberus_core", "role pr", "money ok")
REFUSED = "That request is not allowed."


@pytest.fixture(scope="module")
def data():
    return recorded.load()


def _counting_fake() -> FakeAdapter:
    """The fake adapter (the exact type, so unwrapped) with a call counter on the instance.

    A subclass would be refused by the gate, so the counter wraps the instance's method instead.
    """
    adapter = FakeAdapter()
    adapter.calls = 0
    inner = adapter.complete

    def complete(system, history, tools, max_output_tokens):
        adapter.calls += 1
        return inner(system, history, tools, max_output_tokens)

    adapter.complete = complete
    return adapter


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


@pytest.fixture(autouse=True)
def spend_clock_is_december(monkeypatch):
    """The ledger month is 2026-12 (the table). See fake_bedrock.pin_spend_clock."""
    pin_spend_clock(monkeypatch)


@pytest.fixture(autouse=True)
def money_ok_for_today(monkeypatch):
    """A dated money OK that covers the test day. The committed list is empty (see test_bedrock)."""
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", (("2026-12-01", "2026-12-31"),))
    monkeypatch.setattr(model_catalog, "utc_today", lambda: "2026-12-25")


@pytest.fixture(autouse=True)
def home_and_runs_in_temp(tmp_path, monkeypatch):
    """The live path reads ~/.cerberus and the run records: both are temp folders in tests."""
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()
    monkeypatch.setattr(model_catalog, "RUNS_DIR", tmp_path / "runs")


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


def test_fake_only_unless_every_gate_passes(data, tmp_path):
    """The offered list holds the fake model alone unless every gate of ADR 0039 D8 passes.

    With no owner file, no passing row and no runtime, the list is the fake. A temp fixture with
    every gate passing (values made up in the test) offers the stub model, and the route lists it.
    """
    inv = inv_app.build(tmp_path / "state")
    token = (tmp_path / "state" / store.TOKEN_FILE).read_text()
    client = _client(data, tmp_path, inv)
    resp = client.get("/api/inv/models", headers={schema.TOKEN_HEADER: token})
    assert resp.status_code == 200
    assert [m["id"] for m in resp.json()["models"]] == ["fake"], "a second model id: read this gate"
    assert type(inv.adapter) is FakeAdapter, "build() must start the FakeAdapter only"
    paths = full_gates(
        tmp_path / "gates",
        key="stub-model",
        prompt_sha=PROMPT_SHA256,
        rules_sha=runner.load_rules()[1],
    )
    live = bedrock_adapter.offered_factories(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=PROMPT_SHA256,
        rules_sha=runner.load_rules()[1],
    )
    assert list(live) == ["stub-model"], "every gate passes, so the stub model is offered"
    other_token = "b2" * 32
    inv2 = inv_app.Investigator(other_token, store.Store(tmp_path / "state2"), live_models=live)
    client2 = _client(data, tmp_path, inv2)
    resp2 = client2.get("/api/inv/models", headers={schema.TOKEN_HEADER: other_token})
    assert [m["id"] for m in resp2.json()["models"]] == ["fake", "stub-model"]
    assert inv2._model("stub-model") == "stub-model"
    with pytest.raises(inv_app.Refuse):
        inv2._model("another-model")


def test_bedrock_adapter_imports_no_agent_eval_or_triage():
    """The adapter is closed under the core and the investigator: no eval code, no frozen code."""
    path = INVESTIGATOR / "bedrock_adapter.py"
    reached = closure([path])
    assert not [p for p in reached if "agent_eval" in p.parts or "triage" in p.parts]
    names = _top_names(path)
    assert not names & {"agent_eval", "triage", "boto3", "botocore"}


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
        hits = [m for m in MODEL_CALL_MARKERS if m in text] if rel not in MARKERS_ALLOWED else []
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
    adapter = _counting_fake()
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


def test_a_turn_must_name_the_model_of_its_session(data, tmp_path):
    """A turn of another model than the session header is refused, and nothing is written.

    Both directions: a fake session with the stub model, and a stub session with the fake or with
    no model. The header decides the model (threat model row 43), so the turn is refused.
    """
    rules = runner.load_rules()[1]
    paths = full_gates(
        tmp_path / "gates", key="stub-model", prompt_sha=PROMPT_SHA256, rules_sha=rules
    )
    live = bedrock_adapter.offered_factories(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=PROMPT_SHA256,
        rules_sha=rules,
    )
    token = "c3" * 32
    inv = inv_app.Investigator(token, store.Store(tmp_path / "state"), live_models=live)
    client = _client(data, tmp_path, inv)
    headers = {schema.TOKEN_HEADER: token, "content-type": "application/json"}
    made = [b'{"model":"fake"}', b'{"model":"stub-model"}']
    fake_sid, live_sid = [
        client.post("/api/inv/sessions", content=body, headers=headers).json()["session_id"]
        for body in made
    ]
    turns = [
        (fake_sid, {"message": "why?", "model": "stub-model"}),
        (live_sid, {"message": "why?", "model": "fake"}),
        (live_sid, {"message": "why?"}),
    ]
    for sid, body in turns:
        resp = client.post(
            f"/api/inv/sessions/{sid}/turns", content=json.dumps(body).encode(), headers=headers
        )
        assert resp.status_code == 400 and resp.json()["text"] == REFUSED, body
    assert len(inv.store.records(fake_sid)) == 1, "a refused turn writes no user record"
    assert len(inv.store.records(live_sid)) == 1, "a refused turn writes no user record"


def test_a_non_fake_adapter_cannot_be_built_without_the_gates(tmp_path):
    """The server chooses the adapter in code, never from a request or a flag (CURRENT state).

    build() takes no adapter argument, and only build() constructs the Investigator in the
    server packages. The Investigator constructor applies the gate (step 20.2b): an adapter that
    is not the fake type and has no passing allowlist row raises GateRefused.
    """
    assert "adapter" not in inspect.signature(inv_app.build).parameters, (
        "build() gained an adapter argument: the model gate (ADR 0039 D8) must be read first"
    )
    with pytest.raises(TypeError):
        inv_app.build(tmp_path / "state", adapter=OtherModel())
    with pytest.raises(GateRefused):
        inv_app.Investigator("a1" * 32, store.Store(tmp_path / "state"), OtherModel())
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


def _stub_row(tmp_path) -> Path:
    """A passing eval row file for the stub model (the content is not read by the gate)."""
    row = tmp_path / "stub-row.json"
    row.write_text("{}\n")
    return row


def _entry(row: Path) -> dict:
    """An allowlist entry in the form gate() reads (load_allowlist makes it from the file)."""
    return {
        "id": "stub-model",
        "profile_id": None,
        "price_in": 1.0,
        "price_out": 1.0,
        "premium": 0.0,
        "eval_status": "pass",
        "eval_row": row,
        "source_region": "us-east-1",
        "region_reason": "canada_not_confirmed",
    }


class GatedStub:
    """An allowlisted stub model: counts its calls and returns a usage."""

    id = "stub-model"
    label = "stub"
    eval_status = "pass"
    cost = ""
    serial = True

    def __init__(self):
        self.calls = 0

    def complete(self, system, history, tools, max_output_tokens, **_) -> ModelTurn:
        self.calls += 1
        return ModelTurn(text="stub answer", usage=(10, 10))


def test_the_env_kill_switch_blocks_a_gated_call(tmp_path, monkeypatch):
    """CERBERUS_AI_OFF set: the gate refuses before the call, and no cost row is written."""
    home = tmp_path / "ai"
    monkeypatch.setenv("CERBERUS_AI_OFF", "1")
    stub = GatedStub()
    adapter = gate(
        stub, {"stub-model": _entry(_stub_row(tmp_path))}, fake_type=FakeAdapter, ai_home=home
    )
    with pytest.raises(CallRefused) as refused:
        adapter.complete("sys", [], [], 1024, session="s", turn=1)
    assert refused.value.reason == "ai_off"
    assert stub.calls == 0, "the switch must stop the call itself"
    assert not (home / "console-spend.jsonl").exists(), "no reserve row for a refused call"


def test_a_kill_file_blocks_a_gated_call(tmp_path, monkeypatch):
    """The file `<ai_home>/.ai-off` blocks a call the same way the environment does."""
    home = tmp_path / "ai"
    home.mkdir()
    monkeypatch.delenv("CERBERUS_AI_OFF", raising=False)
    (home / ".ai-off").write_text("")
    stub = GatedStub()
    adapter = gate(
        stub, {"stub-model": _entry(_stub_row(tmp_path))}, fake_type=FakeAdapter, ai_home=home
    )
    with pytest.raises(CallRefused) as refused:
        adapter.complete("sys", [], [], 1024, session="s", turn=1)
    assert refused.value.reason == "ai_off"
    assert stub.calls == 0


def test_a_kill_file_created_between_two_calls_blocks_the_second(tmp_path, monkeypatch):
    """The switch is read on every call and never cached: the second call is refused."""
    home = tmp_path / "ai"  # made by the first reserve, in mode 0700
    monkeypatch.delenv("CERBERUS_AI_OFF", raising=False)
    stub = GatedStub()
    adapter = gate(
        stub,
        {"stub-model": _entry(_stub_row(tmp_path))},
        fake_type=FakeAdapter,
        ai_home=home,
        clock=lambda: TEST_DAY_EPOCH,
    )
    assert adapter.complete("sys", [], [], 1024, session="s", turn=1).text == "stub answer"
    (home / ".ai-off").write_text("")
    with pytest.raises(CallRefused) as refused:
        adapter.complete("sys", [], [], 1024, session="s", turn=2)
    assert refused.value.reason == "ai_off"
    assert stub.calls == 1, "the second call must not reach the model"


def test_an_unreadable_kill_path_fails_closed(tmp_path, monkeypatch):
    """A home that is a file, not a folder, cannot be read: the switch counts as on."""
    not_a_folder = tmp_path / "ai-is-a-file"
    not_a_folder.write_text("")
    monkeypatch.delenv("CERBERUS_AI_OFF", raising=False)
    stub = GatedStub()
    adapter = gate(
        stub,
        {"stub-model": _entry(_stub_row(tmp_path))},
        fake_type=FakeAdapter,
        ai_home=not_a_folder,
    )
    with pytest.raises(CallRefused) as refused:
        adapter.complete("sys", [], [], 1024, session="s", turn=1)
    assert refused.value.reason == "ai_off"
    assert stub.calls == 0


def test_the_fake_is_not_wrapped_and_not_blocked_by_the_switch(tmp_path, monkeypatch):
    """The fake costs $0, so it passes unwrapped with the switch on (owner decision 2026-12-25)."""
    monkeypatch.setenv("CERBERUS_AI_OFF", "1")
    fake = FakeAdapter()
    assert gate(fake, {}, fake_type=FakeAdapter, ai_home=tmp_path) is fake
    assert isinstance(fake.complete("sys", [], [], 1024), ModelTurn)
    assert not (tmp_path / "console-spend.jsonl").exists()


def test_the_kill_switch_is_named_only_in_core():
    """The kill switch lives in agents/cerberus_core; the server only calls it (ADR 0039 D6).

    The scan reads identifiers and string constants (not docstrings or comments) of the non-test
    files of cerberus_investigator, cerberus_app and cerberus_console. It fails on the env name,
    the file name and the switch words. The fixed refusal reason `ai_off` is allowed: the refusal
    texts and the OpenAPI enum need it (step 20.2b).
    """
    assert (CORE / "killswitch.py").is_file(), "agents/cerberus_core/killswitch.py is the switch"
    for path in _server_files():
        for line, text in _names_and_strings(path):
            low = text.lower()
            for spelling in KILL_SPELLINGS:
                assert spelling not in low, (
                    f"{_rel(path)}:{line} names the kill switch {spelling!r}. The switch lives in "
                    "agents/cerberus_core/killswitch.py: call it, do not copy it (ADR 0039 D6)."
                )


def test_the_allowlist_file_has_no_entries_today():
    """The allowlist is empty: no model may be called yet (ADR 0039 D5; 21.11e adds the rows)."""
    data = json.loads(ALLOWLIST.read_text(encoding="utf-8"))
    assert data == {"models": []}
    assert load_allowlist(ALLOWLIST) == {}


def test_every_allowlist_entry_has_a_passing_row_next_to_it():
    """Each entry: eval_status pass and an eval row file next to allowlist.json (ADR 0039 D5, D7).

    Read from the real file, so CI fails when an entry lands without its row. Today there are none.
    """
    raw = json.loads(ALLOWLIST.read_text(encoding="utf-8"))["models"]
    for entry in raw:
        assert entry.get("eval_status") == "pass", f"{entry.get('id')}: no passing eval row"
        row = ALLOWLIST.parent / str(entry.get("eval_row"))
        assert row.is_file(), f"{entry.get('id')}: the eval row file is missing"
    assert len(load_allowlist(ALLOWLIST)) == len(raw), "an entry was dropped as invalid"


def test_an_entry_without_a_row_raises_gate_refused(tmp_path):
    """A temporary allowlist entry whose row is missing is dropped, so the gate refuses it."""
    allow = tmp_path / "allowlist.json"
    entry = {
        "id": "stub-model",
        "price_in": 1.0,
        "price_out": 1.0,
        "premium": 0.0,
        "eval_status": "pass",
        "eval_row": "no-such-row.json",
    }
    allow.write_text(json.dumps({"models": [entry]}))
    assert load_allowlist(allow) == {}
    with pytest.raises(GateRefused):
        gate(GatedStub(), load_allowlist(allow), fake_type=FakeAdapter, ai_home=tmp_path)


def test_an_adapter_claiming_the_fake_id_but_not_the_fake_type_raises(tmp_path):
    """The id `fake` is not a passport: only the exact fake type passes unwrapped."""

    class Impostor:
        id = "fake"
        label = "impostor"
        eval_status = "pass"
        cost = ""
        serial = True

        def complete(self, system, history, tools, max_output_tokens):
            raise AssertionError("no model call in a gate test")

    with pytest.raises(GateRefused):
        gate(Impostor(), {}, fake_type=FakeAdapter, ai_home=tmp_path)


def test_a_subclass_of_the_fake_raises(tmp_path):
    """A subclass of FakeAdapter is not the fake type: exact type only (ADR 0039 D8)."""

    class SubFake(FakeAdapter):
        pass

    with pytest.raises(GateRefused):
        gate(SubFake(), {}, fake_type=FakeAdapter, ai_home=tmp_path)


def test_allowlist_json_is_the_only_allow_file_in_the_package():
    """The file name `allowlist.json` is the one allowed file with `allow` in its name."""
    names = sorted(
        p.name for p in INVESTIGATOR.rglob("*") if p.is_file() and "allow" in p.name.lower()
    )
    assert names == ["allowlist.json"], f"an allow file other than the allowlist: {names}"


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


class _Ungated:
    """A live-model stub with no gate. It must never reach the loop."""

    id = "stub-model"
    label = "stub"
    eval_status = "pass"
    cost = "stub"
    serial = True

    def __init__(self):
        self.calls = 0

    def for_session(self, session_id):
        return self

    def complete(self, system, history, tools, max_output_tokens, **_keywords):
        self.calls += 1
        raise AssertionError("an ungated adapter was called")


def test_an_ungated_object_in_live_models_is_refused_at_construction(tmp_path):
    """Each live model must be a BedrockAdapterFactory (ADR 0039 D8). Anything else fails here."""
    with pytest.raises(ValueError, match="BedrockAdapterFactory"):
        inv_app.Investigator(
            "a1" * 32, store.Store(tmp_path / "state"), live_models={"stub-model": _Ungated()}
        )


def test_a_factory_that_returns_an_ungated_adapter_is_refused_per_turn(tmp_path, monkeypatch):
    """The session adapter must be the core GatedAdapter type. Any other type is refused."""
    rules = runner.load_rules()[1]
    paths = full_gates(
        tmp_path / "gates", key="stub-model", prompt_sha=PROMPT_SHA256, rules_sha=rules
    )
    live = bedrock_adapter.offered_factories(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=PROMPT_SHA256,
        rules_sha=rules,
    )
    ungated = _Ungated()
    monkeypatch.setattr(
        bedrock_adapter.BedrockAdapterFactory, "for_session", lambda self, sid: ungated
    )
    inv = inv_app.Investigator("c3" * 32, store.Store(tmp_path / "state"), live_models=live)
    with pytest.raises(inv_app.Refuse):
        inv._adapter_for("stub-model", inv_app._Session(), "session-1")
    assert ungated.calls == 0


def test_the_old_allowlist_file_is_empty_and_only_the_core_gate_reads_it():
    """The second, weaker list (ADR 0039 D8) stays {"models": []}. Only the core gate call of
    Investigator.__init__ may read it. Any other reader would offer a model with no core gate.
    """
    app_file = APP_FILE
    assert json.loads((INVESTIGATOR / "allowlist.json").read_text(encoding="utf-8")) == {
        "models": []
    }
    loads, calls, literals = [], [], []
    for path in [*_non_test(APP), *_non_test(INVESTIGATOR), *_non_test(EVAL_INV)]:
        for node, scope in _scoped(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Name) and node.id == "ALLOWLIST_PATH":
                if isinstance(node.ctx, ast.Load):
                    loads.append((_rel(path), scope))
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                if node.func.id == "load_allowlist":
                    calls.append((_rel(path), scope))
            elif isinstance(node, ast.Constant) and isinstance(node.value, str):
                if node.value.endswith("allowlist.json"):
                    literals.append((_rel(path), scope))
    assert loads == [(_rel(app_file), "Investigator.__init__")], loads
    assert calls == [(_rel(app_file), "Investigator.__init__")], calls
    assert [rel for rel, _scope in literals] == [_rel(app_file)], literals


@pytest.mark.parametrize("scope_name", ["cerberus", "generic"])
def test_both_scopes_refuse_an_ungated_live_model(tmp_path, scope_name):
    """ADR 0051 D1: the generic scope does not open the Bedrock path or gate()."""
    with pytest.raises(ValueError, match="BedrockAdapterFactory"):
        inv_app.Investigator(
            "a1" * 32,
            store.Store(tmp_path / "state"),
            scope=scope_name,
            live_models={"stub-model": _Ungated()},
        )
    with pytest.raises(GateRefused):
        inv_app.Investigator(
            "a1" * 32, store.Store(tmp_path / "state"), scope=scope_name, adapter=_Ungated()
        )
