"""Hunt (S6, d): concurrency, cancel, retries, the event stream, slow and silent clients, shutdown.

A real loopback server (uvicorn in a thread) and http.client threads. No deadlock may happen: every
join has a timeout, and a hang is a failure. Fake model only; a stub tool or a patched model call
holds a turn open where a test needs it.
"""

# The `data` fixture is a test parameter, which ruff reads as a redefinition (F811).
# ruff: noqa: F811
import http.client
import json
import socket
import threading
import time

import fakes
import pytest
import test_hunt_support as hs
from cerberus_agents import registry as reg_mod
from test_hunt_support import (  # noqa: F401  (fixtures)
    JSON,
    TOKEN,
    RealServer,
    block_outside_loopback,
    data,
    tmp_home,
    tree_hash,
)

from cerberus_investigator import app as inv_app
from cerberus_investigator import loop, store
from cerberus_investigator.adapter import FakeAdapter, ModelTurn, ToolCall


def call(srv, method, path, body=None, headers=None, timeout=10):
    conn = http.client.HTTPConnection("127.0.0.1", srv.port, timeout=timeout)
    try:
        conn.request(method, path, body=body, headers={**JSON, **(headers or {})})
        resp = conn.getresponse()
        return resp.status, resp.read()
    finally:
        conn.close()


def new_session(srv) -> str:
    status, raw = call(srv, "POST", "/api/inv/sessions", b"{}")
    assert status == 201, raw
    return json.loads(raw)["session_id"]


def turn(srv, sid, message="why was the last run slow?"):
    return call(
        srv, "POST", f"/api/inv/sessions/{sid}/turns", json.dumps({"message": message}).encode()
    )


def events(srv, sid):
    status, raw = call(srv, "GET", f"/api/inv/sessions/{sid}/events", None, {})
    assert status == 200
    return [json.loads(f.split("\n")[2][6:]) for f in raw.decode().split("\n\n")[:-1]]


def history(srv, sid):
    status, raw = call(srv, "GET", f"/api/inv/sessions/{sid}/history?limit=1")
    assert status == 200
    return json.loads(raw)


def wait_idle(srv, sid, seconds=10):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if history(srv, sid)["busy"] is False:
            return
        time.sleep(0.01)
    raise AssertionError("the session stayed busy")


def run_threads(targets, seconds=20):
    """Run each callable in a thread; join with a timeout; return the results (a hang fails)."""
    results = [None] * len(targets)

    def wrap(i, fn):
        try:
            results[i] = fn()
        except BaseException as exc:  # reported below, not swallowed
            results[i] = exc

    threads = [
        threading.Thread(target=wrap, args=(i, fn), daemon=True) for i, fn in enumerate(targets)
    ]
    for t in threads:
        t.start()
    deadline = time.monotonic() + seconds
    for t in threads:
        t.join(max(0.0, deadline - time.monotonic()))
    assert not any(t.is_alive() for t in threads), "a thread did not finish: deadlock or hang"
    for r in results:
        assert not isinstance(r, BaseException), repr(r)
    return results


class Gate:
    """A tool that blocks until `release` is set, and says when it started."""

    def __init__(self):
        self.entered = threading.Event()
        self.release = threading.Event()

    def factory(self):
        def handler(arguments):
            self.entered.set()
            assert self.release.wait(20)
            return {"ok": True}, "held"

        registry = reg_mod.Registry()
        registry.register(
            reg_mod.Tool(name="hold", description="d", properties={}, handler=handler)
        )
        return registry


HOLD_SCRIPT = (ModelTurn(tool_calls=(ToolCall("hold", {}),)), ModelTurn(text="done"))


# ---- parallel turns and the one-turn rules ---------------------------------------------------


