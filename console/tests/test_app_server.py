"""The local app server (ADR 0037; step 21.2): headers, Host and Origin, ids, bind, hostile input.

Needs FastAPI (console/requirements-app-test.txt). Without it the tests skip, so `make verify`
works on a machine that has not installed it. CI sets CERBERUS_REQUIRE_APP=1, and then a missing
FastAPI is a failure, not a skip.
"""

import contextlib
import fnmatch
import http.client
import json
import os
import socket
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import quote

import hostile
import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")
    pytest.importorskip("uvicorn")

import uvicorn
from starlette.testclient import TestClient

from cerberus_app import data as recorded
from cerberus_app import server
from cerberus_app.server import (
    FORBIDDEN,
    NOT_ALLOWED,
    NOT_FOUND,
    REFUSED,
    UNAVAILABLE,
    create_app,
)
from cerberus_app.server import _wire as wire

PORT = 8765
ALL_INTERFACES = "0.0.0." + "0"  # the address the app must refuse
BASE = f"http://127.0.0.1:{PORT}"
ENDPOINTS = [
    "/",
    "/api/health",
    "/api/runs",
    "/api/replay/w01",
    "/api/security",
    "/nope.js",
    "/api/nope",
]
FIXED = {wire(b) for b in (REFUSED, FORBIDDEN, NOT_FOUND, NOT_ALLOWED, UNAVAILABLE)}


@pytest.fixture(scope="module")
def store():
    return recorded.load()


@pytest.fixture()
def client(store, tmp_path):
    app = create_app(PORT, data=store, dist=tmp_path / "no-dist")
    return TestClient(app, base_url=BASE, raise_server_exceptions=False)


def csp_of(resp) -> str:
    return resp.headers["content-security-policy"]


def nonce_of(resp) -> str:
    part = [p for p in csp_of(resp).split("; ") if p.startswith("style-src")][0]
    return part.split("'nonce-")[1].rstrip("'")


# ---- headers ----------------------------------------------------------------------------


def check_headers(resp):
    csp = csp_of(resp)
    assert "'unsafe-inline'" not in csp and "'unsafe-eval'" not in csp
    for part in (
        "default-src 'self'",
        "script-src 'self'",
        "font-src 'self'",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "object-src 'none'",
    ):
        assert part in csp
    assert "style-src 'self' 'nonce-" in csp
    assert "require-trusted-types-for 'script'" in csp
    assert "trusted-types " not in csp  # no policy allowlist: the app creates none
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["referrer-policy"] == "no-referrer"
    assert resp.headers["cache-control"] == "no-store"
    assert resp.headers["x-frame-options"] == "DENY"
    assert "access-control-allow-origin" not in resp.headers


@pytest.mark.parametrize("path", ENDPOINTS)
def test_headers_on_every_route(client, path):
    check_headers(client.get(path))


def test_headers_on_errors(client):
    check_headers(client.post("/api/runs"))  # 405
    check_headers(client.get("/api/runs/zzz"))  # 404
    check_headers(client.get("/api/health", headers={"host": "evil.example"}))  # 400
    check_headers(client.get("/api/health", headers={"origin": "http://evil.example"}))  # 403


def test_headers_on_a_server_error(store, tmp_path, monkeypatch, caplog):
    app = create_app(PORT, data=store, dist=tmp_path / "no-dist")
    marker = "private words 7731"

    def fail(self):
        raise RuntimeError("failed on " + marker)

    monkeypatch.setattr(type(store), "runs_body", fail)
    client = TestClient(app, base_url=BASE, raise_server_exceptions=False)
    resp = client.request("GET", "/api/runs", content=marker.encode())
    assert resp.status_code == 500
    assert resp.content == wire(UNAVAILABLE)
    assert marker.encode() not in resp.content and b"traceback" not in resp.content.lower()
    assert marker not in caplog.text  # the type name only in the log
    check_headers(resp)


def test_head_works_and_has_headers(client):
    resp = client.head("/api/health")
    assert resp.status_code == 200
    check_headers(resp)


def test_nonce_changes_per_response_and_is_in_header_and_html(client):
    first, second = client.get("/"), client.get("/")
    assert nonce_of(first) != nonce_of(second)
    for resp in (first, second):
        nonce = nonce_of(resp)
        assert len(nonce) >= 16
        assert f'content="{nonce}"' in resp.text
        assert f'<style nonce="{nonce}">' in resp.text
        assert "__CSP_NONCE__" not in resp.text
    assert nonce_of(client.get("/api/health")) != nonce_of(client.get("/api/health"))


# ---- Host and Origin --------------------------------------------------------------------


@pytest.mark.parametrize("host", [f"127.0.0.1:{PORT}"])
def test_allowed_hosts(client, host):
    assert client.get("/api/health", headers={"host": host}).status_code == 200


@pytest.mark.parametrize(
    "host",
    [
        "evil.example",
        f"evil.example:{PORT}",
        "127.0.0.1",
        "localhost",
        f"localhost:{PORT}",
        f"LOCALHOST:{PORT}",
        f"127.0.0.1.:{PORT}",
        "127.0.0.1:1",
        f"127.0.0.1:{PORT}.evil.example",
        f"[::1]:{PORT}",
        f"{ALL_INTERFACES}:{PORT}",
        f"127.0.0.1:{PORT}, evil.example",
        f"user@127.0.0.1:{PORT}",
        "",
    ],
)
def test_wrong_host_is_a_fixed_400(client, host):
    resp = client.get("/api/health", headers={"host": host})
    assert resp.status_code == 400
    assert resp.content == wire(REFUSED)


@pytest.mark.parametrize("name", [b"host", b"origin"])
def test_a_repeated_host_or_origin_header_is_refused(store, tmp_path, name):
    import asyncio

    app = create_app(PORT, data=store, dist=tmp_path / "no-dist")
    good = {b"host": f"127.0.0.1:{PORT}".encode(), b"origin": BASE.encode()}[name]
    headers = [(b"host", f"127.0.0.1:{PORT}".encode()), (name, good), (name, good)]
    sent = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/health",
        "raw_path": b"/api/health",
        "query_string": b"",
        "headers": headers,
        "scheme": "http",
        "http_version": "1.1",
        "server": ("127.0.0.1", PORT),
        "client": ("127.0.0.1", 1),
        "root_path": "",
    }
    asyncio.run(app(scope, receive, send))
    assert sent[0]["status"] == (400 if name == b"host" else 403)


@pytest.mark.parametrize(
    "origin", ["http://evil.example", "null", "https://127.0.0.1:8765", "http://127.0.0.1:1", ""]
)
def test_foreign_origin_is_a_fixed_403(client, origin):
    for method in ("get", "post"):
        resp = getattr(client, method)("/api/health", headers={"origin": origin})
        assert resp.status_code == 403
        assert resp.content == wire(FORBIDDEN)


@pytest.mark.parametrize(
    "origin", [f"http://localhost:{PORT}", f"http://LOCALHOST:{PORT}", "http://localhost"]
)
def test_localhost_origin_is_a_fixed_403(client, origin):
    for method in ("get", "post"):
        resp = getattr(client, method)("/api/health", headers={"origin": origin})
        assert resp.status_code == 403
        assert resp.content == wire(FORBIDDEN)


@pytest.mark.parametrize("origin", [BASE])
def test_own_origin_is_allowed_and_no_cors_headers(client, origin):
    resp = client.get("/api/health", headers={"origin": origin})
    assert resp.status_code == 200
    assert not [h for h in resp.headers if h.lower().startswith("access-control-")]


def test_preflight_gets_no_cors_answer(client):
    resp = client.options(
        "/api/runs",
        headers={"origin": "http://evil.example", "access-control-request-method": "GET"},
    )
    assert resp.status_code == 403
    assert not [h for h in resp.headers if h.lower().startswith("access-control-")]


# ---- methods ----------------------------------------------------------------------------


@pytest.mark.parametrize("method", ["post", "put", "delete", "patch", "options"])
@pytest.mark.parametrize("path", ["/api/runs", "/api/replay/w01", "/api/health", "/", "/x/y"])
def test_other_methods_give_a_fixed_405(client, method, path):
    resp = client.request(method.upper(), path, content=b"{}")
    assert resp.status_code == 405
    assert resp.content == wire(NOT_ALLOWED)
    assert resp.headers["allow"] == "GET, HEAD"
    check_headers(resp)


# ---- data and ids -----------------------------------------------------------------------


