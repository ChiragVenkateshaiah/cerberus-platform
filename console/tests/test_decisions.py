"""The owner decision marks (ADR 0045, slice S1): the route, the log, its chain, the cap, the scope.

Off by default: with no `--decisions` the route is not found and the list has no mark. With it,
each mark is one line in `<state>/decisions/decisions.jsonl`. No test calls a real model, and no
test reads the real clock: the wall time and the rate clock are injected. Repo files are read
only; a test that changes a record works on a copy.
"""

import asyncio
import hashlib
import json
import os
import re
import shutil
import stat
import sys
import threading
from datetime import UTC, datetime
from pathlib import Path

import fakes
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
from cerberus_investigator import decisions, findings, prompt, schema, scope
from cerberus_investigator import store as session_files
from cerberus_investigator.adapter import FakeAdapter

PORT = 8765
BASE = f"http://127.0.0.1:{PORT}"
TOKEN = "a1" * 32
AUTH = {schema.TOKEN_HEADER: TOKEN}
JSON = {**AUTH, "content-type": "application/json"}
LIST = "/api/inv/findings"
MARKS = "/api/inv/decisions"
WALL = datetime(2026, 12, 23, 10, 0, 0, tzinfo=UTC)
AT = "2026-12-23T10:00:00Z"
UNKNOWN_SHA = "0" * 64


@pytest.fixture(scope="module")
def data():
    return recorded.load()


@pytest.fixture(autouse=True)
def _stub_adapters_skip_the_gate(monkeypatch):
    """The stub adapter of one test has no allowlist row. test_model_gate.py tests the gate."""
    monkeypatch.setattr(
        inv_app, "gate", lambda adapter, *args, **kwargs: fakes.passed_gate(adapter)
    )


def make(data, tmp_path, adapter=None, **options):
    inv = inv_app.Investigator(
        TOKEN, session_files.Store(tmp_path / "state"), adapter or FakeAdapter(), **options
    )
    app = server.create_app(PORT, data=data, dist=tmp_path / "no-dist", investigator=inv)
    return inv, TestClient(app, base_url=BASE, raise_server_exceptions=False)


def on(data, tmp_path, **options):
    """The server with the marks on: fixed wall time and a fixed rate clock (both injectable)."""
    options.setdefault("decisions_dir", tmp_path / "state")
    options.setdefault("wall", lambda: WALL)
    options.setdefault("clock", lambda: 0.0)
    return make(data, tmp_path, **options)


def row(item_id="triage:w01"):
    return next(i for i in findings.collect()["items"] if i["id"] == item_id)


def post(client, item_id="triage:w01", mark="approved", note="", sha=None, headers=JSON, **extra):
    body = {
        "item_id": item_id,
        "item_sha256": sha or decisions.item_hash(row(item_id)),
        "mark": mark,
        "note": note,
        **extra,
    }
    return client.post(MARKS, content=json.dumps(body).encode(), headers=headers)


def listed(client, headers=AUTH):
    resp = client.get(LIST, headers=headers)
    assert resp.status_code == 200, resp.text
    schema.FindingsList.model_validate(resp.json())  # the shape the clients read
    return resp.json()


def mark_of(body, item_id="triage:w01"):
    return next(i for i in body["items"] if i["id"] == item_id)


def log_path(tmp_path) -> Path:
    return tmp_path / "state" / decisions.DIR / decisions.FILE


def log_lines(tmp_path) -> list[bytes]:
    path = log_path(tmp_path)
    return path.read_bytes().split(b"\n")[:-1] if path.exists() else []


def tree_hashes(*roots):
    """sha256 of every file under each root (a missing root gives nothing)."""
    out = {}
    for root in roots:
        for path in sorted(Path(root).rglob("*")) if Path(root).exists() else []:
            if path.is_file() and not path.is_symlink():
                out[str(path)] = hashlib.sha256(path.read_bytes()).hexdigest()
    return out


def copied(tmp_path):
    """Copies of the frozen sample and the run records, to change in a test. Reads only."""
    frozen = tmp_path / "frozen"
    runs = tmp_path / "runs"
    shutil.copytree(findings.FROZEN_DIR, frozen)
    shutil.copytree(findings.RUNS_DIR, runs)
    return frozen, runs


