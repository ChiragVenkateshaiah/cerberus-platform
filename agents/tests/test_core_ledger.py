"""The spend ledger of cerberus_core: caps, reserve and settle, file checks, the eval lock."""

import fcntl
import json
import math
import multiprocessing
import os
import stat
import threading
import time
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from types import MappingProxyType

import pytest

from cerberus_core import ledger
from cerberus_core.errors import CallRefused

NOW = datetime(2026, 12, 10, 12, 0, tzinfo=UTC).timestamp()
ROW_KEYS = {
    "kind",
    "cost_usd",
    "date",
    "session",
    "turn",
    "model",
    "source_region",
    "region_reason",
}


@pytest.fixture
def home(tmp_path, monkeypatch):
    """A fresh ai home (not created yet) set by CERBERUS_AI_HOME; the real home is not used."""
    path = tmp_path / "ai"
    monkeypatch.setenv("CERBERUS_AI_HOME", str(path))
    monkeypatch.delenv("CERBERUS_AI_OFF", raising=False)
    return path


def _reserve(usd, session="s1", turn=1, now=NOW, home_path=None, caps=ledger.CONSOLE_CAPS):
    return ledger.reserve(
        session,
        turn,
        usd,
        now,
        "model-a",
        "us-east-1",
        "canada_not_confirmed",
        ai_home=home_path,
        caps=caps,
    )


def _rows(home_path):
    lines = (home_path / ledger.LEDGER_NAME).read_text(encoding="utf-8").splitlines()
    assert json.loads(lines[0]) == {"ledger_header": "cerberus-ai-spend", "schema": 3}
    return [json.loads(line) for line in lines[1:]]


def _total_usd(home_path):
    return sum(Decimal(row["cost_usd"]) for row in _rows(home_path))


def test_the_caps_equal_the_plan_numbers():
    """The caps are the ADR 0035 D3 values and the owner question 3 turn cap."""
    assert ledger.SESSION_CAP == 0.10
    assert ledger.TURN_CAP == 0.06
    assert ledger.DAY_CAP == 0.30
    assert ledger.MONTH_CAPS == {"2026-12": 1.00}


def test_the_month_table_is_closed_for_unknown_months(home):
    """A month that is not in the table has no room: January 2027 refuses the first call."""
    january = datetime(2027, 1, 5, tzinfo=UTC).timestamp()
    with pytest.raises(CallRefused) as caught:
        _reserve(0.001, now=january, home_path=home)
    assert caught.value.reason == "cap_month"


def test_a_new_folder_and_file_get_the_modes_and_the_header(home):
    """The folder is 0700, the file is 0600 and its first line is the header."""
    _reserve(0.01, home_path=home)
    assert stat.S_IMODE(os.stat(home).st_mode) == 0o700
    assert stat.S_IMODE(os.stat(home / ledger.LEDGER_NAME).st_mode) == 0o600
    first = (home / ledger.LEDGER_NAME).read_text(encoding="utf-8").splitlines()[0]
    assert json.loads(first) == {"ledger_header": "cerberus-ai-spend", "schema": 3}


def test_a_reserve_is_booked_before_any_settle(home):
    """The worst case is in the file the moment reserve returns."""
    _reserve(0.02, home_path=home)
    rows = _rows(home)
    assert [row["kind"] for row in rows] == ["reserve"]
    assert Decimal(rows[0]["cost_usd"]) == Decimal("0.020000")


def test_settle_books_actual_minus_reserved(home):
    """Settle adds the difference: the month total is the actual cost."""
    res = _reserve(0.05, home_path=home)
    ledger.settle(res, 0.02)
    assert _total_usd(home) == Decimal("0.020000")
    assert [row["kind"] for row in _rows(home)] == ["reserve", "settle"]


def test_settle_with_no_usage_books_the_worst_case(home):
    """Settle with None keeps the reserve as it is: the worst case stays booked."""
    res = _reserve(0.05, home_path=home)
    ledger.settle(res, None)
    assert _total_usd(home) == Decimal("0.050000")


def test_a_reservation_settles_only_once(home):
    """A second settle of one reservation is a programming error."""
    res = _reserve(0.01, home_path=home)
    ledger.settle(res, 0.01)
    with pytest.raises(RuntimeError):
        ledger.settle(res, 0.01)


def test_a_reserve_stays_booked_when_the_caller_never_settles(home):
    """A caller that crashes or is cancelled leaves the worst case in the ledger."""
    res = _reserve(0.04, home_path=home)
    del res  # the caller is gone; nothing settles
    assert _total_usd(home) == Decimal("0.040000")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.07, session="s1", turn=2, home_path=home)  # 0.04 + 0.07 > session cap 0.10
    assert caught.value.reason == "cap_session"


