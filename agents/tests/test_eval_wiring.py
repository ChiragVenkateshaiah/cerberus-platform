"""The wiring (plan 14.3c): committed report, exit codes, --answers, no extra git change."""

import json

import pytest
from cerberus_console import config, records

from agent_eval import __main__ as cli
from agent_eval import score
from agent_eval.answerers import echo_answerer
from agent_eval.cases import load_cases, resolve_record
from cerberus_agents import review

CASES = load_cases()


def echo_answers():
    baseline = records.load(config.RUNS_DIR).records
    out = {}
    for case in CASES:
        obj = review.review(resolve_record(case, config.RUNS_DIR), baseline)
        out[case["case_id"]] = echo_answerer(obj, case)
    return out


def test_committed_report_equals_a_fresh_run():
    report = score.run(echo_answerer, CASES)
    assert (cli.OUT_DIR / "report.md").read_text(encoding="utf-8") == score.markdown(report, "echo")
    assert (cli.OUT_DIR / "report.json").read_text(encoding="utf-8") == score.dumps(report)


def test_report_has_no_path_clock_or_code_fence():
    text = (cli.OUT_DIR / "report.md").read_text(encoding="utf-8")
    text += (cli.OUT_DIR / "report.json").read_text(encoding="utf-8")
    assert "/home/" not in text and "/Users/" not in text
    assert "```" not in text


def test_write_twice_gives_the_same_bytes(tmp_path):
    cli.write(score.run(echo_answerer, CASES), "echo", tmp_path)
    first = [(tmp_path / n).read_bytes() for n in ("report.md", "report.json")]
    cli.write(score.run(echo_answerer, CASES), "echo", tmp_path)
    assert first == [(tmp_path / n).read_bytes() for n in ("report.md", "report.json")]


def test_default_run_exits_zero(capsys):
    assert cli.main([]) == 0
    assert "PASS" in capsys.readouterr().out


def test_failing_bar_exits_nonzero(capsys):
    assert cli.main(["--answerer", "bad"]) == 1
    assert "FAILED" in capsys.readouterr().err


def test_failing_bar_writes_nothing_without_write(tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "OUT_DIR", tmp_path)
    cli.main(["--answerer", "bad"])
    assert list(tmp_path.iterdir()) == []


def test_answers_file_with_echo_answers_passes(tmp_path):
    path = tmp_path / "answers.json"
    path.write_text(json.dumps(echo_answers()), encoding="utf-8")
    assert cli.main(["--answers", str(path)]) == 0


def test_answers_with_an_invented_id_fails_the_bar(tmp_path):
    answers = echo_answers()
    for ans in answers.values():
        if ans["claims"]:
            ans["claims"][0]["evidence"] = ["e9999"]
            break
    path = tmp_path / "answers.json"
    path.write_text(json.dumps(answers), encoding="utf-8")
    assert cli.main(["--answers", str(path)]) == 1


def test_answers_malformed_or_incomplete_exit_two(tmp_path):
    incomplete = echo_answers()
    incomplete.pop(sorted(incomplete)[0])
    extra_key = echo_answers()
    extra_key[sorted(extra_key)[0]]["note"] = "x"
    unknown_id = echo_answers()
    unknown_id["no_such_case"] = {"claims": []}
    bodies = {
        "notjson": "{not json",
        "list": "[]",
        "empty": "{}",
        "incomplete": json.dumps(incomplete),
        "extra": json.dumps(extra_key),
        "unknown_id": json.dumps(unknown_id),
        "nan": '{"a": NaN}',
    }
    for name, body in bodies.items():
        path = tmp_path / f"{name}.json"
        path.write_text(body, encoding="utf-8")
        assert cli.main(["--answers", str(path)]) == 2, name
    assert cli.main(["--answers", str(tmp_path / "missing.json")]) == 2


def test_answers_cannot_be_combined_with_write(tmp_path):
    with pytest.raises(SystemExit) as exc:
        cli.main(["--answers", str(tmp_path / "a.json"), "--write"])
    assert exc.value.code == 2
