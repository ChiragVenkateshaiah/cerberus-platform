"""The scorer and answerers (plan 14.3a): the ADR 0025 bar, a failing answerer, mutations."""

import copy

import pytest
from cerberus_console import config, records

from agent_eval import score
from agent_eval.__main__ import main
from agent_eval.answerers import ANSWERERS, bad_answerer, echo_answerer
from agent_eval.cases import load_cases, resolve_record
from cerberus_agents import review

CASES = load_cases()


def by_id(report, case_id):
    return next(r for r in report["cases"] if r["case_id"] == case_id)


def test_echo_answerer_passes_the_adr_bar():
    report = score.run(echo_answerer, CASES)
    assert report["bar"]["passed"] is True
    assert report["incidents"]["found"] == 5 and report["incidents"]["total"] == 6
    assert report["clean"]["false_findings"] == 0
    assert report["citations"]["validity"] == 1.0
    assert report["determinism"] == {
        "repeats": 3,
        "distinct_outputs": 1,
        "same_bytes": True,
        "digest": report["determinism"]["digest"],
    }
    assert [r["case_id"] for r in report["cases"] if r["status"] == "fail"] == []


def test_bad_answerer_fails_cited_claim_validity():
    report = score.run(bad_answerer, CASES)
    assert report["citations"]["claims"] > 0
    assert report["citations"]["valid"] == 0
    assert report["bar"]["cited_claims"] is False
    assert report["bar"]["passed"] is False


def test_bad_answerer_cites_an_invented_id():
    out = bad_answerer(
        {"findings": [{"rule": "run_failed", "evidence": ["e1"]}], "evidence": []}, {}
    )
    assert out["claims"][0]["evidence"] == ["e99"]


def test_a_claim_without_an_id_is_not_valid():
    assert not score.claim_is_valid({"rule": "run_failed", "evidence": []}, {"e1"})
    assert not score.claim_is_valid({"rule": "run_failed"}, {"e1"})
    assert not score.claim_is_valid({"rule": "run_failed", "evidence": ["e1", "e2"]}, {"e1"})
    assert score.claim_is_valid({"rule": "run_failed", "evidence": ["e1"]}, {"e1"})


def test_the_incident_score_is_three_separate_counts():
    inc = score.run(echo_answerer, CASES)["incidents"]
    assert inc["detected_ids"] == ["incident_athena_queue"]
    assert inc["symptom_only_ids"] == [
        "incident_failed_1gib_cutoff",
        "incident_failed_rundbt",
        "incident_glue_timeouts",
    ]
    assert inc["correct_negative_ids"] == ["incident_generator_commit"]
    assert (inc["detected"], inc["symptom_only"], inc["correct_negative"]) == (1, 3, 1)
    assert inc["not_found"] == ["gap_spot_interruption"]
    assert inc["found"] == 5  # the ADR bar sum is kept, the split is the honest figure


def test_the_report_prints_the_three_counts():
    text = score.markdown(score.run(echo_answerer, CASES))
    assert "Detected (a real fault found and named): 1" in text
    assert "Symptom only (the symptom found, the cause not in the record): 3" in text
    assert "Correct negative (nothing to find, nothing claimed): 1" in text


def test_a_missed_symptom_is_in_no_count():
    report = score.run(lambda review_obj, case: {"claims": []}, CASES)
    inc = report["incidents"]
    assert (inc["detected"], inc["symptom_only"]) == (0, 0)
    assert inc["correct_negative"] == 1  # only the silent case is right by saying nothing
    assert report["bar"]["passed"] is False


def test_an_answer_that_is_not_an_object_raises():
    for bad in ("nope", None, [], 3):
        with pytest.raises(score.ScoreError):
            score.run(lambda review_obj, case, bad=bad: bad, CASES)


def test_claims_must_be_a_list():
    with pytest.raises(score.ScoreError, match="claims must be a list"):
        score.run(lambda review_obj, case: {"claims": "nope"}, CASES)


def test_a_missing_or_extra_answer_key_raises():
    with pytest.raises(score.ScoreError, match="exactly"):
        score.check_answer({}, "c")
    with pytest.raises(score.ScoreError, match="exactly"):
        score.check_answer({"claims": [], "extra": 1}, "c")