def test_the_session_cap_trips_on_the_sum_of_the_session(home):
    """Three turns of 0.05 reach 0.15 in one session: the third refuses."""
    _reserve(0.05, session="s1", turn=1, home_path=home)
    _reserve(0.05, session="s1", turn=2, home_path=home)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.05, session="s1", turn=3, home_path=home)
    assert caught.value.reason == "cap_session"


def test_the_turn_cap_trips_on_one_turn(home):
    """Two calls of 0.05 in one turn reach 0.10: the turn cap of 0.06 refuses the second."""
    _reserve(0.05, session="s1", turn=1, home_path=home)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.05, session="s1", turn=1, home_path=home)
    assert caught.value.reason == "cap_turn"


def test_the_day_cap_trips_across_sessions(home):
    """Six sessions of 0.05 fill the day cap of 0.30; a seventh refuses."""
    for n in range(6):
        _reserve(0.05, session=f"s{n}", home_path=home)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.05, session="s9", home_path=home)
    assert caught.value.reason == "cap_day"


def test_the_month_cap_trips_on_the_month_sum(home, monkeypatch):
    """With a month table of 0.10, two days of 0.05 fill the month; the third refuses."""
    small = replace(ledger.CONSOLE_CAPS, month=MappingProxyType({"2026-12": 100_000}))
    _reserve(0.05, session="a", home_path=home, caps=small)
    _reserve(0.05, session="b", now=NOW + 86400, home_path=home, caps=small)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.05, session="c", now=NOW + 2 * 86400, home_path=home, caps=small)
    assert caught.value.reason == "cap_month"


