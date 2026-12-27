"""Tests for tools/ops/money_ok.py. Every test works on copies in tmp_path, never on the repo."""

import ast
import shutil
from datetime import date

import money_ok
import pytest
from cerberus_core.ledger import EVAL_MONTH_CAPS
from cerberus_investigator import model_catalog
from ops_common import ROOT

ACCOUNT = "9" * 12  # a 12-digit placeholder, built in code so no account number is written

REAL_PY = ROOT / "console" / "cerberus_investigator" / "model_catalog.py"
REAL_ADR = ROOT / "docs" / "adr-status.md"
QUOTE_LINE = "> December 2026: Budget alert $40"


@pytest.fixture
def files(tmp_path):
    py = tmp_path / "model_catalog.py"
    adr = tmp_path / "adr-status.md"
    shutil.copy(REAL_PY, py)
    shutil.copy(REAL_ADR, adr)
    return py, adr


def run(argv, files, capsys):
    py, adr = files
    rc = money_ok.main(argv, catalog_py=py, adr_status=adr)
    captured = capsys.readouterr()
    return rc, captured.out, captured.err


def ok_args(**over):
    values = {
        "--start": "2026-12-26",
        "--end": "2026-12-30",
        "--budget-usd": "1.00",
        "--note": "placeholder note for the eval",
    }
    values.update(over)
    out = []
    for key, value in values.items():
        out += [key, value] if value is not None else [key]
    return out


def printed_edit(out):
    old = next(ln for ln in out.splitlines() if ln.startswith("    old: "))[len("    old: ") :]
    new = next(ln for ln in out.splitlines() if ln.startswith("    new: "))[len("    new: ") :]
    return old, new


def test_a_valid_december_ok_prints_the_three_edits(files, capsys):
    rc, out, _ = run([*ok_args(), "--check"], files, capsys)
    assert rc == 0
    assert (
        "- Money OK, 2026-12-26 to 2026-12-30, budget $1.00: placeholder note for the eval." in out
    )
    assert 'CERBERUS_MONEY_OK="$(date -u +%F)"' in out
    assert "must start by 2026-12-30" in out
    assert "no file changed" in out


def test_the_printed_code_edit_fits_the_real_file_layout(files, capsys):
    rc, out, _ = run([*ok_args(), "--check"], files, capsys)
    assert rc == 0
    old, new = printed_edit(out)
    real = REAL_PY.read_text(encoding="utf-8")
    assert real.count(old + "\n") == 1  # the old line is in the committed file, once
    edited = real.replace(old + "\n", new + "\n", 1)
    windows = ast.literal_eval(new[len("MONEY_OK_WINDOWS: tuple = ") :])
    assert windows == (("2026-12-26", "2026-12-30"),)
    assert edited.count("MONEY_OK_WINDOWS: tuple = ") == 1
    assert model_catalog.money_ok_today(windows, "2026-12-27") is True
    assert model_catalog.money_ok_today(windows, "2026-12-31") is False


def test_a_second_window_keeps_the_first_one(tmp_path, files, capsys):
    py, _ = files
    text = py.read_text(encoding="utf-8").replace(
        "MONEY_OK_WINDOWS: tuple = ()", 'MONEY_OK_WINDOWS: tuple = (("2026-12-01", "2026-12-02"),)'
    )
    py.write_text(text, encoding="utf-8")
    rc, out, _ = run([*ok_args(), "--check"], files, capsys)
    assert rc == 0
    old, new = printed_edit(out)
    assert old == 'MONEY_OK_WINDOWS: tuple = (("2026-12-01", "2026-12-02"),)'
    assert new == (
        'MONEY_OK_WINDOWS: tuple = (("2026-12-01", "2026-12-02"), ("2026-12-26", "2026-12-30"))'
    )
    assert len(ast.literal_eval(new[len("MONEY_OK_WINDOWS: tuple = ") :])) == 2


def test_the_window_end_after_december_needs_the_flag_and_a_reason(files, capsys):
    assert run([*ok_args(**{"--end": "2027-01-02"})], files, capsys)[0] == 2
    rc, _, err = run([*ok_args(**{"--end": "2027-01-02"}), "--beyond-december"], files, capsys)
    assert rc == 2 and "--reason" in err
    rc, out, err = run(
        [*ok_args(**{"--end": "2027-01-02"}), "--beyond-december", "--reason", "owner asks"],
        files,
        capsys,
    )
    assert rc == 0, err
    assert "Reason: owner asks." in out


def test_a_window_on_the_last_december_day_is_valid(files, capsys):
    assert run([*ok_args(**{"--end": "2026-12-31"}), "--check"], files, capsys)[0] == 0


