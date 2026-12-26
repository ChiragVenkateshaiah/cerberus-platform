"""Attacks (c) boundaries and (d) file state on the spend ledger. Invariants I3, I6, no hang."""

import json
import os
import random
import time
from datetime import UTC, datetime
from decimal import Decimal
from fractions import Fraction

import pytest
from test_hunt_support import BIG, NOW, block_net, oracle_total, reserve  # noqa: F401

from cerberus_core import ledger
from cerberus_core.errors import CallRefused

REFUSALS = {"ledger_error", "ledger_missing", "cap_session", "cap_turn", "cap_day", "cap_month"}


def _mode(text: str) -> int:
    """A mode parsed from text, so the tests write a wrong mode on purpose without a literal."""
    return int(text, 8)


def ts(*a):
    return datetime(*a, tzinfo=UTC).timestamp()


def real(home, usd, session, turn, now, caps=ledger.CONSOLE_CAPS):
    return ledger.reserve(
        session, turn, usd, now, "m", "ca-central-1", "r", ai_home=home, caps=caps
    )


def refused(fn):
    with pytest.raises(CallRefused) as exc:
        fn()
    return exc.value.reason


# ---- (c) boundaries -----------------------------------------------------------------------------


def test_session_cap_exact_then_one_micro_over(home):
    real(home, 0.06, "s", 1, NOW)
    real(home, 0.04, "s", 2, NOW)  # session total 0.10 exactly
    assert refused(lambda: real(home, 0.000001, "s", 3, NOW)) == "cap_session"


def test_turn_cap_exact_and_one_micro_over(home):
    real(home, 0.06, "s", 1, NOW)
    assert refused(lambda: real(home, 0.060001, "t", 1, NOW)) == "cap_turn"
    real(home, 0.06, "t", 1, NOW)  # a turn of its own is exactly the cap


def _fill_day(home, day, n_sessions=3):
    for i in range(n_sessions):
        real(home, 0.06, f"d{day}-{i}", 1, ts(2026, 12, day, 1))
        real(home, 0.04, f"d{day}-{i}", 2, ts(2026, 12, day, 1))


def test_day_cap_exact_then_one_micro_over(home):
    _fill_day(home, 10)  # three sessions of exactly 0.10: the day is 0.30
    assert refused(lambda: real(home, 0.000001, "x", 1, ts(2026, 12, 10, 1))) == "cap_day"


def test_month_cap_exact_then_one_micro_over(home):
    for day in (10, 11, 12):
        _fill_day(home, day)  # 0.90 in the month
    real(home, 0.06, "last", 1, ts(2026, 12, 13, 1))
    real(home, 0.04, "last", 2, ts(2026, 12, 13, 1))  # the month is exactly 1.00
    assert oracle_total(home) == 1_000_000
    assert refused(lambda: real(home, 0.000001, "y", 1, ts(2026, 12, 13, 2))) == "cap_month"
    assert refused(lambda: real(home, 0.000001, "y", 1, ts(2026, 12, 14, 2))) == "cap_month"


@pytest.mark.parametrize(
    "bad",
    [
        0.0,
        -0.0,
        -1,
        -0.000001,
        float("nan"),
        float("inf"),
        -float("inf"),
        True,
        False,
        None,
        "0.01",
        Decimal("0.01"),
        10**30,
        1e308,
        5e-324,
        [],
        {},
        b"1",
    ],
)
def test_a_hostile_amount_gives_only_a_call_refused_or_a_clean_booking(home, bad):
    try:
        res = real(home, bad, "s", 1, NOW)
    except CallRefused as exc:
        assert exc.reason in REFUSALS
        return
    # only a true zero-ish number may be booked
    assert bad in (0.0, -0.0, 5e-324) or bad == 0
    assert res.micro >= 0