def test_eight_parallel_reserves_never_pass_the_day_cap(tmp_path, monkeypatch):
    """Eight threads reserve 0.05 each on one day: exactly six fit under the 0.30 day cap."""
    monkeypatch.setenv("CERBERUS_AI_HOME", str(tmp_path / "ai"))
    real_read = ledger._read_all

    def slow_read(fd):
        # A short pause inside the locked read widens the window a race would need.
        time.sleep(0.002)
        return real_read(fd)

    monkeypatch.setattr(ledger, "_read_all", slow_read)
    for round_no in range(5):
        home_path = tmp_path / f"ai{round_no}"
        barrier = threading.Barrier(8)
        results = []
        lock = threading.Lock()

        def attempt(n, home_path=home_path, barrier=barrier, results=results, lock=lock):
            barrier.wait()
            try:
                _reserve(0.05, session=f"t{n}", home_path=home_path)
                outcome = "ok"
            except CallRefused as exc:
                outcome = exc.reason
            with lock:
                results.append(outcome)

        threads = [threading.Thread(target=attempt, args=(n,)) for n in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        assert results.count("ok") == 6, results
        assert results.count("cap_day") == 2, results
        assert _total_usd(home_path) == Decimal("0.300000")


def _reserve_in_child(home_path, n, barrier, results):
    """One process: wait at the barrier, then reserve five times on the shared ledger."""
    barrier.wait()
    for _ in range(5):
        try:
            _reserve(0.01, session=f"p{n}", home_path=Path(home_path))
            outcome = "ok"
        except CallRefused as exc:
            outcome = exc.reason
        results.put(outcome)


def test_eight_processes_reserve_in_parallel_and_never_pass_the_day_cap(tmp_path):
    """ADR 0036 D4: parallel appends on one ledger file, from processes (not threads).

    Eight processes reserve 0.01 five times each on one day against one console-spend.jsonl:
    40 attempts against the 0.30 day cap. Exactly 30 fit, the other 10 refuse with cap_day, and
    every row parses. The loop makes a missing flock fail on every run, not only sometimes.
    The ledger file is the console's own; the eval sweep's lock is checked in the eval tests above.
    """
    ctx = multiprocessing.get_context("spawn")
    home_path = tmp_path / "ai"
    barrier = ctx.Barrier(8)
    results = ctx.Queue()
    procs = [
        ctx.Process(target=_reserve_in_child, args=(str(home_path), n, barrier, results))
        for n in range(8)
    ]
    for proc in procs:
        proc.start()
    outcomes = [results.get(timeout=120) for _ in range(40)]
    for proc in procs:
        proc.join(timeout=120)
    assert all(proc.exitcode == 0 for proc in procs)
    assert outcomes.count("ok") == 30, outcomes
    assert outcomes.count("cap_day") == 10, outcomes
    assert _total_usd(home_path) == Decimal("0.300000")
    assert len(_rows(home_path)) == 30


def test_a_first_start_race_never_reports_the_ledger_missing(home, monkeypatch):
    """Another process creates the ledger and the seal between the two existence checks.

    The seal is checked first and the ledger second. A first start writes the ledger before the
    seal, so a visible seal means a ledger that is there. With the checks the other way round,
    the second process saw "no ledger", then the seal, and refused ledger_missing for no reason.
    """
    real = os.path.lexists
    seal = ledger._seal_path(home)
    fired = []

    def racing(path):
        if os.fspath(path) == os.fspath(seal) and not fired:
            fired.append(True)  # the other process finishes its first reserve right here
            _reserve(0.01, session="other", home_path=home)
        return real(path)

    monkeypatch.setattr(ledger.os.path, "lexists", racing)
    res = _reserve(0.01, session="mine", home_path=home)  # must not raise ledger_missing
    monkeypatch.setattr(ledger.os.path, "lexists", real)
    assert res is not None
    assert len(_rows(home)) == 2


def test_a_settle_never_creates_a_missing_ledger(home):
    """If the ledger file is gone before settle, settle refuses and starts no new ledger."""
    res = _reserve(0.05, home_path=home)
    (home / ledger.LEDGER_NAME).unlink()
    with pytest.raises(CallRefused) as caught:
        ledger.settle(res, 0.01)
    assert caught.value.reason == "ledger_error"
    assert not (home / ledger.LEDGER_NAME).exists()


def test_a_header_only_file_is_an_empty_valid_ledger(home):
    """A file with the header and no rows is a valid ledger: the first reserve works."""
    home.mkdir(mode=0o700)
    path = home / ledger.LEDGER_NAME
    path.write_text(json.dumps(ledger.HEADER, sort_keys=True) + "\n")
    os.chmod(path, 0o600)
    _reserve(0.01, home_path=home)
    assert _total_usd(home) == Decimal("0.010000")


def _ledger_file(home, text, mode="600"):
    """Write a ledger file with an octal mode given as text (a wrong mode on purpose)."""
    home.mkdir(mode=0o700, exist_ok=True)
    path = home / ledger.LEDGER_NAME
    path.write_text(text, encoding="utf-8")
    os.chmod(path, int(mode, 8))
    return path


@pytest.mark.parametrize(
    "text",
    [
        "",  # an empty file has no header
        "not json\n",  # a garbled header
        '{"ledger_header": "other", "schema": 2}\n',  # a wrong header
        json.dumps(ledger.HEADER) + "\n{garbled\n",  # a garbled row
        json.dumps(ledger.HEADER) + "\n" + '{"kind": "reserve"}\n',  # a row with missing keys
        json.dumps(ledger.HEADER) + '\n{"partial": ',  # a partial last line
    ],
)
def test_a_bad_ledger_file_refuses_the_call(home, text):
    """Any bad line, a missing header or a partial line refuses with ledger_error."""
    _ledger_file(home, text)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


@pytest.mark.parametrize(
    "header",
    [
        '{"ledger_header": "cerberus-ai-spend", "schema": 3.0}',  # a float equal to 3 (F1)
        '{"ledger_header": "cerberus-ai-spend", "schema": 3e0}',
        '{"ledger_header": "cerberus-ai-spend", "schema": 30e-1}',
        '{"ledger_header": "cerberus-ai-spend", "schema": 0.3e1}',
        '{"ledger_header": "cerberus-ai-spend", "schema": 3.00000000000000000001}',
        '{"ledger_header": "cerberus-ai-spend", "schema": true}',  # True == 1, not 3
        '{"ledger_header": "cerberus-ai-spend", "schema": "3"}',  # a string, not an int
        '{"ledger_header": "cerberus-ai-spend"}',  # a missing key
        '{"ledger_header": "cerberus-ai-spend", "schema": 3, "extra": 1}',  # an extra key
        '{"ledger_header": "cerberus-ai-spend", "schema": {"x": 3}}',  # a nested object
    ],
)
def test_a_header_that_is_not_exactly_the_header_type_refuses(home, header):
    """A header equal to HEADER only under Python ==, or with another shape, refuses ledger_error."""
    _ledger_file(home, header + "\n")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_valid_header_with_spaces_and_key_order_parses(home):
    """Whitespace and key order are not the header's shape: the same values parse."""
    _ledger_file(home, '{ "schema" : 3 ,  "ledger_header" : "cerberus-ai-spend" }\n')
    _reserve(0.01, home_path=home)
    assert _total_usd(home) == Decimal("0.010000")


def test_a_file_with_the_wrong_mode_refuses(home):
    """A ledger that is not mode 0600 refuses the call."""
    _ledger_file(home, json.dumps(ledger.HEADER) + "\n", mode="644")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_symlink_ledger_refuses(home, tmp_path):
    """A ledger that is a symlink refuses the call and is never followed."""
    real = tmp_path / "real.jsonl"
    real.write_text(json.dumps(ledger.HEADER) + "\n")
    os.chmod(real, 0o600)
    home.mkdir(mode=0o700)
    os.symlink(real, home / ledger.LEDGER_NAME)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_file_of_another_owner_refuses(home, monkeypatch):
    """A ledger owned by another user refuses the call (the owner is faked here)."""
    _ledger_file(home, json.dumps(ledger.HEADER) + "\n")
    real_uid = os.getuid()
    monkeypatch.setattr(ledger.os, "getuid", lambda: real_uid + 1)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def test_an_oversize_ledger_refuses(home):
    """A ledger over 1 MiB refuses the call."""
    _ledger_file(home, json.dumps(ledger.HEADER) + "\n" + "x" * (1024 * 1024 + 1))
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def test_the_rows_hold_no_text(home):
    """Every row has exactly the allowed keys, and only numbers and short labels as values."""
    res = _reserve(0.03, home_path=home)
    ledger.settle(res, 0.01)
    for row in _rows(home):
        assert set(row) == ROW_KEYS
        assert row["kind"] in {"reserve", "settle"}
        assert isinstance(row["cost_usd"], str)
        assert isinstance(row["turn"], int)
        assert all(
            len(row[k]) <= 64 for k in ("session", "model", "source_region", "region_reason")
        )


def test_a_nan_or_negative_worst_case_refuses(home):
    """A worst case that is not a finite number of 0 or more refuses before any write."""
    for bad in (math.nan, math.inf, -0.01):
        with pytest.raises(CallRefused) as caught:
            _reserve(bad, home_path=home)
        assert caught.value.reason == "ledger_error"
    assert not (home / ledger.LEDGER_NAME).exists() or _rows(home) == []


@pytest.mark.parametrize("micro", [0, 1, 999_999, 10**17, 999_999_999_999_999_999])
def test_a_written_amount_reads_back_at_the_digit_limit(micro):
    """Every amount _format writes is one that _parse_money reads back, up to 12 whole digits."""
    assert ledger._parse_money(ledger._format(micro)) == micro
    assert ledger._parse_money(ledger._format(-micro)) == -micro


def test_an_amount_over_the_digit_limit_is_never_written():
    """13 whole digits would not read back, so _format refuses instead of writing the row."""
    with pytest.raises(CallRefused) as caught:
        ledger._format(10**18)
    assert caught.value.reason == "ledger_error"


def test_a_float_tail_rounds_up_to_the_next_micro_dollar():
    """A price/token product with a sub-micro tail counts as one more micro-dollar, never less."""
    assert ledger.to_micro(4e-7) == 1  # 0.4 micro-dollars
    assert ledger.to_micro(1 * 0.4 / 1_000_000) == 1
    assert ledger.to_micro(0.018832) == 18832  # a clean value stays exact
    assert ledger.to_micro(7) == 7_000_000


def test_a_reserve_of_a_float_tail_books_one_more_micro(home):
    """The row of a reserve of 4e-7 USD is 0.000001, not 0."""
    _reserve(4e-7, home_path=home)
    assert _rows(home)[0]["cost_usd"] == "0.000001"


@pytest.mark.parametrize("value", [math.nan, math.inf, -math.inf])
def test_to_micro_refuses_a_non_finite_float(value):
    """NaN and infinity are not amounts."""
    with pytest.raises(CallRefused):
        ledger.to_micro(value)


def test_the_eval_lock_check_never_creates_the_eval_file(tmp_path):
    """No ai-spend.jsonl and no folder: the check reports no lock and creates nothing."""
    absent = tmp_path / "absent"
    assert ledger.eval_lock_held(absent) is False
    assert not absent.exists()
    absent.mkdir()
    assert ledger.eval_lock_held(absent) is False
    assert list(absent.iterdir()) == []


def test_the_eval_lock_is_seen_while_another_holder_has_it(tmp_path):
    """A held flock on ai-spend.jsonl means a sweep runs; released, the lock is free."""
    eval_file = tmp_path / ledger.EVAL_LEDGER_NAME
    eval_file.write_text("")
    holder = os.open(eval_file, os.O_RDWR)
    try:
        fcntl.flock(holder, fcntl.LOCK_EX)
        assert ledger.eval_lock_held(tmp_path) is True
    finally:
        fcntl.flock(holder, fcntl.LOCK_UN)
        os.close(holder)
    assert ledger.eval_lock_held(tmp_path) is False


def test_the_eval_lock_check_leaves_the_eval_file_unchanged(tmp_path):
    """Reading the lock does not change the eval ledger file."""
    eval_file = tmp_path / ledger.EVAL_LEDGER_NAME
    eval_file.write_text('{"ledger_header": "x"}\n')
    before = eval_file.read_bytes()
    ledger.eval_lock_held(tmp_path)
    assert eval_file.read_bytes() == before


def test_a_schema_2_ledger_with_region_rows_is_refused_as_a_whole(home):
    """Schema 3 names the field source_region. A schema 2 file (field region) is refused, so a
    mixed file never sums. The row still has the schema 2 key `region`, so the row check refuses
    it first. The header check is covered by the two tests after this one."""
    old_header = json.dumps({"ledger_header": "cerberus-ai-spend", "schema": 2}, sort_keys=True)
    old_row = {
        "kind": "reserve",
        "cost_usd": "0.010000",
        "date": "2026-12-10",
        "session": "s",
        "turn": 1,
        "model": "m",
        "region": "us-east-1",
        "region_reason": "canada_not_confirmed",
    }
    _ledger_file(home, old_header + "\n" + json.dumps(old_row, sort_keys=True) + "\n")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_schema_2_header_with_a_schema_3_row_is_refused(home):
    """Header check on its own: the row is schema 3 (source_region), so only the header refuses."""
    old_header = json.dumps({"ledger_header": "cerberus-ai-spend", "schema": 2}, sort_keys=True)
    row = {
        "kind": "reserve",
        "cost_usd": "0.010000",
        "date": "2026-12-10",
        "session": "s",
        "turn": 1,
        "model": "m",
        "source_region": "ca-central-1",
        "region_reason": "confirmed",
    }
    _ledger_file(home, old_header + "\n" + json.dumps(row, sort_keys=True) + "\n")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_schema_2_header_with_no_rows_is_refused(home):
    """Header check on its own: a header-only schema 2 file has no row to refuse on."""
    old_header = json.dumps({"ledger_header": "cerberus-ai-spend", "schema": 2}, sort_keys=True)
    _ledger_file(home, old_header + "\n")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_schema_3_row_with_the_old_region_field_is_refused(home):
    """Mutation guard: a row that still says `region` is not a schema 3 row (refused)."""
    row = {
        "kind": "reserve",
        "cost_usd": "0.010000",
        "date": "2026-12-10",
        "session": "s",
        "turn": 1,
        "model": "m",
        "region": "us-east-1",
        "region_reason": "canada_not_confirmed",
    }
    _ledger_file(home, json.dumps(ledger.HEADER, sort_keys=True) + "\n" + json.dumps(row) + "\n")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def _seal_obj(home_path):
    return json.loads((home_path / ledger.SEAL_NAME).read_text(encoding="utf-8"))


def _seal_file(home_path, text, mode="600"):
    """Write a seal file with an octal mode given as text (a wrong mode on purpose)."""
    home_path.mkdir(mode=0o700, exist_ok=True)
    path = home_path / ledger.SEAL_NAME
    path.write_text(text, encoding="utf-8")
    os.chmod(path, int(mode, 8))
    return path


def test_a_missing_ledger_with_a_seal_refuses_ledger_missing(home):
    """A seal with no ledger means the ledger was deleted or renamed: refuse, create nothing."""
    _reserve(0.01, home_path=home)
    (home / ledger.LEDGER_NAME).rename(home / "moved.jsonl")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_missing"
    assert not (home / ledger.LEDGER_NAME).exists()
    assert (home / ledger.SEAL_NAME).exists()


def test_a_first_start_with_no_seal_creates_both_files(home):
    """No ledger and no seal is a first start: the first reserve creates both files."""
    _reserve(0.01, home_path=home)
    assert (home / ledger.LEDGER_NAME).exists()
    assert _seal_obj(home)["seal"] == 1 and _seal_obj(home)["rows"] == 1
    assert stat.S_IMODE(os.stat(home / ledger.SEAL_NAME).st_mode) == 0o600


def test_a_deleted_seal_with_a_good_ledger_is_rebuilt(home):
    """A missing seal next to a good ledger is rebuilt from the ledger, and the books go on."""
    _reserve(0.02, home_path=home)
    (home / ledger.SEAL_NAME).unlink()
    _reserve(0.01, home_path=home)
    assert _total_usd(home) == Decimal("0.030000")
    assert _seal_obj(home)["rows"] == 2


def test_a_truncated_ledger_to_header_only_refuses_ledger_error(home):
    """A ledger cut back to its header has fewer rows than the seal: refuse, do not start again."""
    _reserve(0.02, home_path=home)
    (home / ledger.LEDGER_NAME).write_text(json.dumps(ledger.HEADER, sort_keys=True) + "\n")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_restored_older_copy_refuses_ledger_error(home):
    """An older copy of the ledger (fewer rows than the seal) is a rollback: refuse."""
    _reserve(0.01, home_path=home)
    older = (home / ledger.LEDGER_NAME).read_bytes()
    _reserve(0.02, session="s2", home_path=home)
    (home / ledger.LEDGER_NAME).write_bytes(older)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, session="s3", home_path=home)
    assert caught.value.reason == "ledger_error"


