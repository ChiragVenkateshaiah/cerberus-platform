"""The owner's ledger reset (cerberus_core.ledger_reset): refusals, carry, schema 2, the cap."""

import json
import os
import threading
from datetime import UTC, datetime
from decimal import Decimal

import pytest

from cerberus_core import ledger, ledger_reset
from cerberus_core.errors import CallRefused

NOW = datetime(2026, 12, 10, 12, 0, tzinfo=UTC).timestamp()
TODAY = "2026-12-26"


@pytest.fixture
def home(tmp_path, monkeypatch):
    """A fresh ai home set by CERBERUS_AI_HOME; the real ~/.cerberus is never used."""
    path = tmp_path / "ai"
    monkeypatch.setenv("CERBERUS_AI_HOME", str(path))
    monkeypatch.delenv("CERBERUS_AI_OFF", raising=False)
    return path


def _reserve(usd, session="s1", now=NOW, home_path=None):
    return ledger.reserve(
        session, 1, usd, now, "model-a", "us-east-1", "canada_not_confirmed", ai_home=home_path
    )


def _rows(home_path):
    lines = (home_path / ledger.LEDGER_NAME).read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in lines[1:]]


def _lose_ledger(home_path, tmp_path):
    """Copy the ledger to an old file, then delete the ledger. The seal stays. Returns the copy."""
    old = tmp_path / "old-spend.jsonl"
    old.write_bytes((home_path / ledger.LEDGER_NAME).read_bytes())
    (home_path / ledger.LEDGER_NAME).unlink()
    return old


def _old_file(tmp_path, text, mode="600"):
    path = tmp_path / "old.jsonl"
    path.write_text(text, encoding="utf-8")
    os.chmod(path, int(mode, 8))
    return path


def _row(date, cost):
    return json.dumps(
        {
            "kind": "reserve",
            "cost_usd": cost,
            "date": date,
            "session": "s",
            "turn": 1,
            "model": "m",
            "source_region": "us-east-1",
            "region_reason": "x",
        },
        sort_keys=True,
    )


def test_reset_refuses_when_the_ledger_exists(home, tmp_path, capsys):
    """A reset never runs over a ledger: with the ledger present it refuses and changes nothing."""
    _reserve(0.02, home_path=home)
    before = (home / ledger.LEDGER_NAME).read_bytes()
    old = tmp_path / "copy.jsonl"
    old.write_bytes(before)
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "test"], today=TODAY
    )
    assert code == 1
    assert (home / ledger.LEDGER_NAME).read_bytes() == before
    assert "nothing to reset" in capsys.readouterr().err


def test_reset_refuses_when_there_is_no_seal(home, tmp_path):
    """No seal means a first start: no reset is needed, so the reset refuses."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    (home / ledger.SEAL_NAME).unlink()
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "test"], today=TODAY
    )
    assert code == 1
    assert not (home / ledger.LEDGER_NAME).exists()


def test_reset_carries_the_month_total_from_the_old_file(home, tmp_path):
    """The carry is the month total of the old file: a reserve and a settle, both counted."""
    res = _reserve(0.05, home_path=home)
    ledger.settle(res, 0.03)
    old = _lose_ledger(home, tmp_path)
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "rename_test"], today=TODAY
    )
    assert code == 0
    rows = _rows(home)
    assert len(rows) == 1
    assert rows[0] == {
        "kind": "reserve",
        "cost_usd": "0.030000",
        "date": "2026-12-01",
        "session": "reset-carry",
        "turn": 0,
        "model": "reset",
        "source_region": "none",
        "region_reason": "reset:rename_test",
    }
    assert _reserve(0.01, session="s9", home_path=home) is not None
    assert (home / ledger.SEAL_NAME).exists()


def test_reset_reads_a_schema_2_file(home, tmp_path):
    """A schema 2 file is read tolerantly: only cost_usd and date count, and the old key is fine."""
    header = json.dumps({"ledger_header": "cerberus-ai-spend", "schema": 2}, sort_keys=True)
    old_row = json.dumps(
        {
            "kind": "reserve",
            "cost_usd": "0.250000",
            "date": "2026-12-03",
            "session": "s",
            "turn": 1,
            "model": "m",
            "region": "us-east-1",
            "region_reason": "x",
        },
        sort_keys=True,
    )
    old = _old_file(tmp_path, header + "\n" + old_row + "\n")
    _reserve(0.01, home_path=home)  # creates the seal; the ledger is then removed
    (home / ledger.LEDGER_NAME).unlink()
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "schema2"], today=TODAY
    )
    assert code == 0
    assert _rows(home)[0]["cost_usd"] == "0.250000"


def test_a_december_reset_carries_only_the_december_sum(home, tmp_path):
    """Rows of November do not carry into the December month: only the rows of the month count."""
    header = json.dumps(ledger.HEADER, sort_keys=True)
    old = _old_file(
        tmp_path,
        header
        + "\n"
        + _row("2026-11-20", "0.500000")
        + "\n"
        + _row("2026-12-02", "0.200000")
        + "\n",
    )
    _reserve(0.01, home_path=home)
    (home / ledger.LEDGER_NAME).unlink()
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "boundary"], today=TODAY
    )
    assert code == 0
    assert _rows(home)[0]["cost_usd"] == "0.200000"


def test_reset_needs_carry_usd_when_the_old_file_is_unreadable(home, tmp_path, capsys):
    """An unreadable old file refuses without --carry-usd, and the explicit carry then counts."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    old.write_text("not a ledger\n", encoding="utf-8")
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "bad"], today=TODAY
    )
    assert code == 1
    assert not (home / ledger.LEDGER_NAME).exists()
    assert "give --carry-usd" in capsys.readouterr().err
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "bad", "--carry-usd", "0.25"],
        today=TODAY,
    )
    assert code == 0
    assert _rows(home)[0]["cost_usd"] == "0.250000"


