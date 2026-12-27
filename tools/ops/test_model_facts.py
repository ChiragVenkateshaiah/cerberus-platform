"""Tests for tools/ops/model_facts.py. Every test works on a copy of the catalog in tmp_path."""

import argparse
import json
import shutil
from datetime import date, timedelta

import model_facts
import pytest
from cerberus_investigator import model_catalog
from ops_common import ROOT, Refused

ACCOUNT = "9" * 12  # a 12-digit placeholder, built in code so no account number is written

TODAY = "2026-12-26"
REAL = ROOT / "console" / "cerberus_investigator" / "model_catalog.json"


def base_args(**over):
    values = {
        "--model": "claude-haiku-4-5",
        "--profile-id": "us.example-profile-v1",
        "--regions": "us-east-1,us-east-2",
        "--price-in": "1.25",
        "--price-out": "5.5",
        "--premium": "0.1",
        "--price-page-date": "2026-12-25",
    }
    for key, value in over.items():
        values["--" + key.replace("_", "-")] = value
    out = []
    for key, value in values.items():
        if value is not None:
            out += [key, value]
    return out


@pytest.fixture
def catalog(tmp_path):
    copy = tmp_path / "model_catalog.json"
    shutil.copy(REAL, copy)
    return copy


def run(argv, catalog, capsys, today=TODAY):
    rc = model_facts.main(argv, catalog=catalog, today=today)
    captured = capsys.readouterr()
    return rc, captured.out, captured.err


def row_of(path, key="claude-haiku-4-5"):
    data = json.loads(path.read_text(encoding="utf-8"))
    return next(r for r in data["models"] if r["id"] == key)


def test_a_valid_check_prints_the_diff_and_changes_nothing(catalog, capsys):
    before = catalog.read_bytes()
    rc, out, _ = run([*base_args(), "--check"], catalog, capsys)
    assert rc == 0
    assert catalog.read_bytes() == before
    assert '+      "profile_id": "us.example-profile-v1",' in out
    assert "ok: model key" in out and "ok: routed Regions" in out
    assert "routed Regions for the role step: us-east-1,us-east-2" in out


def test_a_valid_write_edits_only_the_row_and_round_trips(catalog, capsys):
    rc, out, _ = run([*base_args(), "--write"], catalog, capsys)
    assert rc == 0, out
    row = row_of(catalog)
    assert row["profile_id"] == "us.example-profile-v1"
    assert row["price_in"] == 1.25 and row["price_out"] == 5.5 and row["premium"] == 0.1
    assert row["price_page_date"] == "2026-12-25"
    assert row["offered"] is False
    assert model_catalog.read_committed(catalog)["claude-haiku-4-5"]["profile_id"]
    assert "us-east-2" not in catalog.read_text(encoding="utf-8")  # Regions are not stored
    ergo = row_of(catalog, "amazon-ergo-1")
    assert ergo == row_of(REAL, "amazon-ergo-1")


def test_the_committed_file_is_in_the_canonical_layout():
    text = REAL.read_text(encoding="utf-8")
    assert model_facts.canonical(model_facts.parse(text)) == text


def test_the_write_prints_the_next_steps(catalog, capsys):
    rc, out, _ = run([*base_args(), "--write"], catalog, capsys)
    assert rc == 0
    assert "make eval-inv" in out and "tools/ops" in out and "make verify" in out


def test_a_set_value_is_not_overwritten_without_replace(catalog, capsys):
    assert run([*base_args(), "--write"], catalog, capsys)[0] == 0
    rc, _, err = run([*base_args(price_in="2.0"), "--write"], catalog, capsys)
    assert rc == 2 and "already set" in err
    assert row_of(catalog)["price_in"] == 1.25
    rc, _, _ = run([*base_args(price_in="2.0"), "--write", "--replace"], catalog, capsys)
    assert rc == 0 and row_of(catalog)["price_in"] == 2.0


def test_canada_source_changes_only_with_replace(catalog, capsys):
    assert row_of(catalog)["canada_source"] is True  # the committed plan value
    rc, _, err = run([*base_args(), "--canada-source", "false", "--write"], catalog, capsys)
    assert rc == 2 and "canada_source differs" in err
    assert row_of(catalog)["canada_source"] is True
    rc, _, err = run(
        [*base_args(), "--canada-source", "false", "--write", "--replace"], catalog, capsys
    )
    assert rc == 0, err
    assert row_of(catalog)["canada_source"] is False