def test_an_edited_last_row_refuses_ledger_error(home):
    """A row edited in place, with the same row count, changes the tail hash: refuse."""
    _reserve(0.01, home_path=home)
    path = home / ledger.LEDGER_NAME
    path.write_text(path.read_text(encoding="utf-8").replace("0.010000", "0.000100"))
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, session="s2", home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_seal_one_row_behind_is_accepted_and_rewritten(home):
    """A crash between the append and the seal write leaves the ledger one row ahead: accept it."""
    _reserve(0.01, home_path=home)
    behind = (home / ledger.SEAL_NAME).read_bytes()
    _reserve(0.02, session="s2", home_path=home)
    (home / ledger.SEAL_NAME).write_bytes(behind)  # the seal of the crash: one row behind
    _reserve(0.01, session="s3", home_path=home)
    assert _total_usd(home) == Decimal("0.040000")
    assert _seal_obj(home)["rows"] == 3


def test_a_failed_append_leaves_the_seal_as_it_was(home, monkeypatch):
    """The seal is written after the append. A failed append leaves no seal change."""
    _reserve(0.01, home_path=home)

    def broken_append(fd, data, current_size):
        raise CallRefused("ledger_error")

    real_append = ledger._append
    monkeypatch.setattr(ledger, "_append", broken_append)
    with pytest.raises(CallRefused):
        _reserve(0.01, session="s2", home_path=home)
    monkeypatch.setattr(ledger, "_append", real_append)
    _reserve(0.01, session="s3", home_path=home)
    assert _total_usd(home) == Decimal("0.020000")