def test_reset_with_neither_from_nor_carry_refuses(home, tmp_path):
    """Neither a readable old file nor --carry-usd: the reset refuses."""
    _reserve(0.02, home_path=home)
    _lose_ledger(home, tmp_path)
    code = ledger_reset.run(["--month", "2026-12", "--reason", "none"], today=TODAY)
    assert code == 1
    assert not (home / ledger.LEDGER_NAME).exists()


@pytest.mark.parametrize("carry", ["nan", "inf", "-1", "1e3", "abc", ""])
def test_reset_refuses_a_bad_carry(home, tmp_path, carry):
    """The carry is a plain non-negative number: NaN, infinity, a sign or text refuse."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "x", "--carry-usd", carry],
        today=TODAY,
    )
    assert code == 1
    assert not (home / ledger.LEDGER_NAME).exists()


def test_reset_refuses_a_bad_reason(home, tmp_path):
    """The reason is a short code: upper case, spaces and a long text refuse."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    for reason in ("Bad Reason", "x" * 65, ""):
        code = ledger_reset.run(
            ["--from", str(old), "--month", "2026-12", "--reason", reason], today=TODAY
        )
        assert code == 1


def test_after_reset_the_month_cap_counts_the_carry(home, tmp_path):
    """The carry counts toward the month cap: a call that passes $1.00 refuses cap_month."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "cap", "--carry-usd", "0.95"],
        today=TODAY,
    )
    assert code == 0
    assert _reserve(0.04, session="s2", home_path=home) is not None
    with pytest.raises(CallRefused) as caught:
        _reserve(0.02, session="s3", home_path=home)
    assert caught.value.reason == "cap_month"


def test_the_carry_is_never_counted_as_zero(home, tmp_path):
    """A reset with a carry books the carry: the month sum is the carry, not zero."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "zero", "--carry-usd", "0.4"],
        today=TODAY,
    )
    total = sum(Decimal(row["cost_usd"]) for row in _rows(home))
    assert total == Decimal("0.400000")


def test_a_reset_with_both_sources_keeps_the_larger(home, tmp_path):
    """With a readable old file and a --carry-usd, the larger amount counts (never lower)."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "both", "--carry-usd", "0.5"],
        today=TODAY,
    )
    assert _rows(home)[0]["cost_usd"] == "0.500000"


def _run_with_timeout(call, seconds=5):
    """Run `call` in a daemon thread. Returns (finished, result): a hang fails a test only."""
    box = {}

    def target():
        box["result"] = call()

    thread = threading.Thread(target=target, daemon=True)
    thread.start()
    thread.join(seconds)
    return not thread.is_alive(), box.get("result")


def test_a_fifo_old_file_is_unreadable_without_blocking(home, tmp_path, capsys):
    """A FIFO as the old file is not read: --carry-usd is then required, and no open blocks."""
    _reserve(0.02, home_path=home)
    (home / ledger.LEDGER_NAME).unlink()
    fifo = tmp_path / "old.fifo"
    os.mkfifo(fifo, int("600", 8))
    finished, code = _run_with_timeout(
        lambda: ledger_reset.run(
            ["--from", str(fifo), "--month", "2026-12", "--reason", "fifo"], today=TODAY
        )
    )
    assert finished, "a FIFO old file blocked the reset"
    assert code == 1
    assert "give --carry-usd" in capsys.readouterr().err
    finished, code = _run_with_timeout(
        lambda: ledger_reset.run(
            [
                "--from",
                str(fifo),
                "--month",
                "2026-12",
                "--reason",
                "fifo",
                "--carry-usd",
                "0.25",
            ],
            today=TODAY,
        )
    )
    assert finished and code == 0
    assert _rows(home)[0]["cost_usd"] == "0.250000"


def test_a_carry_rounds_up_at_full_precision(home, tmp_path):
    """A 33-digit carry is one micro-dollar above 5 USD: it rounds up to 5000001, not 5000000."""
    _reserve(0.01, home_path=home)
    old = _lose_ledger(home, tmp_path)
    carry = "5." + "0" * 32 + "1"
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "round", "--carry-usd", carry],
        today=TODAY,
    )
    assert code == 0
    assert _rows(home)[0]["cost_usd"] == "5.000001"


def test_an_old_row_rounds_up_at_full_precision(home, tmp_path):
    """A 33-digit old row cost rounds up at the full precision: the carry is 5000001 micro."""
    header = json.dumps(ledger.HEADER, sort_keys=True)
    row = _row("2026-12-02", "5." + "0" * 32 + "1")
    old = _old_file(tmp_path, header + "\n" + row + "\n")
    _reserve(0.01, home_path=home)
    (home / ledger.LEDGER_NAME).unlink()
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "round"], today=TODAY
    )
    assert code == 0
    assert _rows(home)[0]["cost_usd"] == "5.000001"


def test_a_duplicate_key_in_an_old_row_is_unreadable(home, tmp_path, capsys):
    """A duplicate cost_usd key is not last-wins: the old file is unreadable, so carry is needed."""
    header = json.dumps(ledger.HEADER, sort_keys=True)
    row = _row("2026-12-02", "0.000000").replace(
        '"cost_usd": "0.000000"', '"cost_usd": "1.000000", "cost_usd": "0.000000"'
    )
    old = _old_file(tmp_path, header + "\n" + row + "\n")
    _reserve(0.01, home_path=home)
    (home / ledger.LEDGER_NAME).unlink()
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "dup"], today=TODAY
    )
    assert code == 1
    assert "give --carry-usd" in capsys.readouterr().err
    assert not (home / ledger.LEDGER_NAME).exists()
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "dup", "--carry-usd", "0.5"],
        today=TODAY,
    )
    assert code == 0
    assert _rows(home)[0]["cost_usd"] == "0.500000"


def test_a_reset_of_another_month_refuses_without_the_flag(home, tmp_path, capsys):
    """A --month that is not the current month refuses unless --allow-other-month is given."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-11", "--reason", "past", "--carry-usd", "0.3"],
        today=TODAY,
    )
    assert code == 1
    assert "--allow-other-month" in capsys.readouterr().err
    assert not (home / ledger.LEDGER_NAME).exists()