def test_runs_and_replay_come_from_the_recorded_data(client, store):
    body = client.get("/api/runs").json()
    assert body["ok"] is True
    assert [r["id"] for r in body["runs"]] == [r["id"] for r in store.runs]
    assert [w["id"] for w in body["replay"]["windows"]] == list(store.windows)
    for wid, window in store.windows.items():
        got = client.get(f"/api/replay/{wid}").json()
        assert got == {"ok": True, "window": window}
    for rid in store.details:
        assert client.get(f"/api/runs/{rid}").json()["id"] == rid
    assert client.get("/api/health").json() == {
        "ok": True,
        "mode": "recorded",
        "frontend": "placeholder",
        "investigator": False,
    }


async def _stub_investigator(scope, receive, send):
    """A stand-in for the investigator app: it answers every /api/inv path with 200."""
    await send(
        {
            "type": "http.response.start",
            "status": 200,
            "headers": [(b"content-type", b"text/plain")],
        }
    )
    await send({"type": "http.response.body", "body": b"stub"})


def test_health_says_whether_the_investigator_is_mounted(store, tmp_path):
    off = TestClient(create_app(PORT, data=store, dist=tmp_path / "x"), base_url=BASE)
    assert off.get("/api/health").json()["investigator"] is False
    on_app = create_app(PORT, data=store, dist=tmp_path / "x", investigator=_stub_investigator)
    on = TestClient(on_app, base_url=BASE)
    body = on.get("/api/health").json()
    assert body == {"ok": True, "mode": "recorded", "frontend": "placeholder", "investigator": True}
    assert type(body["investigator"]) is bool
    assert on.get("/api/inv/x").status_code == 200  # the routes are mounted
    # a query string never sets the flag
    assert on.get("/api/health?investigator=0").json()["investigator"] is True


def test_runs_carry_generated_from_as_gated(client, store):
    body = client.get("/api/runs").json()
    doc = json.loads(recorded.DEFAULT_PATH.read_text())
    listed = body["generated_from"]
    assert listed == sorted(doc["generated_from"], key=lambda g: g["path"])
    assert listed
    for entry in listed:
        assert set(entry) == {"path", "sha"}
        assert all(isinstance(v, str) for v in entry.values())
    # nothing else leaked: the top-level keys are exactly the known ones
    assert set(body) == {"ok", "generated_at", "generated_from", "labels", "runs", "replay"}
    assert set(body["replay"]) == {"label", "persona_label", "source_label", "windows"}


@pytest.mark.parametrize(
    "ident", ["w00", "w09", "W01", "w01 ", " w01", "w01/", "w01%00", "..", "%2e%2e", "w01;x", "*"]
)
def test_unknown_ids_give_a_fixed_404(client, ident):
    for prefix in ("/api/replay/", "/api/runs/"):
        resp = client.get(prefix + quote(ident, safe=""))
        assert resp.status_code == 404
        assert resp.content == wire(NOT_FOUND)


def test_a_run_id_is_not_a_window_id_and_back(client, store):
    assert client.get(f"/api/replay/{next(iter(store.details))}").status_code == 404
    assert client.get(f"/api/runs/{next(iter(store.windows))}").status_code == 404


def test_data_that_fails_the_gate_stops_the_load(tmp_path, store):
    path = tmp_path / "explorer.json"
    doc = json.loads(recorded.DEFAULT_PATH.read_text())
    doc["labels"]["run"] = "arn:aws:s3:::secret-bucket"
    path.write_text(json.dumps(doc))
    with pytest.raises(recorded.DataError) as err:
        recorded.load(path)
    assert "secret-bucket" not in str(err.value)
    path.write_text("{nope")
    with pytest.raises(recorded.DataError):
        recorded.load(path)
    with pytest.raises(recorded.DataError):
        recorded.load(tmp_path / "missing.json")


def test_loaded_data_passes_the_gate_again(store):
    from cerberus_landing import explorer

    doc = json.loads(recorded.DEFAULT_PATH.read_text())
    explorer.gate(doc, None)


# ---- the hostile corpus over every endpoint ---------------------------------------------


def hostile_strings():
    items = [s for s in hostile.DATA_STRINGS if s]
    for argv in hostile.ARGV.values():
        if isinstance(argv, list):
            items += [a for a in argv if isinstance(a, str) and a]
    out = []
    for s in items:
        try:
            s.encode("utf-8")
        except UnicodeEncodeError:
            continue  # a lone surrogate cannot travel as UTF-8
        out.append(s)
    return list(dict.fromkeys(out))


HOSTILE = hostile_strings()


def reflects(resp, text: str) -> bool:
    return len(text) >= 3 and text.encode("utf-8", "replace") in resp.content


def no_leak(resp):
    low = resp.content.lower()
    assert b"traceback" not in low and b'file "' not in low and b"exception" not in low


@pytest.mark.parametrize("text", HOSTILE)
def test_hostile_path_ids(client, text):
    for prefix in ("/api/replay/", "/api/runs/", "/"):
        resp = client.get(prefix + quote(text, safe=""))
        assert resp.status_code in (200, 404), (prefix, resp.status_code)
        if resp.status_code == 404:
            assert resp.content in FIXED
            assert not reflects(resp, text)
        else:  # the single page fallback: the same page whatever the path
            assert prefix == "/" or text in (".", "..")  # "." folds to the list route
        no_leak(resp)
        check_headers(resp)


@pytest.mark.parametrize("text", HOSTILE)
def test_hostile_query_strings_change_nothing(client, text):
    for path in ("/api/health", "/api/runs", "/api/replay/w01"):
        base = client.get(path).content
        resp = client.get(path + "?" + quote(text, safe="") + "=" + quote(text, safe=""))
        assert resp.status_code == 200
        assert resp.content == base  # the query changes nothing, so nothing is reflected


def printable_header(text):
    """The part of `text` that can be sent as a header value (printable ASCII)."""
    safe = text.encode("latin-1", "ignore").decode("latin-1")
    return "".join(c for c in safe if 32 <= ord(c) < 127)


# Split by whether a header value survives. Both lists are parametrized, so nothing skips.
HEADER_HOSTILE = [t for t in HOSTILE if printable_header(t)]
NO_HEADER_TEXT = [t for t in HOSTILE if not printable_header(t)]


@pytest.mark.parametrize("text", HEADER_HOSTILE)
def test_hostile_headers_get_fixed_answers(client, text):
    safe = printable_header(text)
    for header, status in (("host", 400), ("origin", 403)):
        for path in ENDPOINTS:
            resp = client.get(path, headers={header: safe})
            assert resp.status_code == status
            assert resp.content in FIXED
            assert not reflects(resp, safe)
            check_headers(resp)


@pytest.mark.parametrize("text", NO_HEADER_TEXT)
def test_hostile_text_without_printable_bytes_gets_fixed_answers(client, text):
    # Nothing printable survives, so the header is sent empty: it must still get a fixed answer.
    for header, status in (("host", 400), ("origin", 403)):
        for path in ENDPOINTS:
            resp = client.get(path, headers={header: ""})
            assert resp.status_code == status
            assert resp.content in FIXED
            check_headers(resp)


@pytest.mark.parametrize("text", HOSTILE)
def test_hostile_bodies_are_never_read(client, text):
    for method in ("post", "put", "delete"):
        resp = client.request(method.upper(), "/api/runs", content=text.encode("utf-8"))
        assert resp.status_code == 405
        assert resp.content == wire(NOT_ALLOWED)


@pytest.mark.parametrize(
    "path",
    [
        "/../etc/passwd",
        "/%2e%2e/%2e%2e/etc/passwd",
        "/..%2f..%2fetc/passwd",
        "/api/../../etc/passwd",
        "//etc/passwd",
        "/static/../../../etc/passwd",
        "/\\..\\etc\\passwd",
        "/api/runs/../health",
        "/index.html/../../x",
    ],
)
def test_path_traversal_serves_no_file(client, path):
    resp = client.get(path)
    assert b"root:" not in resp.content
    assert resp.status_code in (200, 404)
    no_leak(resp)


# ---- static files -----------------------------------------------------------------------


