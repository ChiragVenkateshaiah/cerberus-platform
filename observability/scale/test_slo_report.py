"""Tests for slo_report.py with fixture records. No AWS, no network.

Run: pytest observability/scale
"""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import slo_report

T0 = datetime(2026, 10, 1, 8, 0, tzinfo=UTC)


def write(directory, name, status="SUCCEEDED", start=None, raw=None):
    record = {"execution": name, "status": status}
    if start is not None:
        record["start"] = start.isoformat()
    text = raw if raw is not None else json.dumps(record)
    (Path(directory) / f"{name}.json").write_text(text)


def make(directory, statuses, step=timedelta(hours=1)):
    for i, status in enumerate(statuses):
        write(directory, f"run-{i:03d}", status, T0 + i * step)


def run(tmp_path, *args):
    return slo_report.main(["--runs", str(tmp_path), *args])


def result(tmp_path):
    runs, skipped = slo_report.load_runs(tmp_path)
    return slo_report.report(runs, skipped)


def test_all_pass(tmp_path):
    make(tmp_path, ["SUCCEEDED"] * 5)
    r = result(tmp_path)
    assert (r["trailing_20"]["passed"], r["trailing_20"]["total"]) == (5, 5)
    assert r["trailing_20"]["met"] is True
    assert r["trailing_20"]["failed_runs"] == []


def test_one_failure_names_the_run(tmp_path):
    make(tmp_path, ["SUCCEEDED", "FAILED", "SUCCEEDED", "SUCCEEDED"])
    r = result(tmp_path)
    assert (r["trailing_20"]["passed"], r["trailing_20"]["total"]) == (3, 4)
    assert r["trailing_20"]["met"] is False
    assert r["trailing_20"]["failed_runs"] == ["run-001"]


def test_timed_out_and_aborted_are_failures(tmp_path):
    make(tmp_path, ["SUCCEEDED", "TIMED_OUT", "ABORTED"])
    assert result(tmp_path)["trailing_20"]["failed_runs"] == ["run-001", "run-002"]


def test_trailing_window_cuts_old_failures(tmp_path):
    make(tmp_path, ["FAILED"] + ["SUCCEEDED"] * 20)
    r = result(tmp_path)
    assert (r["trailing_20"]["passed"], r["trailing_20"]["total"]) == (20, 20)
    assert r["trailing_20"]["met"] is True
    assert r["window_90d"]["total"] == 21
    assert r["window_90d"]["failed_runs"] == ["run-000"]


def test_ordered_by_start_not_file_name(tmp_path):
    write(tmp_path, "a-new", "SUCCEEDED", T0 + timedelta(days=1))
    write(tmp_path, "z-old", "FAILED", T0)
    runs, _ = slo_report.load_runs(tmp_path)
    assert [r[2] for r in runs] == ["z-old", "a-new"]


def test_running_is_skipped_with_a_note(tmp_path, capsys):
    make(tmp_path, ["SUCCEEDED", "SUCCEEDED"])
    write(tmp_path, "live", "RUNNING", T0 + timedelta(days=1))
    assert run(tmp_path) == 0
    out = capsys.readouterr().out
    assert "skipped live.json" in out
    assert "2/2" in out


def test_unknown_status_fails_closed(tmp_path, capsys):
    make(tmp_path, ["SUCCEEDED"])
    write(tmp_path, "odd", "PENDING_REDRIVE", T0)
    assert run(tmp_path) == 1
    assert "unknown status" in capsys.readouterr().err


def test_missing_status_fails_closed(tmp_path):
    write(tmp_path, "nostatus", raw=json.dumps({"start": T0.isoformat()}))
    assert run(tmp_path) == 1


def test_missing_start_fails_closed(tmp_path, capsys):
    make(tmp_path, ["SUCCEEDED"])
    write(tmp_path, "nostart", "SUCCEEDED")
    assert run(tmp_path) == 1
    assert "'start'" in capsys.readouterr().err


def test_unparsable_start_fails_closed(tmp_path):
    write(tmp_path, "badstart", raw=json.dumps({"status": "SUCCEEDED", "start": "yesterday"}))
    assert run(tmp_path) == 1


def test_bad_json_fails_closed(tmp_path, capsys):
    make(tmp_path, ["SUCCEEDED"])
    write(tmp_path, "broken", raw="{not json")
    assert run(tmp_path) == 1
    assert "unreadable JSON" in capsys.readouterr().err


def test_empty_directory_fails_closed(tmp_path):
    assert run(tmp_path) == 1


def test_90_day_window_edge(tmp_path):
    newest = T0 + timedelta(days=200)
    write(tmp_path, "on-edge", "FAILED", newest - timedelta(days=90))
    write(tmp_path, "just-outside", "FAILED", newest - timedelta(days=90, seconds=1))
    write(tmp_path, "newest", "SUCCEEDED", newest)
    w = result(tmp_path)["window_90d"]
    assert (w["passed"], w["total"]) == (1, 2)
    assert w["failed_runs"] == ["on-edge"]
    assert w["window_end"] == newest.isoformat()


def test_json_output_is_deterministic(tmp_path, capsys):
    make(tmp_path, ["SUCCEEDED", "FAILED"])
    assert run(tmp_path, "--json") == 0
    first = capsys.readouterr().out
    assert run(tmp_path, "--json") == 0
    assert capsys.readouterr().out == first
    assert json.loads(first)["trailing_20"]["total"] == 2


def test_committed_records(capsys):
    """Today's records: 15 of 17, two failed runs (docs/slo.md, Current standing)."""
    assert slo_report.main([]) == 0
    out = capsys.readouterr().out
    assert "15/17 = 88.2%" in out
    assert "exercise-20261008T085728Z" in out
    assert "exercise-20261009T101830Z" in out


def test_exactly_95_percent_is_met(tmp_path):
    make(tmp_path, ["FAILED"] + ["SUCCEEDED"] * 19)
    t = result(tmp_path)["trailing_20"]
    assert (t["passed"], t["total"]) == (19, 20)
    assert t["met"] is True


def test_90_percent_is_not_met(tmp_path):
    make(tmp_path, ["FAILED"] * 2 + ["SUCCEEDED"] * 18)
    t = result(tmp_path)["trailing_20"]
    assert (t["passed"], t["total"]) == (18, 20)
    assert t["met"] is False


def test_rounding_trap_displays_95_but_is_not_met(tmp_path, monkeypatch, capsys):
    # 189/199 = 94.97%: prints as 95.0% but is below the objective.
    monkeypatch.setattr(slo_report, "TRAILING", 199)
    make(tmp_path, ["FAILED"] * 10 + ["SUCCEEDED"] * 189, step=timedelta(minutes=1))
    t = result(tmp_path)["trailing_20"]
    assert (t["passed"], t["total"]) == (189, 199)
    assert slo_report.pct(t) == "95.0%"
    assert t["met"] is False
    assert run(tmp_path) == 0
    assert "95.0%" in capsys.readouterr().out


def test_start_without_utc_offset_fails_closed(tmp_path, capsys):
    make(tmp_path, ["SUCCEEDED"])
    raw = json.dumps({"status": "SUCCEEDED", "start": "2026-10-01T08:00:00"})
    write(tmp_path, "naive", raw=raw)
    assert run(tmp_path) == 1
    assert "UTC offset" in capsys.readouterr().err