def test_a_settle_with_a_missing_ledger_still_refuses_and_never_creates(home):
    """A settle after the ledger is deleted refuses with ledger_error and creates nothing."""
    res = _reserve(0.05, home_path=home)
    seal_before = (home / ledger.SEAL_NAME).read_bytes()
    (home / ledger.LEDGER_NAME).unlink()
    with pytest.raises(CallRefused) as caught:
        ledger.settle(res, 0.01)
    assert caught.value.reason == "ledger_error"
    assert not (home / ledger.LEDGER_NAME).exists()
    assert (home / ledger.SEAL_NAME).read_bytes() == seal_before


def test_a_symlink_seal_refuses(home, tmp_path):
    """A seal that is a symlink is never followed: refuse with ledger_error."""
    _reserve(0.01, home_path=home)
    real = tmp_path / "real.seal"
    real.write_bytes((home / ledger.SEAL_NAME).read_bytes())
    os.chmod(real, 0o600)
    (home / ledger.SEAL_NAME).unlink()
    os.symlink(real, home / ledger.SEAL_NAME)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, session="s2", home_path=home)
    assert caught.value.reason == "ledger_error"


@pytest.mark.parametrize("mode", ["644", "640", "400"])
def test_a_seal_with_the_wrong_mode_refuses(home, mode):
    """The seal must be mode 0600 exactly."""
    _reserve(0.01, home_path=home)
    os.chmod(home / ledger.SEAL_NAME, int(mode, 8))
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, session="s2", home_path=home)
    assert caught.value.reason == "ledger_error"