def mark_row(item_id="triage:w01", mark="approved", note="", sha="a" * 64):
    return {
        "v": 1,
        "at": AT,
        "item_id": item_id,
        "item_sha256": sha,
        "mark": mark,
        "note": note,
        "prev_sha256": "",
    }


def chain(*rows) -> bytes:
    """A valid log of these rows: each line holds the hash of the line before it."""
    out = b""
    prev = decisions.GENESIS
    for item in rows:
        line = decisions.canonical({**item, "prev_sha256": prev})
        out += line + b"\n"
        prev = hashlib.sha256(line).hexdigest()
    return out


def write_log(tmp_path, data: bytes, mode: int = 0o600) -> Path:
    folder = tmp_path / "state" / decisions.DIR
    folder.mkdir(parents=True, exist_ok=True)
    folder.chmod(0o700)
    path = folder / decisions.FILE
    path.write_bytes(data)
    path.chmod(mode)
    return path


def assert_ignored(client, path: Path, lines: int):
    """A damaged log: the list says so, shows no mark, and a write is refused unchanged."""
    before = path.read_bytes()
    body = listed(client)
    assert body["decisions"] is True
    assert body["marks_ignored"] is True
    assert body["marks_ignored_lines"] == lines
    assert all("owner_mark" not in item for item in body["items"])
    resp = post(client)
    assert resp.status_code == 409, resp.text
    assert resp.json()["error"] == "log_unusable"
    assert path.read_bytes() == before


# ---- off by default ----------------------------------------------------------------------


def test_route_404_with_flag_off(tmp_path, data):
    client = make(data, tmp_path)[1]
    assert client.post(MARKS, content=b"{}", headers=JSON).status_code == 404
    no_token = {"content-type": "application/json"}
    assert client.post(MARKS, content=b"{}", headers=no_token).status_code == 401
    body = listed(client)
    assert body["decisions"] is False
    assert body["marks_ignored"] is False
    assert body["marks_ignored_lines"] == 0
    assert body["scope"] == "cerberus"
    assert all("owner_mark" not in item for item in body["items"])


# ---- the route: token, Origin, media type, size, body ------------------------------------


def test_decision_route_refuses_no_token(tmp_path, data):
    client = on(data, tmp_path)[1]
    resp = client.post(MARKS, content=b"{}", headers={"content-type": "application/json"})
    assert resp.status_code == 401


def test_decision_route_refuses_bad_origin(tmp_path, data):
    client = on(data, tmp_path)[1]
    resp = post(client, headers={**JSON, "origin": "http://evil.example"})
    assert resp.status_code == 403
    assert not log_path(tmp_path).exists()


def test_decision_route_refuses_form_post(tmp_path, data):
    client = on(data, tmp_path)[1]
    headers = {**AUTH, "content-type": "application/x-www-form-urlencoded"}
    assert client.post(MARKS, content=b"a=1", headers=headers).status_code == 415


def test_decision_route_refuses_extra_keys(tmp_path, data):
    client = on(data, tmp_path)[1]
    assert post(client, owner="someone").status_code == 400
    assert not log_path(tmp_path).exists()


def test_decision_route_refuses_a_2049_byte_body(tmp_path, data):
    client = on(data, tmp_path)[1]
    assert client.post(MARKS, content=b" " * 2049, headers=JSON).status_code == 413


def test_decision_route_refuses_bad_host(tmp_path, data):
    client = on(data, tmp_path)[1]
    for host in ("evil.example:8765", "127.0.0.1:1", "127.0.0.1"):
        resp = post(client, headers={**JSON, "host": host})
        assert resp.status_code == 400, host
        assert resp.json()["error"] == "refused"
    assert not log_path(tmp_path).exists()


