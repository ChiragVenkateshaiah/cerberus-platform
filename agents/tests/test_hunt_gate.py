"""Attack (e): the gate with hostile stubs, hostile usage, refusal order, concurrency. I1, I6."""

import asyncio
import fcntl
import json
import os
import threading
import time
from dataclasses import dataclass

import pytest
from test_hunt_support import NOW, block_net, oracle, oracle_total  # noqa: F401

from cerberus_core import ledger
from cerberus_core.errors import CALL_REASONS, CallRefused
from cerberus_core.gate import gate, load_allowlist

WORST = 18832  # micro, (12000 * 1.0 + 1024 * 5.0) / 1e6 * 1.1 rounded up


@dataclass
class Turn:
    text: str = ""
    usage: object = None


class Fake:
    id = "fake"


class Stub:
    id = "model-a"
    label = "stub"
    cost = "stub"
    serial = True

    def __init__(self, usage=(1000, 200), exc=None, on_call=None, answer=None):
        self.usage, self.exc, self.on_call, self.answer, self.calls = usage, exc, on_call, answer, 0

    def complete(self, system, history, tools, max_output_tokens):
        self.calls += 1
        if self.on_call:
            self.on_call()
        if self.exc is not None:
            raise self.exc
        return self.answer if self.answer is not None else Turn("t", self.usage)


def _gated(tmp_path, home, stub, caps=ledger.CONSOLE_CAPS, clock=lambda: NOW):
    base = tmp_path / "list"
    base.mkdir(exist_ok=True)
    (base / "row.json").write_text("{}")
    entry = {
        "id": "model-a",
        "profile_id": None,
        "price_in": 1.0,
        "price_out": 5.0,
        "premium": 0.1,
        "eval_status": "pass",
        "eval_row": "row.json",
    }
    (base / "a.json").write_text(json.dumps({"models": [entry]}))
    return gate(
        stub, load_allowlist(base / "a.json"), fake_type=Fake, ai_home=home, clock=clock, caps=caps
    )


def call(g, session="s", turn=None, tokens=1024, history=None):
    return g.complete("sys", history or [], [], tokens, session=session, turn=turn)


class Boom(Exception):
    pass


@pytest.mark.parametrize(
    "exc",
    [
        KeyboardInterrupt(),
        SystemExit(3),
        GeneratorExit(),
        asyncio.CancelledError(),
        MemoryError(),
        RecursionError(),
        Boom("boom"),
        BaseException("b"),
        ValueError("v"),
        OSError(28, "x"),
        StopIteration(),
        TimeoutError(),
    ],
    ids=lambda e: type(e).__name__,
)
def test_any_exception_from_the_model_leaves_the_reserve_booked_and_propagates_unchanged(
    tmp_path, home, exc
):
    stub = Stub(exc=exc)
    g = _gated(tmp_path, home, stub)
    with pytest.raises(type(exc)) as got:
        call(g)
    assert got.value is exc  # not wrapped, not swallowed (documented: the loop decides)
    rows, total, seal = oracle(home)
    assert [r["kind"] for r in rows] == ["reserve"]
    assert total == WORST
    # the same gate still works, and the next call books on top of the stuck reserve
    stub.exc = None
    call(g)
    assert oracle_total(home) >= WORST + 1000


@pytest.mark.parametrize(
    "usage",
    [
        None,
        (),
        (1,),
        (1, 2, 3),
        [1000, 200],
        (1000.0, 200.0),
        (-1, 5),
        (5, -1),
        (True, True),
        ("1", "2"),
        (None, None),
        {"a": 1, "b": 2},
        {"in": 1, "out": 2, "extra": 3},
        "ab",
        b"ab",
        (10**30, 10**30),
        (10**400, 1),
        (1, 10**400),
        (float("nan"), 1),
        (float("inf"), 1),
        (0, 0),
        (1, 1),
        object(),
        42,
        (x for x in (1000, 200)),
        iter([1000, 200]),
        range(2),
        (1000, 200, None),
    ],
    ids=repr,
)
def test_hostile_usage_books_between_the_floor_and_two_times_the_worst_case(tmp_path, home, usage):
    stub = Stub(usage=usage)
    g = _gated(tmp_path, home, stub)
    call(g, history=[{"role": "user", "content": "x" * 400}])
    rows, total, _ = oracle(home)
    assert [r["kind"] for r in rows] == ["reserve", "settle"]
    assert total <= 2 * WORST
    assert total >= 1  # the floor books the estimated input
    assert not g._settle_failed


@pytest.mark.parametrize("answer", ["answer-is-a-str", 5, None, object()])
def test_an_answer_of_any_shape_settles_the_worst_case(tmp_path, home, answer):
    stub = Stub(answer=Turn("x", None) if answer is None else answer)
    g = _gated(tmp_path, home, stub)
    call(g)
    assert oracle_total(home) in (WORST, 2 * WORST) or oracle_total(home) == WORST


class BadUsage:
    @property
    def usage(self):
        raise RuntimeError("usage exploded")


