"""The live read-only mode of the local app (ADR 0037; step 21.6). Fake sources only.

No network, no AWS, no boto3: every source is a fake from tests/fakes.py. Needs FastAPI like
test_app_server.py (skips without it; CI sets CERBERUS_REQUIRE_APP=1).
"""

import json
import logging
import os
import threading
from datetime import UTC, datetime, timedelta
from pathlib import Path

import fakes
import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")
    pytest.importorskip("uvicorn")

from starlette.testclient import TestClient

from cerberus_app import data as recorded
from cerberus_app import live as live_mode
from cerberus_app import server
from cerberus_app.server import FORBIDDEN, REFUSED, UNAVAILABLE, create_app
from cerberus_app.server import _wire as wire
from cerberus_console import api, config

PORT = 8765
BASE = f"http://127.0.0.1:{PORT}"
RUN = "exercise-20261008T085728Z"  # in the recorded details AND in the fake run records

# Built at runtime, so no key-shaped literal sits in the repository.
KEY_ID = "ASIA" + "ABCDEFGHIJKLMNOP"
LONG_LIVED = "AKIA" + "ABCDEFGHIJKLMNOP"
SECRET = "canary-secret-" + "x" * 30
TOKEN = "canary-token-" + "y" * 40
GOOD = {"AWS_ACCESS_KEY_ID": KEY_ID, "AWS_SECRET_ACCESS_KEY": SECRET, "AWS_SESSION_TOKEN": TOKEN}
CANARIES = (KEY_ID, SECRET, TOKEN, LONG_LIVED)


@pytest.fixture(scope="module")
def store():
    return recorded.load()


@pytest.fixture()
def runs_dir(tmp_path):
    return fakes.materialize_runs(tmp_path / "runs")


@pytest.fixture()
def built_web(tmp_path, monkeypatch):
    # a start needs the web build (ADR 0040 D8); CI runs these tests without a build,
    # so a minimal stand-in dist is written here and the real console/web/dist is not used
    dist = tmp_path / "built-web"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><div id=root></div>")
    (dist / "tt-allow.js").write_text("void 0;")
    monkeypatch.setattr(server, "WEB_DIST", dist)
    return dist


class Clock:
    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


def make(store, runs_dir, tmp_path, *, sfn=None, athena=None, clock=None, **kw):
    sources = fakes.aws_sources(runs_dir, sfn_client=sfn, athena_client=athena)
    reader = live_mode.Live(sources, store.details, clock=clock or Clock(), **kw)
    app = create_app(PORT, data=store, dist=tmp_path / "no-dist", live=reader)
    client = TestClient(app, base_url=BASE, raise_server_exceptions=False)
    return client, reader


def check_headers(resp):
    csp = resp.headers["content-security-policy"]
    assert "'unsafe-inline'" not in csp and "'unsafe-eval'" not in csp
    assert "require-trusted-types-for 'script'" in csp and "frame-ancestors 'none'" in csp
    assert resp.headers["cache-control"] == "no-store"
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["referrer-policy"] == "no-referrer"
    assert resp.headers["x-frame-options"] == "DENY"
    assert "access-control-allow-origin" not in resp.headers


# ---- the credential check ---------------------------------------------------------------


def test_accepts_session_credentials():
    live_mode.check_session_credentials(GOOD)


