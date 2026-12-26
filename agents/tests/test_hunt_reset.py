"""Attack (g): the reset CLI. Hostile --from files and amounts, faults, repeats, a racing loop."""

import errno
import json
import multiprocessing as mp
import os
import time

import pytest
from test_hunt_support import (
    BIG,
    NOW,
    TARGET_NAMES,
    block_net,  # noqa: F401
    count_calls,
    fault,
    # noqa: F401
    oracle,
    reserve,
)

from cerberus_core import ledger, ledger_reset
from cerberus_core.errors import CallRefused

TODAY = "2026-12-26"
SECRET_PATH_BIT = "hunt-old-file-name"  # noqa: S105 (a file name in a test, not a secret)


def _mode(text: str) -> int:
    """A mode parsed from text, so the tests write a wrong mode on purpose without a literal."""
    return int(text, 8)


def _lose(home):
    """A ledger with 0.05 booked, then the ledger deleted. The seal stays."""
    reserve(home, 0.03, session="a", turn=1, caps=ledger.CONSOLE_CAPS)
    reserve(home, 0.02, session="b", turn=1, caps=ledger.CONSOLE_CAPS)
    (home / ledger.LEDGER_NAME).unlink()


def _old(tmp_path, data, mode=0o600, name=SECRET_PATH_BIT):
    p = tmp_path / name
    p.write_bytes(data if isinstance(data, bytes) else data.encode())
    os.chmod(p, mode)
    return p


def _row(cost, date="2026-12-10", **extra):
    row = {
        "kind": "reserve",
        "cost_usd": cost,
        "date": date,
        "session": "s",
        "turn": 1,
        "model": "m",
        "source_region": "r",
        "region_reason": "x",
    }
    row.update(extra)
    return json.dumps(row, sort_keys=True)


HEAD = json.dumps({"ledger_header": "cerberus-ai-spend", "schema": 3}, sort_keys=True)


def run(args, capsys):
    code = ledger_reset.run(args + ["--month", "2026-12", "--reason", "hunt"], today=TODAY)
    cap = capsys.readouterr()
    return code, cap.out, cap.err


def _only_the_seal_remains(home):
    names = sorted(p.name for p in home.iterdir())
    assert names == [ledger.SEAL_NAME], names


HOSTILE_FILES = {
    "huge": b"x" * (3 * 1024 * 1024),
    "binary": bytes(range(256)) * 40,
    "nul": (HEAD + "\n" + _row("0.010000") + "\n").encode().replace(b"0.01", b"0\x0001"),
    "deep-json": ("[" * 100000 + "]" * 100000 + "\n").encode(),
    "deep-obj": ('{"a":' * 100000 + "1" + "}" * 100000 + "\n").encode(),
    "dup-key": (
        HEAD + "\n" + _row("0.010000").replace('"kind"', '"cost_usd": "9", "kind"', 1) + "\n"
    ).encode(),
    "nan": (HEAD + "\n" + _row("0.01").replace('"0.01"', "NaN") + "\n").encode(),
    "inf": (HEAD + "\n" + _row("0.01").replace('"0.01"', "1e999") + "\n").encode(),
    "negative-only": (HEAD + "\n" + _row("-5.000000") + "\n").encode(),
    "no-newline": (HEAD + "\n" + _row("0.010000")).encode(),
    "bom": b"\xef\xbb\xbf" + (HEAD + "\n").encode(),
    "bad-header": b'{"ledger_header": "x", "schema": 3}\n',
    "schema-9": b'{"ledger_header": "cerberus-ai-spend", "schema": 9}\n',
    "schema-bool": b'{"ledger_header": "cerberus-ai-spend", "schema": true}\n',
    "float-cost": (HEAD + "\n" + _row(0.01) + "\n").encode(),
    "huge-cost": (HEAD + "\n" + _row("9" * 40) + "\n").encode(),
    "lone-surrogate": (HEAD + "\n" + _row("0.01") + "\n").encode() + b"\xed\xa0\x80\n",
    "empty": b"",
}