@pytest.mark.parametrize(
    "edit",
    [
        lambda text: text.replace('"rows": 1', '"rows": 1, "rows": 1'),  # a duplicate key
        lambda text: text.rstrip()[:-1] + ', "extra": 0}\n',  # an extra key
        lambda text: text.replace('"seal": 1', '"seal": true'),  # a bool is not an int
        lambda text: text.replace('"rows": 1', '"rows": true'),  # a bool is not a count
        lambda text: text.replace('"rows": 1', '"rows": 1.0'),  # a float is not a count
    ],
)
def test_a_seal_with_a_bad_shape_refuses(home, edit):
    """The seal has exactly its four keys, one of each, with the right types."""
    _reserve(0.01, home_path=home)
    seal = home / ledger.SEAL_NAME
    seal.write_text(edit(seal.read_text(encoding="utf-8")), encoding="utf-8")
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, session="s2", home_path=home)
    assert caught.value.reason == "ledger_error"


def test_seal_and_rows_hold_no_text(home):
    """The seal has four keys: a count, a hash, a date and the seal version. No text."""
    res = _reserve(0.03, home_path=home)
    ledger.settle(res, 0.01)
    seal = _seal_obj(home)
    assert set(seal) == ledger.SEAL_KEYS
    assert seal["seal"] == 1 and seal["rows"] == 2
    assert len(seal["tail_sha256"]) == 64 and set(seal["tail_sha256"]) <= set("0123456789abcdef")
    assert len(seal["opened"]) == 10