@pytest.mark.parametrize(
    "env",
    [
        {},
        {**GOOD, "AWS_ACCESS_KEY_ID": LONG_LIVED},  # AKIA: a long-lived key
        {**GOOD, "AWS_ACCESS_KEY_ID": "ASIA"},  # too short
        {**GOOD, "AWS_ACCESS_KEY_ID": KEY_ID + "Z"},  # too long
        {**GOOD, "AWS_ACCESS_KEY_ID": KEY_ID.lower()},
        {**GOOD, "AWS_ACCESS_KEY_ID": " " + KEY_ID},
        {**GOOD, "AWS_ACCESS_KEY_ID": "ASIA" + "A" * 15 + "-"},
        {"AWS_ACCESS_KEY_ID": KEY_ID, "AWS_SECRET_ACCESS_KEY": SECRET},  # no token
        {**GOOD, "AWS_SESSION_TOKEN": ""},
        {**GOOD, "AWS_SESSION_TOKEN": "  "},
        {**GOOD, "AWS_SESSION_TOKEN": "two words"},
        {"AWS_ACCESS_KEY_ID": KEY_ID, "AWS_SESSION_TOKEN": TOKEN},  # no secret
        {**GOOD, "AWS_SECRET_ACCESS_KEY": ""},
    ],
)
def test_refuses_anything_that_is_not_session_credentials(env):
    with pytest.raises(live_mode.LiveRefused) as err:
        live_mode.check_session_credentials(env)
    for value in (*env.values(), *CANARIES):
        if len(value.strip()) >= 8:  # a short prefix such as ASIA is named in the message
            assert value not in str(err.value)


@pytest.mark.parametrize(
    "env",
    [
        {**GOOD, "AWS_ACCESS_KEY_ID": LONG_LIVED},
        {k: v for k, v in GOOD.items() if k != "AWS_SESSION_TOKEN"},
        {},
    ],
)
def test_main_exits_2_and_never_echoes_a_credential(env, monkeypatch, capsys):
    started = []
    monkeypatch.setattr("uvicorn.run", lambda *a, **k: started.append(1))
    built = []
    monkeypatch.setattr(live_mode, "build_sources", lambda: built.append(1))
    assert server.main(["--live", "--port", "8791"], environ=env) == 2
    seen = capsys.readouterr()
    for value in (*env.values(), *CANARIES):
        assert value not in seen.out + seen.err
    assert not started and not built  # nothing starts, no AWS client is built


def test_main_starts_live_with_session_credentials_and_a_fake_source(
    monkeypatch, capsys, runs_dir, caplog, built_web
):
    captured = {}
    monkeypatch.setattr("uvicorn.run", lambda app, **kw: captured.update(app=app, **kw))
    monkeypatch.setattr(live_mode, "build_sources", lambda: fakes.aws_sources(runs_dir))
    with caplog.at_level(logging.DEBUG):
        assert server.main(["--live", "--port", "8791"], environ=GOOD) == 0
    seen = capsys.readouterr()
    assert "live" in seen.out and captured["host"] == "127.0.0.1"
    for value in CANARIES:
        assert value not in seen.out + seen.err + caplog.text
    client = TestClient(captured["app"], base_url="http://127.0.0.1:8791")
    assert client.get("/api/health").json()["mode"] == "live"


def test_main_without_live_ignores_the_credentials_and_stays_recorded(
    monkeypatch, capsys, built_web
):
    captured = {}
    monkeypatch.setattr("uvicorn.run", lambda app, **kw: captured.update(app=app))
    monkeypatch.setattr(live_mode, "build_sources", lambda: pytest.fail("no live sources"))
    assert server.main(["--port", "8791"], environ={"AWS_ACCESS_KEY_ID": LONG_LIVED}) == 0
    client = TestClient(captured["app"], base_url="http://127.0.0.1:8791")
    assert client.get("/api/health").json()["mode"] == "recorded"
    assert "live" not in client.get("/api/runs").json()


# ---- the live answers -------------------------------------------------------------------


def test_health_says_live_and_recorded_stays_recorded(store, runs_dir, tmp_path):
    client, _ = make(store, runs_dir, tmp_path)
    assert client.get("/api/health").json() == {
        "ok": True,
        "mode": "live",
        "frontend": "placeholder",
        "investigator": False,
    }
    plain = TestClient(create_app(PORT, data=store, dist=tmp_path / "x"), base_url=BASE)
    assert plain.get("/api/health").json()["mode"] == "recorded"
    body = plain.get("/api/runs").json()
    assert "live" not in body
    assert body == {**store.runs_body()}