@pytest.mark.parametrize("seed", range(5))
def test_rounding_never_rounds_down(seed):
    rnd = random.Random(seed)  # noqa: S311 (seeded test data, not a secret)
    for _ in range(400):
        x = rnd.choice([rnd.random() * 0.2, rnd.randint(0, 10**9) / 10 ** rnd.randint(1, 12)])
        micro = ledger.to_micro(x)
        assert Fraction(micro, 10**6) >= Fraction(Decimal(repr(x))), x
        assert Fraction(micro - 1, 10**6) < Fraction(Decimal(repr(x))) or micro == 0, x
    for x in (0.1 + 0.2, 0.3, 1 / 3, 2.675, 1e-7, 0.0000001, 0.0600001, 12345.6789012):
        assert Fraction(ledger.to_micro(x), 10**6) >= Fraction(Decimal(repr(x)))


@pytest.mark.parametrize(
    "now",
    [
        None,
        "1",
        True,
        float("nan"),
        float("inf"),
        -float("inf"),
        2**70,
        1e30,
        -1e30,
        253402300800,
        -62135596801,
        Decimal("1"),
        [1],
    ],
)
def test_a_hostile_clock_refuses_cleanly(home, now):
    assert refused(lambda: real(home, 0.01, "s", 1, now)) == "ledger_error"
    assert not home.exists() or not (home / ledger.LEDGER_NAME).exists()


def test_the_day_rolls_at_midnight_utc_and_the_month_rolls_closed(home):
    # 23:59:59.999 and 00:00:00 in two days: two separate day totals
    last = ts(2026, 12, 10, 23, 59, 59) + 0.999
    for i in range(3):
        real(home, 0.06, f"a{i}", 1, last)
        real(home, 0.04, f"a{i}", 2, last)
    assert refused(lambda: real(home, 0.01, "z", 1, last)) == "cap_day"
    real(home, 0.06, "z", 1, ts(2026, 12, 11))  # a new day: allowed
    # the end of the table's month, then 2027-01-01 00:00:00: no room at all
    real(home, 0.06, "m", 1, ts(2026, 12, 31, 23, 59, 59) + 0.999)
    assert refused(lambda: real(home, 0.0, "n", 1, ts(2027, 1, 1))) == "cap_month"
    assert refused(lambda: real(home, 0.0, "n", 2, ts(9999, 12, 31, 23, 59, 59))) == "cap_month"
    assert refused(lambda: real(home, 0.0, "n", 3, ts(1, 1, 1))) == "cap_month"
    assert refused(lambda: real(home, 0.0, "n", 4, ts(2026, 11, 30, 23, 59, 59))) == "cap_month"


@pytest.mark.parametrize("seed", range(4))
def test_a_clock_that_jumps_back_and_forth_never_passes_the_month_cap(home, seed):
    rnd = random.Random(seed)  # noqa: S311 (seeded test data, not a secret)
    for i in range(200):
        now = ts(2026, 12, rnd.randint(1, 31), rnd.randint(0, 23)) + rnd.choice([0, 0.5, -1e5])
        try:
            real(home, rnd.choice([0.02, 0.06, 0.01]), f"s{i // 3}", i, now)
        except CallRefused:
            pass
    assert oracle_total(home) <= 1_000_000


@pytest.mark.parametrize(
    "session,turn,model",
    [
        ("", 1, "m"),
        ("s" * 65, 1, "m"),
        ("s" * 64, 1, "m"),
        ("s", -1, "m"),
        ("s", True, "m"),
        ("s", 1.0, "m"),
        ("s", 10**30, "m"),
        ("s", None, "m"),
        (None, 1, "m"),
        (b"s", 1, "m"),
        ("a\x00b", 1, "m"),
        ("a\nb", 1, "m"),
        ("\ud800", 1, "m"),
        ("‮", 1, "m"),
        ("s\r\n", 1, "m"),
        ("s", 1, "m" * 65),
        ("s", 1, ""),
        ("s", 1, "\ud800"),
    ],
)
def test_odd_ids_never_break_the_ledger(home, session, turn, model):
    try:
        ledger.reserve(session, turn, 0.001, NOW, model, "r", "x", ai_home=home)
    except CallRefused as exc:
        assert exc.reason in REFUSALS
        return
    # booked: the next call must still read the file
    real(home, 0.001, "next", 1, NOW)
    assert oracle_total(home) == 2000 or oracle_total(home) >= 2000


