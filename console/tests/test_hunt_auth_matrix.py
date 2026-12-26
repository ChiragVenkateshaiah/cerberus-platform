"""Hunt (S2): a wrong or missing token, Host or Origin is refused on every route and method.

Every path of openapi.json, every method (also HEAD, OPTIONS, TRACE and an unknown verb), every
bad token shape. The answer must be one fixed body, with no `Allow` header and no hint of which
route or method exists. Then the same on a real loopback server for the HTTP/1.0 oddities.
"""

# The `data` fixture is a test parameter, which ruff reads as a redefinition (F811).
# ruff: noqa: F811
import json

import pytest
import test_hunt_support as hs
from test_hunt_support import (  # noqa: F401  (fixtures)
    AUTH,
    BASE,
    MARK,
    TOKEN,
    RealServer,
    block_outside_loopback,
    data,
    make,
    new_session,
    tmp_home,
    tree_hash,
)

OPENAPI = json.loads((hs.REPO / "console" / "cerberus_investigator" / "openapi.json").read_text())
METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS", "TRACE", "FOO"]
FIXED_401 = b'{"ok":false,"error":"unauthorized","text":"That request is not allowed."}'
FIXED_400 = b'{"ok":false,"error":"refused","text":"That request is not allowed."}'
FIXED_403 = b'{"ok":false,"error":"forbidden","text":"That request is not allowed."}'

BAD_TOKENS = [
    None,
    "",
    "0" * 64,
    TOKEN[:-1],
    TOKEN + "0",
    TOKEN.upper(),
    " " + TOKEN,
    TOKEN + " ",
    "A" * 5000,
    "é".encode("latin-1") * 64,
    TOKEN[:32],
]


def paths(sid):
    out = [
        "/api/inv",
        "/api/inv/",
        "/api/inv/nothing",
        "/api/inv/sessions/",
        "/api/inv/%2e%2e/health",
    ]
    for template in OPENAPI["paths"]:
        for ident in (sid,):
            out.append(template.replace("{session_id}", ident).replace("{command}", "status"))
    # the same routes with the optional ones switched on
    out += ["/api/inv/decisions", "/api/inv/rules", f"/api/inv/rules?session={sid}"]
    return sorted(set(out))


@pytest.mark.parametrize("method", METHODS)
def test_every_route_and_method_refuses_a_bad_token_with_one_fixed_body(method, tmp_path, data):
    """One method per test: the full path and token matrix, each test under 5 s."""
    inv, client, state = make(
        data, tmp_path, decisions_dir=tmp_path / "state", house_rules_dir=tmp_path / "state"
    )
    sid = new_session(client)
    before = tree_hash(tmp_path)
    count = 0
    for path in paths(sid):
        for token in BAD_TOKENS:
            headers = {} if token is None else {"x-cerberus-token": token}
            resp = client.request(method, path, headers=headers, content=b"{}")
            count += 1
            assert resp.status_code == 401, (method, path, resp.status_code)
            assert "allow" not in resp.headers, (method, path)
            assert resp.content == (b"" if method == "HEAD" else FIXED_401), (method, path)
    assert count == len(paths(sid)) * len(BAD_TOKENS)
    assert tree_hash(tmp_path) == before  # S7: a refusal writes nothing