@pytest.mark.parametrize("name", sorted(HOSTILE_FILES))
def test_a_hostile_old_file_never_leaks_an_exception_or_a_path_and_never_lowers(
    home, tmp_path, capsys, name
):
    _lose(home)
    old = _old(tmp_path, HOSTILE_FILES[name])
    start = time.monotonic()
    code, out, err = run(["--from", str(old)], capsys)
    assert time.monotonic() - start < 5
    assert code == 1  # no carry given and nothing readable: refused (or a huge amount refused)
    assert SECRET_PATH_BIT not in out + err
    assert str(tmp_path) not in out + err
    _only_the_seal_remains(home)  # no ledger, no leftover temp file


def test_a_crlf_old_file_is_read_as_the_json_it_is(home, tmp_path, capsys):
    _lose(home)
    old = _old(tmp_path, HEAD + "\r\n" + _row("0.010000") + "\r\n")
    assert run(["--from", str(old)], capsys)[0] == 0
    assert oracle(home)[1] == 10000


@pytest.mark.parametrize(
    "name",
    [
        "huge",
        "binary",
        "deep-json",
        "dup-key",
        "nan",
        "empty",
        "bad-header",
        "negative-only",
        "huge-cost",
    ],
)
def test_with_a_carry_a_hostile_old_file_gives_at_least_the_carry(home, tmp_path, capsys, name):
    _lose(home)
    old = _old(tmp_path, HOSTILE_FILES[name])
    code, out, err = run(["--from", str(old), "--carry-usd", "0.07"], capsys)
    if name == "huge-cost":
        # the carry is the larger of the two: a 40-digit amount cannot be written, so it refuses
        assert code == 1
        _only_the_seal_remains(home)
        return
    assert code == 0, err
    rows, total, seal = oracle(home)
    assert total == 70000  # never below the typed carry, never from a hostile file
    assert seal["rows"] == 1
    assert SECRET_PATH_BIT not in out + err


@pytest.mark.parametrize(
    "bad",
    [
        "nan",
        "NaN",
        "inf",
        "-1",
        "-0",
        "+1",
        "1e5",
        "1_0",
        " 1",
        "1 ",
        "",
        "0x10",
        "1e999",
        "9" * 41,
        "1.",
        ".5",
        "١٢٣",
        "１２",
        "1,5",
        "1\n",
        "0.1.2",
        "00000000000000000000000000000000000000001",
        "1" * 13,
        "999999999999",
        "1000000000000",
    ],
)
def test_a_hostile_carry_amount_is_refused_with_text_or_booked_clean(home, capsys, bad):
    _lose(home)
    code, out, err = run(["--carry-usd", bad], capsys)
    if code == 0:
        rows, total, seal = oracle(home)
        assert total >= 0 and seal["rows"] == 1
    else:
        _only_the_seal_remains(home)
        assert "Traceback" not in err


@pytest.mark.parametrize(
    "month",
    [
        "2026-13",
        "2026-00",
        "2026-1",
        "２０２６-12",
        "2026-12\n",
        "",
        "2026-12 ",
        "9999-99",
        "-2026-12",
        "2026-12-01",
    ],
)
def test_a_hostile_month_is_refused(home, capsys, month):
    _lose(home)
    code = ledger_reset.run(
        [f"--month={month}", "--reason", "hunt", "--carry-usd", "0.01"], today=TODAY
    )
    assert code == 1
    _only_the_seal_remains(home)


@pytest.mark.parametrize("reason", ["A", "a b", "a\nb", "", "x" * 65, "é", "a/b", "../x"])
def test_a_hostile_reason_is_refused(home, capsys, reason):
    _lose(home)
    code = ledger_reset.run(
        ["--month", "2026-12", "--reason", reason, "--carry-usd", "0.01"], today=TODAY
    )
    assert code == 1
    _only_the_seal_remains(home)


def test_the_carry_is_the_larger_of_the_file_and_the_typed_amount_and_dated_the_first(
    home, tmp_path, capsys
):
    _lose(home)
    old = _old(
        tmp_path, HEAD + "\n" + _row("0.050000") + "\n" + _row("0.020000", "2026-11-30") + "\n"
    )
    code, out, err = run(["--from", str(old), "--carry-usd", "0.01"], capsys)
    assert code == 0
    rows, total, seal = oracle(home)
    assert total == 50000 and rows[0]["date"] == "2026-12-01"
    # a second reset: refused, nothing changed
    before = (home / ledger.LEDGER_NAME).read_bytes()
    assert run(["--carry-usd", "0.01"], capsys)[0] == 1
    assert (home / ledger.LEDGER_NAME).read_bytes() == before


