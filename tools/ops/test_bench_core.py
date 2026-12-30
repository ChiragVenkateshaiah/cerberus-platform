"""Tests of tools/ops/bench_core.py: a short run, the report shape, no real home, one file."""

from __future__ import annotations

import json
import os
from pathlib import Path

import bench_core
import pytest


@pytest.fixture(scope="module")
def report(tmp_path_factory: pytest.TempPathFactory) -> dict:
    """One short run, with HOME pointed at an empty sentinel folder that must stay empty."""
    sentinel = tmp_path_factory.mktemp("sentinel_home")
    saved = {k: os.environ.get(k) for k in ("HOME", "CERBERUS_AI_HOME")}
    os.environ["HOME"] = str(sentinel)
    os.environ.pop("CERBERUS_AI_HOME", None)
    try:
        result = bench_core.build_report(scale=0.02, rust=False)
        assert os.environ["HOME"] == str(sentinel)  # restored by the run
        assert "CERBERUS_AI_HOME" not in os.environ
    finally:
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
    result["_sentinel_entries"] = sorted(p.name for p in sentinel.iterdir())
    return result


def test_the_run_does_not_touch_the_real_home(report: dict) -> None:
    assert report["_sentinel_entries"] == []


def _is_stats(block: dict) -> bool:
    return {"n", "ops_per_second", "p50_us", "p95_us"} <= set(block)


def test_the_report_has_the_fields_of_the_record(report: dict) -> None:
    for key in ("python", "cpu_count", "date", "git_commit", "scale"):
        assert key in report
    assert report["date"][:2] == "20"
    assert isinstance(report["cpu_count"], int)
    single = report["ledger_single_process"]
    assert (
        _is_stats(single["pair"]) and _is_stats(single["reserve"]) and _is_stats(single["settle"])
    )
    multi = report["ledger_8_processes"]
    assert _is_stats(multi) and multi["processes"] == 8
    assert _is_stats(report["ledger_parse_and_seal"]["parse_4000_rows"])
    assert _is_stats(report["ledger_parse_and_seal"]["seal_write"])
    names = set(report["mask"])
    assert {"typical_200B", "large_70KB"} <= names
    assert any(name.startswith("hostile") for name in names)
    assert report["mask"]["typical_200B"]["bytes"] == 200
    assert report["mask"]["large_70KB"]["bytes"] == 70_000
    assert report["rust_mask_informational"] == {"skipped": "not requested"}


def test_the_numbers_are_ordered_and_positive(report: dict) -> None:
    pair = report["ledger_single_process"]["pair"]
    assert 0 < pair["p50_us"] <= pair["p95_us"]
    assert pair["ops_per_second"] > 0
    for block in report["mask"].values():
        assert 0 < block["p50_us"] <= block["p95_us"]


def test_the_turn_block_answers_the_hotspot_question(report: dict) -> None:
    turn = report["turn"]
    assert turn["model_calls"] >= 2
    assert turn["mask_calls_per_turn"] > 0
    assert turn["core_us_per_turn"] > turn["mask_us_in_turn_p50"] > 0
    assert 0 < turn["core_share_of_fake_turn_percent"] <= 100
    assert (
        0
        < turn["core_share_of_turn_with_1s_model_call_percent"]
        < turn["core_share_of_fake_turn_percent"]
    )
    assert "known property" in turn["note"]


def test_stats_quantiles() -> None:
    out = bench_core.stats([1000, 2000, 3000, 4000, 100000])
    assert out["n"] == 5
    assert out["p50_us"] == 3.0
    assert out["p95_us"] == 100.0
    assert out["ops_per_second"] == pytest.approx(5 * 1e9 / 110000, rel=1e-3)


def test_the_report_path_is_under_observability_runs() -> None:
    path = bench_core.report_path({"date": "2026-12-30"})
    assert path == bench_core.ROOT / "observability/runs/core-bench-2026-12-30.json"


def test_write_writes_only_the_one_file(
    report: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture
) -> None:
    clean = {k: v for k, v in report.items() if not k.startswith("_")}
    monkeypatch.setattr(bench_core, "build_report", lambda *a, **k: clean)
    runs = tmp_path / "runs"
    assert bench_core.main(["--scale", "0.02"]) == 0
    assert not runs.exists()  # no --write: nothing written
    assert bench_core.main(["--scale", "0.02", "--write", "--runs-dir", str(runs)]) == 0
    files = list(runs.iterdir())
    assert [f.name for f in files] == [f"core-bench-{clean['date']}.json"]
    assert json.loads(files[0].read_text()) == clean
    assert list(tmp_path.iterdir()) == [runs]
    capsys.readouterr()


def test_a_bad_scale_is_refused() -> None:
    assert bench_core.main(["--scale", "0"]) == 2
