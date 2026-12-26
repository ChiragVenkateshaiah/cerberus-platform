"""Attack (b): many processes, one home, real caps, random kills. I1, I2, I5, no deadlock."""

import json
import multiprocessing as mp
import os
import random
import signal
import time
from collections import defaultdict
from decimal import Decimal

import pytest
from test_hunt_support import BIG, NOW, block_net, oracle, worker_mixed  # noqa: F401

from cerberus_core import ledger

MAX_STEP = 0.03  # the largest settle above a reserve in worker_mixed: 1.5 x 0.06 - 0.06


def _run(tmp_path, n_console, n_eval, seconds=2.0, kills=0, seed=0):
    home = tmp_path / "ai"
    ctx = mp.get_context("spawn")
    procs, outs = [], []
    for i in range(n_console + n_eval):
        out = tmp_path / f"out{i}.json"
        outs.append(out)
        p = ctx.Process(
            target=worker_mixed,
            args=(home, f"p{i}", seconds, seed * 100 + i, i >= n_console, str(out)),
        )
        procs.append(p)
    for p in procs:
        p.start()
    rnd = random.Random(seed)  # noqa: S311 (seeded test data, not a secret)
    killed = set()
    for _ in range(kills):
        time.sleep(rnd.random() * seconds * 0.4)
        victim = rnd.randrange(len(procs))
        if victim not in killed and procs[victim].is_alive():
            os.kill(procs[victim].pid, signal.SIGKILL)
            killed.add(victim)
    for p in procs:
        p.join(seconds + 25)
        assert not p.is_alive(), "a worker hangs: a deadlock"
        if p.is_alive():
            p.kill()
    summaries = [json.loads(o.read_text()) for i, o in enumerate(outs) if o.exists()]
    return home, summaries, killed


def _day_totals(home):
    rows, total, seal = oracle(home)
    by_day = defaultdict(int)
    sessions = defaultdict(int)
    for r in rows:
        micro = int(Decimal(r["cost_usd"]) * 1_000_000)
        by_day[r["date"]] += micro
        sessions[r["session"]] += micro
    return rows, by_day, sessions, seal


@pytest.mark.parametrize("seed", [1, 2])
def test_eight_console_processes_stay_under_the_console_day_cap(tmp_path, seed):
    home, summaries, _ = _run(tmp_path, 8, 0, seed=seed)
    assert all(not s["other"] for s in summaries), [s["other"] for s in summaries]
    rows, by_day, sessions, seal = _day_totals(home)
    assert rows, "the workers booked nothing"
    day = by_day["2026-12-10"]
    # I2: at most one settle overshoot per process can be in flight over the cap
    assert day <= ledger.DAY_MICRO + 8 * int(MAX_STEP * 1e6), day
    assert max(sessions.values()) <= ledger.SESSION_MICRO + int(MAX_STEP * 1e6) * 2
    assert seal["rows"] in (len(rows), len(rows) - 1) or seal["rows"] == len(rows)


def test_console_and_eval_routes_mixed_with_kills(tmp_path):
    home, summaries, killed = _run(tmp_path, 6, 6, seconds=2.5, kills=3, seed=7)
    assert all(not s["other"] for s in summaries), [s["other"] for s in summaries]
    rows, by_day, sessions, seal = _day_totals(home)
    day = by_day["2026-12-10"]
    # the eval set may reach 2.00; nothing may pass it by more than the in-flight overshoots
    assert day <= ledger.to_micro(ledger.EVAL_DAY_CAP) + 12 * int(MAX_STEP * 1e6), day
    # I5: console-only rows never push the day past the console cap on their own
    console_total = sum(
        int(Decimal(r["cost_usd"]) * 1_000_000)
        for r in rows
        if r["session"].split("-")[0] in {f"p{i}" for i in range(6)}
    )
    assert console_total <= ledger.DAY_MICRO + 6 * int(MAX_STEP * 1e6), console_total
    lines = (home / ledger.LEDGER_NAME).read_bytes().split(b"\n")
    assert lines[-1] == b"", "a partial last line after SIGKILLs"
    # recover after the kills
    ledger.reserve("after", 1, 0.0, NOW, "m", "ca-central-1", "r", ai_home=home, caps=BIG)
    print(f"STRESS day_total={day} rows={len(rows)} killed={sorted(killed)}")


def test_the_month_cap_holds_across_days_under_eval_caps(tmp_path):
    """One process per day of December: the month never passes 2.00 by more than the overshoot."""
    home = tmp_path / "ai"
    total = 0
    for day in range(1, 31):
        now = NOW + (day - 10) * 86400
        for i in range(30):
            try:
                res = ledger.reserve(
                    f"m{day}",
                    i,
                    0.06,
                    now,
                    "m",
                    "ca-central-1",
                    "r",
                    ai_home=home,
                    caps=ledger.EVAL_CAPS,
                )
                ledger.settle(res, 0.12)  # the gate lets a settle reach 2 x worst
                total += 120000
            except ledger.CallRefused:
                pass
    rows, month_total, _ = oracle(home)
    assert month_total <= ledger.to_micro(2.0) + 60000 * 1
    print(f"MONTH total={month_total}")
