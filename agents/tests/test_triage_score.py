"""The triage scorer and the report (plan 18.8): the frozen fixtures and built-up sets."""

import copy
import json

import pytest

from triage import frozen, triage_report, triage_score

FIX = frozen.DIR


def fixtures():
    truth = triage_score.load_truth(FIX / "truth.json")
    windows = json.loads((FIX / "windows.json").read_text())["windows"]
    records = triage_score.load_records(FIX / "records", [w["id"] for w in windows])
    base = json.loads((FIX / "baselines.json").read_text())
    return truth, windows, records, base["b0_findings"], base["survivors"]


def score(**over):
    truth, windows, records, b0, b1 = fixtures()
    args = {"truth": truth, "windows": windows, "records": records, "b0": b0, "b1": b1}
    args.update(over)
    return triage_score.score(args["truth"], args["windows"], args["records"], args["b0"],
                              args["b1"])  # fmt: skip


def test_reuses_the_calibration_miss_rule_and_tolerance():
    assert triage_score.TOLERANCE_MIN == 5
    assert triage_score.miss_reason(None, ("p01", 0)) == "no_finding"
    assert triage_score.miss_reason(("p02", 0), ("p01", 0)) == "wrong_issuer"
    assert triage_score.miss_reason(("p01", 6 * 60_000), ("p01", 0)) == "start_off"
    assert triage_score.miss_reason(("p01", 5 * 60_000), ("p01", 0)) is None


def test_frozen_fixture_counts():
    r = score()
    assert r["counts"] == {"incidents": 6, "high_incidents": 2, "clean_windows": 2}
    assert r["agent"]["correct"] == 2 and r["b0"]["correct"] == 3 and r["b1"]["correct"] == 5
    reasons = {m["window"]: m["reason"] for m in r["agent_misses"]}
    assert sorted(reasons.values()) == ["citation_failure", "start_off", "stopped", "wrong_issuer"]
    assert r["agent_false_findings"] == [{"window": "w06", "issuer": "p08"}]
    assert r["agent"]["false_findings"] == 1 and r["b0"]["false_findings"] == 1
    assert r["agent_extra"]["stopped"] == [{"window": "w04", "reason": "input_cap"}]
    assert r["agent_extra"]["numbers_dropped"] == 1
    assert r["agent_extra"]["citation_failures"] == 1


def test_published_numbers_flag_is_computed_from_the_validator():
    assert score()["bar"]["flags"]["published_numbers_all_cited"] is True


def test_a_truth_row_without_issuer_type_or_grade_raises_score_error():
    truth, windows, records, b0, b1 = fixtures()
    for key in ("issuer", "type", "grade"):
        t = copy.deepcopy(truth)
        del t["incidents"][0][key]
        with pytest.raises(triage_score.ScoreError):
            triage_score.score(t, windows, records, b0, b1)


def test_the_bar_is_not_applicable_to_a_small_sample_and_never_passes():
    r = score()
    assert r["bar"]["applicable"] is False and r["bar"]["passed"] is False


def test_stopped_and_bad_reply_and_citation_failure_are_misses_on_incidents():
    truth, windows, records, b0, b1 = fixtures()
    inc = [w for w in windows if records[w["id"]]["status"] == "answered"]
    records = copy.deepcopy(records)
    wid = inc[0]["id"]
    records[wid].update(status="bad_reply", stop_reason="x", raw_answer=None)
    r = triage_score.score(truth, windows, records, b0, b1)
    assert any(m["window"] == wid and m["reason"] == "bad_reply" for m in r["agent_misses"])


def test_a_stored_answer_is_validated_again_against_its_transcript():
    truth, windows, records, b0, b1 = fixtures()
    records = copy.deepcopy(records)
    # w03 is a correct answer; strip its tool results and it loses the issuer citation
    records["w03"]["transcript"] = []
    r = triage_score.score(truth, windows, records, b0, b1)
    assert {"window": "w03", "issuer": "p03", "type": "reject_surge", "grade": "high",
            "reason": "citation_failure"} in r["agent_misses"]  # fmt: skip


def test_a_false_finding_counts_even_when_its_citation_fails():
    truth, windows, records, b0, b1 = fixtures()
    records = copy.deepcopy(records)
    records["w06"]["transcript"] = []
    r = triage_score.score(truth, windows, records, b0, b1)
    assert r["agent"]["false_findings"] == 1


def test_a_stopped_clean_window_is_no_false_finding_but_is_listed():
    truth, windows, records, b0, b1 = fixtures()
    records = copy.deepcopy(records)
    records["w06"].update(status="stopped", stop_reason="max_calls", raw_answer=None)
    r = triage_score.score(truth, windows, records, b0, b1)
    assert r["agent"]["false_findings"] == 0
    assert {"window": "w06", "reason": "max_calls"} in r["agent_extra"]["stopped"]