def test_a_reset_never_opens_a_cap_for_the_carried_month(home, tmp_path, capsys):
    _lose(home)
    code, _, _ = run(["--carry-usd", "1.0"], capsys)
    assert code == 0
    with pytest.raises(CallRefused) as e:
        reserve(home, 0.000001, session="n", turn=1, now=NOW, caps=ledger.CONSOLE_CAPS)
    assert e.value.reason == "cap_month"


@pytest.mark.parametrize(
    "seal_state", ["mode", "symlink", "fifo", "dir", "garbage", "missing", "wrong-owner"]
)
def test_a_bad_seal_refuses_the_reset_and_creates_nothing(
    home, tmp_path, capsys, seal_state, monkeypatch
):
    _lose(home)
    sp = home / ledger.SEAL_NAME
    good = sp.read_bytes()
    sp.unlink()
    if seal_state == "mode":
        sp.write_bytes(good)
        os.chmod(sp, _mode("644"))  # a wrong mode on purpose
    elif seal_state == "symlink":
        other = tmp_path / "other"
        other.write_bytes(good)
        sp.symlink_to(other)
    elif seal_state == "fifo":
        os.mkfifo(sp, 0o600)
    elif seal_state == "dir":
        sp.mkdir()
    elif seal_state == "garbage":
        sp.write_bytes(b"{" + b"\x00" * 10)
        os.chmod(sp, 0o600)
    elif seal_state == "wrong-owner":
        sp.write_bytes(good)
        os.chmod(sp, 0o600)
        monkeypatch.setattr(os, "getuid", lambda: 4242)
    code, out, err = run(["--carry-usd", "0.01"], capsys)
    assert code == 1
    assert not (home / ledger.LEDGER_NAME).exists()
    leftovers = [p.name for p in home.iterdir() if p.name.endswith(".tmp")]
    assert leftovers == []


def test_a_home_with_the_wrong_mode_refuses_the_reset(home, capsys):
    _lose(home)
    os.chmod(home, _mode("755"))  # a wrong mode on purpose
    try:
        assert run(["--carry-usd", "0.01"], capsys)[0] == 1
    finally:
        os.chmod(home, 0o700)
    assert not (home / ledger.LEDGER_NAME).exists()


@pytest.mark.parametrize("name", TARGET_NAMES)
def test_a_fault_at_every_call_of_a_reset_leaves_a_state_the_runbook_can_recover(
    home, tmp_path, capsys, name
):
    # count the calls in a clean run, in a copy
    probe = tmp_path / "probe"
    import shutil

    _lose(home)
    shutil.copytree(home, probe)
    os.environ["CERBERUS_AI_HOME"] = str(probe)
    with count_calls(name) as st:
        assert (
            ledger_reset.run(
                ["--month", "2026-12", "--reason", "x", "--carry-usd", "0.05"], today=TODAY
            )
            == 0
        )
    capsys.readouterr()
    k = st["n"]
    os.environ["CERBERUS_AI_HOME"] = str(home)
    for nth in range(1, k + 1):
        for err in (errno.ENOSPC, errno.EIO):
            h = tmp_path / f"r-{nth}-{err}"
            h = _fresh_lost(tmp_path / f"r-{nth}-{err}")
            os.environ["CERBERUS_AI_HOME"] = str(h)
            raised = None
            with fault(name, nth, err=err):
                try:
                    code = ledger_reset.run(
                        ["--month", "2026-12", "--reason", "x", "--carry-usd", "0.05"], today=TODAY
                    )
                except BaseException as exc:  # a raw exception out of run() is a finding
                    raised = exc
            capsys.readouterr()
            assert raised is None, f"{name}#{nth}: {type(raised).__name__}"
            if (h / ledger.LEDGER_NAME).exists():
                rows, total, seal = oracle(h)
                assert total == 50000  # the carry is exactly there or the ledger is not
            else:
                assert code == 1
            # recovery: the runbook says delete a stale seal; then calls work and the carry holds
            if (h / ledger.LEDGER_NAME).exists():
                try:
                    reserve(h, 0.001, caps=BIG)
                except CallRefused:
                    (h / ledger.SEAL_NAME).unlink()
                    reserve(h, 0.001, caps=BIG)
                assert oracle(h)[1] == 51000
            else:
                with pytest.raises(CallRefused):  # still a seal and no ledger: nothing reopened
                    reserve(h, 0.001, caps=BIG)
                assert not (h / ledger.LEDGER_NAME).exists()
    os.environ.pop("CERBERUS_AI_HOME", None)