class BadIter:
    usage = None

    def __init__(self):
        class It:
            def __iter__(self):
                raise RuntimeError("no iter")

        self.usage = It()


@pytest.mark.parametrize("answer", [BadUsage(), BadIter()], ids=["property", "iter"])
def test_a_usage_that_raises_never_leaks_a_raw_exception(tmp_path, home, answer):
    g = _gated(tmp_path, home, Stub(answer=answer))
    try:
        call(g)
    except CallRefused:
        pass  # a fixed reason is acceptable; a raw RuntimeError is the bug


class RecursiveUsage:
    @property
    def usage(self):
        raise RecursionError("too deep")


def test_a_recursion_error_from_the_usage_still_propagates(tmp_path, home):
    g = _gated(tmp_path, home, Stub(answer=RecursiveUsage()))
    with pytest.raises(RecursionError):
        call(g)


def test_a_usage_that_raises_keeps_the_reserve_booked(tmp_path, home):
    """BUG-5 fix: the turn returns, and the settle books the worst case (no raw exception)."""
    g = _gated(tmp_path, home, Stub(answer=BadUsage()))
    call(g)
    assert oracle_total(home) == WORST
    assert not g._settle_failed


def test_settle_after_the_ledger_was_deleted_never_raises_and_blocks_the_next_call(tmp_path, home):
    def wipe():
        os.unlink(home / ledger.LEDGER_NAME)

    g = _gated(tmp_path, home, Stub(on_call=wipe))
    call(g)  # the model's turn is returned
    assert g._settle_failed
    with pytest.raises(CallRefused) as exc:
        call(g)
    assert exc.value.reason == "ledger_error"
    # another gate on the same home sees a seal and no ledger: ledger_missing, nothing created
    g2 = _gated(tmp_path, home, Stub())
    with pytest.raises(CallRefused) as exc:
        call(g2, session="other")
    assert exc.value.reason == "ledger_missing"
    assert not (home / ledger.LEDGER_NAME).exists()


def test_settle_after_the_ledger_was_replaced_by_an_older_copy_refuses_quietly(tmp_path, home):
    g = _gated(tmp_path, home, Stub())
    call(g, session="a")
    old = (home / ledger.LEDGER_NAME).read_bytes()

    def rollback():
        (home / ledger.LEDGER_NAME).write_bytes(old)
        os.chmod(home / ledger.LEDGER_NAME, 0o600)

    g2 = _gated(tmp_path, home, Stub(on_call=rollback))
    call(g2, session="b")
    assert g2._settle_failed
    with pytest.raises(CallRefused) as exc:
        call(g2, session="b")
    assert exc.value.reason == "ledger_error"


def test_settle_when_the_seal_was_swapped_for_a_directory_during_the_call(tmp_path, home):
    def swap():
        os.unlink(home / ledger.SEAL_NAME)
        os.mkdir(home / ledger.SEAL_NAME)

    g = _gated(tmp_path, home, Stub(on_call=swap))
    call(g)
    assert g._settle_failed


def test_the_refusal_order_is_kill_switch_then_eval_lock_then_args_then_ledger(
    tmp_path, home, monkeypatch
):
    stub = Stub()
    g = _gated(tmp_path, home, stub)
    home.mkdir(mode=0o700, exist_ok=True)
    # a corrupt ledger, a held eval lock, a kill file and a bad token count, all at once
    (home / ledger.LEDGER_NAME).write_text("garbage\n")
    os.chmod(home / ledger.LEDGER_NAME, 0o600)
    eval_file = home / ledger.EVAL_LEDGER_NAME
    eval_file.write_text("")
    fd = os.open(eval_file, os.O_RDWR)
    fcntl.flock(fd, fcntl.LOCK_EX)
    (home / ".ai-off").write_text("")
    try:
        with pytest.raises(CallRefused) as e:
            call(g, tokens=-5)
        assert e.value.reason == "ai_off"
        os.unlink(home / ".ai-off")
        with pytest.raises(CallRefused) as e:
            call(g, tokens=-5)
        assert e.value.reason == "eval_running"
    finally:
        os.close(fd)
    with pytest.raises(CallRefused) as e:
        call(g, tokens=-5)
    assert e.value.reason == "ledger_error"  # the bad count, before the ledger is read
    with pytest.raises(CallRefused) as e:
        call(g, tokens=10)
    assert e.value.reason == "ledger_error"  # the garbage ledger
    assert stub.calls == 0
    assert e.value.reason in CALL_REASONS


@pytest.mark.parametrize("flag", ["env", "file", "dangling", "dir", "env0"])
def test_every_kill_switch_form_refuses_before_the_model_and_the_ledger(
    tmp_path, home, monkeypatch, flag
):
    stub = Stub()
    g = _gated(tmp_path, home, stub)
    home.mkdir(mode=0o700, exist_ok=True)
    if flag == "env":
        monkeypatch.setenv("CERBERUS_AI_OFF", "1")
    elif flag == "env0":
        monkeypatch.setenv("CERBERUS_AI_OFF", "0")
    elif flag == "file":
        (home / ".ai-off").write_text("")
    elif flag == "dangling":
        (home / ".ai-off").symlink_to(tmp_path / "gone")
    else:
        (home / ".ai-off").mkdir()
    with pytest.raises(CallRefused) as e:
        call(g)
    assert e.value.reason == "ai_off"
    assert stub.calls == 0
    assert not (home / ledger.LEDGER_NAME).exists()


