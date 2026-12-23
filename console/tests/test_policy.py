"""The read-only tool policy (card 21.20s, PR 1): the route, the limits, the flags, the fixed text.

The view describes the code. The tests pin the nine model tools and the eight gated functions, so
a new tool or a gated function fails here until the view and the test are both updated. No test
calls a real model. A planted run record and a planted query label show that no file text enters
the body.
"""

import json
import os
import re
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

from cerberus_app import data as recorded
from cerberus_app import server
from cerberus_investigator import app as inv_app
from cerberus_investigator import context, loop, schema
from cerberus_investigator import store as session_files
from cerberus_investigator.adapter import FakeAdapter

PORT = 8765
BASE = f"http://127.0.0.1:{PORT}"
TOKEN = "a1" * 32
AUTH = {schema.TOKEN_HEADER: TOKEN}
POLICY = "/api/inv/policy"
TOOLS = [
    "status",
    "runs",
    "run",
    "cost",
    "dq",
    "slo",
    "review",
    "queries_list",
    "query",
]
GATED = [
    "shell",
    "file edit or write",
    "plugins and custom tools",
    "client-side mcp",
    "more than one provider",
    "rules file or user agents",
    "hosted share",
    "cookie pairing",
]


@pytest.fixture(scope="module")
def data():
    return recorded.load()


def make(data, tmp_path, **options):
    inv = inv_app.Investigator(
        TOKEN, session_files.Store(tmp_path / "state"), FakeAdapter(), **options
    )
    app = server.create_app(PORT, data=data, dist=tmp_path / "no-dist", investigator=inv)
    return inv, TestClient(app, base_url=BASE, raise_server_exceptions=False)


@pytest.fixture()
def built(data, tmp_path):
    return make(data, tmp_path)


def body_of(client, headers=AUTH):
    resp = client.get(POLICY, headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


def rows_of(body, kind):
    return [r for r in body["rows"] if r["kind"] == kind]


def test_policy_route_lists_the_nine_tools(built):
    _, client = built
    body = body_of(client)
    assert [r["name"] for r in rows_of(body, "tool")] == TOOLS
    assert all(r["allowed"] is True for r in rows_of(body, "tool"))
    assert all(
        r["reason"].startswith("recorded data, aggregates only") for r in rows_of(body, "tool")
    )


def test_policy_tool_notes_are_fixed(built):
    _, client = built
    tools = {r["name"]: r["reason"] for r in rows_of(body_of(client), "tool")}
    assert tools["query"].endswith("no reader, answers unavailable")
    assert tools["status"].endswith("offline")
    assert tools["run"].endswith("offline")
    assert tools["runs"] == "recorded data, aggregates only"


def test_policy_limits_equal_the_loop_constants(built):
    _, client = built
    limits = body_of(client)["limits"]
    assert limits == {
        "calls_per_turn": loop.MAX_TOOL_CALLS,
        "result_bytes": loop.MAX_TOOL_BYTES,
        "turn_result_tokens": context.TURN_TOOL_TOKENS,
        "calls_per_session": loop.MAX_MODEL_CALLS,
        "arguments": loop.MAX_ARGUMENTS,
        "message_bytes": loop.MAX_MESSAGE_BYTES,
    }
    assert limits["calls_per_turn"] == 3 and limits["result_bytes"] == 16 * 1024


def test_policy_refuses_no_token(built):
    _, client = built
    assert client.get(POLICY).status_code == 401
    assert client.get(POLICY, headers={schema.TOKEN_HEADER: "a1" * 31}).status_code == 401


def test_policy_refuses_bad_origin(built):
    _, client = built
    resp = client.get(POLICY, headers={**AUTH, "origin": "http://evil.example"})
    assert resp.status_code == 403


def test_policy_refuses_bad_host(built):
    _, client = built
    for host in ("evil.example:8765", "127.0.0.1:1", "127.0.0.1"):
        assert client.get(POLICY, headers={**AUTH, "host": host}).status_code == 400


def test_policy_refuses_a_query_string(built):
    _, client = built
    assert client.get(f"{POLICY}?x=1", headers=AUTH).status_code == 400
    assert client.get(f"{POLICY}?", headers=AUTH).status_code == 200  # an empty query is no query


def test_policy_post_is_not_allowed(built):
    _, client = built
    resp = client.post(POLICY, headers={**AUTH, "content-type": "application/json"}, content=b"{}")
    assert resp.status_code == 405
    assert resp.headers["allow"] == "GET"


def test_policy_text_is_fixed_ascii(built):
    _, client = built
    resp = client.get(POLICY, headers=AUTH)
    for row in body_of(client)["rows"]:
        assert re.fullmatch(r"[ -~]+", row["reads"]), row
        assert re.fullmatch(r"[ -~]+", row["reason"]), row
        # The server does not validate its own reply: this test holds the schema bounds (name pattern, length caps).
        assert re.fullmatch(r"[a-z_ -]{1,40}", row["name"]), row
        assert 1 <= len(row["reads"]) <= 160, row
        assert 1 <= len(row["reason"]) <= 120, row
    assert not re.search(r"\d{12}", resp.text)


def test_policy_ignores_run_and_query_files(data, tmp_path):
    """A planted run record and a planted query label never appear in the body (card 21.20s)."""
    from cerberus_investigator.loop import build_registry

    runs = tmp_path / "runs"
    runs.mkdir()
    (runs / "planted.json").write_text(json.dumps({"run_id": "PLANTED-RUN-7731"}))
    queries = tmp_path / "status.json"
    text = (REPO / "observability" / "queries" / "status.json").read_text(encoding="utf-8")
    queries.write_text(text.replace('"label": "Last run"', '"label": "PLANTED-LABEL-7731"', 1))
    inv, client = make(
        data,
        tmp_path,
        registry_factory=lambda: build_registry(runs_dir=runs, queries_file=queries),
    )
    resp = client.get(POLICY, headers=AUTH)
    assert resp.status_code == 200
    assert "PLANTED-RUN-7731" not in resp.text
    assert "PLANTED-LABEL-7731" not in resp.text


def test_policy_flags_follow_the_server(data, tmp_path):
    _, client = make(data, tmp_path)
    body = body_of(client)
    assert body["live"] is False and body["decisions"] is False
    assert body["scope"] == "cerberus"
    _, client = make(
        data,
        tmp_path / "on",
        live=object(),
        decisions_dir=tmp_path / "on" / "state",
        scope="generic",
    )
    body = body_of(client)
    assert body["live"] is True and body["decisions"] is True
    assert body["scope"] == "generic"


def test_policy_gated_rows_are_all_off(built):
    _, client = built
    body = body_of(client)
    gated = rows_of(body, "gated")
    assert [r["name"] for r in gated] == GATED
    assert all(r["allowed"] is False for r in gated)
    assert all(r["reason"] == "off: needs its own ADR (ADR 0043 D3)" for r in gated)
    marks = rows_of(body, "mark")
    assert len(marks) == 1 and marks[0]["allowed"] is False
    assert marks[0]["reason"] == "not a model tool; record only; needs --decisions"