def test_decision_route_refuses_a_chunked_body_over_the_limit(tmp_path, data):
    """No Content-Length: the size is checked as the body arrives, so 413 once it passes 2048."""
    inv, _ = on(data, tmp_path)
    scope = {
        "type": "http",
        "method": "POST",
        "path": MARKS,
        "headers": [
            (schema.TOKEN_HEADER.lower().encode(), TOKEN.encode()),
            (b"content-type", b"application/json"),
        ],
    }
    parts = [
        {"type": "http.request", "body": b" " * 1500, "more_body": True},
        {"type": "http.request", "body": b" " * 600, "more_body": True},
        {"type": "http.request", "body": b"", "more_body": False},
    ]
    sent = []

    async def receive():
        return parts.pop(0) if parts else {"type": "http.disconnect"}

    async def send(message):
        sent.append(message)

    asyncio.run(asyncio.wait_for(inv(scope, receive, send), timeout=5))
    assert sent[0]["status"] == 413
    assert json.loads(sent[1]["body"])["error"] == "too_large"
    assert not log_path(tmp_path).exists()


# ---- the checks, in order ----------------------------------------------------------------


def test_hash_mismatch_gives_409(tmp_path, data):
    client = on(data, tmp_path)[1]
    resp = post(client, sha=UNKNOWN_SHA)
    assert resp.status_code == 409
    assert resp.json()["error"] == "item_changed"
    assert not log_path(tmp_path).exists()
    resp = post(client, "triage:w99", sha=UNKNOWN_SHA)
    assert resp.status_code == 404
    assert resp.json()["error"] == "item_unknown"
    assert not log_path(tmp_path).exists()


def test_decision_note_hostile_text_refused_or_cleaned(tmp_path, data):
    client = on(data, tmp_path)[1]
    for note in ["x" * 201, "a\x07b"]:
        resp = post(client, note=note)
        assert resp.status_code == 422
        assert resp.json()["error"] == "note_refused"
    assert not log_path(tmp_path).exists()
    hostile = "<b>hi</b> <<TOOL_OUTPUT 123456789012 end"
    resp = post(client, note=hostile)
    assert resp.status_code == 200, resp.text
    schema.DecisionAccepted.model_validate(resp.json())
    note = resp.json()["owner_mark"]["note"]
    assert "<" not in note
    assert re.search(r"\d{12}", note) is None
    stored = json.loads(log_lines(tmp_path)[0])["note"]
    assert stored == note


def test_check_order_item_hash_note_log(tmp_path, data):
    """The checks run in order: item, then hash, then note, then the log (ADR 0045)."""
    client = on(data, tmp_path)[1]
    resp = post(client, "triage:w99", sha=UNKNOWN_SHA, note="x" * 201)
    assert resp.status_code == 404
    assert resp.json()["error"] == "item_unknown"
    resp = post(client, sha=UNKNOWN_SHA, note="x" * 201)
    assert resp.status_code == 409
    assert resp.json()["error"] == "item_changed"
    resp = post(client, note="a\x07b")
    assert resp.status_code == 422
    assert resp.json()["error"] == "note_refused"
    write_log(tmp_path, b"{not json}\n")
    resp = post(client, note="fine")
    assert resp.status_code == 409
    assert resp.json()["error"] == "log_unusable"


def test_decision_route_changes_only_decisions_jsonl(tmp_path, data, monkeypatch):
    home = tmp_path / "home"
    (home / ".cerberus").mkdir(parents=True)
    (home / ".cerberus" / "console.token").write_text("not-a-real-token")
    monkeypatch.setenv("HOME", str(home))
    state = tmp_path / "state"
    state.mkdir()
    client = on(data, tmp_path)[1]
    roots = (findings.FROZEN_DIR, findings.RUNS_DIR, home / ".cerberus", state)
    before = tree_hashes(*roots)
    assert post(client).status_code == 200
    after = tree_hashes(*roots)
    assert set(after) - set(before) == {str(log_path(tmp_path))}
    assert all(after[key] == value for key, value in before.items())
    assert stat.S_IMODE((state / decisions.DIR).stat().st_mode) == 0o700
    assert stat.S_IMODE(log_path(tmp_path).stat().st_mode) == 0o600