@pytest.fixture()
def dist_client(store, tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text(
        '<!doctype html><meta name="csp-nonce" content="__CSP_NONCE__"><div id=root></div>'
    )
    (dist / "assets" / "app.js").write_text("console.log(1)")
    (dist / "assets" / "app.css").write_text("body{}")
    (dist / "assets" / "app.js.map").write_text("{}")
    (dist / "secret.env").write_text("TOKEN=1")
    outside = tmp_path / "outside.js"
    outside.write_text("leak")
    (dist / "assets" / "link.js").symlink_to(outside)
    app = create_app(PORT, data=store, dist=dist)
    return TestClient(app, base_url=BASE, raise_server_exceptions=False)


def test_serves_dist_and_injects_the_nonce(dist_client):
    resp = dist_client.get("/")
    nonce = nonce_of(resp)
    assert f'content="{nonce}"' in resp.text
    assert resp.headers["content-type"].startswith("text/html")
    assert dist_client.get("/api/health").json()["frontend"] == "dist"
    js = dist_client.get("/assets/app.js")
    assert js.status_code == 200 and js.headers["content-type"].startswith("text/javascript")
    check_headers(js)
    assert dist_client.get("/assets/app.css").status_code == 200


def test_dist_serves_only_allowlisted_files(dist_client):
    for path in ("/secret.env", "/assets/app.js.map", "/assets/link.js", "/assets/missing.js"):
        resp = dist_client.get(path)
        assert resp.status_code == 404 and resp.content == wire(NOT_FOUND)


def test_a_folder_linked_from_dist_serves_no_file(store, tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text('<meta name="csp-nonce" content="__CSP_NONCE__">')
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.js").write_text("leak")
    (dist / "linked").symlink_to(outside, target_is_directory=True)
    client = TestClient(create_app(PORT, data=store, dist=dist), base_url=BASE)
    resp = client.get("/linked/leak.js")
    assert resp.status_code == 404 and resp.content == wire(NOT_FOUND)
    assert b"leak" not in resp.content


def test_a_file_that_resolves_outside_dist_is_skipped(tmp_path, monkeypatch):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html>")
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.js").write_text("leak")
    (dist / "linked").symlink_to(outside, target_is_directory=True)
    root = dist.resolve()
    walk = Path.rglob

    def fake_walk(self, pattern):
        # The walk on this Python does not descend a linked folder. The fake walk adds the path
        # that the resolved-root check (server._static_files) must refuse.
        if self == root:
            return [*walk(self, pattern), self / "linked" / "leak.js"]
        return walk(self, pattern)

    monkeypatch.setattr(Path, "rglob", fake_walk)
    assert sorted(server._static_files(dist)) == ["index.html"]


@pytest.mark.parametrize(
    "path",
    [
        "/assets/../secret.env",
        "/assets/../../outside.js",
        "/assets/link.js/../app.js",
        "/%2e%2e/secret.env",
        "/assets/%2e%2e%2fsecret.env",
    ],
)
def test_traversal_through_dist_serves_no_secret(dist_client, path):
    resp = dist_client.get(path)
    assert b"TOKEN=1" not in resp.content and b"leak" not in resp.content
    no_leak(resp)


def test_client_routes_fall_back_to_the_page_but_api_does_not(dist_client):
    page = dist_client.get("/replay/w01")
    assert page.status_code == 200 and "csp-nonce" in page.text
    assert dist_client.get("/api/unknown").status_code == 404
    assert dist_client.get("/api/unknown").content == wire(NOT_FOUND)


# ---- bind -------------------------------------------------------------------------------


def test_a_non_loopback_host_argument_is_refused(monkeypatch, capsys):
    called = []
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: called.append(k))
    for host in (ALL_INTERFACES, "::", "", "localhost", "192.168.1.5", "127.0.0.2"):
        assert server.main(["--host", host]) == 2
    assert not called
    assert ALL_INTERFACES not in capsys.readouterr().err  # the refusal does not echo input


def test_a_bad_port_is_refused(monkeypatch):
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: pytest.fail("must not boot"))
    for port in ("0", "-1", "65536", "x", ""):
        assert server.main(["--port", port]) == 2


def test_main_binds_loopback_only(monkeypatch, web_build):
    seen = {}
    monkeypatch.setattr(uvicorn, "run", lambda app, **k: seen.update(k))
    assert server.main(["--port", "9123"]) == 0
    assert seen["host"] == "127.0.0.1" and seen["port"] == 9123
    assert seen["proxy_headers"] is False and seen["ws"] == "none"
    seen.clear()
    assert server.main([]) == 0
    assert seen["host"] == "127.0.0.1" and seen["port"] == server.DEFAULT_PORT


def test_a_real_socket_is_bound_to_loopback_and_guards_host(store, tmp_path):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    app = create_app(port, data=store, dist=tmp_path / "no-dist")
    config = uvicorn.Config(
        app, host=server.HOST, port=port, log_level="warning", proxy_headers=False, ws="none"
    )
    srv = uvicorn.Server(config)
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    try:
        deadline = time.time() + 10
        while not srv.started and time.time() < deadline:
            time.sleep(0.05)
        assert srv.started
        bound = srv.servers[0].sockets[0].getsockname()
        assert bound[0] == "127.0.0.1"
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/api/health")
        resp = conn.getresponse()
        assert resp.status == 200
        assert "nonce-" in resp.getheader("content-security-policy")
        resp.read()
        conn.putrequest("GET", "/api/health", skip_host=True)
        conn.putheader("Host", "evil.example")
        conn.endheaders()
        resp = conn.getresponse()
        assert resp.status == 400
        assert resp.read() == wire(REFUSED)
        conn.close()
    finally:
        srv.should_exit = True
        thread.join(timeout=10)


def test_a_busy_port_stops_the_start_without_the_investigator(
    monkeypatch, tmp_path, capsys, web_build
):
    # no --investigator: uvicorn binds, fails on the busy port and exits 3 (row 25)
    monkeypatch.setenv("HOME", str(tmp_path))
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        taken.listen()
        port = taken.getsockname()[1]
        with pytest.raises(SystemExit) as stopped:
            server.main(["--port", str(port)], environ={})
    assert stopped.value.code == 3
    assert not (tmp_path / ".cerberus").exists()
    assert "address already in use" in capsys.readouterr().err


def test_a_server_error_on_a_real_socket_prints_no_traceback(store, tmp_path, monkeypatch, capsys):
    # a hostile marker is in the exception text and in the request body (row 27)
    marker = "private words 4519"
    body_marker = "request body 4519"

    def fail(self):
        raise RuntimeError("failed on " + marker)

    monkeypatch.setattr(type(store), "runs_body", fail)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    app = create_app(port, data=store, dist=tmp_path / "no-dist")
    config = uvicorn.Config(
        app, host=server.HOST, port=port, log_level="warning", proxy_headers=False, ws="none"
    )
    srv = uvicorn.Server(config)
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    try:
        deadline = time.time() + 10
        while not srv.started and time.time() < deadline:
            time.sleep(0.05)
        assert srv.started
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/api/runs", body=body_marker.encode())
        resp = conn.getresponse()
        assert resp.status == 500
        assert resp.read() == wire(UNAVAILABLE)
        conn.close()
    finally:
        srv.should_exit = True
        thread.join(timeout=10)
    err = capsys.readouterr().err
    assert marker not in err and body_marker not in err
    assert "Traceback" not in err and "Exception in ASGI" not in err


@contextlib.contextmanager
def _real_server(store, tmp_path):
    # a real uvicorn socket on 127.0.0.1 (row 26); started in a thread, stopped at the end
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    app = create_app(port, data=store, dist=tmp_path / "no-dist")
    config = uvicorn.Config(
        app, host=server.HOST, port=port, log_level="warning", proxy_headers=False, ws="none"
    )
    srv = uvicorn.Server(config)
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    try:
        deadline = time.time() + 10
        while not srv.started and time.time() < deadline:
            time.sleep(0.05)
        assert srv.started
        yield port
    finally:
        srv.should_exit = True
        thread.join(timeout=10)


def test_head_on_a_real_socket_has_no_body_and_keeps_the_connection(store, tmp_path):
    # row 26: a HEAD answer carries no body bytes, so the next answer on the same connection parses
    with _real_server(store, tmp_path) as port:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("HEAD", "/api/health")
        head = conn.getresponse()
        assert head.status == 200 and head.read() == b""
        conn.request("GET", "/api/health")
        resp = conn.getresponse()
        assert resp.status == 200 and "ok" in json.loads(resp.read())
        conn.close()


