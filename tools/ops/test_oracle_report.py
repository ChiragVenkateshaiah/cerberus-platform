"""Tests of the pure parts of tools/ops/oracle_report.py (no cargo needed).

The run with a short budget is in agents/tests/test_diff_core_rs.py
(test_the_oracle_report_runs_with_a_short_budget), because it needs cargo.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import oracle_report
import pytest

SCRIPT = Path(oracle_report.__file__)


def test_parse_seeds() -> None:
    assert oracle_report.parse_seeds("1, 2,3") == [1, 2, 3]
    with pytest.raises(ValueError):
        oracle_report.parse_seeds(" , ")
    with pytest.raises(ValueError):
        oracle_report.parse_seeds("a")


def test_the_phase_weights_add_up_to_the_whole_budget() -> None:
    assert set(oracle_report.PHASE_WEIGHTS) == set(oracle_report.PHASES)
    seeds = [1, 2, 3]
    total = sum(
        oracle_report.slice_seconds(120.0, seeds, phase) * len(seeds)
        for phase in oracle_report.PHASES
    )
    assert total == pytest.approx(120.0)


def test_the_stage_two_phases_are_counted_like_the_others() -> None:
    assert oracle_report.STAGE2_PHASES == ("seal", "caps", "heal", "sha256")
    assert set(oracle_report.STAGE2_PHASES) <= set(oracle_report.PHASES)
    assert all(oracle_report.PHASE_WEIGHTS[phase] > 0 for phase in oracle_report.PHASES)


def test_the_report_path_is_under_observability_runs() -> None:
    path = oracle_report.report_path({"date": "2026-12-27"})
    assert path == oracle_report.ROOT / "observability/runs/rust-oracle-2026-12-27.json"


def test_bad_arguments_exit_two_and_write_nothing() -> None:
    for args in (["--seeds", "x"], ["--budget", "0"], ["--budget", "-5"]):
        done = subprocess.run(
            [sys.executable, str(SCRIPT), *args], capture_output=True, text=True, check=False
        )
        assert done.returncode == 2, (args, done.stdout, done.stderr)
        assert done.stdout == ""


def _fake_report(**over: object) -> dict[str, object]:
    report: dict[str, object] = {
        "date": "2026-12-27",
        "differences": 0,
        "python_raises": {},
        "peak_rss_kb": 1000,
    }
    report.update(over)
    return report


def _run_main(monkeypatch: pytest.MonkeyPatch, report: dict[str, object], args: list[str]) -> int:
    monkeypatch.setattr(oracle_report, "build_report", lambda *a, **k: report)
    return oracle_report.main(args)


def test_a_difference_gives_exit_code_one(monkeypatch: pytest.MonkeyPatch) -> None:
    assert _run_main(monkeypatch, _fake_report(differences=1), []) == 1


def test_a_python_raise_gives_exit_code_one(monkeypatch: pytest.MonkeyPatch) -> None:
    assert _run_main(monkeypatch, _fake_report(python_raises={"parse:ValueError": 1}), []) == 1


def test_a_clean_report_gives_exit_code_zero(monkeypatch: pytest.MonkeyPatch) -> None:
    assert _run_main(monkeypatch, _fake_report(), []) == 0


def test_a_peak_memory_over_the_bound_gives_exit_code_one(monkeypatch: pytest.MonkeyPatch) -> None:
    over = _fake_report(peak_rss_kb=oracle_report.HOSTILE_RSS_KB)
    assert _run_main(monkeypatch, over, []) == 1
    under = _fake_report(peak_rss_kb=oracle_report.HOSTILE_RSS_KB - 1)
    assert _run_main(monkeypatch, under, []) == 0


def test_a_run_without_write_creates_no_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(oracle_report, "ROOT", tmp_path)
    assert _run_main(monkeypatch, _fake_report(), []) == 0
    assert not (tmp_path / "observability").exists()


def test_a_run_with_write_creates_the_record(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(oracle_report, "ROOT", tmp_path)
    assert _run_main(monkeypatch, _fake_report(), ["--write"]) == 0
    assert (tmp_path / "observability/runs/rust-oracle-2026-12-27.json").is_file()


def test_no_stage_one_finding_is_open_after_f1() -> None:
    """F1 is fixed in its PR, so stage1_done depends on the case count alone."""
    assert oracle_report.OPEN_FINDINGS == []