def test_runs_gets_a_live_status_and_keeps_the_recorded_body(store, runs_dir, tmp_path):
    client, _ = make(store, runs_dir, tmp_path)
    body = client.get("/api/runs").json()
    live = body.pop("live")
    assert body == store.runs_body()  # the recorded part is unchanged
    assert live["available"] is True and live["command"] == "status"
    assert set(live) == {"available", "command", "data"}
    assert live["data"]["gold"]["available"] is True
    assert {t["table"] for t in live["data"]["gold"]["tables"]} >= {"fct_transactions"}


def test_run_detail_gets_a_live_section_for_a_loaded_id(store, runs_dir, tmp_path):
    client, _ = make(store, runs_dir, tmp_path)
    body = client.get(f"/api/runs/{RUN}").json()
    assert body["detail"] == store.details[RUN] and body["id"] == RUN
    assert body["live"]["available"] is True and body["live"]["command"] == "run"
    assert body["live"]["data"]["record"]["execution"] == RUN


def test_replay_is_recorded_only(store, runs_dir, tmp_path):
    client, _ = make(store, runs_dir, tmp_path)
    window = next(iter(store.windows))
    assert client.get(f"/api/replay/{window}").json() == {
        "ok": True,
        "window": store.windows[window],
    }


def test_a_source_that_fails_is_a_fixed_unavailable_section(store, runs_dir, tmp_path, caplog):
    sources = fakes.aws_sources(runs_dir)
    sources.sfn_factory = lambda: fakes.ExplodingSfn()
    sources.freshness_factory = lambda: fakes.ExplodingFresh()
    reader = live_mode.Live(sources, store.details, clock=Clock())
    app = create_app(PORT, data=store, dist=tmp_path / "x", live=reader)
    client = TestClient(app, base_url=BASE, raise_server_exceptions=False)
    with caplog.at_level(logging.DEBUG):
        resp = client.get("/api/runs")
    assert resp.status_code == 200
    live = resp.json()["live"]
    assert live["available"] is True  # status answers, its sections say unavailable
    assert live["data"]["gold"] == {"available": False}
    assert fakes.FAKE_ACCOUNT not in resp.text + caplog.text
    assert "boom" not in resp.text + caplog.text


# ---- the gate fails closed --------------------------------------------------------------


def _fake_call(body):
    def call(self, argv):
        return api.Response(200, body)

    return call


@pytest.mark.parametrize(
    "bad",
    [
        "arn:aws:s3:::secret-bucket",
        "AKIA" + "ABCDEFGHIJKLMNOP",
        "token " + "A1b2C3d4" * 6,
        "a@example.com",
        "x" * 5 + "123456789012" + "y",
        "<script>alert(1)</script>",
    ],
)
def test_a_live_result_that_fails_the_gate_gives_one_fixed_body(
    bad, store, runs_dir, tmp_path, monkeypatch, caplog
):
    body = {"ok": True, "command": "status", "text": "t", "data": {"note": bad}}
    monkeypatch.setattr(live_mode.Live, "_call", _fake_call(body))
    client, _ = make(store, runs_dir, tmp_path)
    with caplog.at_level(logging.DEBUG):
        resp = client.get("/api/runs")
    assert resp.status_code == 503
    assert resp.content == wire(UNAVAILABLE)
    check_headers(resp)
    assert bad not in resp.text + caplog.text  # nothing of the result is logged
    # the run detail fails the same way, and the failure is cached, not retried
    bad_run = {"ok": True, "command": "run", "text": "t", "data": {"k": bad}}
    monkeypatch.setattr(live_mode.Live, "_call", _fake_call(bad_run))
    resp = client.get(f"/api/runs/{RUN}")
    assert resp.status_code == 503 and resp.content == wire(UNAVAILABLE)


def test_a_bad_key_and_a_non_finite_number_fail_the_gate():
    for body in (
        {"available": True, "data": {"arn:aws:s3:::b": 1}},
        {"available": True, "data": {"n": float("nan")}},
        {"available": True, "data": {"n": "x" * (config.RESPONSE_BYTES + 1)}},
    ):
        with pytest.raises(live_mode.LiveGateError):
            live_mode.gate(body)
    live_mode.gate({"available": True, "data": {"n": 1.5, "s": "fct_transactions 2026-10-13"}})