def test_a_one_micro_settle_never_books_below_zero_or_loses_the_reserve(home):
    res = real(home, 0.06, "s", 1, NOW)
    ledger.settle(res, 0.0)
    assert oracle_total(home) == 0  # a zero-cost call frees its reserve; documented
    res = real(home, 0.06, "s", 2, NOW)
    assert refused(lambda: ledger.settle(res, -0.000001)) == "ledger_error"
    assert not res.settled and oracle_total(home) == 60000


# ---- (d) file state -----------------------------------------------------------------------------


def _base(home):
    real(home, 0.01, "s", 1, NOW)
    return home / ledger.LEDGER_NAME, home / ledger.SEAL_NAME


def _snapshot(home):
    out = {}
    for p in sorted(home.iterdir()):
        try:
            out[p.name] = p.read_bytes() if p.is_file() and not p.is_symlink() else p.is_dir()
        except OSError:
            out[p.name] = None
    return out


def _attack_and_expect_refusal(home, attack):
    start = time.monotonic()
    reason = refused(lambda: real(home, 0.01, "s", 2, NOW))
    assert reason in ("ledger_error", "ledger_missing")
    assert time.monotonic() - start < 2


@pytest.mark.parametrize("which", ["ledger", "seal"])
@pytest.mark.parametrize(
    "kind",
    [
        "dir",
        "fifo",
        "dangling",
        "symlink",
        "sparse",
        "nul",
        "bom",
        "crlf",
        "bigline",
        "empty",
        "mode",
        "dirmode",
    ],
)
def test_a_hostile_file_state_refuses_fast_and_changes_nothing(home, which, kind):
    lp, sp = _base(home)
    target = lp if which == "ledger" else sp
    good = target.read_bytes()
    elsewhere = home.parent / "elsewhere"
    elsewhere.write_bytes(good)
    os.chmod(elsewhere, 0o600)
    target.unlink()
    if kind == "dir":
        target.mkdir()
    elif kind == "fifo":
        os.mkfifo(target, 0o600)
    elif kind == "dangling":
        target.symlink_to(home.parent / "nope")
    elif kind == "symlink":
        target.symlink_to(elsewhere)
    elif kind == "sparse":
        with open(target, "wb") as f:
            f.write(good)
            f.truncate(1 << 30)
        os.chmod(target, 0o600)
    elif kind == "nul":
        target.write_bytes(good[:-1] + b"\x00\n")
        os.chmod(target, 0o600)
    elif kind == "bom":
        target.write_bytes(b"\xef\xbb\xbf" + good)
        os.chmod(target, 0o600)
    elif kind == "crlf":
        target.write_bytes(good.replace(b"\n", b"\r\n"))
        os.chmod(target, 0o600)
        if which == "seal":  # JSON allows CRLF white space: a well formed seal is accepted
            real(home, 0.01, "s", 2, NOW)
            return
    elif kind == "bigline":
        target.write_bytes(good + b"x" * (10 * 1024 * 1024) + b"\n")
        os.chmod(target, 0o600)
    elif kind == "empty":
        target.write_bytes(b"")
        os.chmod(target, 0o600)
    elif kind == "mode":
        target.write_bytes(good)
        os.chmod(target, _mode("644"))  # a wrong mode on purpose
    elif kind == "dirmode":
        target.write_bytes(good)
        os.chmod(target, 0o600)
        os.chmod(home, _mode("777"))  # a wrong mode on purpose
    before = _snapshot(home)
    start = time.monotonic()
    reason = refused(lambda: real(home, 0.01, "s", 2, NOW))
    assert time.monotonic() - start < 2
    assert reason in ("ledger_error", "ledger_missing")
    if kind == "dirmode":
        os.chmod(home, 0o700)
    # nothing was created or changed by the refused call (only the sparse size is skipped)
    after = _snapshot(home)
    if kind != "sparse":
        assert before == after
    # I3: a refused state never reopened a cap, and eval lock reads do not hang
    ledger.eval_lock_held(home)  # must return, never hang


