"""The read-only route `GET /api/inv/rules` (ADR 0046 D7, S2): the flag, the token, the file states,
the session's hash and label, and no write. Fake model only; no real network.

Needs FastAPI like the other investigator tests: CI sets CERBERUS_REQUIRE_APP=1, so a missing
package fails the step rather than skipping the file. The loader: test_house_rules.py. The turn
and the live path: test_house_rules_app.py.
"""

import hashlib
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
from starlette.testclient import TestClient

from cerberus_app import data as recorded
from cerberus_app import server
from cerberus_investigator import app as inv_app
from cerberus_investigator import house_rules, schema
from cerberus_investigator import store as session_files
from cerberus_investigator.adapter import FakeAdapter
from cerberus_investigator.prompt import PROMPT_SHA256

PORT = 8765
BASE = f"http://127.0.0.1:{PORT}"
TOKEN = "d4" * 32
AUTH = {schema.TOKEN_HEADER: TOKEN}
RULES = "/api/inv/rules"
LINE = "- Cite the evidence id you used."
GOOD = f"cerberus-house-rules v1\n{LINE}\n"
ABSENT_KEYS = {"ok", "state", "sha256", "text", "session"}
ZERO = "sha256:" + "0" * 64


@pytest.fixture(autouse=True)
def home_in_temp(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()


@pytest.fixture(scope="module")
def data():
    return recorded.load()


def make(data, tmp_path, *, rules=True):
    """A server with the house rules route on (`rules=True`) or off, over a temp state folder."""
    state = tmp_path / "state"
    store = session_files.Store(state)
    inv = inv_app.Investigator(
        TOKEN, store, FakeAdapter(), house_rules_dir=state if rules else None
    )
    app = server.create_app(PORT, data=data, dist=tmp_path / "no-dist", investigator=inv)
    return inv, state, store, TestClient(app, base_url=BASE, raise_server_exceptions=False)


def write_file(state, text, mode=0o600):
    path = state / house_rules.FILE
    path.write_bytes(text.encode("ascii"))
    os.chmod(path, mode)
    return path


def tree_hashes(root):
    """sha256 of every file under `root` (a missing root gives nothing)."""
    out = {}
    for path in sorted(Path(root).rglob("*")) if Path(root).exists() else []:
        if path.is_file() and not path.is_symlink():
            out[str(path)] = hashlib.sha256(path.read_bytes()).hexdigest()
    return out


def get(client, query="", headers=AUTH):
    return client.get(RULES + query, headers=headers)


# ---- the flag and the token -----------------------------------------------------------------


def test_the_route_is_absent_without_the_flag(data, tmp_path):
    _, state, _, client = make(data, tmp_path, rules=False)
    write_file(state, GOOD)
    resp = get(client)
    assert resp.status_code == 404
    assert resp.json() == {"ok": False, "error": "not_found", "text": "Not found."}
    assert client.post(RULES, headers=AUTH, json={}).status_code == 404


def test_the_route_answers_when_the_flag_is_on(data, tmp_path):
    _, _, _, client = make(data, tmp_path, rules=True)
    assert get(client).status_code == 200


def test_the_route_needs_the_token(data, tmp_path):
    _, _, _, client = make(data, tmp_path)
    assert client.get(RULES).status_code == 401
    assert get(client, headers={schema.TOKEN_HEADER: "d4" * 31}).status_code == 401


def test_the_route_refuses_a_bad_origin_and_a_bad_host(data, tmp_path):
    _, _, _, client = make(data, tmp_path)
    assert get(client, headers={**AUTH, "origin": "http://evil.example"}).status_code == 403
    assert get(client, headers={**AUTH, "host": "evil.example:8765"}).status_code == 400


def test_the_route_refuses_a_method_other_than_get(data, tmp_path):
    _, _, _, client = make(data, tmp_path)
    resp = client.post(RULES, headers=AUTH, json={})
    assert resp.status_code == 405
    assert resp.headers["allow"] == "GET"


# ---- the file states ------------------------------------------------------------------------


def test_an_absent_file_gives_the_fixed_absent_answer(data, tmp_path):
    _, _, _, client = make(data, tmp_path)
    body = get(client).json()
    assert body == {"ok": True, "state": "absent", "sha256": "absent", "text": "", "session": {}}


def test_a_present_file_gives_its_text_and_its_hash(data, tmp_path):
    _, state, _, client = make(data, tmp_path)
    write_file(state, GOOD)
    body = get(client).json()
    assert set(body) == ABSENT_KEYS
    assert body["state"] == "present"
    assert body["text"] == GOOD
    assert body["sha256"] == "sha256:" + hashlib.sha256(GOOD.encode("ascii")).hexdigest()
    assert "reason" not in body


@pytest.mark.parametrize(
    "mode,reason",
    [(0o644, "mode"), (0o600, "header")],
)
def test_a_refused_file_gives_absent_with_a_reason_and_no_text(data, tmp_path, mode, reason):
    _, state, _, client = make(data, tmp_path)
    text = GOOD if reason == "mode" else "not the header\n" + LINE + "\n"
    write_file(state, text, mode=mode)
    body = get(client).json()
    assert body["state"] == "absent"
    assert body["reason"] == reason
    assert body["sha256"] == "absent"
    assert body["text"] == ""


def test_a_file_with_a_secret_is_refused_as_masked_and_shows_no_text(data, tmp_path):
    _, state, _, client = make(data, tmp_path)
    write_file(state, "cerberus-house-rules v1\n- key AKIAABCDEFGHIJKLMNOP here\n")
    body = get(client).json()
    assert body["reason"] == "masked"
    assert body["text"] == ""
    assert "AKIA" not in json.dumps(body)


def test_the_file_is_read_again_on_each_call(data, tmp_path):
    _, state, _, client = make(data, tmp_path)
    write_file(state, GOOD)
    first = get(client).json()
    edited = GOOD + "- Say when evidence is missing.\n"
    write_file(state, edited)
    second = get(client).json()
    assert first["text"] == GOOD
    assert second["text"] == edited
    assert second["sha256"] != first["sha256"]


def test_the_answer_never_holds_the_path_or_the_home(data, tmp_path):
    _, state, _, client = make(data, tmp_path)
    write_file(state, GOOD)
    raw = get(client).text
    assert str(tmp_path) not in raw
    assert house_rules.FILE not in raw


# ---- the session query ----------------------------------------------------------------------


def test_a_session_with_an_absent_record_has_absent_hash_and_label(data, tmp_path):
    _, _, store, client = make(data, tmp_path)
    sid = store.create(FakeAdapter().id, PROMPT_SHA256, house=("absent", ""))
    body = get(client, f"?session={sid}").json()
    assert body["session"] == {"sha256": "absent", "label": "absent"}


def test_a_session_with_a_present_record_and_no_turn_has_no_label(data, tmp_path):
    _, state, store, client = make(data, tmp_path)
    write_file(state, GOOD)
    sha = "sha256:" + hashlib.sha256(GOOD.encode("ascii")).hexdigest()
    sid = store.create(FakeAdapter().id, PROMPT_SHA256, house=(sha, GOOD))
    body = get(client, f"?session={sid}").json()
    assert body["session"] == {"sha256": sha}


@pytest.mark.parametrize(
    "label",
    ["present, sent", "present, not sent (no eval row)"],
)
def test_a_session_label_of_its_last_turn_is_shown(data, tmp_path, label):
    inv, state, store, client = make(data, tmp_path)
    write_file(state, GOOD)
    sha = "sha256:" + hashlib.sha256(GOOD.encode("ascii")).hexdigest()
    sid = store.create(FakeAdapter().id, PROMPT_SHA256, house=(sha, GOOD))
    inv._sessions.setdefault(sid, inv_app._Session()).house_label = label
    body = get(client, f"?session={sid}").json()
    assert body["session"] == {"sha256": sha, "label": label}


def test_the_session_hash_comes_from_the_record_not_from_the_file(data, tmp_path):
    _, state, store, client = make(data, tmp_path)
    write_file(state, GOOD)
    sid = store.create(FakeAdapter().id, PROMPT_SHA256, house=(ZERO, "other text"))
    body = get(client, f"?session={sid}").json()
    assert body["session"]["sha256"] == ZERO
    assert body["sha256"] == "sha256:" + hashlib.sha256(GOOD.encode("ascii")).hexdigest()


def test_a_session_without_a_record_has_no_hash_and_no_label(data, tmp_path):
    _, _, store, client = make(data, tmp_path)
    sid = store.create(FakeAdapter().id, PROMPT_SHA256)
    assert get(client, f"?session={sid}").json()["session"] == {}


@pytest.mark.parametrize(
    "query",
    ["?session=zz", "?session=", "?session=" + "A" * 32, "?session=" + "a" * 31, "?other=1"],
)
def test_a_bad_session_id_or_another_query_name_is_refused(data, tmp_path, query):
    _, _, _, client = make(data, tmp_path)
    resp = get(client, query)
    assert resp.status_code == 400
    assert resp.json()["error"] == "refused"


def test_an_unknown_session_is_not_found(data, tmp_path):
    _, _, _, client = make(data, tmp_path)
    resp = get(client, "?session=" + "b" * 32)
    assert resp.status_code == 404
    assert resp.json()["error"] == "not_found"


def test_a_repeated_session_name_is_refused(data, tmp_path):
    _, _, store, client = make(data, tmp_path)
    sid = store.create(FakeAdapter().id, PROMPT_SHA256)
    assert get(client, f"?session={sid}&session={sid}").status_code == 400


# ---- no write, fixed schema -----------------------------------------------------------------


def test_the_route_writes_nothing(data, tmp_path):
    _, state, store, client = make(data, tmp_path)
    write_file(state, GOOD)
    sid = store.create(FakeAdapter().id, PROMPT_SHA256, house=("absent", ""))
    before = tree_hashes(state)
    get(client)
    get(client, f"?session={sid}")
    get(client, "?session=" + "c" * 32)
    get(client, "?session=zz")
    assert tree_hashes(state) == before


def test_the_answer_has_exactly_the_fixed_keys(data, tmp_path):
    _, state, store, client = make(data, tmp_path)
    write_file(state, GOOD)
    sid = store.create(FakeAdapter().id, PROMPT_SHA256, house=("absent", ""))
    body = get(client, f"?session={sid}").json()
    assert set(body) == ABSENT_KEYS
    assert set(body["session"]) <= {"sha256", "label"}


def test_the_answer_matches_the_documented_shape(data, tmp_path):
    _, state, store, client = make(data, tmp_path)
    write_file(state, GOOD)
    sid = store.create(FakeAdapter().id, PROMPT_SHA256, house=("absent", ""))
    body = get(client, f"?session={sid}").json()
    checked = schema.RulesView.model_validate(body)
    assert checked.state == "present"
    assert checked.session.label == "absent"