def test_the_real_dispatch_shapes_pass_the_gate(runs_dir):
    sources = fakes.aws_sources(runs_dir)
    for argv in (["status"], ["run", RUN]):
        resp = api.dispatch(argv, sources)
        assert resp.body["ok"] is True
        live_mode.gate({"command": resp.body["command"], "data": resp.body["data"]})


# ---- one door: fixed commands only ------------------------------------------------------


def test_only_status_and_run_with_a_loaded_id_reach_dispatch(
    store, runs_dir, tmp_path, monkeypatch
):
    seen = []
    real = api.dispatch

    def spy(argv, sources, now=None):
        seen.append(list(argv))
        return real(argv, sources, now)

    monkeypatch.setattr(live_mode.api, "dispatch", spy)
    client, reader = make(store, runs_dir, tmp_path)
    client.get("/api/runs")
    client.get(f"/api/runs/{RUN}")
    for ident in ("nope", "..", "w01", "run", "status;ls", "%2e%2e", "a b", "*"):
        resp = client.get(f"/api/runs/{ident}")
        assert resp.status_code == 404
        assert "live" not in resp.text
    client.get("/api/runs?command=cost&q=select 1")  # a query string is ignored
    assert reader.run("not-loaded") == {"available": False}
    assert reader.run("dq") == {"available": False}
    assert all(argv in (["status"], ["run", RUN]) for argv in seen)
    assert ["status"] in seen and ["run", RUN] in seen


def test_no_write_or_query_names_in_the_live_module():
    text = (server.Path(live_mode.__file__)).read_text()
    for word in ("start_query_execution", "StartQueryExecution", "put_", "delete_", "SELECT"):
        assert word not in text


# ---- cache, timeout, single flight ------------------------------------------------------


def test_the_cache_bounds_the_source_calls(store, runs_dir, tmp_path):
    athena, sfn, clock = fakes.FakeAthenaClient(), fakes.FakeSfnClient(), Clock()
    # A reader of its own cache would hide the test: build the readers fresh each call.
    calls = []

    def fresh():
        calls.append(1)
        return fakes.aws.AwsFreshnessReader(athena, clock, lambda s: None)

    sources = fakes.aws_sources(runs_dir, sfn_client=sfn, athena_client=athena)
    sources.freshness_factory = fresh
    reader = live_mode.Live(sources, store.details, clock=clock, ttl=30.0)
    first = reader.status()
    n = len(calls)
    assert reader.status() == first and reader.status() == first
    assert len(calls) == n  # served from the cache
    clock.t += 31
    reader.status()
    assert len(calls) > n  # the entry expired


def test_a_failed_read_is_remembered_briefly(store, runs_dir, monkeypatch):
    clock, calls = Clock(), []

    def boom(self, argv):
        calls.append(1)
        raise RuntimeError("boom " + SECRET)

    monkeypatch.setattr(live_mode.Live, "_call", boom)
    reader = live_mode.Live(fakes.aws_sources(runs_dir), store.details, clock=clock)
    assert reader.status() == {"available": False}
    assert reader.status() == {"available": False}
    assert len(calls) == 1
    clock.t += live_mode.FAILURE_TTL_SECONDS + 1
    reader.status()
    assert len(calls) == 2


def test_a_slow_source_times_out_and_is_not_asked_again(store, runs_dir, monkeypatch, caplog):
    release, started = threading.Event(), []

    def slow(self, argv):
        started.append(1)
        release.wait(5)
        return api.Response(200, {"ok": True, "command": "status", "data": {}})

    monkeypatch.setattr(live_mode.Live, "_call", slow)
    reader = live_mode.Live(fakes.aws_sources(runs_dir), store.details, clock=Clock(), timeout=0.05)
    try:
        with caplog.at_level(logging.DEBUG):
            assert reader.status() == {"available": False}
            assert reader.status() == {"available": False}
        assert len(started) == 1  # the second read came from the failure cache
    finally:
        release.set()


# ---- no credential anywhere -------------------------------------------------------------