def _run_with_timeout(call, seconds=5):
    """Run `call` in a daemon thread. Returns (finished, error): a hang fails a test only."""
    box = {}

    def target():
        try:
            call()
        except BaseException as exc:  # the test checks the type below
            box["error"] = exc

    thread = threading.Thread(target=target, daemon=True)
    thread.start()
    thread.join(seconds)
    return not thread.is_alive(), box.get("error")


def _fifo(path):
    """A named pipe at `path`, mode 0600. The mode is parsed from text, never a literal."""
    os.mkfifo(path, int("600", 8))


def test_a_fifo_seal_refuses_without_blocking(home):
    """A FIFO planted as the seal refuses with ledger_error; it must not block the flock."""
    _reserve(0.01, home_path=home)
    (home / ledger.SEAL_NAME).unlink()
    _fifo(home / ledger.SEAL_NAME)
    finished, error = _run_with_timeout(lambda: _reserve(0.01, session="s2", home_path=home))
    assert finished, "a FIFO seal blocked the reserve"
    assert isinstance(error, CallRefused) and error.reason == "ledger_error"


def test_a_fifo_ledger_refuses_without_blocking(home):
    """A FIFO planted as the ledger refuses with ledger_error; it must not block the open."""
    _reserve(0.01, home_path=home)
    (home / ledger.LEDGER_NAME).unlink()
    _fifo(home / ledger.LEDGER_NAME)
    finished, error = _run_with_timeout(lambda: _reserve(0.01, session="s2", home_path=home))
    assert finished, "a FIFO ledger blocked the reserve"
    assert isinstance(error, CallRefused) and error.reason == "ledger_error"


def test_the_eval_caps_are_the_owner_numbers_and_the_console_caps_stay(home):
    """Owner decision 2026-12-26: EVAL_CAPS raises only the day line and the 2026-12 month line.

    The session and turn lines and every other month are the console values. The seal holds with
    either set, so a reserve under one set is checked by a reserve under the other.
    """
    assert ledger.EVAL_CAPS.session == ledger.CONSOLE_CAPS.session == ledger.to_micro(0.10)
    assert ledger.EVAL_CAPS.turn == ledger.CONSOLE_CAPS.turn == ledger.to_micro(0.06)
    assert ledger.EVAL_CAPS.day == ledger.to_micro(2.00)
    assert ledger.CONSOLE_CAPS.day == ledger.to_micro(0.30)
    assert dict(ledger.EVAL_CAPS.month) == {"2026-12": ledger.to_micro(2.00)}
    assert dict(ledger.CONSOLE_CAPS.month) == {"2026-12": ledger.to_micro(1.00)}
    _reserve(0.01, session="e", home_path=home, caps=ledger.EVAL_CAPS)
    _reserve(0.01, session="c", home_path=home)
    assert len(_rows(home)) == 2


def test_the_console_month_table_is_a_copy_and_both_sets_are_read_only(monkeypatch):
    """CONSOLE_CAPS.month is a copy of MONTH_MICRO, so a later change to the dict is not seen.

    Item assignment on the month table of either set raises TypeError.
    """
    before = dict(ledger.CONSOLE_CAPS.month)
    monkeypatch.setitem(ledger.MONTH_MICRO, "2027-01", ledger.to_micro(5.0))
    assert "2027-01" not in ledger.CONSOLE_CAPS.month
    assert dict(ledger.CONSOLE_CAPS.month) == before
    with pytest.raises(TypeError):
        ledger.CONSOLE_CAPS.month["2026-12"] = 0
    with pytest.raises(TypeError):
        ledger.EVAL_CAPS.month["2026-12"] = 0


def _eval_reserve_in_child(home_path, n, barrier, results):
    """One process: wait at the barrier, then reserve with the eval caps in 25 sessions.

    Each session takes five attempts of 0.02 in five turns: the session line (0.10) and the turn
    line (0.06) hold, so only the eval day line (2.00) decides.
    """
    barrier.wait()
    for session_no in range(25):
        for turn in range(5):
            try:
                _reserve(
                    0.02,
                    session=f"p{n}-{session_no}",
                    turn=turn,
                    home_path=Path(home_path),
                    caps=ledger.EVAL_CAPS,
                )
                outcome = "ok"
            except CallRefused as exc:
                outcome = exc.reason
            results.put(outcome)


