"""The threshold sweep (plan 14.3b-1): determinism, restore, fail-closed, committed report."""

import hashlib
from pathlib import Path

import pytest

from agent_eval import sweep
from agent_eval.cases import load_cases
from cerberus_agents import baselines

CASES = load_cases()
REPORT_DIR = sweep.OUT_DIR


def constants():
    return {name: getattr(baselines, name) for name in sweep.GRID}


def test_committed_report_equals_a_fresh_run():
    result = sweep.sweep(CASES)
    assert (REPORT_DIR / "sweep-report.md").read_text(encoding="utf-8") == sweep.markdown(result)
    assert (REPORT_DIR / "sweep-report.json").read_text(encoding="utf-8") == sweep.dumps(result)


def test_write_then_read_gives_the_same_bytes(tmp_path):
    result = sweep.sweep(CASES)
    sweep.write(result, tmp_path)
    assert (tmp_path / "sweep-report.md").read_text(encoding="utf-8") == sweep.markdown(result)
    assert (tmp_path / "sweep-report.json").read_text(encoding="utf-8") == sweep.dumps(result)


def test_output_is_deterministic():
    assert sweep.dumps(sweep.sweep(CASES)) == sweep.dumps(sweep.sweep(CASES))


def test_report_has_no_absolute_path():
    result = sweep.sweep(CASES)
    text = sweep.markdown(result) + sweep.dumps(result)
    assert "/home/" not in text


def test_defaults_row_is_the_committed_default():
    result = sweep.sweep(CASES)
    rows = [r for r in result["settings"] if r["is_default"]]
    assert {r["constant"]: r["value"] for r in rows} == constants()
    assert all(r["same_as_defaults"] for r in rows)


def test_constants_are_restored_after_a_sweep():
    before = constants()
    sweep.sweep(CASES)
    assert constants() == before


def test_constants_are_restored_after_an_exception(monkeypatch):
    before = constants()
    calls = {"n": 0}

    def boom(cases, runs_dir):
        calls["n"] += 1
        if calls["n"] == 3:
            raise RuntimeError("boom")
        return {}

    monkeypatch.setattr(sweep, "_measure", boom)
    with pytest.raises(RuntimeError):
        sweep.sweep(CASES)
    assert constants() == before


def test_baselines_file_bytes_are_unchanged_by_a_sweep():
    path = Path(baselines.__file__)
    before = hashlib.sha256(path.read_bytes()).hexdigest()
    sweep.sweep(CASES)
    assert hashlib.sha256(path.read_bytes()).hexdigest() == before


def test_an_unknown_constant_fails_closed():
    with pytest.raises(sweep.SweepError):
        sweep.sweep(CASES, {"NO_SUCH_CONSTANT": (1.0,)})
    with pytest.raises(sweep.SweepError):
        sweep.sweep(CASES, {"SCALE_CLASSES": (1.0,)})  # not a number


def test_a_bad_value_fails_closed():
    for bad in (float("nan"), 0, -1.0, True):
        with pytest.raises(sweep.SweepError):
            sweep.sweep(CASES, {"STEP_SLOW_FACTOR": (bad,)})


def test_no_cases_fails_closed():
    with pytest.raises(sweep.SweepError):
        sweep.sweep([])


def test_main_warns_on_drift_and_returns_zero(capsys):
    assert sweep.main([]) == 0
    captured = capsys.readouterr()
    assert "warning: drift:" in captured.err
    assert captured.out.startswith("# Threshold sweep")