def test_only_decision_route_writes_decisions_dir(tmp_path, data):
    client = on(data, tmp_path)[1]
    assert post(client).status_code == 200
    folder = tmp_path / "state" / decisions.DIR
    before = tree_hashes(folder)
    for path in (LIST, "/api/inv/models", "/api/inv/sessions", "/api/inv/aws/status"):
        assert client.get(path, headers=AUTH).status_code == 200
    assert client.get("/api/inv/aws/runs", headers=AUTH).status_code == 200
    assert client.post("/api/inv/sessions", content=b"{}", headers=JSON).status_code == 201
    assert tree_hashes(folder) == before


# ---- idempotence, withdraw, the file -----------------------------------------------------


def test_idempotent_repeat_adds_no_line(tmp_path, data):
    client = on(data, tmp_path)[1]
    first = post(client, note="same")
    again = post(client, note="same")
    assert first.json()["unchanged"] is False
    assert again.status_code == 200
    assert again.json()["unchanged"] is True
    assert again.json()["owner_mark"]["state"] == "current"
    assert len(log_lines(tmp_path)) == 1


def test_withdraw_adds_line(tmp_path, data):
    client = on(data, tmp_path)[1]
    post(client, note="keep")
    first_line = log_lines(tmp_path)[0]
    resp = post(client, mark="withdrawn")
    assert resp.status_code == 200
    assert resp.json()["unchanged"] is False
    assert resp.json()["owner_mark"]["mark"] == "withdrawn"
    assert resp.json()["owner_mark"]["state"] == "none"
    lines = log_lines(tmp_path)
    assert len(lines) == 2
    assert lines[0] == first_line
    assert mark_of(listed(client))["owner_mark"]["state"] == "none"


def test_withdraw_with_no_mark_writes_nothing(tmp_path, data):
    client = on(data, tmp_path)[1]
    resp = post(client, mark="withdrawn")
    assert resp.status_code == 200
    assert resp.json()["unchanged"] is True
    assert resp.json()["owner_mark"]["mark"] == "none"
    assert not (tmp_path / "state" / decisions.DIR).exists()


def test_changed_item_shows_changed(tmp_path, data, monkeypatch):
    frozen, runs = copied(tmp_path)
    monkeypatch.setattr(findings, "FROZEN_DIR", frozen)
    monkeypatch.setattr(findings, "RUNS_DIR", runs)
    client = on(data, tmp_path)[1]
    item = "review:exercise-20261007T145442Z"
    assert post(client, item).status_code == 200
    kept = log_lines(tmp_path)
    record = runs / "exercise-20261007T145442Z.json"
    value = json.loads(record.read_text())
    value["status"] = "failed"  # changes the review row (probed in the slice plan)
    record.write_text(json.dumps(value))
    body = listed(client)
    assert mark_of(body, item)["owner_mark"]["state"] == "changed"
    assert log_lines(tmp_path) == kept


def test_marks_survive_restart(tmp_path, data):
    client = on(data, tmp_path)[1]
    post(client, note="kept")
    again = on(data, tmp_path)[1]
    owner = mark_of(listed(again))["owner_mark"]
    assert owner == {"mark": "approved", "at": AT, "note": "kept", "state": "current"}


def test_the_rate_cap_is_thirty_in_a_minute(tmp_path, data):
    clock = {"t": 0.0}
    client = on(data, tmp_path, clock=lambda: clock["t"])[1]
    for _ in range(30):
        assert post(client).status_code == 200
    assert post(client).status_code == 429
    clock["t"] = 61.0
    assert post(client).status_code == 200


def test_two_concurrent_marks_one_200_one_409(tmp_path, data, monkeypatch):
    client = on(data, tmp_path)[1]
    real_append = decisions.append
    entered = threading.Event()
    release = threading.Event()

    def held(*args, **kwargs):
        entered.set()
        release.wait(10)
        return real_append(*args, **kwargs)

    monkeypatch.setattr(decisions, "append", held)
    result = {}
    worker = threading.Thread(target=lambda: result.update(first=post(client, "triage:w01")))
    worker.start()
    assert entered.wait(10)
    second = post(client, "triage:w02")
    release.set()
    worker.join(10)
    assert {result["first"].status_code, second.status_code} == {200, 409}
    assert second.json()["error"] == "marks_busy"
    assert len(log_lines(tmp_path)) == 1