@pytest.mark.parametrize(
    "framing",
    [
        b"Content-Length: 4\r\nContent-Length: 5\r\n",
        b"Content-Length: 4\r\nTransfer-Encoding: chunked\r\n",
        b"Transfer-Encoding: chunked\r\nTransfer-Encoding: identity\r\n",
    ],
)
def test_conflicting_framing_gets_one_answer_and_no_smuggled_request(store, tmp_path, framing):
    # row 26: a second request hidden after a conflicting-framing request is never answered
    with _real_server(store, tmp_path) as port:
        wire_bytes = (
            b"POST /api/health HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n" % port
            + framing
            + b"\r\n0\r\n\r\n"
            + b"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n\r\n" % port
        )
        with socket.create_connection(("127.0.0.1", port), timeout=5) as sock:
            sock.sendall(wire_bytes)
            sock.shutdown(socket.SHUT_WR)
            answer = b""
            while True:
                chunk = sock.recv(65536)
                if not chunk:
                    break
                answer += chunk
    assert answer.count(b"HTTP/1.1 ") == 1, answer[:200]
    # a refusal, not a 200
    assert answer.startswith((b"HTTP/1.1 400 ", b"HTTP/1.1 405 ")), answer[:200]


# ---- container mode (21.10a; ADR 0038 D1, D2) --------------------------------------------
# uvicorn.run is replaced in every test here: no test binds a public interface.


@pytest.fixture()
def web_build(tmp_path, monkeypatch):
    # the default frontend is the web build (ADR 0040 D8): a start needs its index.html
    dist = tmp_path / "built-web"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><div id=root></div>")
    monkeypatch.setattr(server, "WEB_DIST", dist)
    return dist


@pytest.fixture()
def started(monkeypatch, web_build):
    calls = []
    monkeypatch.setattr(uvicorn, "run", lambda app, **k: calls.append((app, k)))
    return calls


@pytest.mark.parametrize(
    ("argv", "env"),
    [
        (["--container"], {}),
        (["--container", "--host", ALL_INTERFACES], {}),
    ],
)
def test_container_mode_binds_all_ipv4_on_the_fixed_port(started, capsys, argv, env):
    assert server.main(argv, environ=env) == 0
    ((app, kw),) = started
    assert kw["host"] == ALL_INTERFACES and kw["port"] == 8765
    assert kw["proxy_headers"] is False and kw["ws"] == "none"
    assert "publish with -p 127.0.0.1:PORT:PORT only" in capsys.readouterr().err
    # the Guard does not change: the published host port is the container port
    c = TestClient(app, base_url=BASE, raise_server_exceptions=False)
    assert c.get("/api/health").json()["mode"] == "recorded"
    assert c.get("/api/health", headers={"host": "evil.example:8765"}).status_code == 400
    assert c.get("/api/health", headers={"host": "172.18.0.2:8765"}).status_code == 400
    assert c.get("/api/health", headers={"origin": "http://evil.example"}).status_code == 403


@pytest.mark.parametrize("value", ["1", "true", ""])
def test_no_environment_variable_turns_container_mode_on(started, value):
    # an inherited variable on a laptop must never bind every interface (ADR 0038, correction)
    env = {"CERBERUS_APP_CONTAINER": value}
    assert server.main(["--host", ALL_INTERFACES], environ=env) == 2
    assert not started
    assert server.main([], environ=env) == 0
    assert started[0][1]["host"] == "127.0.0.1"


def test_without_the_flag_nothing_changes(started, capsys):
    assert server.main(["--host", ALL_INTERFACES], environ={}) == 2
    assert not started
    capsys.readouterr()
    assert server.main(["--port", "9123"], environ={"AWS_PROFILE": "x"}) == 0
    assert started[0][1]["host"] == "127.0.0.1" and started[0][1]["port"] == 9123
    assert "publish" not in capsys.readouterr().err


@pytest.mark.parametrize("host", ["127.0.0.1", "::", "", "localhost", "192.168.1.5"])
def test_container_mode_refuses_any_other_host(started, host):
    assert server.main(["--container", "--host", host], environ={}) == 2
    assert not started


@pytest.mark.parametrize("port", ["8765", "9000", "0", "x", ""])
def test_container_mode_refuses_port(started, capsys, port):
    assert server.main(["--container", "--port", port], environ={}) == 2
    assert not started
    assert "fixed at 8765" in capsys.readouterr().err


def test_container_mode_refuses_live_before_any_credential_check(started, monkeypatch, capsys):
    monkeypatch.setattr(
        server.live_mode, "check_session_credentials", lambda env: pytest.fail("must not check")
    )
    assert server.main(["--container", "--live"], environ={}) == 2
    assert not started
    assert "live mode is not allowed" in capsys.readouterr().err


@pytest.mark.parametrize(
    "name",
    [
        "AWS_PROFILE",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_SESSION_TOKEN",
        "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
        "AWS_CONTAINER_CREDENTIALS_FULL_URI",
        "AWS_WEB_IDENTITY_TOKEN_FILE",
        "AWS_SHARED_CREDENTIALS_FILE",
        "AWS_REGION",
        "AWS_",
    ],
)
@pytest.mark.parametrize("value", ["", "zz-canary-value"])
def test_container_mode_refuses_any_aws_variable_and_echoes_nothing(started, capsys, name, value):
    assert server.main(["--container"], environ={name: value}) == 2
    out = capsys.readouterr()
    assert out.out == ""
    assert out.err == (
        "Refused: container mode does not start when an AWS environment variable is set.\n"
    )
    assert not started


def test_the_aws_match_is_a_case_sensitive_prefix(started):
    env = {"aws_profile": "x", "Aws_Region": "x", "MY_AWS_PROFILE": "x", "AWSX": "x"}
    assert server.main(["--container"], environ=env) == 0
    assert len(started) == 1