def test_no_credential_in_any_response_header_or_log(
    store, runs_dir, tmp_path, monkeypatch, caplog, capsys
):
    for key, value in GOOD.items():
        monkeypatch.setenv(key, value)
    sources = fakes.aws_sources(runs_dir)
    sources.sfn_factory = lambda: (_ for _ in ()).throw(fakes.Boom(SECRET + TOKEN + KEY_ID))
    reader = live_mode.Live(sources, store.details, clock=Clock())
    app = create_app(PORT, data=store, dist=tmp_path / "x", live=reader)
    client = TestClient(app, base_url=BASE, raise_server_exceptions=False)
    paths = ["/", "/api/health", "/api/runs", f"/api/runs/{RUN}", "/api/replay/w01", "/api/x"]
    with caplog.at_level(logging.DEBUG):
        responses = [client.get(p) for p in paths]
        responses.append(client.get("/api/health", headers={"host": SECRET}))
        responses.append(client.get("/api/health", headers={"origin": TOKEN}))
        responses.append(client.post("/api/runs", content=KEY_ID))
    seen = capsys.readouterr()
    blob = caplog.text + seen.out + seen.err
    for resp in responses:
        blob += resp.text + json.dumps(dict(resp.headers))
    for value in CANARIES:
        assert value not in blob


# ---- Host, Origin and headers are the same in live mode ----------------------------------


@pytest.mark.parametrize("path", ["/", "/api/health", "/api/runs", f"/api/runs/{RUN}", "/api/zz"])
def test_live_responses_carry_the_same_headers(store, runs_dir, tmp_path, path):
    client, _ = make(store, runs_dir, tmp_path)
    check_headers(client.get(path))
    check_headers(client.head(path))


def test_host_and_origin_checks_apply_in_live_mode(store, runs_dir, tmp_path, monkeypatch):
    seen = []
    monkeypatch.setattr(live_mode.api, "dispatch", lambda *a, **k: seen.append(a) or pytest.fail())
    client, _ = make(store, runs_dir, tmp_path)
    for host in ("evil.example", f"127.0.0.1:{PORT + 1}", "127.0.0.1", ""):
        for path in ("/api/runs", f"/api/runs/{RUN}"):
            resp = client.get(path, headers={"host": host})
            assert resp.status_code == 400 and resp.content == wire(REFUSED)
            check_headers(resp)
    for origin in ("http://evil.example", "null", f"https://127.0.0.1:{PORT}"):
        resp = client.get("/api/runs", headers={"origin": origin})
        assert resp.status_code == 403 and resp.content == wire(FORBIDDEN)
    for method in ("post", "put", "delete", "patch"):
        resp = getattr(client, method)("/api/runs")
        assert resp.status_code == 405
    assert not seen  # a refused request never reaches a source


def test_a_second_server_error_stays_fixed(store, runs_dir, tmp_path, monkeypatch):
    client, reader = make(store, runs_dir, tmp_path)
    monkeypatch.setattr(type(reader), "status", lambda self: 1 / 0)
    resp = client.get("/api/runs")
    assert resp.status_code == 500 and resp.content == wire(UNAVAILABLE)
    check_headers(resp)


# ---- role session refresh, root refusal, cached gate failure -----------------------------


class FakeSts:
    def __init__(self, arn, clock, life=900):
        self.arn, self.clock, self.life, self.assumed = arn, clock, life, 0

    def get_caller_identity(self):
        return {"Arn": self.arn, "Account": fakes.FAKE_ACCOUNT}

    def assume_role(self, **kw):
        self.assumed += 1
        assert kw["DurationSeconds"] == 900 and kw["RoleArn"].endswith(":role/cerberus-console-cli")
        return {
            "Credentials": {
                "AccessKeyId": KEY_ID,
                "SecretAccessKey": SECRET,
                "SessionToken": f"{TOKEN}{self.assumed}",
                "Expiration": self.clock.now + timedelta(seconds=self.life),
            }
        }