def test_a_missing_or_extra_claim_key_raises():
    with pytest.raises(score.ScoreError, match="missing"):
        score.check_answer({"claims": [{"rule": "run_failed"}]}, "c")
    with pytest.raises(score.ScoreError, match="missing"):
        score.check_answer({"claims": [{"evidence": ["e1"]}]}, "c")
    with pytest.raises(score.ScoreError, match="unknown key"):
        score.check_answer({"claims": [{"rule": "r", "evidence": [], "score": 1}]}, "c")


@pytest.mark.parametrize("rule", ["", "  ", None, 3, ["run_failed"]])
def test_a_bad_rule_text_raises(rule):
    with pytest.raises(score.ScoreError, match="rule"):
        score.check_answer({"claims": [{"rule": rule, "evidence": ["e1"]}]}, "c")


@pytest.mark.parametrize("step", ["", " ", None, 3])
def test_a_bad_step_text_raises(step):
    claim = {"rule": "run_failed", "step": step, "evidence": ["e1"]}
    with pytest.raises(score.ScoreError, match="step"):
        score.check_answer({"claims": [claim]}, "c")


@pytest.mark.parametrize("ids", ["e1", [""], [1], [None], ["e1", ""], {"a": 1}])
def test_bad_evidence_ids_raise(ids):
    with pytest.raises(score.ScoreError, match="evidence"):
        score.check_answer({"claims": [{"rule": "run_failed", "evidence": ids}]}, "c")


def test_a_claim_that_is_not_an_object_raises():
    with pytest.raises(score.ScoreError, match="claim 0"):
        score.check_answer({"claims": ["run_failed"]}, "c")


def test_duplicate_case_ids_raise():
    cases = copy.deepcopy(CASES)
    cases.append(copy.deepcopy(cases[0]))
    with pytest.raises(score.ScoreError, match="duplicate case id"):
        score.run(echo_answerer, cases)


def test_an_empty_or_bad_case_list_raises():
    for bad in ([], None, "x"):
        with pytest.raises(score.ScoreError):
            score.check_cases(bad)


def test_a_non_finite_label_number_raises():
    for value in (float("nan"), float("inf"), float("-inf")):
        cases = copy.deepcopy(CASES)
        case = next(c for c in cases if c["case_id"] == "incident_athena_queue")
        case["label"]["required_evidence"][0]["fields"]["queue_seconds"] = value
        with pytest.raises(score.ScoreError, match="not finite"):
            score.run(echo_answerer, cases)


def test_a_bad_repeat_count_raises():
    for bad in (0, -1, 21, True, 1.5, "3", None):
        with pytest.raises(score.ScoreError, match="repeats"):
            score.run(echo_answerer, CASES, repeats=bad)


def test_a_rate_out_of_range_raises():
    for bad in (-0.1, 1.5, float("nan"), float("inf"), "x"):
        with pytest.raises(score.ScoreError, match="out of range"):
            score._check_rate(bad)
    assert score._check_rate(None) is None and score._check_rate(0.5) == 0.5


def test_the_dump_refuses_non_finite_numbers():
    with pytest.raises(ValueError, match="Out of range"):
        score.dumps({"x": float("nan")})


def test_stored_answers_must_match_the_case_ids_exactly():
    ids = [c["case_id"] for c in CASES]
    good = {cid: {"claims": []} for cid in ids}
    assert score.run_answers(good, CASES)["incidents"]["detected"] == 0
    with pytest.raises(score.ScoreError, match="unknown case id"):
        score.run_answers({**good, "not_a_case": {"claims": []}}, CASES)
    short = dict(good)
    del short[ids[0]]
    with pytest.raises(score.ScoreError, match="no answer"):
        score.run_answers(short, CASES)
    with pytest.raises(score.ScoreError, match="object"):
        score.run_answers([], CASES)
    with pytest.raises(score.ScoreError, match="exactly"):
        score.run_answers({**good, ids[0]: {}}, CASES)


def test_stored_echo_answers_score_like_the_live_answerer():
    live = score.run(echo_answerer, CASES)
    answers = {}
    for case in CASES:
        review_obj = review.review(resolve_record(case), records.load(config.RUNS_DIR).records)
        answers[case["case_id"]] = echo_answerer(review_obj, case)
    assert score.dumps(score.run_answers(answers, CASES)) == score.dumps(live)


def test_a_bad_answer_exits_2_and_is_not_a_pass(capsys, monkeypatch):
    import agent_eval.__main__ as entry

    monkeypatch.setitem(entry.ANSWERERS, "echo", lambda review_obj, case: {"claims": "nope"})
    assert entry.main([]) == 2
    assert "score error" in capsys.readouterr().err


