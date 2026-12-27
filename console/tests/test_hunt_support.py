"""Shared helpers of the test_hunt_* files (tester lane T2). It holds no test.

The hunt files try to break the investigator server: hostile requests, hostile session files,
concurrency. They use the fake model, a temp HOME and a temp state folder. No AWS, no network:
`block_outside_loopback` refuses any connect that is not 127.0.0.1 (a real server on loopback is
used only where the HTTP framing itself is the target).
"""

# The `data` fixture is a test parameter, which ruff reads as a redefinition (F811).
# ruff: noqa: F811
import hashlib
import json
import os
import socket
import sys
import threading
import time
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")
    pytest.importorskip("uvicorn")

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
# ruff: noqa: E402  (the imports below need the agents and console paths)

import uvicorn
from starlette.testclient import TestClient

from cerberus_app import data as recorded
from cerberus_app import server
from cerberus_investigator import app as inv_app
from cerberus_investigator import schema, store
from cerberus_investigator.adapter import FakeAdapter

PORT = 8765
BASE = f"http://127.0.0.1:{PORT}"
TOKEN = "d4" * 32
AUTH = {schema.TOKEN_HEADER: TOKEN}
JSON = {**AUTH, "content-type": "application/json"}
UNKNOWN = "0" * 32
# A text that no input may bring back in a refusal.
MARK = "ZQXMARK7HOSTILE"

_REAL_CONNECT = socket.socket.connect


def _guarded_connect(self, address):
    if self.family == socket.AF_INET and address[0] != "127.0.0.1":
        raise OSError("hunt: only loopback is allowed")
    if self.family == socket.AF_INET6:
        raise OSError("hunt: only loopback is allowed")
    return _REAL_CONNECT(self, address)


@pytest.fixture(autouse=True)
def block_outside_loopback(monkeypatch):
    monkeypatch.setattr(socket.socket, "connect", _guarded_connect)


@pytest.fixture(autouse=True)
def tmp_home(tmp_path, monkeypatch):
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    return home


@pytest.fixture(scope="session")
def data():
    return recorded.load()


def tree_hash(*roots) -> dict:
    """path -> (sha256, mode) of every file, link and folder under each root."""
    out = {}
    for root in roots:
        root = Path(root)
        if not root.exists():
            continue
        for path in [root, *sorted(root.rglob("*"))]:
            info = path.lstat()
            if path.is_symlink():
                out[str(path)] = ("link", os.readlink(path))
            elif path.is_file():
                out[str(path)] = (hashlib.sha256(path.read_bytes()).hexdigest(), info.st_mode)
            else:
                out[str(path)] = ("dir", info.st_mode)
    return out


def make(data, tmp_path, adapter=None, **options):
    """(investigator, TestClient, state dir). The state dir is under tmp_path."""
    state = tmp_path / "state"
    inv = inv_app.Investigator(TOKEN, store.Store(state), adapter or FakeAdapter(), **options)
    app = server.create_app(PORT, data=data, dist=tmp_path / "no-dist", investigator=inv)
    return inv, TestClient(app, base_url=BASE, raise_server_exceptions=False), state


def new_session(client, model=None) -> str:
    body = b"{}" if model is None else json.dumps({"model": model}).encode()
    resp = client.post("/api/inv/sessions", content=body, headers=JSON)
    assert resp.status_code == 201, resp.text
    return resp.json()["session_id"]


def send(client, sid, message="why was the last run slow?", **extra):
    body = json.dumps({"message": message, **extra}).encode()
    return client.post(f"/api/inv/sessions/{sid}/turns", content=body, headers=JSON)


def wait_idle(client, sid, seconds=10.0):
    """Wait until the session is not busy (read from the history route)."""
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        resp = client.get(f"/api/inv/sessions/{sid}/history?limit=1", headers=AUTH)
        if resp.status_code == 200 and resp.json()["busy"] is False:
            return resp.json()
        time.sleep(0.01)
    raise AssertionError("the session stayed busy")


def stream_events(client, sid) -> list[dict]:
    resp = client.get(f"/api/inv/sessions/{sid}/events", headers=AUTH)
    assert resp.status_code == 200
    out = []
    for frame in resp.text.split("\n\n")[:-1]:
        _, _, body = frame.split("\n")
        out.append(json.loads(body.removeprefix("data: ")))
    return out


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class RealServer:
    """A uvicorn server on 127.0.0.1 in a thread, for the tests of HTTP framing."""

    def __init__(self, data, tmp_path, **options):
        self.port = free_port()
        state = tmp_path / "state"
        self.state = state
        self.inv = inv_app.Investigator(
            TOKEN, store.Store(state), options.pop("adapter", None) or FakeAdapter(), **options
        )
        app = server.create_app(
            self.port, data=data, dist=tmp_path / "no-dist", investigator=self.inv
        )
        config = uvicorn.Config(
            app,
            host="127.0.0.1",
            port=self.port,
            log_level="critical",
            lifespan="off",
            access_log=False,
            server_header=False,
            proxy_headers=False,
            ws="none",
        )
        self.server = uvicorn.Server(config)
        self.thread = threading.Thread(target=self.server.run, daemon=True)

    def __enter__(self):
        self.thread.start()
        deadline = time.monotonic() + 10
        while not self.server.started:
            assert time.monotonic() < deadline
            time.sleep(0.01)
        return self

    def __exit__(self, *exc):
        self.server.should_exit = True
        self.thread.join(timeout=10)

    def raw(self, payload: bytes, *, read=True, timeout=5.0) -> bytes:
        """Send raw bytes on a new connection and return what comes back (until close)."""
        with socket.create_connection(("127.0.0.1", self.port), timeout=timeout) as sock:
            sock.sendall(payload)
            if not read:
                return b""
            sock.settimeout(timeout)
            chunks = []
            try:
                while True:
                    chunk = sock.recv(65536)
                    if not chunk:
                        break
                    chunks.append(chunk)
            except (TimeoutError, OSError):
                pass
            return b"".join(chunks)