def test_a_second_token_header_is_refused_even_when_one_is_right(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = new_session(client)
    for path in (f"/api/inv/sessions/{sid}/history", "/api/inv/models", "/api/inv/sessions"):
        resp = client.get(path, headers=[("x-cerberus-token", TOKEN), ("x-cerberus-token", TOKEN)])
        assert resp.status_code == 401 and resp.content == FIXED_401
        resp = client.get(path, headers=[("x-cerberus-token", TOKEN), ("X-Cerberus-Token", "no")])
        assert resp.status_code == 401
        resp = client.get(path, headers=[("X-CERBERUS-TOKEN", TOKEN)])
        assert resp.status_code == 200  # a header name is not case sensitive


@pytest.mark.parametrize(
    "host",
    [
        "evil.example",
        "127.0.0.1",
        "127.0.0.1:8766",
        "127.0.0.1:08765",
        "localhost:8765",
        "127.0.0.1:8765.",
        "127.0.0.1:8765 ",
        "[::1]:8765",
        "0.0.0.0:8765",
        "127.0.0.1:8765@evil",
        "evil@127.0.0.1:8765",
        "",
        MARK,
    ],
)
def test_a_wrong_host_is_refused_with_a_good_token_on_every_method(host, tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = new_session(client)
    before = tree_hash(tmp_path)
    for path in (
        "/api/inv/models",
        f"/api/inv/sessions/{sid}/history",
        "/api/inv/sessions",
        "/api/inv/nothing",
        "/api/health",
        "/api/runs",
        "/",
    ):
        for method in METHODS:
            resp = client.request(method, path, headers={**AUTH, "host": host}, content=b"{}")
            assert resp.status_code == 400, (method, path, host)
            assert resp.content == (b"" if method == "HEAD" else FIXED_400)
            assert MARK not in resp.text
    assert tree_hash(tmp_path) == before


@pytest.mark.parametrize(
    "origin",
    [
        "http://evil.example",
        "null",
        "",
        "http://127.0.0.1:8765/",
        "https://127.0.0.1:8765",
        "HTTP://127.0.0.1:8765",
        "http://127.0.0.1:8766",
        "http://localhost:8765",
        "http://127.0.0.1:8765 ",
        "http://127.0.0.1:8765, http://evil.example",
        MARK,
    ],
)
def test_a_foreign_origin_is_refused_with_a_good_token_on_every_method(origin, tmp_path, data):
    inv, client, state = make(data, tmp_path)
    sid = new_session(client)
    before = tree_hash(tmp_path)
    for path in (
        "/api/inv/models",
        f"/api/inv/sessions/{sid}/turns",
        "/api/inv/sessions",
        f"/api/inv/sessions/{sid}/delete",
        "/api/health",
    ):
        for method in METHODS:
            headers = {**AUTH, "content-type": "application/json", "origin": origin}
            resp = client.request(method, path, headers=headers, content=b'{"message":"x"}')
            assert resp.status_code == 403, (method, path, origin, resp.status_code)
            assert resp.content == (b"" if method == "HEAD" else FIXED_403)
    assert tree_hash(tmp_path) == before


def test_two_origin_headers_are_refused_even_when_both_are_right(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    headers = [("x-cerberus-token", TOKEN), ("origin", BASE), ("origin", BASE)]
    resp = client.get("/api/inv/models", headers=headers)
    assert resp.status_code == 403 and resp.content == FIXED_403


def test_host_is_checked_before_origin_and_before_the_token(tmp_path, data):
    inv, client, state = make(data, tmp_path)
    resp = client.get(
        "/api/inv/models",
        headers={"host": "evil", "origin": "http://evil", "x-cerberus-token": "bad"},
    )
    assert resp.status_code == 400 and resp.content == FIXED_400
    resp = client.get(
        "/api/inv/models", headers={"origin": "http://evil", "x-cerberus-token": "bad"}
    )
    assert resp.status_code == 403 and resp.content == FIXED_403


def _status_of(raw: bytes) -> int:
    line = raw.split(b"\r\n", 1)[0]
    return int(line.split()[1]) if line.startswith(b"HTTP/") else -1


def _body_of(raw: bytes) -> bytes:
    return raw.split(b"\r\n\r\n", 1)[1] if b"\r\n\r\n" in raw else b""


def test_http_framing_oddities_on_a_real_server_never_skip_the_checks(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        host = f"127.0.0.1:{srv.port}".encode()
        # the Guard of this server was built for the port of the real server
        good = b"Host: " + host + b"\r\nConnection: close\r\n"
        cases = {
            "http10 no host": (b"GET /api/inv/models HTTP/1.0\r\nConnection: close\r\n\r\n", {400}),
            "http10 host no token": (b"GET /api/inv/models HTTP/1.0\r\n" + good + b"\r\n", {401}),
            "http10 head no token": (b"HEAD /api/inv/models HTTP/1.0\r\n" + good + b"\r\n", {401}),
            "trace no token": (
                b"TRACE /api/inv/models HTTP/1.1\r\n" + good + b"\r\n",
                {401, 405, 501},
            ),
            "options no token": (b"OPTIONS /api/inv/models HTTP/1.1\r\n" + good + b"\r\n", {401}),
            "connect": (
                b"CONNECT 127.0.0.1:1 HTTP/1.1\r\n" + good + b"\r\n",
                {400, 401, 404, 405, 501},
            ),
            "two hosts": (
                b"GET /api/inv/models HTTP/1.1\r\nHost: "
                + host
                + b"\r\nHost: "
                + host
                + b"\r\nConnection: close\r\n\r\n",
                {400},
            ),
            "absolute form": (
                b"GET http://evil.example/api/inv/models HTTP/1.1\r\n" + good + b"\r\n",
                {400, 401, 404},
            ),
            "dot segments": (
                b"GET /api/inv/../inv/models HTTP/1.1\r\n" + good + b"\r\n",
                {401, 404, 400},
            ),
            "encoded slash": (
                b"GET /api%2Finv%2Fmodels HTTP/1.1\r\n" + good + b"\r\n",
                {401, 404, 400},
            ),
            "double slash": (
                b"GET //api/inv/models HTTP/1.1\r\n" + good + b"\r\n",
                {200, 401, 404, 400},
            ),
            "te and cl": (
                b"POST /api/inv/sessions HTTP/1.1\r\n"
                + good
                + b"Content-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
                {400, 401},
            ),
            "folded header": (
                b"GET /api/inv/models HTTP/1.1\r\n" + good + b"X-A: b\r\n c\r\n\r\n",
                {400, 401},
            ),
            "nul in path": (
                b"GET /api/inv/models%00 HTTP/1.1\r\n" + good + b"\r\n",
                {401, 404, 400},
            ),
            "bare lf": (
                b"GET /api/inv/models HTTP/1.1\nHost: " + host + b"\nConnection: close\n\n",
                {400, 401},
            ),
        }
        for name, (payload, wanted) in cases.items():
            raw = srv.raw(payload)
            status = _status_of(raw)
            assert status in wanted or raw == b"", (name, status, raw[:200])
            body = _body_of(raw)
            assert b"Traceback" not in raw and MARK.encode() not in raw
            if status == 401:
                assert body in (b"", FIXED_401), (name, body)
        # a no-token request leaves the server healthy and the token still works
        ok = srv.raw(
            b"GET /api/inv/models HTTP/1.1\r\n"
            + good
            + b"x-cerberus-token: "
            + TOKEN.encode()
            + b"\r\n\r\n"
        )
        assert _status_of(ok) == 200


def test_wire_garbage_gets_no_echo_no_traceback_and_leaves_the_server_alive(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        host = b"Host: 127.0.0.1:%d\r\nConnection: close\r\n" % srv.port
        tok = b"x-cerberus-token: " + TOKEN.encode() + b"\r\n"
        payloads = {
            "long path": b"GET /api/inv/"
            + MARK.encode() * 20000
            + b" HTTP/1.1\r\n"
            + host
            + b"\r\n",
            "long header": b"GET /api/inv/models HTTP/1.1\r\n"
            + host
            + b"X-A: "
            + MARK.encode() * 20000
            + b"\r\n\r\n",
            "many headers": b"GET /api/inv/models HTTP/1.1\r\n"
            + host
            + b"".join(b"X-%d: a\r\n" % i for i in range(5000))
            + b"\r\n",
            "garbage": MARK.encode() + b"\x00\xff\xfe\r\n\r\n",
            "empty": b"\r\n\r\n",
            "bad version": b"GET /api/inv/models HTTP/9.9\r\n" + host + b"\r\n",
            "bad version 2": b"GET /api/inv/models HTTX/1.1\r\n" + host + b"\r\n",
            "upgrade": b"GET /api/inv/models HTTP/1.1\r\n"
            + host
            + b"Upgrade: websocket\r\nConnection: Upgrade\r\n\r\n",
            "expect": b"POST /api/inv/sessions HTTP/1.1\r\n"
            + host
            + tok
            + b"Expect: 100-continue\r\ncontent-type: application/json\r\n"
            + b"content-length: 2\r\n\r\n{}",
            "negative length": b"POST /api/inv/sessions HTTP/1.1\r\n"
            + host
            + tok
            + b"content-type: application/json\r\ncontent-length: -1\r\n\r\n{}",
            "two lengths": b"POST /api/inv/sessions HTTP/1.1\r\n"
            + host
            + tok
            + b"content-type: application/json\r\ncontent-length: 2\r\ncontent-length: 5\r\n\r\n{}",
            "huge length": b"POST /api/inv/sessions HTTP/1.1\r\n"
            + host
            + tok
            + b"content-type: application/json\r\ncontent-length: 99999999999999999999\r\n\r\n{}",
            "nul header": b"GET /api/inv/models HTTP/1.1\r\n" + host + b"X-A: a\x00b\r\n\r\n",
            "space before colon": b"GET /api/inv/models HTTP/1.1\r\n"
            + host
            + tok.replace(b":", b" :")
            + b"\r\n",
        }
        for name, payload in payloads.items():
            raw = srv.raw(payload, timeout=4)
            assert MARK.encode() not in raw, name
            assert b"Traceback" not in raw and b"site-packages" not in raw, name
            if raw:
                assert raw.startswith(b"HTTP/1.1 "), (name, raw[:40])
                status = int(raw.split()[1])
                assert status in (
                    100,
                    200,
                    202,
                    400,
                    401,
                    404,
                    405,
                    411,
                    413,
                    414,
                    415,
                    431,
                    505,
                ), (name, status)
        # many requests in one write (pipelining) each get an answer and the loop is not stuck
        one = (
            b"GET /api/inv/models HTTP/1.1\r\n"
            + host.replace(b"Connection: close\r\n", b"")
            + tok
            + b"\r\n"
        )
        raw = srv.raw(one * 50 + b"GET /api/inv/models HTTP/1.1\r\n" + host + tok + b"\r\n")
        assert raw.count(b"HTTP/1.1 200") == 51
        alive = srv.raw(b"GET /api/inv/models HTTP/1.1\r\n" + host + tok + b"\r\n")
        assert alive.startswith(b"HTTP/1.1 200")