def test_static_bytes_are_read_once_at_startup(store, tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<meta content=__CSP_NONCE__>")
    (dist / "app.js").write_text("ok")
    secret = tmp_path / "secret.js"
    secret.write_text("LEAK")
    app = create_app(PORT, data=store, dist=dist)
    (dist / "app.js").unlink()
    (dist / "app.js").symlink_to(secret)  # swapped after start-up
    (dist / "index.html").unlink()
    c = TestClient(app, base_url=BASE, raise_server_exceptions=False)
    assert c.get("/app.js").content == b"ok"
    page = c.get("/")
    assert page.status_code == 200 and nonce_of(page) in page.text


# ---- /api/security (21.9f) ---------------------------------------------------------------

SHA = "0123456789abcdef0123456789abcdef01234567"


def snapshot_with(**changes):
    from cerberus_landing import security

    doc = security.build(
        commit_sha=SHA,
        generated_at="2026-12-11T12:00:00Z",
        id_key=b"test-key-0123456789-0123456789-ab",
        exits={"codeql": 0},
        codeql=[
            [
                {
                    "number": 1,
                    "state": "open",
                    "rule": {"id": "py/path-injection", "security_severity_level": "high"},
                    "most_recent_instance": {"location": {"path": "console/x.py", "start_line": 3}},
                }
            ]
        ],
    )
    doc.update(changes)
    return doc


def test_security_route_serves_the_gated_snapshot(client, store):
    resp = client.get("/api/security")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "application/json; charset=utf-8"
    assert resp.content == wire({"ok": True, "security": store.security})
    check_headers(resp)
    assert client.head("/api/security").status_code == 200


def test_security_route_is_get_only_and_id_free(client):
    for method in ("post", "put", "patch", "delete"):
        resp = getattr(client, method)("/api/security")
        assert resp.status_code == 405
        assert resp.content == wire(NOT_ALLOWED)
        check_headers(resp)
    # A path or query value is never read: the answer is the same with a hostile suffix or query.
    plain = client.get("/api/security").content
    assert client.get("/api/security?id=../../etc/passwd&x=<script>").content == plain
    for path in ("/api/security/x", "/api/security%2f"):
        assert client.get(path).status_code in (400, 404)


def test_security_route_has_the_guard_checks(client):
    bad_host = client.get("/api/security", headers={"host": "evil.example"})
    assert bad_host.status_code == 400 and bad_host.content == wire(REFUSED)
    check_headers(bad_host)
    bad_origin = client.get("/api/security", headers={"origin": "http://evil.example"})
    assert bad_origin.status_code == 403 and bad_origin.content == wire(FORBIDDEN)
    check_headers(bad_origin)


def test_security_route_csp_is_the_app_csp_with_a_fresh_nonce(client):
    first, second = client.get("/api/security"), client.get("/api/security")
    assert nonce_of(first) != nonce_of(second)
    check_headers(first)


def test_security_route_body_has_no_location_on_an_open_finding(tmp_path):
    from dataclasses import replace

    doc = snapshot_with()
    assert doc["findings"][0]["state"] == "open"
    app = create_app(PORT, data=replace(recorded.load(), security=doc), dist=tmp_path / "d")
    body = TestClient(app, base_url=BASE).get("/api/security").json()
    for finding in body["security"]["findings"]:
        if finding["state"] == "open":
            assert finding["location"] is None
    assert "console/x.py" not in json.dumps(body)
    assert "py/path-injection" in json.dumps(body)  # the rule id is allowed; no package or advisory
    assert all(
        f["package"] is None and f["advisory_id"] is None for f in body["security"]["findings"]
    )


def test_security_route_is_unavailable_when_nothing_is_loaded(tmp_path):
    from dataclasses import replace

    app = create_app(PORT, data=replace(recorded.load(), security=None), dist=tmp_path / "d")
    resp = TestClient(app, base_url=BASE).get("/api/security")
    assert resp.status_code == 503 and resp.content == wire(UNAVAILABLE)
    check_headers(resp)


def _write(path, doc):
    path.write_text(json.dumps(doc), encoding="utf-8")
    return path


def test_the_server_refuses_to_load_a_snapshot_that_fails_the_gate(tmp_path):
    good = snapshot_with()
    assert recorded.load_security(_write(tmp_path / "ok.json", good)) == good
    hostile = {
        "absolute path": lambda d: d["findings"][0].update(
            state="accepted",
            accepted_reason="dev_only",
            location={"path": "/etc/passwd", "line": 1},
        ),
        "open with a location": lambda d: d["findings"][0].update(
            location={"path": "console/x.py", "line": 1}
        ),
        "url": lambda d: d["findings"][0].update(package="https://evil.example"),
        "12 digits": lambda d: d["findings"][0].update(package="123456789012"),
        "extra field": lambda d: d["findings"][0].update(title="raw scanner text"),
        "bad enum": lambda d: d["findings"][0].update(severity="severe"),
        "bad sha": lambda d: d.update(commit_sha="x"),
        "oversized": lambda d: d["findings"][0].update(package="a" * 101),
        "script text": lambda d: d["findings"][0].update(rule_id="<script>alert(1)</script>"),
    }
    for name, mutate in hostile.items():
        doc = snapshot_with()
        mutate(doc)
        with pytest.raises(recorded.DataError) as err:
            recorded.load_security(_write(tmp_path / "bad.json", doc))
        assert "passwd" not in str(err.value) and "evil" not in str(err.value), name
    for raw in (b"", b"{", b"NaN", b"[]", b"\xff\xfe", b"x" * 300000):
        (tmp_path / "raw.json").write_bytes(raw)
        with pytest.raises(recorded.DataError):
            recorded.load_security(tmp_path / "raw.json")
    with pytest.raises(recorded.DataError):
        recorded.load_security(tmp_path / "missing.json")
    # The whole load stops too: no partial start.
    with pytest.raises(recorded.DataError):
        recorded.load(security_path=tmp_path / "missing.json")


def test_main_exits_1_when_the_snapshot_fails_the_gate(web_build, tmp_path, monkeypatch, capsys):
    bad = _write(tmp_path / "bad.json", {"schema_version": 1})
    monkeypatch.setattr(recorded, "SECURITY_PATH", bad)
    assert server.main(["--port", "8765"]) == 1
    assert "Cannot start" in capsys.readouterr().err


# ---- the web build (ADR 0040 D8; step 21.17a) -----------------------------------------

REPO = Path(__file__).resolve().parents[2]


@pytest.fixture()
def web_dist(tmp_path, monkeypatch):
    dist = tmp_path / "web-dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text(
        '<!doctype html><meta name="csp-nonce" content="__CSP_NONCE__"><div id=root></div>'
    )
    (dist / "assets" / "web.js").write_text("console.log(2)")
    (dist / "secret.env").write_text("TOKEN=1")
    monkeypatch.setattr(server, "WEB_DIST", dist)
    return dist


def test_the_web_build_is_served_with_the_same_headers(started, web_dist):
    assert server.main([], environ={}) == 0
    ((app, _kw),) = started
    c = TestClient(app, base_url=BASE, raise_server_exceptions=False)
    page = c.get("/")
    assert page.status_code == 200
    nonce = nonce_of(page)
    assert f'content="{nonce}"' in page.text and "__CSP_NONCE__" not in page.text
    check_headers(page)
    js = c.get("/assets/web.js")
    assert js.status_code == 200 and js.content == b"console.log(2)"
    check_headers(js)
    assert c.get("/secret.env").content == wire(NOT_FOUND)
    assert c.get("/api/health").json()["frontend"] == "dist"


def test_the_frontend_option_is_gone(started):
    # the React app and its --frontend choice were removed (21.19 PR C): argparse refuses it
    with pytest.raises(SystemExit) as refused:
        server.main(["--frontend", "web"], environ={})
    assert refused.value.code == 2
    assert not started


def test_the_default_frontend_is_the_web_build(started, web_dist):
    assert server.main([], environ={}) == 0
    ((app, _kw),) = started
    c = TestClient(app, base_url=BASE, raise_server_exceptions=False)
    assert c.get("/api/health").json()["frontend"] == "dist"
    assert c.get("/assets/web.js").content == b"console.log(2)"


def test_container_mode_serves_the_web_build_by_default(started, web_dist):
    assert server.main(["--container"], environ={}) == 0
    ((app, kw),) = started
    assert kw["host"] == ALL_INTERFACES and kw["port"] == 8765
    c = TestClient(app, base_url=BASE, raise_server_exceptions=False)
    assert c.get("/api/health").json()["frontend"] == "dist"
    assert c.get("/assets/web.js").content == b"console.log(2)"


def test_container_mode_refuses_the_investigator(started, capsys):
    assert server.main(["--container", "--investigator"], environ={}) == 2
    assert not started
    assert "the investigator is not allowed in container mode" in capsys.readouterr().err


@pytest.mark.parametrize(
    "argv",
    [["--container", "--house-rules"], ["--container", "--investigator", "--house-rules"]],
)
def test_container_mode_refuses_house_rules(started, capsys, argv):
    assert server.main(argv, environ={}) == 2
    assert not started
    assert "house rules are not allowed in container mode" in capsys.readouterr().err


def test_a_missing_web_build_is_refused_and_does_not_fall_back(
    started, monkeypatch, tmp_path, capsys
):
    monkeypatch.setattr(server, "WEB_DIST", tmp_path / "no-web-dist")
    assert server.main([], environ={}) == 1
    assert not started
    assert capsys.readouterr().err == (
        "Cannot start: console/web/dist/index.html is missing (run make web-build).\n"
    )


def _reaches(source: str, sample: str) -> bool:
    """True when a COPY or allowlist source could bring the sample path into the context."""
    src = source.strip("/")
    if src in ("", "."):
        return True
    return fnmatch.fnmatchcase(sample, src) or sample.startswith(src + "/")


WEB_ALLOWED = (
    "console/package.json",
    "console/bun.lock",
    "console/bunfig.toml",
    "console/tsconfig.base.json",
    "console/client-core/package.json",
    "console/client-core/tsconfig.json",
    "console/client-core/src/**",
    "console/tui/package.json",
    "console/web/package.json",
    "console/web/tsconfig.json",
    "console/web/vite.config.ts",
    "console/web/tt-allow-plugin.ts",
    "console/web/index.html",
    "console/web/src/**",
    "console/web/scripts/check-bundle-size.mjs",
)
WEB_NEVER = (
    "console/web/e2e/page.spec.ts",
    "console/web/dist/index.html",
    "console/web/node_modules/x/index.js",
    "console/client-core/node_modules/x/index.js",
    "console/client-core/src/api.test.ts",
    "console/app/package.json",
    "console/app/src/main.tsx",
)


def _in_context(ignore: list[str], sample: str) -> bool:
    """True when the .dockerignore rules keep the sample; a later matching rule wins."""
    kept = False
    for line in ignore:
        rule = line.strip()
        if not rule or rule.startswith("#"):
            continue
        if rule.startswith("!"):
            if fnmatch.fnmatchcase(sample, rule[1:]):
                kept = True
        elif fnmatch.fnmatchcase(sample, rule):
            kept = False
    return kept


def test_the_image_context_takes_only_the_web_build_inputs():
    ignore = (REPO / "console" / "Dockerfile.dockerignore").read_text().splitlines()
    allowed = [line.strip()[1:] for line in ignore if line.strip().startswith("!")]
    frontend = allowed[allowed.index("console/package.json") :]  # the Bun build stage lines
    assert frontend == list(WEB_ALLOWED)
    for sample in WEB_NEVER:
        assert not _in_context(ignore, sample), sample