def test_the_spot_gap_is_reported_and_not_counted_as_found():
    report = score.run(echo_answerer, CASES)
    assert by_id(report, "gap_spot_interruption")["status"] == "gap"
    assert "gap_spot_interruption" not in report["incidents"]["found_ids"]
    assert "gap_spot_interruption" in report["incidents"]["gaps"]
    assert "gap_spot_interruption" in report["incidents"]["not_found"]
    text = score.markdown(report)
    assert "known gap: not_visible_in_record; not counted as found" in text


def test_glue_gap_is_documented_but_the_symptom_is_found():
    report = score.run(echo_answerer, CASES)
    assert by_id(report, "incident_glue_timeouts")["status"] == "ok"
    assert by_id(report, "incident_glue_timeouts")["gap"]


def test_accepted_extra_is_not_a_false_finding():
    report = score.run(echo_answerer, CASES)
    case = by_id(report, "incident_failed_1gib_cutoff")
    assert "step_slow" in case["claimed"] and case["extras"] == []


def test_a_mutation_that_reduces_a_label_is_caught():
    # Drop the accepted extra: the 1 GiB case now has an unlabelled claim and is not found.
    cases = copy.deepcopy(CASES)
    case = next(c for c in cases if c["case_id"] == "incident_failed_1gib_cutoff")
    case["label"]["accepted_extra"] = []
    report = score.run(echo_answerer, cases)
    assert by_id(report, "incident_failed_1gib_cutoff")["status"] == "fail"
    assert report["incidents"]["found"] == 4
    assert report["bar"]["incidents"] is False and report["bar"]["passed"] is False


def test_an_unlabelled_claim_on_a_clean_run_counts_as_false_findings():
    # Make a clean run look like it should be silent about a rule the core fires: use
    # a clean-labelled case on a record that has findings.
    cases = copy.deepcopy(CASES)
    case = next(c for c in cases if c["case_id"] == "incident_failed_rundbt")
    case["group"] = "clean"
    case["label"] = {"expect_none": True}
    report = score.run(echo_answerer, cases)
    assert report["clean"]["false_findings"] == 2
    assert report["bar"]["false_findings"] is False


def test_a_wrong_expectation_is_caught():
    cases = copy.deepcopy(CASES)
    case = next(c for c in cases if c["case_id"] == "clean_demo_100m")
    case["label"]["expect"] = [{"rule": "dq_errors"}]
    case["label"]["expect_none"] = False
    report = score.run(echo_answerer, cases)
    assert by_id(report, "clean_demo_100m")["status"] == "fail"
    assert "dq_errors" in by_id(report, "clean_demo_100m")["missing"]


def test_required_evidence_must_match_the_cited_item():
    cases = copy.deepcopy(CASES)
    case = next(c for c in cases if c["case_id"] == "incident_athena_queue")
    case["label"]["required_evidence"][0]["fields"]["queue_seconds"] = 1.0
    report = score.run(echo_answerer, cases)
    assert by_id(report, "incident_athena_queue")["status"] == "fail"


def test_the_synthetic_boundaries_hold():
    report = score.run(echo_answerer, CASES)
    for cid in ("syn_queue_59", "syn_queue_60", "syn_rundbt_169s"):
        assert by_id(report, cid)["claimed"] == []
    assert by_id(report, "syn_queue_61")["claimed"] == ["athena_queue"]
    assert by_id(report, "syn_rundbt_170s")["claimed"] == ["step_slow"]


def test_per_rule_metrics_are_present_and_exact():
    rules = score.run(echo_answerer, CASES)["rules"]
    for rule in ("run_failed", "dq_errors", "step_slow", "athena_queue"):
        assert rules[rule]["precision"] == 1.0 and rules[rule]["recall"] == 1.0


def test_same_input_same_bytes():
    a = score.dumps(score.run(echo_answerer, CASES))
    b = score.dumps(score.run(echo_answerer, load_cases()))
    assert a == b


def test_the_report_names_the_label_limit():
    text = score.markdown(score.run(echo_answerer, CASES))
    assert "not a recall estimate" in text


def test_command_line_exit_codes(capsys):
    assert main([]) == 0
    assert "PASS" in capsys.readouterr().out
    assert main(["--answerer", "bad", "--json"]) == 1
    assert '"cited_claims": false' in capsys.readouterr().out


def test_answerer_registry():
    assert set(ANSWERERS) == {"echo", "bad"}