@pytest.mark.parametrize(
    "mutate",
    [
        lambda t, w, r: r.pop("w01"),
        lambda t, w, r: r["w01"].update(extra=1),
        lambda t, w, r: r["w01"].update(status="weird"),
        lambda t, w, r: r["w01"].update(window_id="w02"),
        lambda t, w, r: r["w03"].update(raw_answer={"finding": True}),
        lambda t, w, r: r["w03"].update(raw_answer=None),
        lambda t, w, r: r.update(w99=r["w01"]),
        lambda t, w, r: w.append(
            {"id": "w99", "from": "2026-12-01T00:00Z", "to": "2026-12-01T03:00Z"}
        ),  # fmt: skip
        lambda t, w, r: t["incidents"].pop(),
        lambda t, w, r: w[0].update({"from": "bad"}),
    ],
)
def test_malformed_or_missing_input_raises_never_scores(mutate):
    truth, windows, records, b0, b1 = fixtures()
    truth, windows, records = (copy.deepcopy(x) for x in (truth, windows, records))
    mutate(truth, windows, records)
    with pytest.raises(triage_score.ScoreError):
        triage_score.score(truth, windows, records, b0, b1)


def test_bad_baselines_and_unreadable_files_raise(tmp_path):
    truth, windows, records, _b0, b1 = fixtures()
    with pytest.raises(triage_score.ScoreError):
        triage_score.score(truth, windows, records, None, b1)
    with pytest.raises(triage_score.ScoreError):
        triage_score.load_truth(tmp_path / "none.json")
    (tmp_path / "t.json").write_text("[]", encoding="utf-8")
    with pytest.raises(triage_score.ScoreError):
        triage_score.load_truth(tmp_path / "t.json")
    with pytest.raises(triage_score.ScoreError):
        triage_score.load_records(tmp_path, ["w01"])


def build_set(n_inc, n_clean, ok):
    """A 30 + 5 style set where the first `ok` incident answers are correct and cited."""
    truth = {"incidents": [], "clean_windows": []}
    windows, records, b0 = [], {}, []
    for k in range(n_inc + n_clean):
        day = 24 + k // 6
        hour = 8 + (k % 6) * 2
        start = f"2026-11-{day:02d}T{hour:02d}:00"
        end = f"2026-11-{day:02d}T{hour + 1:02d}:30"
        wid = f"w{k + 1:02d}"
        pad_from = f"2026-11-{day:02d}T{hour - 1:02d}:00Z"
        pad_to = f"2026-11-{day:02d}T{hour + 2:02d}:30Z"
        windows.append({"id": wid, "from": pad_from, "to": pad_to})
        clean = k >= n_inc
        row = {"id": f"x{k}", "issuer": "p03", "start": start + ":00.000Z", "end": end + ":00.000Z"}
        if clean:
            truth["clean_windows"].append(row)
        else:
            truth["incidents"].append({**row, "type": "reject_surge", "grade": "low"})
        result = {"issuer": "p03", "rows": [{"minute": start + "Z", "rate": 0.5}]}
        found = (not clean) and k < ok
        raw = {"finding": found, "issuer": "p03" if found else None,
               "start": start + "Z" if found else None, "type": "reject_surge" if found else None,
               "numbers": [], "note": "x"}  # fmt: skip
        records[wid] = {"schema": 1, "window_id": wid, "status": "answered", "stop_reason": None,
                        "raw_answer": raw, "transcript": [{"id": "t1", "result": result}],
                        "usage": {}}  # fmt: skip
    return truth, windows, records, b0, []


def test_the_bar_passes_at_24_of_30_and_fails_at_23():
    assert score_set(24)["bar"]["passed"] is True
    r = score_set(23)
    assert r["bar"]["passed"] is False and r["bar"]["flags"]["primary_correct_ge_24"] is False


def score_set(ok):
    truth, windows, records, b0, b1 = build_set(30, 5, ok)
    return triage_score.score(truth, windows, records, b0, b1)


def test_two_false_findings_fail_the_bar():
    truth, windows, records, b0, b1 = build_set(30, 5, 30)
    for wid in ("w31", "w32"):
        records[wid]["raw_answer"].update(
            finding=True,
            issuer="p03",
            type="other",
            start=windows[int(wid[1:]) - 1]["from"][:13] + ":00Z",
        )
    r = triage_score.score(truth, windows, records, b0, b1)
    assert r["agent"]["false_findings"] == 2 and r["bar"]["passed"] is False


def test_the_repeat_compares_answers():
    truth, windows, records, b0, b1 = fixtures()
    repeat = copy.deepcopy({k: records[k] for k in ("w03", "w05")})
    repeat["w05"]["raw_answer"]["issuer"] = "p01"
    r = triage_score.score(truth, windows, records, b0, b1, repeat)
    assert r["repeat"] == {"windows": 2, "same_answer": 1}
    with pytest.raises(triage_score.ScoreError):
        triage_score.score(truth, windows, records, b0, b1, {"w99": records["w01"]})


def test_report_bytes_are_stable_and_complete():
    r = score()
    md1 = triage_report.markdown(r, "x")
    assert md1 == triage_report.markdown(score(), "x")
    assert triage_report.json_text(r) == triage_report.json_text(score())
    needles = ("Circularity", "Every agent miss", "Every agent false finding")
    needles += ("Deviation from ADR 0032 Decision 8", "w08", "w06", "citation_failure")
    for needle in needles:
        assert needle in md1
    assert "```" not in md1 and "/home/" not in md1