class FakeBoto3:
    def __init__(self, sts):
        self.sts, self.sessions = sts, []

    def client(self, name, **kw):
        assert name == "sts"
        return self.sts

    def Session(self, **kw):  # noqa: N802 - the boto3 name
        self.sessions.append(kw)
        return object()


class DtClock:
    def __init__(self):
        self.now = datetime(2026, 12, 11, 12, 0, tzinfo=UTC)

    def __call__(self):
        return self.now


ASSUMED = "arn:aws:sts::" + fakes.FAKE_ACCOUNT + ":assumed-role/r/s"


def test_the_role_session_is_rebuilt_before_it_expires(monkeypatch):
    clock = DtClock()
    sts = FakeSts(ASSUMED, clock)
    boto3 = FakeBoto3(sts)
    built = []
    from cerberus_console import aws

    def fake_build(session=None, **kw):
        built.append(session())
        return fakes.aws_sources(Path("/nonexistent"))

    monkeypatch.setattr(aws, "build_sources", fake_build)
    sources = live_mode.build_sources(boto3, clock)
    sources.sfn()  # first use assumes the role
    sources.freshness()
    assert sts.assumed == 1 and len(built) == 1
    clock.now += timedelta(seconds=900 - 61)  # inside the keys' life: reused
    sources.sfn()
    assert sts.assumed == 1
    clock.now += timedelta(seconds=2)  # within 60 s of Expiration: rebuilt
    sources.sfn()
    assert sts.assumed == 2 and len(built) == 2
    assert boto3.sessions[1]["aws_session_token"].endswith("2")
    clock.now += timedelta(seconds=3600)  # long after expiry: a read still works
    sources.freshness()
    assert sts.assumed == 3


def test_a_live_read_after_expiry_succeeds_with_a_rebuilt_session(store, runs_dir, monkeypatch):
    clock = DtClock()
    sts = FakeSts(ASSUMED, clock)
    from cerberus_console import aws

    real = fakes.aws_sources(runs_dir)
    monkeypatch.setattr(aws, "build_sources", lambda session=None, **kw: (session(), real)[1])
    sources = live_mode.build_sources(FakeBoto3(sts), clock)
    tick = Clock()
    reader = live_mode.Live(sources, store.details, clock=tick, ttl=1.0)
    assert reader.status()["available"] is True
    clock.now += timedelta(seconds=901)  # the first role keys are gone
    tick.t += 5  # the answer cache expired too
    assert reader.status()["available"] is True
    assert sts.assumed == 2


def test_root_credentials_are_refused_with_a_fixed_message(monkeypatch, capsys, built_web):
    clock = DtClock()
    sts = FakeSts("arn:aws:iam::" + fakes.FAKE_ACCOUNT + ":root", clock)
    with pytest.raises(live_mode.LiveRefused) as err:
        live_mode.build_sources(FakeBoto3(sts), clock)
    assert fakes.FAKE_ACCOUNT not in str(err.value) and sts.assumed == 0
    refusal = err.value

    def refuse():
        raise refusal

    monkeypatch.setattr(live_mode, "build_sources", refuse)
    monkeypatch.setattr("uvicorn.run", lambda *a, **k: pytest.fail("must not start"))
    assert server.main(["--live", "--port", "8791"], environ=GOOD) == 2
    seen = capsys.readouterr()
    for value in (fakes.FAKE_ACCOUNT, *CANARIES):
        assert value not in seen.out + seen.err


def test_a_cached_gate_failure_raises_a_new_error_each_time(store, runs_dir, monkeypatch):
    body = {"ok": True, "command": "status", "text": "t", "data": {"n": "<b>"}}
    monkeypatch.setattr(live_mode.Live, "_call", _fake_call(body))
    reader = live_mode.Live(fakes.aws_sources(runs_dir), store.details, clock=Clock())
    errors = []
    for _ in range(3):
        with pytest.raises(live_mode.LiveGateError) as err:
            reader.status()
        errors.append(err.value)
    assert errors[1] is not errors[2] and str(errors[2]) == "cached gate failure"
    assert errors[2].__context__ is None and errors[2].__cause__ is None
