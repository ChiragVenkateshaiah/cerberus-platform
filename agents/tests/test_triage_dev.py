"""The offline dev report (plan 18.8 PR C): dev ids only, counts only, a guarded export.
The synthetic frozen fixtures stand in for a dev run. No AWS, no model."""

import json
import re
import shutil

import pytest

from triage import frozen, triage_dev

RUN = "e1-dev-001"
TRUTH = frozen.DIR / "truth.json"
RECORDED = ("w01", "w03", "w05")  # a partial run: three of the eight windows


@pytest.fixture
def home(tmp_path):
    h = tmp_path / "home"
    doc = json.loads((frozen.DIR / "windows.json").read_text(encoding="utf-8"))
    doc["run_id"] = RUN
    (h / "e1-windows" / RUN).mkdir(parents=True)
    (h / "e1-windows" / RUN / "windows.json").write_text(json.dumps(doc), encoding="utf-8")
    (h / "e1-answers" / RUN).mkdir(parents=True)
    for wid in RECORDED:
        shutil.copyfile(
            frozen.DIR / "records" / f"{wid}.json", h / "e1-answers" / RUN / f"{wid}.json"
        )
    return h


def strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for value in node.values():
            yield from strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from strings(value)


def test_it_refuses_a_run_id_that_is_not_a_dev_id(home, capsys):
    code = triage_dev.main(["--run-id", "r1", "--truth", str(TRUTH)], home=home)
    assert code == 2 and "e1-dev-*" in capsys.readouterr().err
    assert triage_dev.main(["--run-id", "e1-sealed-001", "--truth", str(TRUTH)], home=home) == 2
    assert triage_dev.main(["--run-id", "../x", "--truth", str(TRUTH)], home=home) == 2


def test_it_scores_only_the_recorded_windows_and_prints_counts(home, capsys):
    assert triage_dev.main(["--run-id", RUN, "--truth", str(TRUTH)], home=home) == 0
    out = capsys.readouterr().out
    lines = [ln for ln in out.splitlines() if re.match(r"w\d\d\s", ln)]
    assert [ln.split()[0] for ln in lines] == list(RECORDED)
    assert "windows 3:" in out and "cost $" in out and "numbers dropped" in out
    assert all(ln.rstrip().endswith(("yes", "no")) for ln in lines)
    assert "does not apply" in out


def test_it_prints_no_transcript_answer_note_or_issuer(home, capsys):
    triage_dev.main(["--run-id", RUN, "--truth", str(TRUTH)], home=home)
    out = capsys.readouterr().out
    for wid in RECORDED:
        rec = json.loads((home / "e1-answers" / RUN / f"{wid}.json").read_text(encoding="utf-8"))
        for text in strings({"a": rec["raw_answer"], "t": rec["transcript"]}):
            if len(text) > 4:
                assert text not in out, text
    for needle in ("p03", "issuer", "transcript", "note", "reject_surge", "tool_data"):
        assert needle not in out


def test_the_score_equals_the_scorer_on_the_same_windows(home):
    report, windows, records = triage_dev.score_dev(RUN, TRUTH, home)
    assert [w["id"] for w in windows] == list(RECORDED) and set(records) == set(RECORDED)
    assert report["counts"]["incidents"] + report["counts"]["clean_windows"] == 3
    assert report["bar"]["applicable"] is False
    assert report["b0"]["correct"] == 0 and report["b1"]["correct"] == 0  # empty baselines


def test_a_missing_run_or_truth_exits_two(home, tmp_path, capsys):
    assert triage_dev.main(["--run-id", "e1-dev-404", "--truth", str(TRUTH)], home=home) == 2
    assert (
        triage_dev.main(["--run-id", RUN, "--truth", str(tmp_path / "none.json")], home=home) == 2
    )
    assert "refused" in capsys.readouterr().err


def test_export_writes_a_sample_the_frozen_replay_accepts(home, tmp_path, capsys):
    out_dir = tmp_path / "frozen_dev"
    code = triage_dev.main(["--run-id", RUN, "--truth", str(TRUTH), "--export", str(out_dir)],
                           home=home)  # fmt: skip
    assert code == 0 and "exported 6 files" in capsys.readouterr().out
    base = json.loads((out_dir / "baselines.json").read_text(encoding="utf-8"))
    assert base == {"b0_findings": [], "survivors": []}
    assert sorted(p.name for p in (out_dir / "records").glob("*.json")) == [
        f"{w}.json" for w in RECORDED
    ]
    report = frozen.run(out_dir)  # the same replay path as the committed frozen sample
    assert report["counts"]["incidents"] + report["counts"]["clean_windows"] == 3


@pytest.mark.parametrize(
    "poison",
    [
        "0a0a0a0a-1b1b-2c2c-3d3d-4e4e4e4e4e4e",
        "acct_0123456789ab",
        "key 123456789012 end",
        "arn:aws:iam::x",
        "someone@example.com",
        "/home/user/x",
        "~/.cerberus/e1-answers",
    ],
)
def test_the_export_guard_rejects_ids_paths_and_addresses(home, tmp_path, capsys, poison):
    path = home / "e1-answers" / RUN / "w01.json"
    rec = json.loads(path.read_text(encoding="utf-8"))
    rec["raw_answer"] = {**(rec["raw_answer"] or {}), "note": poison}
    path.write_text(json.dumps(rec), encoding="utf-8")
    out_dir = tmp_path / "frozen_dev"
    code = triage_dev.main(["--run-id", RUN, "--truth", str(TRUTH), "--export", str(out_dir)],
                           home=home)  # fmt: skip
    assert code == 2 and "nothing exported" in capsys.readouterr().err
    assert not out_dir.exists()


def test_the_export_rejects_a_tilde_path(home, tmp_path, capsys):
    code = triage_dev.main(["--run-id", RUN, "--truth", str(TRUTH), "--export", "~/x"], home=home)
    assert code == 2 and "~" in capsys.readouterr().err


def test_the_refuse_guard_accepts_clean_text():
    assert not triage_dev.refuse_hits('{"a": "p03 rate 0.09 at 2026-11-25T09:30Z"}')
