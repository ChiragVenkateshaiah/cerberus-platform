"""Hunt (g): timing of every route on a small fixture, and growth over many turns.

A route that takes over 2 s on a fixture of 100 sessions is a finding. The memory check counts
allocated blocks after a warm-up: one turn must not leave state behind (a thread, a buffer, a lock).
"""

# The `data` fixture is a test parameter, which ruff reads as a redefinition (F811).
# ruff: noqa: F811
import gc
import sys
import threading
import time

from test_hunt_support import (  # noqa: F401  (fixtures)
    AUTH,
    JSON,
    block_outside_loopback,
    data,
    make,
    new_session,
    send,
    stream_events,
    tmp_home,
    wait_idle,
)


def timed(client, method, path, **kwargs):
    start = time.monotonic()
    resp = client.request(method, path, **kwargs)
    return resp, time.monotonic() - start


def test_every_route_answers_in_under_two_seconds_with_100_sessions(tmp_path, data):
    inv, client, state = make(
        data, tmp_path, decisions_dir=tmp_path / "state", house_rules_dir=tmp_path / "state"
    )
    sids = [new_session(client) for _ in range(100)]
    for sid in sids[:10]:
        send(client, sid)
    for sid in sids[:10]:
        wait_idle(client, sid)
    sid = sids[0]
    routes = [
        ("GET", "/api/inv/models", None),
        ("GET", "/api/inv/sessions?limit=100", None),
        ("GET", f"/api/inv/sessions/{sid}/history", None),
        ("GET", f"/api/inv/sessions/{sid}/run", None),
        ("GET", f"/api/inv/sessions/{sid}/events", None),
        ("GET", "/api/inv/aws/runs", None),
        ("GET", "/api/inv/aws/cost", None),
        ("GET", "/api/inv/aws/status", None),
        ("GET", "/api/inv/findings", None),
        ("GET", "/api/inv/policy", None),
        ("GET", f"/api/inv/rules?session={sid}", None),
        ("POST", f"/api/inv/sessions/{sids[50]}/turns", b'{"message":"hi"}'),
        ("POST", f"/api/inv/sessions/{sids[50]}/cancel", b'{"turn":1}'),
        ("POST", "/api/inv/sessions", b"{}"),  # the 101st: refused, fast
        ("POST", f"/api/inv/sessions/{sids[99]}/delete", b"{}"),
    ]
    slow = []
    for method, path, body in routes:
        resp, took = timed(client, method, path, content=body, headers=JSON if body else AUTH)
        assert resp.status_code < 500, (path, resp.status_code)
        if took > 2.0:
            slow.append((path, took))
    assert slow == []


def test_a_turn_leaves_no_thread_lock_or_buffer_behind(tmp_path, data):
    inv, client, state = make(data, tmp_path)

    def cycle(n):
        for _ in range(n):
            sid = new_session(client)
            for _ in range(4):
                assert send(client, sid).status_code == 202
                wait_idle(client, sid)
            stream_events(client, sid)
            assert (
                client.post(
                    f"/api/inv/sessions/{sid}/delete", content=b"{}", headers=JSON
                ).status_code
                == 200
            )

    cycle(4)  # warm-up: caches and imports
    time.sleep(0.05)
    gc.collect()
    threads, blocks = threading.active_count(), sys.getallocatedblocks()
    cycle(8)  # 32 turns
    time.sleep(0.05)
    gc.collect()
    assert threading.active_count() <= threads + 1
    assert sys.getallocatedblocks() - blocks < 30000
    assert inv._sessions == {}
    assert inv._slot.acquire(blocking=False) and not inv._lock.locked()