def test_the_image_names_no_app_and_copies_only_the_web_dist_out_of_the_build():
    lines = (REPO / "console" / "Dockerfile").read_text().splitlines()
    assert not any("console/app" in line for line in lines)
    assert "COPY --from=build /src/console/web/dist/ console/web/dist/" in lines
    for line in lines:
        words = line.split()
        if not words or words[0] != "COPY" or "--from" in line:
            continue
        for source in (w for w in words[1:-1] if not w.startswith("--")):
            assert not _reaches(source, "console/app/package.json"), (line, source)


# ---- the start wiring of the config check (ADR 0050 Amendment 2 D11) -----------------------
# Moved from test_server_config.py: these need FastAPI, and this file runs with it in CI.


@pytest.fixture()
def config_tree(tmp_path, monkeypatch):
    """A temp home, a temp git repository and a start folder inside it. Nothing real is read."""
    home = tmp_path / "home"
    home.mkdir()
    repo = tmp_path / "repo"
    (repo / ".git").mkdir(parents=True)
    start = repo / "a" / "b"
    start.mkdir(parents=True)
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    return SimpleNamespace(tmp=tmp_path, home=home, repo=repo, start=start, env={"HOME": str(home)})


def _config_file(folder: Path, text: str) -> Path:
    path = folder / "cerberus.json"
    path.write_text(text, encoding="utf-8")
    os.chmod(path, 0o600)
    return path


def test_a_bad_project_file_stops_the_start_with_exit_2_and_one_line(
    config_tree, monkeypatch, capsys
):
    _config_file(config_tree.start, '{"scope":"generic"}')
    monkeypatch.chdir(config_tree.start)
    binds = []
    monkeypatch.setattr(server, "_bind", lambda host, port: binds.append(port))
    dist = config_tree.tmp / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html></html>", encoding="utf-8")
    monkeypatch.setattr(server, "WEB_DIST", dist)
    assert server.main(["--investigator"], environ=dict(config_tree.env)) == 2
    assert binds == []  # the refusal binds nothing
    err = capsys.readouterr().err
    lines = err.strip().splitlines()
    assert len(lines) == 1
    assert lines[0].startswith("cerberus: config error: ")
    assert lines[0].endswith("(scope)")
    assert "generic" not in lines[0]  # the value is never printed


def test_a_start_folder_that_cannot_be_named_exits_2_with_one_line(
    config_tree, monkeypatch, capsys
):
    def no_cwd():
        raise FileNotFoundError(2, "No such file or directory")

    monkeypatch.setattr(os, "getcwd", no_cwd)
    binds = []
    monkeypatch.setattr(server, "_bind", lambda host, port: binds.append(port))
    dist = config_tree.tmp / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html></html>", encoding="utf-8")
    monkeypatch.setattr(server, "WEB_DIST", dist)
    assert server.main(["--investigator"], environ=dict(config_tree.env)) == 2
    assert binds == []  # the refusal binds nothing
    assert capsys.readouterr().err == "cerberus: config error: the start folder cannot be read\n"


def test_with_no_config_file_the_start_goes_on_past_the_config_check(
    config_tree, monkeypatch, capsys
):
    monkeypatch.chdir(config_tree.start)
    seen = []

    def stop_at_bind(host, port):
        seen.append(port)
        raise OSError("stopped by the test at the bind")

    monkeypatch.setattr(server, "_bind", stop_at_bind)
    dist = config_tree.tmp / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html></html>", encoding="utf-8")
    monkeypatch.setattr(server, "WEB_DIST", dist)
    assert server.main(["--investigator"], environ=dict(config_tree.env)) == 1
    assert seen  # the config check passed and the bind was reached
    assert "config error" not in capsys.readouterr().err


# ---- serve (21.23e): the start folder and the refusals --------------------------------------

SERVE_FOLDER_ERROR = "cerberus: config error: the start folder is missing or is not a folder\n"


class _NoSocket:
    def close(self):
        pass


@pytest.fixture()
def serve_run(config_tree, monkeypatch, web_build):
    """serve without a socket: the bind, the config load and both uvicorn runs are recorded."""
    from cerberus_investigator import server_config as investigator_config

    monkeypatch.setenv("HOME", str(config_tree.home))
    rec = SimpleNamespace(binds=[], runs=[], loaded=[], configs=[], env=dict(config_tree.env))

    def bind(host, port):
        rec.binds.append((host, port))
        return _NoSocket()

    def run_investigator(self, sockets=None):
        rec.runs.append(self.config.app)

    def run_plain(app, **kwargs):
        rec.runs.append(app)

    real_load = investigator_config.load_server_config

    def load(start_dir, *args, **kwargs):
        rec.loaded.append(start_dir)
        config = real_load(start_dir, *args, **kwargs)
        rec.configs.append(config)
        return config

    monkeypatch.setattr(server, "_bind", bind)
    monkeypatch.setattr(uvicorn.Server, "run", run_investigator)
    monkeypatch.setattr(uvicorn, "run", run_plain)
    monkeypatch.setattr(investigator_config, "load_server_config", load)
    monkeypatch.chdir(config_tree.home)  # no config file here: the default start folder
    return rec


def test_serve_starts_like_investigator(serve_run, config_tree, monkeypatch):
    assert server.main(["serve", "--port", "9123"], environ=serve_run.env) == 0
    served = (list(serve_run.binds), list(serve_run.loaded), len(serve_run.runs))
    assert served[0] == [("127.0.0.1", 9123)] and served[1] == [os.getcwd()]
    assert serve_run.configs[0].values["scope"] == "cerberus"  # the default scope
    (app,) = serve_run.runs
    # the routes are mounted: the token file of the start answers the models route
    from cerberus_investigator import schema as inv_schema
    from cerberus_investigator import store as inv_store

    token = (config_tree.home / ".cerberus" / inv_store.TOKEN_FILE).read_text().strip()
    models = TestClient(app, base_url="http://127.0.0.1:9123").get(  # the port of this start
        "/api/inv/models", headers={inv_schema.TOKEN_HEADER: token}
    )
    assert models.status_code == 200
    # the old flag, in a new home (one start holds the state lock of its home)
    other = config_tree.tmp / "home-two"
    other.mkdir()
    monkeypatch.setenv("HOME", str(other))
    serve_run.binds.clear()
    serve_run.loaded.clear()
    serve_run.runs.clear()
    assert server.main(["--investigator", "--port", "9123"], environ={"HOME": str(other)}) == 0
    assert (list(serve_run.binds), list(serve_run.loaded), len(serve_run.runs)) == served


def test_serve_accepts_the_host_flag_for_loopback_only(serve_run):
    assert (
        server.main(["serve", "--host", "127.0.0.1", "--port", "9124"], environ=serve_run.env) == 0
    )
    assert serve_run.binds == [("127.0.0.1", 9124)]


def test_serve_directory_is_the_folder_the_loader_sees(serve_run, config_tree, capsys):
    _config_file(config_tree.start, '{"scope":"generic"}')
    assert server.main(["serve", str(config_tree.start)], environ=serve_run.env) == 2
    lines = capsys.readouterr().err.strip().splitlines()
    assert len(lines) == 1
    assert lines[0].startswith("cerberus: config error: ") and lines[0].endswith("(scope)")
    assert "generic" not in lines[0]  # the value is never printed
    assert serve_run.binds == []  # the refusal binds nothing
    assert serve_run.loaded == [os.path.realpath(config_tree.start)]


def test_serve_directory_is_not_the_cwd(serve_run, config_tree, monkeypatch):
    _config_file(config_tree.start, '{"scope":"generic"}')  # a bad file in the cwd: not read
    clean = config_tree.repo / "clean"
    clean.mkdir()
    monkeypatch.chdir(config_tree.start)
    assert server.main(["serve", str(clean)], environ=serve_run.env) == 0
    assert serve_run.loaded == [os.path.realpath(clean)]


def test_serve_directory_search_stops_at_the_git_root(serve_run, config_tree):
    _config_file(config_tree.tmp, '{"scope":"generic"}')  # above the git root: never read
    assert server.main(["serve", str(config_tree.start)], environ=serve_run.env) == 0
    _config_file(config_tree.repo, '{"scope":"generic"}')  # at the git root: read
    assert server.main(["serve", str(config_tree.start)], environ=serve_run.env) == 2