def test_a_lock_held_by_hand_gives_marks_busy(tmp_path, data):
    inv, client = on(data, tmp_path)
    assert inv._decision_lock.acquire(blocking=False)
    try:
        resp = post(client)
    finally:
        inv._decision_lock.release()
    assert resp.status_code == 409
    assert resp.json()["error"] == "marks_busy"


def test_cancelled_request_keeps_lock_until_worker_ends(tmp_path, data, monkeypatch):
    """A cancelled request does not free the mark lock; the worker frees it when it ends.

    The test client cannot cancel one request, so this runs the handler's steps by hand: the lock
    is taken, then the worker runs on a thread while the request is gone (as after a cancel).
    """
    inv, client = on(data, tmp_path)
    real_append = decisions.append
    entered = threading.Event()
    release = threading.Event()

    def held(*args, **kwargs):
        entered.set()
        release.wait(10)
        return real_append(*args, **kwargs)

    monkeypatch.setattr(decisions, "append", held)
    body = schema.DecisionRequest(
        item_id="triage:w01", item_sha256=decisions.item_hash(row()), mark="approved", note=""
    )
    assert inv._decision_lock.acquire(blocking=False)
    worker = threading.Thread(target=inv._mark_locked, args=(body,))
    worker.start()
    assert entered.wait(10)
    blocked = post(client, "triage:w02")
    assert blocked.status_code == 409
    assert blocked.json()["error"] == "marks_busy"
    release.set()
    worker.join(10)
    assert not inv._decision_lock.locked()
    assert post(client, "triage:w02").status_code == 200
    assert len(log_lines(tmp_path)) == 2


# ---- the log: damaged, linked, oversize, full --------------------------------------------


def test_log_bad_mode_or_owner_ignored(tmp_path, data, monkeypatch):
    client = on(data, tmp_path)[1]
    assert post(client).status_code == 200
    path = log_path(tmp_path)
    path.chmod(0o644)  # not read at all: no line is counted
    assert_ignored(client, path, lines=0)
    path.chmod(0o600)
    monkeypatch.setattr(os, "getuid", lambda: os.geteuid() + 1)
    assert_ignored(client, path, lines=0)


def test_log_symlinked_folder_or_file_ignored(tmp_path, data):
    client = on(data, tmp_path)[1]
    real = tmp_path / "elsewhere"
    real.mkdir(mode=0o700)
    (real / decisions.FILE).write_bytes(chain(mark_row()))
    (real / decisions.FILE).chmod(0o600)
    (tmp_path / "state").mkdir(exist_ok=True)
    folder = tmp_path / "state" / decisions.DIR
    folder.symlink_to(real)
    assert_ignored(client, real / decisions.FILE, lines=0)
    folder.unlink()
    folder.mkdir(mode=0o700)
    link = folder / decisions.FILE
    link.symlink_to(real / decisions.FILE)
    assert_ignored(client, real / decisions.FILE, lines=0)


def test_log_oversize_ignored(tmp_path, data):
    path = write_log(tmp_path, b"\n" * decisions.MAX_BYTES)
    assert_ignored(on(data, tmp_path)[1], path, lines=0)


BAD_LINES = {
    "bad json": b"{not json}\n",
    "extra key": decisions.canonical({**mark_row(), "owner": "x", "prev_sha256": decisions.GENESIS})
    + b"\n",
    "bad hash": decisions.canonical({**mark_row(sha="xyz"), "prev_sha256": decisions.GENESIS})
    + b"\n",
    "bad mark": decisions.canonical({**mark_row(mark="shipped"), "prev_sha256": decisions.GENESIS})
    + b"\n",
    "bad time": decisions.canonical(
        {**mark_row(), "at": "23/12/2026", "prev_sha256": decisions.GENESIS}
    )
    + b"\n",
    "duplicate key": b'{"v":1,"v":1,"at":"x","mark":"approved"}\n',
    "over 1 KiB": b'{"x":"' + b"a" * 1100 + b'"}\n',
}