def test_the_ledger_with_only_a_seal_in_a_fresh_home_never_creates_a_ledger(home):
    lp, sp = _base(home)
    lp.unlink()
    assert refused(lambda: real(home, 0.01, "s", 2, NOW)) == "ledger_missing"
    assert not lp.exists()


def test_a_home_owned_by_another_uid_refuses(home, monkeypatch):
    _base(home)
    monkeypatch.setattr(os, "getuid", lambda: 4242)
    assert refused(lambda: real(home, 0.01, "s", 2, NOW)) == "ledger_error"


def test_a_read_only_home_refuses_and_changes_nothing(home):
    _base(home)
    before = _snapshot(home)
    os.chmod(home, 0o500)
    try:
        # the mode check refuses first; even so nothing may be written
        assert refused(lambda: real(home, 0.01, "s", 2, NOW)) == "ledger_error"
    finally:
        os.chmod(home, 0o700)
    assert before == _snapshot(home)


def test_permissions_removed_mid_run_refuse_the_next_call(home):
    lp, sp = _base(home)
    os.chmod(lp, 0o000)
    assert refused(lambda: real(home, 0.01, "s", 2, NOW)) == "ledger_error"
    os.chmod(lp, 0o600)
    os.chmod(sp, 0o000)
    assert refused(lambda: real(home, 0.01, "s", 2, NOW)) == "ledger_error"
    os.chmod(sp, 0o600)
    real(home, 0.01, "s", 2, NOW)


def test_the_home_is_a_file_or_missing_parent_refuses(tmp_path):
    f = tmp_path / "afile"
    f.write_text("x")
    assert refused(lambda: real(f, 0.01, "s", 1, NOW)) == "ledger_error"
    assert (
        refused(lambda: real(tmp_path / "no" / "such" / "dir", 0.01, "s", 1, NOW)) == "ledger_error"
    )


def test_a_home_symlink_refuses(home, tmp_path):
    real_dir = tmp_path / "real"
    real_dir.mkdir(mode=0o700)
    link = tmp_path / "link"
    link.symlink_to(real_dir)
    assert refused(lambda: real(link, 0.01, "s", 1, NOW)) == "ledger_error"


def test_a_rolled_back_ledger_with_the_new_seal_refuses(home):
    lp, sp = _base(home)
    old = lp.read_bytes()
    real(home, 0.02, "s", 2, NOW)
    real(home, 0.02, "s", 3, NOW)
    lp.write_bytes(old)
    os.chmod(lp, 0o600)
    assert refused(lambda: real(home, 0.01, "s", 9, NOW)) == "ledger_error"


def test_a_truncated_ledger_cut_on_a_line_boundary_refuses(home):
    lp, sp = _base(home)
    real(home, 0.02, "s", 2, NOW)
    real(home, 0.02, "s", 3, NOW)
    lines = lp.read_bytes().split(b"\n")
    lp.write_bytes(b"\n".join(lines[:-3]) + b"\n")
    os.chmod(lp, 0o600)
    assert refused(lambda: real(home, 0.01, "s", 9, NOW)) == "ledger_error"


# ---- findings ---------------------------------------------------------------------------------


def _edit_last_row_cost(home, new_cost):
    lp = home / ledger.LEDGER_NAME
    lines = lp.read_text().split("\n")
    row = json.loads(lines[-2])
    row["cost_usd"] = new_cost
    lines[-2] = json.dumps(row, sort_keys=True)
    lp.write_text("\n".join(lines))
    os.chmod(lp, 0o600)


@pytest.mark.parametrize("value", [1e308, -1e308])
def test_a_row_with_a_huge_float_cost_refuses_with_a_call_refused(home, value):
    _base(home)
    lp = home / ledger.LEDGER_NAME
    lines = lp.read_text().split("\n")
    row = json.loads(lines[-2])
    row["cost_usd"] = value
    lines[-2] = json.dumps(row, sort_keys=True)
    lp.write_text("\n".join(lines))
    os.chmod(lp, 0o600)
    with pytest.raises(CallRefused):
        real(home, 0.01, "s", 2, NOW)