@pytest.mark.parametrize(
    "over",
    [
        {"profile_id": f"arn:aws:bedrock:us-east-1:{ACCOUNT}:inference-profile/us.x"},
        {"profile_id": "global.anthropic.example-haiku-v1:0"},
        {"profile_id": "eu.anthropic.example-haiku-v1:0"},
        {"profile_id": f"us.anthropic.example-haiku-{ACCOUNT}"},
        {"profile_id": "us.anthropic.example-1234.5678.9012"},
        {"profile_id": "us.anthropic x"},
        {"profile_id": ""},
        {"price_in": "0"},
        {"price_in": "-1"},
        {"price_in": "nan"},
        {"price_in": "inf"},
        {"price_out": "1e3"},
        {"price_out": "1" * 400},
        {"price_out": "1000.5"},
        {"price_out": "1.0000001"},
        {"price_out": "abc"},
        {"premium": "2"},
        {"premium": "-0.1"},
        {"premium": "nan"},
        {"price_page_date": "2026-02-30"},
        {"price_page_date": "2026-12-27"},
        {"price_page_date": "2026-09-25"},
        {"price_page_date": "26-12-25"},
        {"price_page_date": "2026/12/25"},
        {"regions": "us-west-1,us-east-1"},
        {"regions": "us-east-2"},
        {"regions": "us-east-1,us-east-1"},
        {"regions": "us-east-1, us-east-2"},
        {"regions": "us-east-1,"},
        {"regions": "*"},
        {"model": "amazon-ergo-1"},
        {"model": "claude-haiku-4-5-x"},
    ],
)
@pytest.mark.parametrize("mode", ["--check", "--write"])
def test_every_invalid_value_is_refused_and_the_file_is_untouched(catalog, capsys, over, mode):
    # --check runs without the catalog loader's second check, so each rule stands alone.
    before = catalog.read_bytes()
    rc, _, err = run([*base_args(**over), mode], catalog, capsys)
    assert rc == 2
    assert err.startswith("model_facts: refused:")
    assert catalog.read_bytes() == before


def test_a_price_at_the_limit_and_a_premium_of_one_are_valid(catalog, capsys):
    rc, _, err = run(
        [*base_args(price_out="1000", premium="1", price_in="0.000001"), "--write"],
        catalog,
        capsys,
    )
    assert rc == 0, err


def test_the_age_limit_is_ninety_days_inclusive(catalog, capsys):
    edge = (date.fromisoformat(TODAY) - timedelta(days=90)).isoformat()
    too_old = (date.fromisoformat(TODAY) - timedelta(days=91)).isoformat()
    assert run([*base_args(price_page_date=edge), "--check"], catalog, capsys)[0] == 0
    assert run([*base_args(price_page_date=too_old), "--check"], catalog, capsys)[0] == 2


def test_a_missing_row_or_a_damaged_file_is_refused(tmp_path, capsys):
    broken = tmp_path / "model_catalog.json"
    broken.write_text("{not json", encoding="utf-8")
    assert run([*base_args(), "--write"], broken, capsys)[0] == 2
    no_row = tmp_path / "no_row.json"
    no_row.write_text(json.dumps({"models": []}, indent=2) + "\n", encoding="utf-8")
    rc, _, err = run([*base_args(), "--write"], no_row, capsys)
    assert rc == 2 and "exactly one row" in err


def test_a_catalog_that_is_not_in_the_canonical_layout_is_refused(tmp_path, capsys):
    data = json.loads(REAL.read_text(encoding="utf-8"))
    other = tmp_path / "model_catalog.json"
    other.write_text(json.dumps(data, indent=4) + "\n", encoding="utf-8")
    rc, _, err = run([*base_args(), "--write"], other, capsys)
    assert rc == 2 and "committed layout" in err


def test_a_duplicate_key_is_refused():
    with pytest.raises(model_facts.Refused):
        model_facts.parse('{"models": [], "models": []}')


def test_the_tool_never_writes_a_second_file(tmp_path, capsys):
    copy = tmp_path / "model_catalog.json"
    shutil.copy(REAL, copy)
    run([*base_args(), "--write"], copy, capsys)
    assert sorted(p.name for p in tmp_path.iterdir()) == ["model_catalog.json"]


def test_a_failed_write_leaves_no_temp_file(tmp_path, capsys, monkeypatch):
    copy = tmp_path / "model_catalog.json"
    shutil.copy(REAL, copy)
    original = model_catalog.read_committed

    def refuse_the_temp_file(path):
        if str(path).endswith(".tmp"):
            raise model_catalog.ConfigRefused("model_catalog.json: test refusal")
        return original(path)

    monkeypatch.setattr(model_facts.model_catalog, "read_committed", refuse_the_temp_file)
    before = copy.read_bytes()
    rc, _, err = run([*base_args(), "--write"], copy, capsys)
    assert rc == 2 and "nothing changed" in err
    assert copy.read_bytes() == before
    assert sorted(p.name for p in tmp_path.iterdir()) == ["model_catalog.json"]


def test_only_the_haiku_key_is_accepted():
    args = argparse.Namespace(
        model="amazon-ergo-1",
        profile_id="us.x",
        regions="us-east-1",
        price_in="1",
        price_out="1",
        premium="0",
        price_page_date="2026-12-25",
    )
    with pytest.raises(Refused, match="only claude-haiku-4-5"):
        model_facts.validate(args, TODAY)