@pytest.mark.parametrize("bad", sorted(BAD_LINES))
def test_log_bad_line_ignored(tmp_path, data, bad):
    path = write_log(tmp_path, BAD_LINES[bad])
    assert_ignored(on(data, tmp_path)[1], path, lines=1)


def test_log_with_five_thousand_lines_is_ignored(tmp_path, data, monkeypatch):
    monkeypatch.setattr(decisions, "MAX_BYTES", 10 * 1048576)  # isolate the line rule
    rows = [mark_row() for _ in range(decisions.MAX_LINES)]
    path = write_log(tmp_path, chain(*rows))
    assert_ignored(on(data, tmp_path)[1], path, lines=decisions.MAX_LINES)


def test_log_broken_chain_ignored(tmp_path, data):
    first = decisions.canonical({**mark_row(), "prev_sha256": decisions.GENESIS})
    second = decisions.canonical({**mark_row("triage:w02"), "prev_sha256": "b" * 64})
    path = write_log(tmp_path, first + b"\n" + second + b"\n")
    assert_ignored(on(data, tmp_path)[1], path, lines=2)


def test_log_planted_hostile_note_ignored(tmp_path, data):
    """A valid chain whose note is not clean text is ignored (row 38); a cleaned note is not."""
    client = on(data, tmp_path)[1]
    assert post(client, note="<b>hi</b> 123456789012").status_code == 200
    assert listed(client)["marks_ignored"] is False  # the app's own note reads back clean
    for note in ("<script>", "id 123456789012"):
        path = write_log(tmp_path, chain(mark_row(note=note)))
        assert_ignored(on(data, tmp_path)[1], path, lines=1)


def test_log_fifo_refused(tmp_path, data):
    """A FIFO at the log path is refused on read and on write; neither one hangs (row 38)."""
    folder = tmp_path / "state" / decisions.DIR
    folder.mkdir(parents=True)
    folder.chmod(0o700)
    os.mkfifo(folder / decisions.FILE, 0o600)
    client = on(data, tmp_path)[1]
    assert decisions.read(tmp_path / "state").valid is False
    outcome = {}

    def post_mark():
        outcome["resp"] = post(client, note="fifo")

    def append_mark():
        try:
            decisions.append(
                tmp_path / "state", decisions.Marks(), "triage:w01", "a" * 64, "approved", "", WALL
            )
        except decisions.DecisionError as exc:
            outcome["reason"] = exc.reason

    for target in (post_mark, append_mark):  # a timeout guard: a hang fails, not blocks
        worker = threading.Thread(target=target, daemon=True)
        worker.start()
        worker.join(10)
        assert not worker.is_alive(), f"{target.__name__} hung on a FIFO"
    assert outcome["resp"].status_code == 409
    assert outcome["resp"].json()["error"] == "log_unusable"
    assert outcome["reason"] == "unusable"


def test_log_full_refuses_the_write_that_reaches_the_cap(tmp_path, data, monkeypatch):
    # The 1 MiB cap is reached first with real lines, so the test raises that cap to isolate
    # the line cap (5000 lines, the write that would make the 5000th is refused).
    monkeypatch.setattr(decisions, "MAX_BYTES", 10 * 1048576)
    rows = [mark_row() for _ in range(decisions.MAX_LINES - 2)]
    path = write_log(tmp_path, chain(*rows))
    client = on(data, tmp_path)[1]
    assert post(client, "triage:w02").status_code == 200  # line 4999: allowed
    before = path.read_bytes()
    resp = post(client, "triage:w03")  # line 5000: refused
    assert resp.status_code == 409
    assert resp.json()["error"] == "log_full"
    assert path.read_bytes() == before
    assert listed(client)["marks_ignored"] is False


# ---- two bounded surfaces: the scope and the container -----------------------------------