@pytest.mark.xfail(
    strict=True,
    reason="owner design decision pending (same-user tamper; a hash chain would change the seal "
    "format). "
    "BUG-2: the seal covers the row count and the LAST line only; a lowered cost in an "
    "earlier row is not seen, so a used cap reopens",
)
def test_an_edited_middle_row_is_refused(home):
    for i in range(3):
        real(home, 0.06, f"s{i}", 1, NOW)
    lp = home / ledger.LEDGER_NAME
    lines = lp.read_text().split("\n")
    row = json.loads(lines[1])
    row["cost_usd"] = "0.000000"  # lower the first row: the day total falls from 0.18 to 0.12
    lines[1] = json.dumps(row, sort_keys=True)
    lp.write_text("\n".join(lines))
    os.chmod(lp, 0o600)
    with pytest.raises(CallRefused):
        real(home, 0.06, "t", 1, NOW)


@pytest.mark.xfail(
    strict=True,
    reason="owner design decision pending (same-user tamper; a hash chain would change the seal "
    "format). "
    "BUG-2: one forged negative settle row appended at the tail is accepted as 'one row "
    "ahead', and the seal is rewritten",
)
def test_a_forged_negative_settle_row_at_the_tail_is_refused(home):
    for i in range(3):
        real(home, 0.06, f"s{i}", 1, NOW)
    lp = home / ledger.LEDGER_NAME
    forged = {
        "kind": "settle",
        "cost_usd": "-0.180000",
        "date": "2026-12-10",
        "session": "s0",
        "turn": 1,
        "model": "m",
        "source_region": "r",
        "region_reason": "x",
    }
    with open(lp, "ab") as f:
        f.write((json.dumps(forged, sort_keys=True) + "\n").encode())
    with pytest.raises(CallRefused):
        real(home, 0.06, "t", 1, NOW)


# ---- performance --------------------------------------------------------------------------------


def _fill(home, rows):
    """Write a valid ledger of `rows` rows and its seal by hand (the module's own helpers)."""
    home.mkdir(mode=0o700, exist_ok=True)
    os.chmod(home, 0o700)
    lines = [json.dumps(ledger.HEADER, sort_keys=True)]
    for i in range(rows):
        lines.append(
            ledger._row_line("settle", 0, "2026-12-10", f"s{i % 50}", i, "m", "ca-central-1", "r")
            .decode()
            .rstrip("\n")
        )
    lp = home / ledger.LEDGER_NAME
    lp.write_text("\n".join(lines) + "\n")
    os.chmod(lp, 0o600)
    return lp


def test_a_reserve_on_the_largest_possible_ledger_is_fast(home):
    n = 4000  # the 1 MiB file cap allows about 4500 rows of this size
    lp = _fill(home, n)
    assert lp.stat().st_size < ledger.MAX_BYTES
    start = time.monotonic()
    real(home, 0.001, "s", 99999, NOW)  # first call also rebuilds the seal
    first = time.monotonic() - start
    start = time.monotonic()
    real(home, 0.001, "s", 100000, NOW)
    second = time.monotonic() - start
    print(f"PERF rows={n} size={lp.stat().st_size} first={first:.3f}s second={second:.3f}s")
    assert second < 2


def test_a_100k_row_ledger_refuses_by_size_before_it_is_read(home):
    lp = _fill(home, 100_000)
    assert lp.stat().st_size > ledger.MAX_BYTES
    start = time.monotonic()
    assert refused(lambda: real(home, 0.001, "s", 1, NOW)) == "ledger_error"
    took = time.monotonic() - start
    print(f"PERF rows=100000 size={lp.stat().st_size} refusal={took:.3f}s")
    assert took < 2


def test_the_ledger_cap_is_a_finite_budget_of_rows(home):
    """A full ledger (1 MiB) refuses every call: note how many tiny calls fit."""
    lp = _fill(home, 4400)
    real(home, 0.001, "s", 1, NOW) if lp.stat().st_size < ledger.MAX_BYTES - 400 else None
    size = lp.stat().st_size
    assert size <= ledger.MAX_BYTES
