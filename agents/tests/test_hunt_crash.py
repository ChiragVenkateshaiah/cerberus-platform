"""Attack (a): fault injection at the Nth call of each syscall in the ledger, then recover.

Invariants: I1 (booked total never below the returned reserves, never decreases), I3 (the files
stay readable, the seal matches or the ledger is one row ahead), I6 (only CallRefused leaks).
"""

import errno
import hashlib
import json
import multiprocessing as mp
import os
import signal
import time
from pathlib import Path

import pytest
from test_hunt_support import (
    TARGET_NAMES,
    block_net,  # noqa: F401
    count_calls,
    fault,
    oracle,
    oracle_total,
    reserve,
    worker_reserve_loop,
)

from cerberus_core import ledger
from cerberus_core.errors import CallRefused

ERRS = [errno.ENOSPC, errno.EIO, errno.EINTR]
SCENARIOS = ["first", "second", "settle"]


def _prepare(home, scenario):
    """Return (op, prior_total, reservation or None)."""
    res = None
    if scenario != "first":
        reserve(home, 0.002, session="a", turn=1)
        res = reserve(home, 0.003, session="a", turn=2)
        ledger.settle(res, 0.001)
        res = reserve(home, 0.004, session="a", turn=3)
    prior = oracle_total(home)
    if scenario == "settle":
        return (lambda: ledger.settle(res, 0.001)), prior, res
    return (lambda: reserve(home, 0.005, session="b", turn=1)), prior, res


def _check_files(home):
    rows, total, seal = oracle(home)
    if seal is not None:
        lines = (Path(home) / ledger.LEDGER_NAME).read_bytes().decode().split("\n")[:-1]
        count = len(lines) - 1
        assert seal["rows"] in (count, count - 1), (seal["rows"], count)
        assert seal["tail_sha256"] == hashlib.sha256(lines[seal["rows"]].encode()).hexdigest()
    return total


def _calls_in_clean_run(tmp_path, scenario, name):
    home = tmp_path / "count"
    op, _, _ = _prepare(home, scenario)
    with count_calls(name) as st:
        op()
    return st["n"]


@pytest.mark.parametrize("scenario", SCENARIOS)
@pytest.mark.parametrize("name", TARGET_NAMES)
def test_a_fault_at_every_call_never_uncounts_or_bricks(tmp_path, scenario, name):
    k = _calls_in_clean_run(tmp_path, scenario, name)
    runs = 0
    for nth in range(1, k + 2):  # k + 1 is a fault that never fires
        for err in ERRS:
            runs += 1
            home = tmp_path / f"{scenario}-{nth}-{err}"
            op, prior, _ = _prepare(home, scenario)
            ok = False
            with fault(name, nth, err=err):
                try:
                    op()
                    ok = True
                except CallRefused as exc:
                    assert exc.reason in ("ledger_error", "ledger_missing")
            if home.joinpath(ledger.LEDGER_NAME).exists():
                total = _check_files(home)
                if scenario == "settle":
                    # the settle (4000 -> 1000) is the only way down; a refused settle may have
                    # appended its row before the seal failed
                    assert total in (prior, prior - 3000)
                    assert (total == prior - 3000) or not ok
                else:
                    assert total >= prior, "the booked total went down"
                if ok and scenario != "settle":
                    assert total >= prior + 5000, "a returned reserve is not booked"
            # recovery: a fresh reserve works, and it books on top
            before = oracle_total(home) if home.joinpath(ledger.LEDGER_NAME).exists() else 0
            res = reserve(home, 0.006, session="c", turn=1)
            assert res.micro == 6000
            assert oracle_total(home) == before + 6000
            _check_files(home)
    assert runs >= 3


def test_a_partial_append_does_not_brick_the_ledger(tmp_path):
    home = tmp_path / "short2"
    reserve(home, 0.002, session="a", turn=1)
    before = (home / ledger.LEDGER_NAME).read_bytes()
    with fault("os.write", 1, short=True):
        with pytest.raises(CallRefused):
            reserve(home, 0.005, session="b", turn=1)
    assert (home / ledger.LEDGER_NAME).read_bytes() == before, "the half line was not cut back"
    res = reserve(home, 0.006, session="c", turn=1)  # the disk has room again
    assert res.micro == 6000


@pytest.mark.parametrize("seed", range(6))
def test_sigkill_during_a_tight_reserve_loop_never_uncounts(tmp_path, seed):
    """Real SIGKILL at a random time. Everything a child saw returned is booked."""
    home = tmp_path / f"kill{seed}"
    side = tmp_path / f"side{seed}"
    ctx = mp.get_context("spawn")
    p = ctx.Process(
        target=worker_reserve_loop, args=(home, str(side), f"k{seed}", 100000, 0.001, 3)
    )
    p.start()
    # wait until it has started booking, then kill at a seeded random delay
    t0 = time.monotonic()
    while not side.exists() and time.monotonic() - t0 < 8:
        time.sleep(0.01)
    time.sleep((seed * 0.037) % 0.2)
    os.kill(p.pid, signal.SIGKILL)
    p.join(5)
    assert p.exitcode == -signal.SIGKILL
    returned = sum(int(x) for x in side.read_text().split()) if side.exists() else 0
    if not home.joinpath(ledger.LEDGER_NAME).exists():
        assert returned == 0
        return
    # a kill in mid-append may leave a partial line: only a clean ledger is parsed by the oracle
    raw = (home / ledger.LEDGER_NAME).read_bytes()
    if not raw.endswith(b"\n"):
        # a kill in mid-append: the next call cuts the torn line, since the seal proves the rows
        reserve(home, 0.0005, session="heal", turn=1)
        raw = (home / ledger.LEDGER_NAME).read_bytes()
        assert raw.endswith(b"\n"), "the torn line was not cut"
    reserves = sum(
        int(float(r["cost_usd"]) * 1e6 + 0.5)
        for r in map(json.loads, raw.decode().split("\n")[1:-1])
        if r["kind"] == "reserve"
    )
    assert reserves >= returned
    before = oracle_total(home)
    _check_files(home)
    res = reserve(home, 0.001, session="after", turn=1)  # recovers: the seal is at most one behind
    assert oracle_total(home) == before + res.micro
    assert before >= 0


def test_os_exit_at_the_nth_call_in_a_child_is_recoverable(tmp_path):
    """os._exit at each syscall of a reserve, in a child process (no cleanup runs)."""
    ctx = mp.get_context("spawn")
    for nth in range(1, 9):
        home = tmp_path / f"x{nth}"
        reserve(home, 0.002, session="a", turn=1)
        prior = oracle_total(home)
        p = ctx.Process(target=_child_exit_at, args=(str(home), "os.fsync", nth))
        p.start()
        p.join(10)
        assert p.exitcode in (9, 0)
        total = _check_files(home)
        assert total >= prior
        if p.exitcode == 0:
            assert total >= prior + 5000
        reserve(home, 0.006, session="c", turn=1)


def _child_exit_at(home, name, nth):
    from test_hunt_support import block_sockets

    block_sockets()
    with fault(name, nth, kill=True):
        reserve(home, 0.005, session="b", turn=1)