@pytest.mark.parametrize("tokens", [-1, 1.5, True, "5", None, 10**6 + 1, 10**30, float("nan")])
def test_a_hostile_max_output_tokens_refuses_before_any_row(tmp_path, home, tokens):
    stub = Stub()
    g = _gated(tmp_path, home, stub)
    with pytest.raises(CallRefused) as e:
        call(g, tokens=tokens)
    assert e.value.reason == "ledger_error"
    assert stub.calls == 0
    assert not (home / ledger.LEDGER_NAME).exists()


def test_a_huge_history_never_blows_the_floor(tmp_path, home):
    deep = cur = []
    for _ in range(2000):
        nxt = []
        cur.append(nxt)
        cur = nxt
    cyc = []
    cyc.append(cyc)

    class Obj:
        def __repr__(self):
            raise RuntimeError("no repr")

    for hist in (deep, cyc, [{"k": float("nan")}], [{1: 2, "a": b"x"}], ["x" * 5_000_000]):
        g = _gated(tmp_path, home, Stub())
        try:
            call(g, history=hist, session=f"h{id(hist)}")
        except CallRefused:
            pass


def test_the_stub_never_runs_when_the_caps_refuse(tmp_path, home):
    stub = Stub()
    g = _gated(tmp_path, home, stub)
    n = 0
    reasons = set()
    for i in range(40):
        try:
            call(g, session="s", turn=i)
            n += 1
        except CallRefused as exc:
            reasons.add(exc.reason)
    assert reasons == {"cap_session"}
    assert stub.calls == n
    assert oracle_total(home) <= ledger.SESSION_MICRO + WORST


def test_the_kill_switch_flipped_under_threads_stops_new_calls(tmp_path, home):
    stub = Stub()
    g = _gated(tmp_path, home, stub, caps=ledger.Caps(10**12, 10**12, 10**12, {"2026-12": 10**12}))
    stop_after = threading.Event()
    results = []

    def worker(k):
        for i in range(40):
            if stop_after.is_set():
                # the switch is on for sure; every call from now on must refuse
                try:
                    call(g, session=f"t{k}", turn=i)
                    results.append("ran-after-off")
                except CallRefused as exc:
                    results.append(exc.reason)
            else:
                try:
                    call(g, session=f"t{k}", turn=i)
                except CallRefused as exc:
                    results.append(exc.reason)
                time.sleep(0.001)

    ts = [threading.Thread(target=worker, args=(k,)) for k in range(6)]
    for t in ts:
        t.start()
    time.sleep(0.15)
    (home / ".ai-off").write_text("")
    stop_after.set()
    for t in ts:
        t.join(20)
        assert not t.is_alive()
    assert "ran-after-off" not in results


def test_the_eval_lock_held_by_another_process_stops_calls_and_a_release_resumes(tmp_path, home):
    import multiprocessing as mp

    home.mkdir(mode=0o700)
    ctx = mp.get_context("spawn")
    ready, release = ctx.Event(), ctx.Event()
    p = ctx.Process(target=_hold_eval_lock, args=(str(home), ready, release))
    p.start()
    assert ready.wait(10)
    stub = Stub()
    g = _gated(tmp_path, home, stub)
    for _ in range(5):
        with pytest.raises(CallRefused) as e:
            call(g)
        assert e.value.reason == "eval_running"
    release.set()
    p.join(10)
    call(g)
    assert stub.calls == 1


def _hold_eval_lock(home, ready, release):
    fd = os.open(os.path.join(home, ledger.EVAL_LEDGER_NAME), os.O_RDWR | os.O_CREAT, 0o600)
    fcntl.flock(fd, fcntl.LOCK_EX)
    ready.set()
    release.wait(10)


def test_two_in_flight_calls_can_overshoot_by_more_than_one_worst_case(tmp_path, home):
    """Characterisation (not a bug of the ledger): the 'one overshoot' of ADR 0048 D4 holds per
    call in flight. The S4 slot keeps one turn in flight on the server, so the safety needs it.
    Five in-flight calls that each settle at 2 x the worst case pass the day cap by five times.
    """
    caps = ledger.CONSOLE_CAPS
    res = [
        ledger.reserve(f"d{i}", 1, 0.06, NOW, "m", "ca-central-1", "r", ai_home=home, caps=caps)
        for i in range(5)
    ]
    assert oracle_total(home) == ledger.DAY_MICRO
    for r in res:
        ledger.settle(r, 0.12)
    assert oracle_total(home) == 2 * ledger.DAY_MICRO
