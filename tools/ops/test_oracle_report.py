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


def test_the_tool_writes_a_file_only_with_the_write_flag() -> None:
    text = SCRIPT.read_text(encoding="utf-8")
    assert text.count("write_text(") == 1
    assert "if args.write:" in text