def test_twenty_parallel_turns_on_twenty_sessions_all_finish(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        sids = [new_session(srv) for _ in range(20)]
        results = run_threads([lambda s=s: turn(srv, s) for s in sids])
        assert [r[0] for r in results] == [202] * 20
        for sid in sids:
            wait_idle(srv, sid)
            assert events(srv, sid)[-1]["type"] == "turn_done"
            assert len(inv_records(srv, sid)) >= 9
        assert srv.inv._slot.acquire(blocking=False)  # the fake model takes no serial slot
        srv.inv._slot.release()


def inv_records(srv, sid):
    records = srv.inv.store.records(sid)
    assert records is not None
    return records


def test_ten_parallel_turns_on_one_session_run_exactly_one(tmp_path, data):
    gate = Gate()
    with RealServer(
        data, tmp_path, adapter=FakeAdapter(script=HOLD_SCRIPT), registry_factory=gate.factory
    ) as srv:
        sid = new_session(srv)
        results = run_threads([lambda: turn(srv, sid) for _ in range(10)])
        codes = sorted(r[0] for r in results)
        assert codes == [202] + [409] * 9
        assert gate.entered.wait(10)
        gate.release.set()
        wait_idle(srv, sid)
        records = inv_records(srv, sid)
        assert sum(1 for r in records if r["t"] == "user") == 1  # a refused turn wrote nothing


def test_a_retry_storm_keeps_the_file_valid_and_ends_at_the_session_cap(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        sid = new_session(srv)
        seen = {}
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            status, raw = turn(srv, sid, "again")
            seen[status] = seen.get(status, 0) + 1
            if status == 409 and json.loads(raw)["error"] == "session_ended":
                break
        assert set(seen) <= {202, 409}
        wait_idle(srv, sid)
        records = inv_records(srv, sid)
        assert loop.model_calls(records) <= loop.MAX_MODEL_CALLS
        assert loop.turns(records) == 4
        assert call(srv, "GET", "/api/inv/models")[0] == 200


@pytest.mark.xfail(
    strict=True,
    reason="product bug: a read that meets an in-flight append (torn last line) answers 404",
)
def test_a_read_that_meets_an_append_in_flight_is_not_a_404(tmp_path, data, monkeypatch):
    """The flake of the retry storm, made deterministic.

    The turn thread appends to the session file without the server lock. A request that reads the
    file in the middle of an append sees a torn last line, `parse` returns None and the route
    answers 404 for a session that exists. Here the first read while the turn is busy is cut short.
    Remove the xfail when `_state` rereads (or ignores an unfinished last line) while busy.
    """
    gate = Gate()
    real = store.Store.raw
    torn = []

    def raw(self, session_id, cap=store.MAX_FILE_BYTES):
        data_ = real(self, session_id, cap)
        if data_ is not None and gate.entered.is_set() and not torn:
            torn.append(1)
            return data_[:-5]  # the last record is half written
        return data_

    with RealServer(
        data, tmp_path, adapter=FakeAdapter(script=HOLD_SCRIPT), registry_factory=gate.factory
    ) as srv:
        sid = new_session(srv)
        assert turn(srv, sid)[0] == 202
        assert gate.entered.wait(10)
        monkeypatch.setattr(store.Store, "raw", raw)
        status, _ = call(srv, "GET", f"/api/inv/sessions/{sid}/history?limit=1")
        gate.release.set()
        assert torn
        assert status == 200  # now 404
        monkeypatch.undo()
        wait_idle(srv, sid)


def test_a_serial_adapter_runs_one_turn_on_the_whole_server(tmp_path, data, monkeypatch):
    monkeypatch.setattr(inv_app, "gate", lambda adapter, *a, **k: fakes.passed_gate(adapter))
    gate = Gate()

    class Serial(FakeAdapter):
        serial = True

    adapter = FakeAdapter(script=HOLD_SCRIPT)
    adapter.serial = True  # an instance flag: the exact FakeAdapter type is kept
    with RealServer(data, tmp_path, adapter=adapter, registry_factory=gate.factory) as srv:
        a, b = new_session(srv), new_session(srv)
        assert turn(srv, a)[0] == 202
        assert gate.entered.wait(10)
        status, raw = turn(srv, b)
        assert status == 409 and json.loads(raw)["error"] == "busy"
        assert not any(r["t"] == "user" for r in inv_records(srv, b))
        gate.release.set()
        wait_idle(srv, a)
        # the slot is free again, also after the turn ended
        _gate2 = Gate()
        status, _ = turn(srv, b)
        assert status == 202
        wait_idle(srv, b)


# ---- cancel -----------------------------------------------------------------------------------


def test_cancel_during_a_tool_call_ends_the_turn_and_the_next_turn_runs(tmp_path, data):
    gate = Gate()
    with RealServer(
        data, tmp_path, adapter=FakeAdapter(script=HOLD_SCRIPT), registry_factory=gate.factory
    ) as srv:
        sid = new_session(srv)
        assert turn(srv, sid)[0] == 202
        assert gate.entered.wait(10)
        status, raw = call(srv, "POST", f"/api/inv/sessions/{sid}/cancel", b'{"turn":1}')
        assert status == 202
        gate.release.set()
        wait_idle(srv, sid)
        last = events(srv, sid)[-1]
        assert last["type"] == "turn_failed" and last["reason"] == "cancelled"
        # a cancel of an old turn does not stop the new one
        gate.entered.clear()
        gate.release.clear()
        assert turn(srv, sid)[0] == 202
        assert gate.entered.wait(10)
        status, raw = call(srv, "POST", f"/api/inv/sessions/{sid}/cancel", b'{"turn":1}')
        assert status == 409 and json.loads(raw)["error"] == "not_running"
        gate.release.set()
        wait_idle(srv, sid)
        assert events(srv, sid)[-1]["type"] == "turn_done"


def test_cancel_during_a_model_call_drops_the_answer(tmp_path, data, monkeypatch):
    entered, release = threading.Event(), threading.Event()
    real = FakeAdapter.complete

    def slow(self, *args, **kwargs):
        entered.set()
        assert release.wait(20)
        return real(self, *args, **kwargs)

    monkeypatch.setattr(FakeAdapter, "complete", slow)
    with RealServer(data, tmp_path) as srv:
        sid = new_session(srv)
        assert turn(srv, sid)[0] == 202
        assert entered.wait(10)
        assert call(srv, "POST", f"/api/inv/sessions/{sid}/cancel", b'{"turn":1}')[0] == 202
        release.set()
        wait_idle(srv, sid)
        last = events(srv, sid)[-1]
        assert last["reason"] == "cancelled"
        kinds = [r["t"] for r in inv_records(srv, sid)]
        assert "assistant" not in kinds  # the answer of the cancelled call was dropped
        assert kinds[-1] == "turn_failed"


def test_cancel_storm_and_delete_during_a_turn(tmp_path, data):
    gate = Gate()
    with RealServer(
        data, tmp_path, adapter=FakeAdapter(script=HOLD_SCRIPT), registry_factory=gate.factory
    ) as srv:
        sid = new_session(srv)
        assert turn(srv, sid)[0] == 202
        assert gate.entered.wait(10)
        results = run_threads(
            [
                lambda: call(srv, "POST", f"/api/inv/sessions/{sid}/cancel", b'{"turn":1}')
                for _ in range(20)
            ]
            + [
                lambda: call(srv, "POST", f"/api/inv/sessions/{sid}/delete", b"{}")
                for _ in range(5)
            ]
        )
        assert {r[0] for r in results[:20]} <= {202}
        assert {r[0] for r in results[20:]} == {409}  # a busy session is not deleted
        gate.release.set()
        wait_idle(srv, sid)
        assert call(srv, "POST", f"/api/inv/sessions/{sid}/delete", b"{}")[0] == 200
        assert call(srv, "GET", f"/api/inv/sessions/{sid}/history")[0] == 404


def test_a_session_deleted_between_turns_does_not_come_back_from_a_late_worker(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        sid = new_session(srv)
        assert turn(srv, sid)[0] == 202
        wait_idle(srv, sid)
        assert call(srv, "POST", f"/api/inv/sessions/{sid}/delete", b"{}")[0] == 200
        time.sleep(0.2)
        assert not (srv.state / "sessions" / f"{sid}.jsonl").exists()


# ---- the event stream -------------------------------------------------------------------------


def open_stream(srv, sid, last=None):
    sock = socket.create_connection(("127.0.0.1", srv.port), timeout=10)
    extra = b"" if last is None else b"Last-Event-ID: %d\r\n" % last
    sock.sendall(
        b"GET /api/inv/sessions/%s/events HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n"
        b"x-cerberus-token: %s\r\n%s\r\n" % (sid.encode(), srv.port, TOKEN.encode(), extra)
    )
    return sock


def test_a_dropped_stream_frees_the_slot_twenty_times_in_a_row(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        sid = new_session(srv)
        for _ in range(20):
            sock = open_stream(srv, sid)
            assert sock.recv(200).startswith(b"HTTP/1.1 200")
            sock.close()
            deadline = time.monotonic() + 5
            while True:
                status, _ = call(
                    srv, "GET", f"/api/inv/sessions/{sid}/events", None, {"last-event-id": "x"}
                )
                assert status == 400  # a bad cursor never takes the slot
                probe = open_stream(srv, sid)
                head = probe.recv(60)
                probe.close()
                if head.startswith(b"HTTP/1.1 200"):
                    break
                assert time.monotonic() < deadline, "the stream slot stayed taken"
                time.sleep(0.02)


def test_two_streams_on_one_session_give_409_to_the_second_and_a_reconnect_resumes(tmp_path, data):
    gate = Gate()
    with RealServer(
        data, tmp_path, adapter=FakeAdapter(script=HOLD_SCRIPT), registry_factory=gate.factory
    ) as srv:
        sid = new_session(srv)
        first = open_stream(srv, sid)
        assert first.recv(100).startswith(b"HTTP/1.1 200")
        second = open_stream(srv, sid)
        assert second.recv(100).startswith(b"HTTP/1.1 409")
        second.close()
        assert turn(srv, sid)[0] == 202
        assert gate.entered.wait(10)
        data_seen = b""
        first.settimeout(5)
        while b"tool_call" not in data_seen:
            data_seen += first.recv(65536)
        first.close()  # the client drops mid-turn
        gate.release.set()
        wait_idle(srv, sid)
        # a reconnect with the last id gets only what is newer, and ends at the terminal event
        last_seen = 103
        got = events_since(srv, sid, last_seen)
        assert got[-1]["type"] == "turn_done"
        assert all(e["seq"] > last_seen for e in got)


def events_since(srv, sid, last):
    sock = open_stream(srv, sid, last)
    sock.settimeout(10)
    raw = b""
    while True:
        chunk = sock.recv(65536)
        if not chunk:
            break
        raw += chunk
        if b"event: turn_done" in raw or b"event: turn_failed" in raw:
            break
    sock.close()
    body = raw.split(b"\r\n\r\n", 1)[1].decode()
    return [json.loads(line[6:]) for line in body.split("\n") if line.startswith("data: ")]


def test_fifty_parallel_streams_on_fifty_sessions_all_end_with_a_terminal_event(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        sids = [new_session(srv) for _ in range(50)]
        for sid in sids:
            assert turn(srv, sid)[0] == 202
        results = run_threads([lambda s=s: events(srv, s) for s in sids], seconds=30)
        assert all(r[-1]["type"] == "turn_done" for r in results)


def test_a_client_that_never_reads_holds_only_its_own_slot(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        sid, other = new_session(srv), new_session(srv)
        silent = open_stream(srv, sid)  # connected, never reads
        time.sleep(0.1)
        assert turn(srv, sid)[0] == 202
        assert turn(srv, other)[0] == 202
        wait_idle(srv, sid)
        wait_idle(srv, other)
        assert events(srv, other)[-1]["type"] == "turn_done"
        assert call(srv, "POST", f"/api/inv/sessions/{sid}/delete", b"{}")[0] in (200, 409)
        silent.close()


def test_a_stream_that_is_idle_closes_after_the_idle_time(tmp_path, data):
    with RealServer(data, tmp_path, stream_idle=0.3) as srv:
        sid = new_session(srv)
        sock = open_stream(srv, sid)
        sock.settimeout(5)
        start = time.monotonic()
        raw = b""
        while not raw.endswith(b"0\r\n\r\n"):  # the end of the chunked body, not the socket close
            chunk = sock.recv(65536)
            if not chunk:
                break
            raw += chunk
        assert time.monotonic() - start < 2
        assert raw.startswith(b"HTTP/1.1 200")
        sock.close()


# ---- slow and stalled bodies ------------------------------------------------------------------


def test_a_stalled_body_is_refused_after_the_body_time_and_does_not_block_others(tmp_path, data):
    with RealServer(data, tmp_path, body_seconds=0.5) as srv:
        sid = new_session(srv)
        sock = socket.create_connection(("127.0.0.1", srv.port), timeout=10)
        sock.sendall(
            b"POST /api/inv/sessions/%s/turns HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n"
            b"x-cerberus-token: %s\r\ncontent-type: application/json\r\n"
            b'content-length: 100\r\n\r\n{"mes' % (sid.encode(), srv.port, TOKEN.encode())
        )
        started = time.monotonic()
        assert call(srv, "GET", "/api/inv/models")[0] == 200  # the loop still answers
        sock.settimeout(5)
        raw = sock.recv(4096)
        assert raw.startswith(b"HTTP/1.1 400"), raw[:60]
        assert time.monotonic() - started < 3
        sock.close()
        assert not any(r["t"] == "user" for r in inv_records(srv, sid))


def test_a_client_that_leaves_in_the_middle_of_a_body_leaves_no_state(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        sid = new_session(srv)
        before = tree_hash(srv.state)
        for _ in range(20):
            sock = socket.create_connection(("127.0.0.1", srv.port), timeout=5)
            sock.sendall(
                b"POST /api/inv/sessions/%s/turns HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n"
                b"x-cerberus-token: %s\r\ncontent-type: application/json\r\n"
                b'content-length: 100\r\n\r\n{"mes' % (sid.encode(), srv.port, TOKEN.encode())
            )
            sock.close()
        time.sleep(0.3)
        assert tree_hash(srv.state) == before
        assert turn(srv, sid)[0] == 202  # the session is not stuck busy


def test_chunked_bodies_are_capped_and_refused_when_malformed(tmp_path, data):
    with RealServer(data, tmp_path) as srv:
        sid = new_session(srv)
        head = (
            b"POST /api/inv/sessions/%s/turns HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n"
            b"x-cerberus-token: %s\r\n"
            b"content-type: application/json\r\nconnection: close\r\n"
            b"transfer-encoding: chunked\r\n\r\n" % (sid.encode(), srv.port, TOKEN.encode())
        )
        big = b"".join(b"%x\r\n%s\r\n" % (1024, b"a" * 1024) for _ in range(64)) + b"0\r\n\r\n"
        raw = srv.raw(head + big)
        assert raw.startswith(b"HTTP/1.1 413"), raw[:80]
        raw = srv.raw(head + b"zz\r\nabc\r\n0\r\n\r\n")
        assert raw.split(b"\r\n")[0].split()[1] in (b"400",)
        ok = b'{"message":"hello"}'
        raw = srv.raw(head + b"%x\r\n%s\r\n0\r\n\r\n" % (len(ok), ok))
        assert raw.startswith(b"HTTP/1.1 202"), raw[:80]
        wait_idle(srv, sid)
        # a 10 MB body is refused by its length before it is read
        raw = srv.raw(
            head.replace(b"transfer-encoding: chunked", b"content-length: 10485760") + b"x" * 1000,
            timeout=3,
        )
        assert raw.split(b"\r\n")[0].split()[1] == b"413"


# ---- shutdown and the state lock --------------------------------------------------------------


def test_the_server_stops_in_time_with_a_turn_and_a_stream_open(tmp_path, data):
    gate = Gate()
    srv = RealServer(
        data, tmp_path, adapter=FakeAdapter(script=HOLD_SCRIPT), registry_factory=gate.factory
    )
    config_timeout = srv.server.config
    config_timeout.timeout_graceful_shutdown = 2
    with srv:
        sid = new_session(srv)
        stream = open_stream(srv, sid)
        assert stream.recv(100).startswith(b"HTTP/1.1 200")
        assert turn(srv, sid)[0] == 202
        assert gate.entered.wait(10)
        started = time.monotonic()
        srv.server.should_exit = True
        srv.thread.join(10)
        assert not srv.thread.is_alive(), "the server did not stop with a stream and a turn open"
        assert time.monotonic() - started < 6
        gate.release.set()  # the worker thread is a daemon; free it so it ends
        stream.close()


def test_the_state_lock_holds_and_a_second_start_changes_nothing(tmp_path):
    state = tmp_path / "state"
    first = inv_app.build(state)
    try:
        token_before = (state / store.TOKEN_FILE).read_bytes()
        files_before = sorted(p.name for p in state.iterdir())
        for _ in range(5):
            with pytest.raises(store.AlreadyRunning):
                inv_app.build(state)
        assert (state / store.TOKEN_FILE).read_bytes() == token_before
        assert sorted(p.name for p in state.iterdir()) == files_before  # no temp file is left
    finally:
        first.state_lock.close()
    second = inv_app.build(state)  # the kernel dropped the lock with the file
    assert (state / store.TOKEN_FILE).read_bytes() != token_before
    second.state_lock.close()


def test_a_symlinked_lock_file_or_state_folder_is_refused(tmp_path):
    state = tmp_path / "state"
    state.mkdir(mode=0o700)
    target = tmp_path / "elsewhere"
    target.write_bytes(b"keep")
    (state / store.LOCK_FILE).symlink_to(target)
    with pytest.raises(store.StoreError):
        inv_app.build(state)
    assert target.read_bytes() == b"keep"


def test_a_worker_thread_that_cannot_start_frees_the_session_and_the_slot(
    tmp_path, data, monkeypatch
):
    monkeypatch.setattr(inv_app, "gate", lambda adapter, *a, **k: fakes.passed_gate(adapter))
    adapter = FakeAdapter()
    adapter.serial = True
    with RealServer(data, tmp_path, adapter=adapter) as srv:
        sid = new_session(srv)
        real = threading.Thread.start

        def refuse(self):
            if self.name == "inv-turn":
                raise RuntimeError("can't start new thread")
            return real(self)

        monkeypatch.setattr(threading.Thread, "start", refuse)
        status, raw = turn(srv, sid)
        monkeypatch.setattr(threading.Thread, "start", real)
        assert status == 503 and b"Traceback" not in raw
        assert srv.inv._slot.acquire(blocking=False)
        srv.inv._slot.release()
        assert turn(srv, sid)[0] == 202  # the session is not stuck busy
        wait_idle(srv, sid)


def _scope(path, method="GET", headers=None, query=b""):
    return {
        "type": "http",
        "method": method,
        "path": path,
        "query_string": query,
        "headers": [(b"x-cerberus-token", TOKEN.encode()), *(headers or [])],
    }


@pytest.mark.parametrize("fail_on", ["start", "first_body", "last_body"])
def test_a_send_that_raises_mid_stream_still_frees_the_stream_slot(fail_on, tmp_path, data):
    """The disconnect path of the stream: the writer fails (a reset socket), not the reader."""
    import asyncio

    inv, client, state = hs.make(data, tmp_path)
    sid = hs.new_session(client)
    hs.send(client, sid)
    hs.wait_idle(client, sid)
    sent = []

    async def receive():
        await asyncio.sleep(30)
        return {"type": "http.disconnect"}

    async def send_fails(message):
        sent.append(message["type"])
        n_body = sent.count("http.response.body")
        if (
            (fail_on == "start" and message["type"] == "http.response.start")
            or (fail_on == "first_body" and n_body == 1)
            or (
                fail_on == "last_body"
                and message["type"] == "http.response.body"
                and not message.get("more_body")
            )
        ):
            raise ConnectionResetError

    path = f"/api/inv/sessions/{sid}/events"
    asyncio.run(inv(_scope(path), receive, send_fails))
    assert inv._sessions[sid].streaming is False
    # and the slot works again
    assert len(hs.stream_events(client, sid)) > 0