def test_a_reset_of_another_month_runs_with_the_flag(home, tmp_path):
    """With --allow-other-month the past month is carried, dated on its first day."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    code = ledger_reset.run(
        [
            "--from",
            str(old),
            "--month",
            "2026-11",
            "--reason",
            "past",
            "--carry-usd",
            "0.3",
            "--allow-other-month",
        ],
        today=TODAY,
    )
    assert code == 0
    assert _rows(home)[0]["date"] == "2026-11-01"
    assert _rows(home)[0]["cost_usd"] == "0.300000"


def test_a_ledger_created_after_the_check_is_not_overwritten(home, tmp_path, monkeypatch):
    """A ledger created after the exists check is kept: the reset exits 1, the file unchanged."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    planted = (json.dumps(ledger.HEADER, sort_keys=True) + "\n").encode("utf-8")
    real_write = ledger_reset._write_new_ledger

    def racing_write(home_path, row, today):
        (home_path / ledger.LEDGER_NAME).write_bytes(planted)  # another writer wins the race
        real_write(home_path, row, today)

    monkeypatch.setattr(ledger_reset, "_write_new_ledger", racing_write)
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "race", "--carry-usd", "0.1"],
        today=TODAY,
    )
    assert code == 1
    assert (home / ledger.LEDGER_NAME).read_bytes() == planted


def test_a_race_loss_keeps_the_seal_that_matches_the_kept_ledger(home, tmp_path, monkeypatch):
    """A ledger that appears in the race keeps its seal: the reset refuses, the seal is unchanged.

    The seal is staged before the link and replaces the old seal only after the link succeeds.
    """
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    seal_before = (home / ledger.SEAL_NAME).read_bytes()
    planted = (json.dumps(ledger.HEADER, sort_keys=True) + "\n").encode("utf-8")
    real_write = ledger_reset._write_new_ledger

    def racing_write(home_path, row, today):
        (home_path / ledger.LEDGER_NAME).write_bytes(planted)  # another writer wins the race
        real_write(home_path, row, today)

    monkeypatch.setattr(ledger_reset, "_write_new_ledger", racing_write)
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "race", "--carry-usd", "0.1"],
        today=TODAY,
    )
    assert code == 1
    assert (home / ledger.SEAL_NAME).read_bytes() == seal_before


def test_after_a_reset_the_eval_caps_reserve_on_the_new_seal(home, tmp_path):
    """A reset ledger and seal work with the eval cap set: the reserve passes the seal check."""
    _reserve(0.02, home_path=home)
    old = _lose_ledger(home, tmp_path)
    code = ledger_reset.run(
        ["--from", str(old), "--month", "2026-12", "--reason", "eval", "--carry-usd", "0.1"],
        today=TODAY,
    )
    assert code == 0
    res = ledger.reserve(
        "e",
        1,
        0.01,
        NOW,
        "model-a",
        "us-east-1",
        "canada_not_confirmed",
        ai_home=home,
        caps=ledger.EVAL_CAPS,
    )
    ledger.settle(res, 0.01)
    assert len(_rows(home)) == 3  # the carry, the reserve and the settle
