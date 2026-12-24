"""The model gate (ADR 0039 D8 as amended by ADR 0041 D6; ADR 0032 amendment of 2026-12-19).

A real model must not be reachable before the gates hold. Today the investigator offers only the
`FakeAdapter`, imports no model client, refuses any other model id, and is built only by `build()`.
These tests fail when one of those facts changes, so the author has to read this gate first.

Two guards stand in for steps that are not built. The kill switch (ADR 0039 D6, step 20.2) and the
allowlist with a passing eval row (ADR 0039 D5 and D7, step 21.11e) are asserted absent. Their
tests are meant to be replaced by the real checks, not skipped.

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
APP_SERVER = REPO / "console" / "cerberus_app" / "server.py"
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
# A Bedrock call would need the SDK in a second file or a model call name, both checked below.
AWS_SDK = {"boto3", "botocore"}
AWS_SDK_FILES = {"console/cerberus_app/live.py", "console/cerberus_console/aws.py"}
# urllib.request is allowed only in the AMP reader (step 10.5a), per test_banned_calls.py.
ALLOWED_NET = {"console/cerberus_console/aws.py": {"urllib"}}
MODEL_CALL_MARKERS = ("bedrock-runtime", "invoke_model", "converse(", "converse_stream")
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


def _top_names(path: Path) -> set[str]:
    """The top-level module names a file imports, from its AST."""
    names: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            names |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
            names.add(node.module.split(".")[0])
    return names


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
    """No file the investigator reaches imports a model or network client (ADR 0039 D5, 21.11a).

    test_app_closure.py already bans boto3, botocore, socket, http, urllib, httpx and requests in
    the package files. This test adds the model SDKs (anthropic, openai, litellm, ...) and the
    other HTTP clients, and scans every repo file the package reaches, not only its own files.
    """
    files = _package_files()
    assert len(files) >= 10, "the package scan found too few files"
    reached = closure(files)
    assert (REPO / "agents" / "cerberus_agents" / "tools.py").resolve() in reached
    aws_files = set()
    for path in sorted(reached):
        rel = path.relative_to(REPO).as_posix()
        found = (_top_names(path) & MODEL_CLIENTS) - ALLOWED_NET.get(rel, set())
        assert not found, f"{rel} imports a model or network client: {found}"
        if _top_names(path) & AWS_SDK:
            aws_files.add(rel)
        text = path.read_text().lower()
        hits = [m for m in MODEL_CALL_MARKERS if m in text]
        assert not hits, f"{rel} names a model call ({hits}): step 21.11e only, behind the gates"
    assert aws_files == AWS_SDK_FILES, f"the AWS SDK moved: {sorted(aws_files)}"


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
    """The kill switch (ADR 0039 D6) is ABSENT today. Step 20.2 (cerberus_core) owns it.

    The author of 20.2 must replace this test with real kill-switch tests: the env var and the
    file are checked before every model call. This is a placeholder that fails on purpose when
    the switch appears, so it cannot pass as a skip.
    """
    for path in _package_files():
        text = path.read_text()
        for marker in ("CERBERUS_AI_OFF", ".ai-off"):
            assert marker not in text, (
                f"{path.name} names the kill switch marker {marker!r}. The kill switch belongs to "
                "step 20.2: replace this test with the real kill-switch tests (ADR 0039 D6)."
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


def test_gate_text_is_not_stale():
    """The gate wording stays in the lab README and in the milestone gate table (ADR 0041 D6)."""
    lab = (REPO / "docs" / "lab" / "README.md").read_text()
    assert "employment-agreement check" in lab, (
        "docs/lab/README.md lost the employment-agreement line"
    )
    plan = (REPO / "docs" / "plans" / "2026-12-23-console-milestones.md").read_text()
    assert "### Gates" in plan, "the gate section of the milestone file moved"
    table = plan.partition("### Gates")[2].partition("### Work that follows the gates")[0]
    rows = [
        line
        for line in table.splitlines()
        if line.startswith("|") and not line.startswith("| Gate") and not line.startswith("|---")
    ]
    assert len(rows) >= 6, f"the gate table has {len(rows)} rows: the six gates are missing"
    for keyword in ("employment-agreement", "20.2", "role PR", "money OK"):
        assert any(keyword in row for row in rows), f"the gate table lost the gate: {keyword}"