@pytest.mark.parametrize(
    "argv",
    [["somewhere", "--investigator"], ["somewhere", "elsewhere"], ["--investigator", "somewhere"]],
)
def test_a_directory_or_a_word_needs_serve(serve_run, capsys, argv):
    with pytest.raises(SystemExit) as info:  # an argparse exit, like any stray argument
        server.main(argv, environ=serve_run.env)
    assert info.value.code == 2
    assert serve_run.binds == [] and serve_run.runs == [] and serve_run.loaded == []
    err = capsys.readouterr().err
    assert "error: " in err and "somewhere" not in err and "elsewhere" not in err


@pytest.mark.parametrize(
    "argv",
    [
        ["serve", "--live"],
        ["serve", "--container"],
        ["serve", "--bedrock"],
        ["serve", "--host", ALL_INTERFACES],
    ],
)
def test_serve_refuses_live_container_and_other_hosts(serve_run, capsys, argv):
    assert server.main(argv, environ=serve_run.env) == 2
    assert serve_run.binds == [] and serve_run.runs == []
    assert capsys.readouterr().err.startswith("Refused: ")


def _generic_global(home: Path, **extra) -> None:
    folder = home / ".config" / "cerberus"
    folder.mkdir(parents=True, exist_ok=True)
    _config_file(folder, json.dumps({"scope": "generic", **extra}))


def test_serve_accepts_the_generic_scope_as_investigator_does(serve_run, config_tree):
    _generic_global(config_tree.home)
    assert (
        server.main(["serve", "--scope", "generic", "--port", "9125"], environ=serve_run.env) == 0
    )
    assert serve_run.binds == [("127.0.0.1", 9125)]
    assert len(serve_run.runs) == 1


@pytest.mark.parametrize(
    ("argv", "want"),
    [
        (["serve", "--scope", "generic"], "generic"),
        (["serve"], "cerberus"),
        (["serve", "--scope", "cerberus"], "cerberus"),
        (["--investigator", "--scope", "generic"], "generic"),  # the old entry: the same result
    ],
)
def test_serve_gives_the_investigator_the_scope_it_was_started_with(
    serve_run, config_tree, monkeypatch, argv, want
):
    if want == "generic":  # the flag cannot widen: the global file must say generic
        _generic_global(config_tree.home)
    # the start succeeding is not enough: the built investigator must hold the scope of the flag
    built = []
    real_build = inv_app.build

    def recording_build(**kwargs):
        investigator = real_build(**kwargs)
        built.append(investigator)
        return investigator

    monkeypatch.setattr(inv_app, "build", recording_build)
    assert server.main([*argv, "--port", "9130"], environ=serve_run.env) == 0
    assert len(built) == 1 and built[0].scope == want


def _recorded_builds(monkeypatch) -> list:
    built = []
    real_build = inv_app.build

    def recording_build(**kwargs):
        investigator = real_build(**kwargs)
        built.append(investigator)
        return investigator

    monkeypatch.setattr(inv_app, "build", recording_build)
    return built


@pytest.mark.parametrize(
    ("argv", "want"),
    [(["serve"], "generic"), (["serve", "--scope", "cerberus"], "cerberus")],
)
def test_the_global_scope_reaches_the_investigator_and_the_flag_narrows_it(
    serve_run, config_tree, monkeypatch, argv, want
):
    _generic_global(config_tree.home)
    built = _recorded_builds(monkeypatch)
    assert server.main(argv, environ=serve_run.env) == 0
    assert [b.scope for b in built] == [want]


@pytest.mark.parametrize("config", [None, {"scope": "cerberus"}])
def test_the_scope_flag_cannot_widen(serve_run, config_tree, capsys, config):
    if config:
        folder = config_tree.home / ".config" / "cerberus"
        folder.mkdir(parents=True)
        _config_file(folder, json.dumps(config))
    assert server.main(["serve", "--scope", "generic"], environ=serve_run.env) == 2
    assert serve_run.binds == [] and serve_run.runs == []
    assert capsys.readouterr().err == (
        "Refused: --scope generic cannot widen the scope; set scope in the global config file.\n"
    )


@pytest.mark.parametrize(
    ("flag", "text"),
    [
        ("--decisions", "Refused: decision marks need the cerberus scope.\n"),
        ("--house-rules", "Refused: house rules need the cerberus scope.\n"),
    ],
)
def test_the_global_generic_scope_refuses_marks_and_rules_before_the_bind(
    serve_run, config_tree, capsys, flag, text
):
    _generic_global(config_tree.home)
    assert server.main(["--investigator", flag], environ=serve_run.env) == 2
    assert serve_run.binds == [] and serve_run.runs == []
    assert capsys.readouterr().err == text
    # narrowed to cerberus by the flag, the same start is allowed
    assert server.main(["--investigator", flag, "--scope", "cerberus"], environ=serve_run.env) == 0


def test_an_enabled_provider_narrowed_by_the_flag_stops_the_start(serve_run, config_tree, capsys):
    ollama = {"enabled": True, "url": "http://127.0.0.1:11434", "models": ["s"], "model": "s"}
    _generic_global(config_tree.home, provider={"ollama": ollama})
    assert server.main(["serve", "--scope", "cerberus"], environ=serve_run.env) == 2
    assert serve_run.binds == [] and serve_run.runs == []
    err = capsys.readouterr().err
    assert err.startswith("cerberus: config error: ")
    assert err.endswith("(provider.ollama.enabled)\n") and "11434" not in err
    assert server.main(["serve"], environ=serve_run.env) == 0  # generic: it starts


def test_a_global_generic_scope_does_not_open_container_mode(serve_run, config_tree, capsys):
    _generic_global(config_tree.home)
    argv = ["--container", "--investigator"]
    assert server.main(argv, environ=serve_run.env) == 2
    assert server.main([*argv, "--scope", "generic"], environ=serve_run.env) == 2
    assert serve_run.binds == [] and serve_run.loaded == []
    assert "generic scope is not allowed in container mode" in capsys.readouterr().err


def test_serve_refuses_an_extra_argument_through_argparse(serve_run):
    # argparse exits 2 on an unrecognized extra argument and echoes it on stderr (not overridden)
    with pytest.raises(SystemExit) as refused:
        server.main(["serve", "a", "b"], environ=serve_run.env)
    assert refused.value.code == 2
    assert serve_run.binds == [] and serve_run.loaded == [] and serve_run.runs == []


def test_serve_after_the_double_dash_takes_a_dash_name_as_the_folder(serve_run, capsys):
    assert server.main(["serve", "--", "-x"], environ=serve_run.env) == 2
    assert capsys.readouterr().err == SERVE_FOLDER_ERROR  # "-x" is missing here: one fixed line
    assert serve_run.binds == [] and serve_run.loaded == []


def test_serve_takes_a_folder_named_serve(serve_run, config_tree, monkeypatch):
    folder = config_tree.tmp / "serve"
    folder.mkdir()
    monkeypatch.chdir(config_tree.tmp)
    assert server.main(["serve", "serve"], environ=serve_run.env) == 0
    assert serve_run.loaded == [os.path.realpath(folder)]


@pytest.mark.parametrize(
    "text",
    [
        "canary-nul\x00dir",
        "canary-lone\ud800",
        "canary-cr\rdir",
        "canary-newline\ndir",
        "canary-esc\x1b[2J",
        "canary-del\x7fdir",
        "canary-bidi\u202edir",
        "canary-c1\u0085dir",
        "/" + "a" * 100_000,
        "",
    ],
)
def test_hostile_serve_folders_are_refused_with_one_line(serve_run, capsys, text):
    assert server.main(["serve", text], environ=serve_run.env) == 2
    assert capsys.readouterr().err == SERVE_FOLDER_ERROR  # one fixed line, no echo
    assert serve_run.binds == [] and serve_run.loaded == [] and serve_run.runs == []


@pytest.mark.parametrize("name", ["canary-esc\x1b[2J-dir", "canary-nl\n-dir", "canary-del\x7f"])
def test_a_real_folder_with_a_control_byte_in_its_name_is_refused(
    serve_run, config_tree, capsys, name
):
    folder = config_tree.tmp / name  # the folder exists: only the character check refuses it
    folder.mkdir()
    assert server.main(["serve", str(folder)], environ=serve_run.env) == 2
    assert capsys.readouterr().err == SERVE_FOLDER_ERROR
    assert serve_run.loaded == []


def test_a_symlink_to_a_folder_is_followed(serve_run, config_tree):
    link = config_tree.tmp / "canary-link-dir"
    link.symlink_to(config_tree.start)
    assert server.main(["serve", str(link)], environ=serve_run.env) == 0
    assert serve_run.loaded == [os.path.realpath(config_tree.start)]


