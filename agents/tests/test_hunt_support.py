"""Shared helpers of the test_hunt_* fault-injection tests (tester lane T1). No network, tmp homes.

Not a test file by itself: it has fixtures, an independent ledger oracle, a fault injector and the
worker functions of the child processes (multiprocessing spawn imports them by module name).
"""

import contextlib
import errno
import json
import os
import socket
import tempfile
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import pytest

from cerberus_core import ledger
from cerberus_core.errors import CallRefused

NOW = datetime(2026, 12, 10, 12, 0, tzinfo=UTC).timestamp()
BIG = ledger.Caps(10**12, 10**12, 10**12, {"2026-12": 10**12})  # a set that never trips


def block_sockets() -> None:
    """No network in any probe: connect raises. Called in the parent and in every child."""

    def _no(self, *a, **k):
        raise OSError("hunt: the network is blocked")

    socket.socket.connect = _no
    socket.socket.connect_ex = _no


@pytest.fixture(autouse=True)
def block_net(monkeypatch):
    monkeypatch.setattr(socket.socket, "connect", lambda *a, **k: (_ for _ in ()).throw(OSError))
    monkeypatch.setattr(socket.socket, "connect_ex", lambda *a, **k: 111)


@pytest.fixture
def home(tmp_path, monkeypatch):
    path = tmp_path / "ai"
    monkeypatch.setenv("HOME", str(tmp_path / "h"))
    monkeypatch.setenv("CERBERUS_AI_HOME", str(path))
    monkeypatch.delenv("CERBERUS_AI_OFF", raising=False)
    return path


def reserve(home, usd=0.001, session="s", turn=1, now=NOW, caps=BIG):
    return ledger.reserve(
        session, turn, usd, now, "m", "ca-central-1", "r", ai_home=home, caps=caps
    )


# ---- an independent oracle: it does not use the ledger module ------------------------------------


def oracle(home):
    """(header ok, rows, total micro of all rows, seal dict or None) read with plain json."""
    raw = (Path(home) / ledger.LEDGER_NAME).read_bytes()
    assert raw.endswith(b"\n"), "the ledger has a partial last line"
    lines = raw.decode().split("\n")[:-1]
    assert json.loads(lines[0]) == ledger.HEADER
    rows = [json.loads(x) for x in lines[1:]]
    total = sum(int(Decimal(r["cost_usd"]) * 1_000_000) for r in rows)
    seal_path = Path(home) / ledger.SEAL_NAME
    seal = json.loads(seal_path.read_text()) if seal_path.exists() else None
    return rows, total, seal


def oracle_total(home) -> int:
    p = Path(home) / ledger.LEDGER_NAME
    if not p.exists():
        return 0
    return oracle(home)[1]


# ---- a fault injector ---------------------------------------------------------------------------

_TARGETS = [
    (os, "write"),
    (os, "fsync"),
    (os, "replace"),
    (os, "link"),
    (os, "open"),
    (os, "unlink"),
    (tempfile, "mkstemp"),
    (__import__("fcntl"), "flock"),
]
TARGET_NAMES = [f"{m.__name__}.{n}" for m, n in _TARGETS]


@contextlib.contextmanager
def fault(name, nth, err=errno.ENOSPC, short=False, kill=False):
    """Make the `nth` call (1 based) of the function `name` fail. Others pass through.

    err: the errno of the OSError. short: for os.write, write half of the bytes first, then fail.
    kill: os._exit(9) instead of an error (use only in a child process).
    """
    mod, attr = next((m, n) for m, n in _TARGETS if f"{m.__name__}.{n}" == name)
    real = getattr(mod, attr)
    state = {"n": 0, "hit": False}

    def wrapper(*a, **k):
        state["n"] += 1
        if state["n"] == nth:
            state["hit"] = True
            if kill:
                os._exit(9)
            if short and attr == "write":
                fd, data = a[0], bytes(a[1])
                real(fd, data[: max(1, len(data) // 2)])
            raise OSError(err, "hunt: injected")
        return real(*a, **k)

    setattr(mod, attr, wrapper)
    try:
        yield state
    finally:
        setattr(mod, attr, real)


@contextlib.contextmanager
def count_calls(name):
    mod, attr = next((m, n) for m, n in _TARGETS if f"{m.__name__}.{n}" == name)
    real = getattr(mod, attr)
    state = {"n": 0}

    def wrapper(*a, **k):
        state["n"] += 1
        return real(*a, **k)

    setattr(mod, attr, wrapper)
    try:
        yield state
    finally:
        setattr(mod, attr, real)


# ---- child process workers (spawn) --------------------------------------------------------------


def worker_reserve_loop(home, side, tag, n, usd, settle_every):
    """Reserve in a tight loop. After each reserve returns, append its micro to `side` (fsynced)."""
    block_sockets()
    sfd = os.open(side, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    for i in range(n):
        try:
            res = ledger.reserve(
                f"{tag}", i, usd, NOW, "m", "ca-central-1", "r", ai_home=home, caps=BIG
            )
        except CallRefused:
            continue
        os.write(sfd, f"{res.micro}\n".encode())
        if settle_every and i % settle_every == 0:
            with contextlib.suppress(CallRefused):
                ledger.settle(res, usd * 0.5)


def worker_mixed(home, tag, seconds, seed, use_eval, out_path):
    """Mix reserve and settle on one home with real caps. Writes a JSON summary to out_path."""
    import random
    import time

    block_sockets()
    rnd = random.Random(seed)  # noqa: S311 (seeded test data, not a secret)
    caps = ledger.EVAL_CAPS if use_eval else ledger.CONSOLE_CAPS
    end = time.monotonic() + seconds
    booked, other, refused = 0, [], {}
    i = 0
    while time.monotonic() < end:
        i += 1
        usd = rnd.choice([0.001, 0.005, 0.02, 0.059, 0.06])
        try:
            res = ledger.reserve(
                f"{tag}-{i // 7}", i, usd, NOW, "m", "ca-central-1", "r", ai_home=home, caps=caps
            )
            booked += res.micro
            if rnd.random() < 0.7:
                actual = usd * rnd.choice([0.1, 0.5, 1.0, 1.5])
                try:
                    ledger.settle(res, actual)
                except CallRefused as exc:
                    refused[exc.reason] = refused.get(exc.reason, 0) + 1
        except CallRefused as exc:
            refused[exc.reason] = refused.get(exc.reason, 0) + 1
        except BaseException as exc:  # any other exception is a finding
            other.append(type(exc).__name__)
        time.sleep(rnd.random() * 0.003)
    Path(out_path).write_text(json.dumps({"booked": booked, "other": other, "refused": refused}))


def tmp_home(prefix="hunt"):
    d = Path(tempfile.mkdtemp(prefix=prefix)) / "ai"
    return d