@pytest.mark.parametrize(
    "over",
    [
        {"--start": "2026-12-31", "--end": "2026-12-30"},
        {"--start": "2026-02-30"},
        {"--start": "26-12-26"},
        {"--end": "2026-13-01"},
        {"--budget-usd": "2.01"},
        {"--budget-usd": "0"},
        {"--budget-usd": "-1"},
        {"--budget-usd": "nan"},
        {"--budget-usd": "inf"},
        {"--budget-usd": "1.001"},
        {"--budget-usd": "abc"},
        {"--note": ""},
        {"--note": "   "},
        {"--note": f"an ARN arn:aws:iam::{ACCOUNT}:role/x"},
        {"--note": f"account {ACCOUNT}"},
    ],
)
def test_every_invalid_ok_is_refused_and_no_file_changes(files, capsys, over):
    py, adr = files
    before = (py.read_bytes(), adr.read_bytes())
    rc, _, err = run([*ok_args(**over), "--write-adr-status"], files, capsys)
    assert rc == 2
    assert err.startswith("money_ok: refused:")
    assert (py.read_bytes(), adr.read_bytes()) == before


def test_a_budget_is_capped_at_the_december_table_total(files, capsys):
    assert run([*ok_args(**{"--budget-usd": "2.00"}), "--check"], files, capsys)[0] == 0


def test_a_window_with_no_december_day_has_no_room(files, capsys):
    rc, _, err = run(
        [
            *ok_args(**{"--start": "2027-01-02", "--end": "2027-01-03", "--budget-usd": "0.50"}),
            "--beyond-december",
            "--reason",
            "owner asks",
        ],
        files,
        capsys,
    )
    assert rc == 2 and "cap table total" in err


def test_a_note_with_a_newline_is_refused(files, capsys):
    assert run([*ok_args(**{"--note": "one\ntwo"})], files, capsys)[0] == 2


def test_a_window_already_recorded_is_refused(files, capsys):
    py, _ = files
    py.write_text(
        py.read_text(encoding="utf-8").replace(
            "MONEY_OK_WINDOWS: tuple = ()",
            'MONEY_OK_WINDOWS: tuple = (("2026-12-26", "2026-12-30"),)',
        ),
        encoding="utf-8",
    )
    rc, _, err = run([*ok_args(), "--check"], files, capsys)
    assert rc == 2 and "already" in err


def test_a_catalog_without_exactly_one_window_line_is_refused(files, capsys):
    py, _ = files
    extra = py.read_text(encoding="utf-8") + "\nMONEY_OK_WINDOWS: tuple = ()\n"
    py.write_text(extra, encoding="utf-8")
    rc, _, err = run([*ok_args(), "--check"], files, capsys)
    assert rc == 2 and "exactly one MONEY_OK_WINDOWS" in err


def test_the_adr_line_goes_after_the_quote_in_the_december_section(files, capsys):
    _, adr = files
    before = adr.read_text(encoding="utf-8").split("\n")
    rc, out, _ = run([*ok_args(), "--write-adr-status"], files, capsys)
    assert rc == 0
    after = adr.read_text(encoding="utf-8").split("\n")
    added = [i for i, ln in enumerate(after) if ln.startswith("- Money OK, 2026-12-26")]
    assert len(added) == 1
    quote_end = max(i for i, ln in enumerate(after) if ln.startswith(">") and i < added[0])
    assert added[0] - quote_end == 2  # one blank line between the quote and the money line
    assert after[added[0] + 1] == ""
    assert after[added[0] + 2].startswith("This PR does not change")
    assert len(after) == len(before) + 2  # the line and one blank line, nothing else changed
    assert "wrote docs/adr-status.md" in out


def test_a_second_ok_goes_after_the_first_money_line(files, capsys):
    rc, _, _ = run([*ok_args(), "--write-adr-status"], files, capsys)
    assert rc == 0
    rc, _, err = run(
        [
            *ok_args(**{"--start": "2026-12-28", "--end": "2026-12-31", "--note": "second"}),
            "--write-adr-status",
        ],
        files,
        capsys,
    )
    assert rc == 0, err
    lines = files[1].read_text(encoding="utf-8").split("\n")
    first = next(i for i, ln in enumerate(lines) if "2026-12-26 to" in ln)
    second = next(i for i, ln in enumerate(lines) if "2026-12-28 to" in ln)
    assert second - first == 2


def test_the_same_line_twice_is_refused(files, capsys):
    assert run([*ok_args(), "--write-adr-status"], files, capsys)[0] == 0
    rc, _, err = run([*ok_args(), "--write-adr-status"], files, capsys)
    assert rc == 2 and "already" in err


def test_a_missing_december_heading_is_refused(files, capsys):
    _, adr = files
    adr.write_text("# no section here\n", encoding="utf-8")
    rc, _, err = run([*ok_args(), "--write-adr-status"], files, capsys)
    assert rc == 2 and "December exception" in err
    assert adr.read_text(encoding="utf-8") == "# no section here\n"


def test_the_real_status_file_has_the_quote_the_tool_expects():
    text = REAL_ADR.read_text(encoding="utf-8")
    assert text.count("### December exception") == 1
    assert QUOTE_LINE in text


def test_the_month_table_total_is_the_eval_december_cap():
    first, last = date(2026, 12, 1), date(2026, 12, 31)
    assert EVAL_MONTH_CAPS["2026-12"] == 2.0  # ADR 0048
    assert float(money_ok.table_total(first, last)) == 2.0
    assert money_ok.table_total(date(2027, 1, 1), date(2027, 1, 2)) == 0