def test_a_symlink_to_a_file_is_refused(serve_run, config_tree, capsys):
    target = config_tree.tmp / "canary-file.txt"
    target.write_text("not a folder", encoding="utf-8")
    link = config_tree.tmp / "canary-link-file"
    link.symlink_to(target)
    assert server.main(["serve", str(link)], environ=serve_run.env) == 2
    assert capsys.readouterr().err == SERVE_FOLDER_ERROR


def test_dot_dot_and_a_trailing_slash_name_the_same_folder(serve_run, config_tree):
    arg = str(config_tree.start / ".." / "b") + os.sep
    assert server.main(["serve", arg], environ=serve_run.env) == 0
    assert serve_run.loaded == [os.path.realpath(config_tree.start)]


def test_a_missing_folder_is_refused_with_one_line(serve_run, config_tree, capsys):
    missing = config_tree.tmp / "canary-missing"
    assert server.main(["serve", str(missing)], environ=serve_run.env) == 2
    assert capsys.readouterr().err == SERVE_FOLDER_ERROR
    assert serve_run.binds == []


def test_a_file_instead_of_a_folder_is_refused_with_one_line(serve_run, config_tree, capsys):
    plain = config_tree.tmp / "canary-plain-file"
    plain.write_text("x", encoding="utf-8")
    assert server.main(["serve", str(plain)], environ=serve_run.env) == 2
    assert capsys.readouterr().err == SERVE_FOLDER_ERROR


def test_an_unreadable_folder_stops_the_start_with_one_line(serve_run, config_tree, capsys):
    if os.geteuid() == 0:
        pytest.skip("root reads every folder: the unreadable case is not tested as root")
    locked = config_tree.tmp / "canary-locked"
    locked.mkdir()
    os.chmod(locked, 0)
    try:
        code = server.main(["serve", str(locked)], environ=serve_run.env)
    finally:
        os.chmod(locked, 0o700)
    assert code == 2 and serve_run.binds == []
    lines = capsys.readouterr().err.strip().splitlines()
    assert len(lines) == 1 and lines[0].startswith("cerberus: config error: ")


@pytest.mark.parametrize("port", ["1", "65535"])
def test_the_port_limits_pass(serve_run, port):
    assert server.main(["serve", "--port", port], environ=serve_run.env) == 0
    assert serve_run.binds == [("127.0.0.1", int(port))]


def test_the_folder_argument_limit_is_4096_bytes(monkeypatch):
    # a real folder of this length cannot be opened on Linux, so the path checks are stubbed here
    monkeypatch.setattr(os.path, "realpath", lambda p: p)
    monkeypatch.setattr(os.path, "isdir", lambda p: True)
    at_limit = "/" + "a" * 4095
    assert len(at_limit.encode()) == 4096
    assert server._serve_folder(at_limit) == at_limit
    assert server._serve_folder("/" + "a" * 4096) is None  # 4097 bytes
    assert server._serve_folder("/" + "é" * 2047) == "/" + "é" * 2047  # 4095 bytes
    assert server._serve_folder("/" + "é" * 2048) is None  # 4097 bytes: bytes, not characters


# ---- two clients on one server (21.23e stress; the fake model; real HTTP) --------------------

import sys  # noqa: E402

# CI sets no PYTHONPATH, so the agents folder goes on the path (as test_investigator.py does).
sys.path.insert(0, str(REPO / "agents"))
from cerberus_agents import registry as reg_mod  # noqa: E402

from cerberus_investigator import app as inv_app  # noqa: E402
from cerberus_investigator import schema as inv_schema  # noqa: E402
from cerberus_investigator import store as inv_store  # noqa: E402
from cerberus_investigator.adapter import FakeAdapter, ModelTurn, ToolCall  # noqa: E402

STRESS_TOKEN = os.urandom(32).hex()  # a random test token, held in memory only
HOLD_SCRIPT = (ModelTurn(tool_calls=(ToolCall("hold", {}),)), ModelTurn(text="done"))


class _Hold:
    """A tool that waits while `release` is clear. The fake model calls it once in each turn."""

    def __init__(self):
        self.release = threading.Event()
        self.release.set()

    def factory(self):
        def handler(arguments):
            assert self.release.wait(10)
            return {"ok": True}, "held"

        registry = reg_mod.Registry()
        registry.register(
            reg_mod.Tool(name="hold", description="d", properties={}, handler=handler)
        )
        return registry


def _in_threads(fns):
    out = [None] * len(fns)

    def run(i, fn):
        try:
            out[i] = fn()
        except Exception as exc:  # reported below, never swallowed
            out[i] = repr(exc)

    threads = [threading.Thread(target=run, args=(i, f), daemon=True) for i, f in enumerate(fns)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(20)
    assert not any(thread.is_alive() for thread in threads), "a request hung"
    assert not any(isinstance(r, str) for r in out), out
    return out


def _stream_status(port, sid, barrier, out):
    """One event stream. It holds its socket until both streams have an answer."""
    sock = socket.create_connection(("127.0.0.1", port), timeout=10)
    try:
        sock.sendall(
            b"GET /api/inv/sessions/%s/events HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n"
            b"%s: %s\r\n\r\n"
            % (sid.encode(), port, inv_schema.TOKEN_HEADER.encode(), STRESS_TOKEN.encode())
        )
        raw = sock.recv(100)
        out.append(int(raw[9:12]) if raw.startswith(b"HTTP/1.1 ") else repr(raw[:20]))
        barrier.wait(10)
    finally:
        sock.close()


def test_two_clients_and_two_sessions_never_get_404_or_500(tmp_path, store):
    hold = _Hold()
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    investigator = inv_app.Investigator(
        STRESS_TOKEN,
        inv_store.Store(tmp_path / "state"),
        FakeAdapter(script=HOLD_SCRIPT),
        registry_factory=hold.factory,
    )
    app = server.create_app(port, data=store, dist=tmp_path / "no-dist", investigator=investigator)
    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=port,
        log_level="critical",
        lifespan="off",
        access_log=False,
        server_header=False,
        proxy_headers=False,
        ws="none",
    )
    running = uvicorn.Server(config)
    thread = threading.Thread(target=running.run, daemon=True)
    thread.start()
    seen = []  # every status of every call

    def call(method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            headers = {inv_schema.TOKEN_HEADER: STRESS_TOKEN, "content-type": "application/json"}
            conn.request(method, path, body=body, headers=headers)
            resp = conn.getresponse()
            raw = resp.read()
            seen.append(resp.status)
            return resp.status, raw
        finally:
            conn.close()

    def new_session():
        status, raw = call("POST", "/api/inv/sessions", b"{}")
        assert status == 201, raw
        return json.loads(raw)["session_id"]

    def turn(sid):
        body = json.dumps({"message": "why was the last run slow?"}).encode()
        return call("POST", f"/api/inv/sessions/{sid}/turns", body)

    def wait_idle(sid):
        end = time.monotonic() + 10
        while True:
            status, raw = call("GET", f"/api/inv/sessions/{sid}/history?limit=1")
            assert status == 200
            if json.loads(raw)["busy"] is False:
                return
            assert time.monotonic() < end, "the session stayed busy"
            time.sleep(0.01)

    try:
        deadline = time.monotonic() + 10
        while not running.started:
            assert time.monotonic() < deadline
            time.sleep(0.01)
        for _ in range(20):
            # two clients open the event stream of one session: one 200, one 409 busy
            sid = new_session()
            barrier = threading.Barrier(2, timeout=10)
            out = []
            _in_threads(
                [
                    lambda sid=sid, barrier=barrier, out=out: _stream_status(
                        port, sid, barrier, out
                    )
                    for _ in range(2)
                ]
            )
            assert sorted(map(str, out)) == ["200", "409"], out
            # two turns at once on one session: one 202, one 409 busy (a gate holds the first)
            hold.release.clear()
            sid = new_session()
            results = _in_threads([lambda sid=sid: turn(sid), lambda sid=sid: turn(sid)])
            assert sorted(r[0] for r in results) == [202, 409]
            busy = [r for r in results if r[0] == 409][0][1]
            assert json.loads(busy)["error"] == "busy"
            hold.release.set()
            wait_idle(sid)
            # two different sessions at once: both turns are accepted and both complete
            first, second = new_session(), new_session()
            results = _in_threads([lambda s=first: turn(s), lambda s=second: turn(s)])
            assert [r[0] for r in results] == [202, 202]
            wait_idle(first)
            wait_idle(second)
    finally:
        running.should_exit = True
        thread.join(10)
    assert not {s for s in seen} - {200, 201, 202, 409}, sorted(set(seen))