def test_scope_defaults_to_cerberus_and_generic_is_refused_in_container(
    tmp_path, monkeypatch, capsys
):
    home = tmp_path / "home"
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    assert scope.DEFAULT == "cerberus"
    assert scope.SCOPES == ("cerberus", "generic")
    with pytest.raises(ValueError):
        scope.parse("other")
    # the argparse choices of the server are the scope names (a literal, so no import)
    for name in scope.SCOPES:
        assert server.main(["--scope", name, "--decisions"]) == 2
        assert "--decisions needs --investigator." in capsys.readouterr().err
    with pytest.raises(SystemExit):
        server.main(["--scope", "other"])
    assert server.main(["--container", "--decisions"]) == 2
    assert "decision marks are not allowed in container mode." in capsys.readouterr().err
    assert server.main(["--container", "--investigator", "--scope", "generic"]) == 2
    text = "the generic scope is not allowed in container mode."
    assert text in capsys.readouterr().err
    assert server.main(["--decisions"]) == 2
    assert "--decisions needs --investigator." in capsys.readouterr().err
    config = home / ".config" / "cerberus" / "cerberus.json"  # the flag alone cannot widen
    config.parent.mkdir(parents=True)
    config.write_text('{"scope":"generic"}')
    config.chmod(0o600)
    assert server.main(["--investigator", "--decisions", "--scope", "generic"]) == 2
    assert "decision marks need the cerberus scope." in capsys.readouterr().err
    assert not (home / ".cerberus").exists()


def test_scope_and_decisions_are_not_in_the_image():
    for rel in ("console/Dockerfile", "console/Dockerfile.dockerignore"):
        text = (REPO / rel).read_text()
        assert "decisions" not in text
        assert "scope" not in text


# ---- the model path never sees a note ----------------------------------------------------


class Recording(FakeAdapter):
    def __init__(self):
        super().__init__()
        self.seen = []

    def complete(self, system, history, tools, max_output_tokens):
        self.seen.append((system, history))
        return super().complete(system, history, tools, max_output_tokens)


def test_canary_note_never_reaches_fake_adapter(tmp_path, data):
    canary = "CANARY-9d2f-note"
    adapter = Recording()
    inv, client = on(data, tmp_path, adapter=adapter)
    assert post(client, note=canary).status_code == 200
    sid = client.post("/api/inv/sessions", content=b"{}", headers=JSON).json()["session_id"]
    body = json.dumps({"message": "why was the last run slow?"}).encode()
    resp = client.post(f"/api/inv/sessions/{sid}/turns", content=body, headers=JSON)
    assert resp.status_code == 202, resp.text
    client.get(f"/api/inv/sessions/{sid}/events", headers=AUTH)  # the turn ends first
    assert adapter.seen
    assert canary not in json.dumps(adapter.seen, ensure_ascii=False)
    assert inv.store.records(sid)[0]["prompt_sha256"] == prompt.PROMPT_SHA256


# ---- the hash the list serves (ADR 0045 D4) ----------------------------------------------


def test_list_items_carry_item_sha256_when_on(tmp_path, data):
    body = listed(on(data, tmp_path)[1])
    assert body["items"]
    for item in body["items"]:
        assert len(item["item_sha256"]) == 64
        assert item["item_sha256"] == decisions.item_hash(item)


def test_list_items_have_no_item_sha256_when_off(tmp_path, data):
    body = listed(make(data, tmp_path)[1])
    assert body["items"]
    assert all("item_sha256" not in item for item in body["items"])


def test_posted_hash_from_the_list_is_accepted(tmp_path, data):
    client = on(data, tmp_path)[1]
    item = mark_of(listed(client))
    body = {"item_id": item["id"], "item_sha256": item["item_sha256"], "mark": "approved"}
    resp = client.post(MARKS, content=json.dumps(body).encode(), headers=JSON)
    assert resp.status_code == 200, resp.text
    assert resp.json()["unchanged"] is False


def test_item_hash_ignores_owner_mark_and_item_sha256():
    base = row()
    marked = {**base, "owner_mark": {"mark": "approved"}, "item_sha256": UNKNOWN_SHA}
    assert decisions.item_hash(marked) == decisions.item_hash(base)
    assert decisions.item_hash({**base, "note": "changed"}) != decisions.item_hash(base)