def _fresh_lost(path):
    reserve(path, 0.03, session="a", turn=1, caps=ledger.CONSOLE_CAPS)
    reserve(path, 0.02, session="b", turn=1, caps=ledger.CONSOLE_CAPS)
    (path / ledger.LEDGER_NAME).unlink()
    return path


def _spin_reserve(home, stop_at, out):
    from test_hunt_support import block_sockets

    block_sockets()
    seen = {}
    i = 0
    while time.time() < stop_at:
        i += 1
        try:
            ledger.reserve("loop", i, 0.0001, NOW, "m", "r", "x", ai_home=home, caps=BIG)
            seen["ok"] = seen.get("ok", 0) + 1
        except CallRefused as exc:
            seen[exc.reason] = seen.get(exc.reason, 0) + 1
        except BaseException as exc:
            seen["RAW-" + type(exc).__name__] = 1
    with open(out, "w") as f:
        json.dump(seen, f)


@pytest.mark.parametrize("seed", range(3))
def test_a_reset_racing_a_reserve_loop_keeps_the_carry_first_and_the_seal_true(
    home, tmp_path, capsys, seed
):
    _lose(home)
    ctx = mp.get_context("spawn")
    out = tmp_path / "out.json"
    p = ctx.Process(target=_spin_reserve, args=(home, time.time() + 1.5, str(out)))
    p.start()
    time.sleep(0.3 + 0.1 * seed)
    code, _, err = run(["--carry-usd", "0.05"], capsys)
    p.join(15)
    assert not p.is_alive()
    assert code == 0, err
    seen = json.loads(out.read_text())
    assert not [k for k in seen if k.startswith("RAW-")], seen
    assert set(seen) <= {"ok", "ledger_missing", "ledger_error"}, seen
    rows, total, seal = oracle(home)
    assert rows[0]["session"] == "reset-carry" and rows[0]["cost_usd"] == "0.050000"
    assert total >= 50000
    assert seal["rows"] == len(rows)
    # nothing stray in the folder
    assert sorted(x.name for x in home.iterdir()) == [ledger.LEDGER_NAME, ledger.SEAL_NAME]


def test_two_resets_race_and_exactly_one_wins(home, tmp_path):
    _lose(home)
    ctx = mp.get_context("spawn")
    ps = [
        ctx.Process(target=_reset_child, args=(str(home), str(tmp_path / f"c{i}")))
        for i in range(4)
    ]
    for p in ps:
        p.start()
    for p in ps:
        p.join(20)
    codes = [(tmp_path / f"c{i}").read_text() for i in range(4)]
    assert codes.count("0") == 1, codes
    rows, total, seal = oracle(home)
    assert len(rows) == 1 and total == 50000 and seal["rows"] == 1


def _reset_child(home, out):
    from test_hunt_support import block_sockets

    block_sockets()
    os.environ["CERBERUS_AI_HOME"] = home
    code = ledger_reset.run(
        ["--month", "2026-12", "--reason", "x", "--carry-usd", "0.05"], today=TODAY
    )
    open(out, "w").write(str(code))


def test_the_server_never_imports_the_reset():
    import sys

    assert "cerberus_core.ledger_reset" in sys.modules  # this file imports it itself
    from pathlib import Path

    root = Path(__file__).resolve().parents[2] / "console"
    for path in root.rglob("*.py"):
        if "tests" in path.parts or path.name.startswith("test_"):
            continue
        assert "ledger_reset" not in path.read_text(encoding="utf-8"), path