def test_eight_processes_against_the_eval_caps_never_pass_the_day_line(tmp_path):
    """1000 attempts of 0.02 on one day against the eval day line of 2.00: exactly 100 fit.

    The 900 others refuse with cap_day, and the ledger totals 2.000000. It runs from processes,
    so the flock is what keeps the count right.
    """
    ctx = multiprocessing.get_context("spawn")
    home_path = tmp_path / "ai"
    barrier = ctx.Barrier(8)
    results = ctx.Queue()
    procs = [
        ctx.Process(target=_eval_reserve_in_child, args=(str(home_path), n, barrier, results))
        for n in range(8)
    ]
    for proc in procs:
        proc.start()
    outcomes = [results.get(timeout=120) for _ in range(1000)]
    for proc in procs:
        proc.join(timeout=120)
    assert all(proc.exitcode == 0 for proc in procs)
    assert outcomes.count("ok") == 100, outcomes.count("ok")
    assert outcomes.count("cap_day") == 900, outcomes.count("cap_day")
    assert _total_usd(home_path) == Decimal("2.000000")


def test_a_fifo_eval_ledger_is_held_without_blocking(tmp_path):
    """A FIFO named ai-spend.jsonl is not a regular file: the eval lock reads as held, at once.

    The open is non-blocking, so the check returns; a hang would fail the test by timeout.
    """
    fifo = tmp_path / ledger.EVAL_LEDGER_NAME
    os.mkfifo(fifo, int("600", 8))
    answer = {}
    finished, error = _run_with_timeout(lambda: answer.update(held=ledger.eval_lock_held(tmp_path)))
    assert finished, "a FIFO eval ledger blocked the eval lock check"
    assert error is None
    assert answer["held"] is True


def test_a_ledger_row_with_a_duplicate_key_refuses(home):
    """A row with the same key twice is a ledger_error, not a last-wins row.

    The seal is removed first, so only the row parse can refuse: the duplicate row alone decides.
    """
    _reserve(0.01, home_path=home)
    ledger_path = home / ledger.LEDGER_NAME
    lines = ledger_path.read_text(encoding="utf-8").splitlines()
    doubled = lines[1].replace('{"', '{"cost_usd": "9.000000", "', 1)
    ledger_path.write_text("\n".join([lines[0], doubled]) + "\n", encoding="utf-8")
    (home / ledger.SEAL_NAME).unlink()
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, session="s2", home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_torn_last_line_after_sealed_rows_is_cut_by_the_next_reserve(home):
    """A SIGKILL mid-append leaves bytes with no newline. The seal proves the rows before them."""
    _reserve(0.01, session="a", home_path=home)
    path = home / ledger.LEDGER_NAME
    with open(path, "ab") as handle:
        handle.write(b'{"kind": "reserve", "cost_')
    _reserve(0.02, session="b", home_path=home)
    assert path.read_bytes().endswith(b"\n")
    assert len(_rows(home)) == 2
    assert _total_usd(home) == Decimal("0.030000")


def test_a_torn_last_line_is_cut_by_a_settle_too(home):
    res = _reserve(0.01, session="a", home_path=home)
    with open(home / ledger.LEDGER_NAME, "ab") as handle:
        handle.write(b'{"kind": "sett')
    ledger.settle(res, 0.004)
    assert (home / ledger.LEDGER_NAME).read_bytes().endswith(b"\n")
    assert _total_usd(home) == Decimal("0.004000")


def test_a_torn_last_line_without_a_seal_refuses(home):
    """No seal means no proof of the rows before the torn line, so the file is refused."""
    _reserve(0.01, session="a", home_path=home)
    os.unlink(home / ledger.SEAL_NAME)
    with open(home / ledger.LEDGER_NAME, "ab") as handle:
        handle.write(b'{"kind": "reserve"')
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, session="b", home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_torn_last_line_whose_rows_do_not_match_the_seal_refuses(home):
    """The last complete row is gone, so the rows left are one behind the seal: refuse."""
    _reserve(0.01, session="a", home_path=home)
    _reserve(0.01, session="b", home_path=home)
    path = home / ledger.LEDGER_NAME
    lines = path.read_bytes().split(b"\n")
    path.write_bytes(b"\n".join(lines[:-3]) + b'\n{"kind": "rese')
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, session="c", home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_huge_float_row_refuses_with_a_call_refused_not_overflow(home):
    """BUG-1: a float of 1e308 in a stored row refuses as ledger_error, never OverflowError."""
    _reserve(0.01, session="a", home_path=home)
    path = home / ledger.LEDGER_NAME
    row = json.loads(path.read_text().split("\n")[1])
    row["cost_usd"] = 1e308
    path.write_text(path.read_text().split("\n")[0] + "\n" + json.dumps(row) + "\n")
    os.chmod(path, 0o600)
    with pytest.raises(CallRefused) as caught:
        _reserve(0.01, session="b", home_path=home)
    assert caught.value.reason == "ledger_error"


def test_a_float_at_the_twelve_digit_edge_is_refused_like_the_string_form(home):
    """1e12 dollars has 13 whole digits: the float path refuses it, as _format would on rewrite."""
    with pytest.raises(CallRefused):
        ledger._parse_money(1e12)
