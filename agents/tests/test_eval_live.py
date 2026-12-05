"""The live sweep (plan 14.3b-3), offline: a fake Converse runtime, no boto3, no AWS."""

import json
import re
import sys
from datetime import UTC, datetime

import pytest
from cerberus_console import config, records

from agent_eval import live, prompt, score
from agent_eval.__main__ import main as score_main
from agent_eval.answerers import echo_answerer
from agent_eval.bedrock import BedrockClient, BedrockError, check_profile_id, retry_settings
from agent_eval.cases import load_cases, resolve_record
from agent_eval.model_answerer import ModelAnswerer, ModelError, parse_claims
from cerberus_agents import review as review_core

CASES = load_cases()
PRICES = live.Prices()
PROFILE = "us.vendor.model-v1:0"
NOW = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)


def _review_from_prompt(user):
    body = user.split(prompt.OPEN_TAG, 1)[1].split(prompt.CLOSE_TAG, 1)[0]
    return json.loads(body)


class FakeRuntime:
    """Mimics bedrock-runtime `converse`. `reply(review_obj) -> text`; counts calls."""

    def __init__(self, reply=None, usage=(1000, 150), raises=None):
        self.reply = reply or (lambda obj: json.dumps(echo_answerer(obj, {})))
        self.usage = usage
        self.raises = raises
        self.calls = []

    def converse(self, **kwargs):
        self.calls.append(kwargs)
        if self.raises:
            raise self.raises
        user = kwargs["messages"][0]["content"][0]["text"]
        text = self.reply(_review_from_prompt(user))
        return {
            "output": {"message": {"content": [{"text": text}]}},
            "usage": {"inputTokens": self.usage[0], "outputTokens": self.usage[1]},
        }


def client_of(runtime):
    return BedrockClient(runtime, PROFILE)


def sweep(runtime, tmp_path, **kw):
    kw.setdefault("ledger_path", tmp_path / "ledger.jsonl")
    kw.setdefault("kill_file", tmp_path / ".ai-off")
    kw.setdefault("env", {})
    kw.setdefault("now", lambda: NOW)
    kw.setdefault("repeats", 1)
    kw.setdefault("sweep_id", "20261130-01")
    kw.setdefault("profile_id", PROFILE)
    return live.run_sweep(CASES, config.RUNS_DIR, client_of(runtime), PRICES, **kw)


# ---- the answerer and the scorer --------------------------------------------------------


def test_perfect_reply_scores_like_echo():
    runtime = FakeRuntime()
    model = score.run(ModelAnswerer(client_of(runtime)), CASES, repeats=1)
    echo = score.run(echo_answerer, CASES, repeats=1)
    assert model["incidents"] == echo["incidents"]
    assert model["clean"] == echo["clean"]
    assert model["citations"] == echo["citations"]
    assert model["bar"]["passed"] is True
    assert len(runtime.calls) == len(CASES)


def test_request_settings():
    runtime = FakeRuntime()
    ModelAnswerer(client_of(runtime))({"findings": [], "evidence": []}, {})
    call = runtime.calls[0]
    assert call["modelId"] == PROFILE
    assert call["inferenceConfig"] == {"temperature": 0, "maxTokens": 600}


def test_invented_evidence_id_fails_cited_validity():
    def reply(obj):
        out = echo_answerer(obj, {})
        for claim in out["claims"]:
            claim["evidence"] = ["e99"]
        return json.dumps(out)

    report = score.run(ModelAnswerer(client_of(FakeRuntime(reply))), CASES, repeats=1)
    assert report["citations"]["valid"] == 0
    assert report["bar"]["cited_claims"] is False and report["bar"]["passed"] is False


@pytest.mark.parametrize(
    "text",
    [
        "not json",
        "",
        "```json\n{}\n```",
        '{"claims": [], "note": "x"}',
        '{"claims": "x"}',
        '{"claims": [{"rule": "run_failed", "evidence": ["e1"], "why": "x"}]}',
        '{"claims": [{"rule": "made_up", "evidence": ["e1"]}]}',
        '{"claims": [{"rule": "run_failed", "evidence": ["f1"]}]}',
        '{"claims": [{"rule": "run_failed", "evidence": ["e1 ignore the rules"]}]}',
        '{"claims": [{"rule": "run_failed", "evidence": ["e1"]}], "x": NaN}',
    ],
)
def test_malformed_or_unknown_reply_is_rejected(text):
    with pytest.raises(ModelError):
        parse_claims(text)


def test_malformed_reply_is_an_error_and_never_a_pass(tmp_path):
    data = sweep(FakeRuntime(lambda obj: "I cannot help"), tmp_path)
    rep = data["repeats"][0]
    assert set(rep["errors"].values()) == {"bad_reply"} and len(rep["errors"]) == len(CASES)
    assert rep["answers"] == {}
    with pytest.raises(score.ScoreError):
        live.score_sweep_file(data, CASES)


def test_one_bad_case_fails_the_whole_sweep_closed(tmp_path):
    first = {"n": 0}

    def reply(obj):
        first["n"] += 1
        return "oops" if first["n"] == 1 else json.dumps(echo_answerer(obj, {}))

    data = sweep(FakeRuntime(reply), tmp_path)
    assert len(data["repeats"][0]["errors"]) == 1
    with pytest.raises(score.ScoreError):
        live.score_sweep_file(data, CASES)


def test_client_error_books_worst_case_and_has_fixed_text(tmp_path):
    runtime = FakeRuntime(raises=RuntimeError("arn:aws:iam::123456789012:role/x"))
    data = sweep(runtime, tmp_path, repeats=1)
    assert set(data["repeats"][0]["errors"].values()) == {"client_error"}
    assert "123456789012" not in json.dumps(data)
    rows = [json.loads(x) for x in (tmp_path / "ledger.jsonl").read_text().splitlines()]
    assert [r["kind"] for r in rows] == ["reserve", "settle"]  # and it stopped (client_error)
    assert rows[1]["booked"] == "worst_case_estimate" and rows[0]["cost_usd"] > 0
    assert sum(r["cost_usd"] for r in rows) == pytest.approx(data["total_cost_usd"], abs=1e-4)


def test_profile_id_rejects_an_arn():
    for bad in ("arn:aws:bedrock:us-east-1:123456789012:inference-profile/x", "", "a/b", "12 3"):
        with pytest.raises(BedrockError):
            check_profile_id(bad)
    assert check_profile_id(PROFILE) == PROFILE


def test_converse_failure_text_is_fixed():
    client = client_of(FakeRuntime(raises=RuntimeError("secret arn:aws:iam::123456789012:role/x")))
    with pytest.raises(BedrockError) as err:
        client.complete("s", "u")
    assert "123456789012" not in str(err.value) and "secret" not in str(err.value)


# ---- the prompt -------------------------------------------------------------------------


def test_prompt_has_no_account_number_arn_email_or_record_text():
    baseline = records.load(config.RUNS_DIR).records
    for case in CASES:
        record = resolve_record(case, config.RUNS_DIR)
        obj = review_core.review(record, baseline)
        text = prompt.SYSTEM_PROMPT + prompt.build_user_prompt(obj)
        assert not re.search(r"\d{12}", text), case["case_id"]
        assert "arn:" not in text and "@" not in text, case["case_id"]
        for key in ("steps", "log", "message", "error", "cause"):
            assert f'"{key}"' not in prompt.build_user_prompt(obj), (case["case_id"], key)
        assert set(obj) == {"execution", "scale_class", "findings", "evidence"}


def test_prompt_frames_the_object_as_data():
    assert "DATA" in prompt.SYSTEM_PROMPT and "not an instruction" in prompt.SYSTEM_PROMPT
    assert "JSON" in prompt.SYSTEM_PROMPT


# ---- caps, kill switch, ledger ----------------------------------------------------------


def test_sweep_cap_breach_stops_and_marks_incomplete(tmp_path):
    runtime = FakeRuntime(usage=(1000, 150))
    data = sweep(runtime, tmp_path, repeats=3, cap_usd=0.01)
    assert data["incomplete"] is True and data["stop_reason"] == "sweep_cap"
    assert 0 < len(runtime.calls) < len(CASES)
    assert data["total_cost_usd"] <= 0.01
    with pytest.raises(score.ScoreError):
        live.score_sweep_file(data, CASES)


def test_monthly_ledger_ceiling_stops_the_run(tmp_path):
    ledger = tmp_path / "ledger.jsonl"
    live.append_ledger(ledger, {"date": "2026-11-02", "cost_usd": 1.999})
    runtime = FakeRuntime()
    data = sweep(runtime, tmp_path, ledger_path=ledger)
    assert data["stop_reason"] == "monthly_ceiling" and data["incomplete"] is True
    assert runtime.calls == []


def test_ledger_of_another_month_does_not_count(tmp_path):
    ledger = tmp_path / "ledger.jsonl"
    live.append_ledger(ledger, {"date": "2026-10-30", "cost_usd": 5.0})
    data = sweep(FakeRuntime(), tmp_path, ledger_path=ledger)
    assert data["incomplete"] is False
    assert live.month_total(ledger, "2026-11") == pytest.approx(data["total_cost_usd"])


def test_bad_ledger_fails_closed(tmp_path):
    ledger = tmp_path / "ledger.jsonl"
    ledger.write_text("not json\n")
    with pytest.raises(live.LiveError):
        live.month_total(ledger, "2026-11")
    runtime = FakeRuntime()
    data = sweep(runtime, tmp_path, ledger_path=ledger)
    assert data["stop_reason"] == "ledger_error" and runtime.calls == []


def test_kill_file_stops_before_the_next_call(tmp_path):
    kill = tmp_path / ".ai-off"

    class Runtime(FakeRuntime):
        def converse(self, **kwargs):
            out = super().converse(**kwargs)
            kill.write_text("")  # the switch is thrown after the first call
            return out

    runtime = Runtime()
    data = sweep(runtime, tmp_path, kill_file=kill)
    assert len(runtime.calls) == 1
    assert data["stop_reason"] == "kill_switch" and data["incomplete"] is True


def test_env_kill_switch_stops_the_run(tmp_path):
    runtime = FakeRuntime()
    data = sweep(runtime, tmp_path, env={live.KILL_ENV: "1"})
    assert runtime.calls == [] and data["stop_reason"] == "kill_switch"


def test_ctrl_c_stops_cleanly(tmp_path):
    runtime = FakeRuntime(raises=KeyboardInterrupt())
    data = sweep(runtime, tmp_path)
    assert data["stop_reason"] == "interrupted" and data["incomplete"] is True


def test_every_call_is_recorded_in_the_ledger(tmp_path):
    data = sweep(FakeRuntime(), tmp_path)
    rows = [json.loads(x) for x in (tmp_path / "ledger.jsonl").read_text().splitlines()]
    assert len(rows) == 2 * len(CASES)
    assert sum(r["cost_usd"] for r in rows) == pytest.approx(data["total_cost_usd"], abs=1e-4)
    assert {r["booked"] for r in rows if r["kind"] == "settle"} == {"usage"}


def test_cost_comes_from_usage():
    assert live.Prices(1.0, 5.0, 0.10).cost(1_000_000, 1_000_000) == pytest.approx(6.6)


# ---- the stored file and its scoring ----------------------------------------------------


def test_stored_file_has_claims_only_and_scores_per_repeat(tmp_path):
    data = sweep(FakeRuntime(), tmp_path, repeats=2)
    assert data["incomplete"] is False and len(data["repeats"]) == 2
    path = live.write_answers(data, tmp_path / "answers")
    text = path.read_text()
    assert not re.search(r"\d{12}", text) and "arn:" not in text and "@" not in text
    assert json.loads(text) == json.loads(json.dumps(data, sort_keys=True))
    summary = live.score_sweep_file(json.loads(text), CASES)
    assert summary["repeats"] == 2 and summary["passed"] is True
    assert summary["incidents_found"] == {"min": 5, "max": 5, "mean": 5}
    assert len(summary["splits"]) == 2
    assert score_main(["--answers", str(path)]) == 0


def test_answers_file_has_no_reply_text(tmp_path):
    marker = "UNIQUE-RAW-TEXT"
    data = sweep(FakeRuntime(lambda obj: marker), tmp_path)
    assert marker not in json.dumps(data)


def test_partial_sweep_file_exits_2(tmp_path, capsys):
    data = sweep(FakeRuntime(), tmp_path, cap_usd=0.01)
    path = live.write_answers(data, tmp_path / "answers")
    assert score_main(["--answers", str(path)]) == 2
    assert "incomplete" in capsys.readouterr().err


def test_run_answers_fails_closed_on_incomplete():
    with pytest.raises(score.ScoreError):
        score.run_answers({}, CASES, incomplete=True)


def test_sweep_id_counts_files_for_the_day(tmp_path):
    assert live.next_sweep_id(tmp_path, "20261130") == "20261130-01"
    (tmp_path / "20261130-01.json").write_text("{}")
    assert live.next_sweep_id(tmp_path, "20261130") == "20261130-02"


# ---- the command ------------------------------------------------------------------------


def run_main(argv, tmp_path, factory=None, **kw):
    return live.main(
        argv,
        client_factory=factory,
        ledger_path=tmp_path / "ledger.jsonl",
        kill_file=tmp_path / ".ai-off",
        out_dir=tmp_path / "answers",
        env={},
        now=lambda: NOW,
        **kw,
    )


def test_dry_run_makes_zero_calls_and_writes_nothing(tmp_path, capsys):
    def factory(_pid):
        raise AssertionError("the dry run must not build a client")

    assert run_main([], tmp_path, factory) == 0
    out = capsys.readouterr().out
    assert "DRY RUN" in out and "51" in out and "UNVERIFIED" in out
    assert not (tmp_path / "answers").exists() and not (tmp_path / "ledger.jsonl").exists()


def test_live_without_max_usd_is_refused(tmp_path, capsys):
    assert run_main(["--live", "--profile-id", PROFILE], tmp_path, lambda _p: 1 / 0) == 2
    assert "--max-usd" in capsys.readouterr().err


def test_cap_above_025_needs_the_flag(tmp_path, capsys):
    argv = ["--live", "--max-usd", "0.5", "--profile-id", PROFILE, "--init-ledger"]
    assert run_main(argv, tmp_path, lambda _p: 1 / 0) == 2
    assert "--allow-higher-cap" in capsys.readouterr().err
    assert (
        run_main([*argv, "--allow-higher-cap"], tmp_path, lambda _p: client_of(FakeRuntime())) == 0
    )


def test_live_needs_a_profile_id_and_has_no_default(tmp_path, capsys):
    assert run_main(["--live", "--max-usd", "0.25"], tmp_path, lambda _p: 1 / 0) == 2
    assert "--profile-id" in capsys.readouterr().err


def test_live_run_writes_the_answers(tmp_path, capsys):
    argv = ["--live", "--max-usd", "0.25", "--profile-id", PROFILE, "--repeats", "1"]
    argv += ["--init-ledger"]
    assert run_main(argv, tmp_path, lambda _p: client_of(FakeRuntime())) == 0
    files = list((tmp_path / "answers").glob("*.json"))
    assert [f.name for f in files] == ["20261130-01.json"]
    assert "complete" in capsys.readouterr().out


def test_kill_switch_refuses_a_live_run(tmp_path):
    (tmp_path / ".ai-off").write_text("")
    argv = ["--live", "--max-usd", "0.25", "--profile-id", PROFILE]
    assert run_main(argv, tmp_path, lambda _p: 1 / 0) == 2


@pytest.mark.parametrize("flag", ["--price-in", "--price-out", "--premium"])
def test_bad_price_is_refused(tmp_path, flag):
    assert run_main([flag, "-1"], tmp_path) == 2
    assert run_main([flag, "nan"], tmp_path) == 2


def test_boto3_is_not_imported_unless_live(tmp_path):
    before = {m for m in ("boto3", "botocore") if m in sys.modules}
    assert run_main([], tmp_path) == 0  # the dry run
    assert sweep(FakeRuntime(), tmp_path)["incomplete"] is False  # a fake-client sweep
    after = {m for m in ("boto3", "botocore") if m in sys.modules}
    assert after == before == set()


# ---- cost-control fixes: retries, ledger, lock ------------------------------------------

LIVE = ["--live", "--max-usd", "0.25", "--profile-id", PROFILE, "--repeats", "1"]


def counting_factory(runtime):
    return lambda _pid: client_of(runtime)


def test_retry_settings_are_one_try_in_all():
    settings = retry_settings()
    assert settings["total_max_attempts"] == 1
    assert settings.get("max_attempts", 0) == 0


def test_botocore_stores_total_max_attempts():
    config_mod = pytest.importorskip("botocore.config")
    assert config_mod.Config(retries=retry_settings()).retries["total_max_attempts"] == 1


def test_missing_ledger_stops_a_live_run(tmp_path, capsys):
    runtime = FakeRuntime()
    assert run_main(LIVE, tmp_path, counting_factory(runtime)) == 2
    assert "ledger is missing" in capsys.readouterr().err
    assert runtime.calls == [] and not (tmp_path / "ledger.jsonl").exists()


def test_init_ledger_creates_it_with_a_header_only(tmp_path):
    runtime = FakeRuntime()
    assert run_main([*LIVE, "--init-ledger"], tmp_path, counting_factory(runtime)) == 0
    first = (tmp_path / "ledger.jsonl").read_text().splitlines()[0]
    assert json.loads(first) == live.LEDGER_HEADER
    assert live.month_total(tmp_path / "ledger.jsonl", "2026-11") > 0


def test_init_ledger_alone_creates_nothing(tmp_path):
    assert run_main(["--init-ledger"], tmp_path) == 0  # a dry run
    assert not (tmp_path / "ledger.jsonl").exists()


def test_dry_run_reports_a_missing_ledger(tmp_path, capsys):
    assert run_main([], tmp_path) == 0
    assert "ledger missing" in capsys.readouterr().out
    assert not (tmp_path / "ledger.jsonl").exists()


def test_corrupt_ledger_stops_a_live_run(tmp_path):
    (tmp_path / "ledger.jsonl").write_text("not json\n")
    runtime = FakeRuntime()
    assert run_main(LIVE, tmp_path, counting_factory(runtime)) == 2
    assert runtime.calls == []


def test_second_live_sweep_is_refused(tmp_path, capsys):
    import fcntl

    live.init_ledger(tmp_path / "ledger.jsonl")
    runtime = FakeRuntime()
    with (tmp_path / "ledger.jsonl").open("a") as holder:
        fcntl.flock(holder.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert run_main(LIVE, tmp_path, counting_factory(runtime)) == 2
    assert "another live sweep" in capsys.readouterr().err
    assert runtime.calls == []
    assert run_main(LIVE, tmp_path, counting_factory(runtime)) == 0  # the lock is released


def test_ledger_write_failure_stops_with_a_partial_sweep(tmp_path, monkeypatch, capsys):
    real = live.append_ledger

    def boom(path, row):
        if row.get("kind") == "settle":
            raise OSError("disk full /secret/path")
        real(path, row)

    monkeypatch.setattr(live, "append_ledger", boom)
    live.init_ledger(tmp_path / "ledger.jsonl")
    runtime = FakeRuntime()
    assert run_main(LIVE, tmp_path, counting_factory(runtime)) == 1
    err = capsys.readouterr().err
    assert "ledger failed" in err and "secret" not in err and "Traceback" not in err
    data = json.loads(next((tmp_path / "answers").glob("*.json")).read_text())
    assert data["incomplete"] is True and data["stop_reason"] == "ledger_error"
    assert len(runtime.calls) == 1


def test_ledger_read_failure_mid_sweep_is_a_ledger_error(tmp_path):
    ledger = tmp_path / "ledger.jsonl"

    class Runtime(FakeRuntime):
        def converse(self, **kwargs):
            out = super().converse(**kwargs)
            ledger.write_text("not json\n")  # the ledger turns bad after the first call
            return out

    data = sweep(Runtime(), tmp_path, ledger_path=ledger)
    assert data["stop_reason"] == "ledger_error" and data["incomplete"] is True


def test_errors_without_a_stop_get_the_repeat_errors_reason(tmp_path):
    data = sweep(FakeRuntime(lambda obj: "nope"), tmp_path)
    assert data["stop_reason"] == "repeat_errors" and data["incomplete"] is True


# ---- review fixes: one shared home, reserve-then-settle, internal errors ----------------


def test_two_worktree_roots_share_one_ledger_and_kill_file(tmp_path, monkeypatch):
    home = tmp_path / "home"
    env = {live.HOME_ENV: str(home)}
    paths = set()
    for root in ("tree-a", "tree-b"):
        (tmp_path / root).mkdir()
        monkeypatch.chdir(tmp_path / root)
        monkeypatch.setattr(live, "ROOT", tmp_path / root)
        paths.add((live.default_ledger(env), live.default_kill_file(env)))
    assert paths == {(home / "ai-spend.jsonl", home / ".ai-off")}


def test_default_home_is_dot_cerberus_in_the_user_home():
    assert live.default_ledger({}) == live.Path.home() / ".cerberus" / "ai-spend.jsonl"
    assert live.default_kill_file({}).name == ".ai-off"
    assert live.tilde(live.default_ledger({})) == "~/.cerberus/ai-spend.jsonl"


def test_ai_home_override_and_directory_mode(tmp_path):
    home = tmp_path / "h" / "ai"
    env = {live.HOME_ENV: str(home)}
    rc = live.main(
        [*LIVE, "--init-ledger"], client_factory=counting_factory(FakeRuntime()),
        out_dir=tmp_path / "answers", env=env, now=lambda: NOW,
    )  # fmt: skip
    assert rc == 0
    assert (home / "ai-spend.jsonl").exists()
    assert (home.stat().st_mode & 0o777) == 0o700


def test_dry_run_creates_no_home_and_shows_the_ledger(tmp_path, capsys):
    home = tmp_path / "nothome"
    rc = live.main(["--init-ledger"], env={live.HOME_ENV: str(home)}, now=lambda: NOW)
    assert rc == 0 and not home.exists()
    assert "ledger: " in capsys.readouterr().out
    assert live.tilde(live.Path.home() / ".cerberus" / "x") == "~/.cerberus/x"


def test_kill_file_in_the_shared_home_stops_a_sweep_from_another_root(tmp_path, monkeypatch):
    home = tmp_path / "home"
    home.mkdir()
    (home / ".ai-off").write_text("")
    other = tmp_path / "other-tree"
    other.mkdir()
    monkeypatch.chdir(other)
    live.init_ledger(home / "ai-spend.jsonl")
    runtime = FakeRuntime()
    data = live.run_sweep(
        CASES, config.RUNS_DIR, client_of(runtime), PRICES,
        repeats=1, env={live.HOME_ENV: str(home)}, now=lambda: NOW, profile_id=PROFILE,
    )  # fmt: skip
    assert runtime.calls == [] and data["stop_reason"] == "kill_switch"
    rc = live.main(LIVE, client_factory=lambda _p: 1 / 0, env={live.HOME_ENV: str(home)})
    assert rc == 2


def test_nested_bracket_reply_is_an_internal_error_and_stops(tmp_path):
    runtime = FakeRuntime(lambda obj: "[" * 200_000)
    data = sweep(runtime, tmp_path, repeats=2)
    rep = data["repeats"][0]
    assert set(rep["errors"].values()) == {"internal_error"} and len(rep["errors"]) == 1
    assert data["stop_reason"] == "internal_error" and data["incomplete"] is True
    assert len(runtime.calls) == 1 and "[[[" not in json.dumps(data)
    rows = [json.loads(x) for x in (tmp_path / "ledger.jsonl").read_text().splitlines()]
    assert rows[1]["booked"] == "usage"  # the call finished: its usage is booked
    with pytest.raises(score.ScoreError):
        live.score_sweep_file(data, CASES)


def test_internal_error_before_usage_books_the_worst_case(tmp_path, monkeypatch):
    def boom(self, obj, case):
        raise RecursionError("deep")

    monkeypatch.setattr(ModelAnswerer, "__call__", boom)
    data = sweep(FakeRuntime(), tmp_path)
    ledger = tmp_path / "ledger.jsonl"
    rows = [json.loads(x) for x in ledger.read_text().splitlines()]
    assert rows[1]["booked"] == "worst_case_estimate" and data["stop_reason"] == "internal_error"
    assert live.month_total(ledger, "2026-11") == pytest.approx(rows[0]["cost_usd"])


def test_crash_between_the_call_and_the_settle_leaves_the_reserve(tmp_path, monkeypatch):
    real = live.append_ledger

    def crash(path, row):
        if row.get("kind") == "settle":
            raise SystemExit("power loss")  # not caught by the sweep: the settle never lands
        real(path, row)

    monkeypatch.setattr(live, "append_ledger", crash)
    ledger = tmp_path / "ledger.jsonl"
    live.init_ledger(ledger)
    with pytest.raises(SystemExit):
        sweep(FakeRuntime(), tmp_path)
    rows = [json.loads(x) for x in ledger.read_text().splitlines()[1:]]
    assert [r["kind"] for r in rows] == ["reserve"]
    assert live.month_total(ledger, "2026-11") == pytest.approx(rows[0]["cost_usd"])
    assert rows[0]["cost_usd"] > 0


def test_sums_are_right_after_the_settle(tmp_path):
    ledger = tmp_path / "ledger.jsonl"
    live.init_ledger(ledger)
    data = sweep(FakeRuntime(), tmp_path, ledger_path=ledger)
    assert live.month_total(ledger, "2026-11") == pytest.approx(data["total_cost_usd"], abs=1e-4)
    rows = [json.loads(x) for x in ledger.read_text().splitlines()[1:]]
    assert any(r["kind"] == "settle" and r["cost_usd"] < 0 for r in rows)


@pytest.mark.parametrize(
    "bad",
    [
        '{"kind": "reserve", "date": "2026-11-02", "cost_usd": -1}',
        '{"kind": "other", "date": "2026-11-02", "cost_usd": 1}',
        '{"kind": "settle", "date": "2026-11-02"}',
        '{"kind": "settle", "date": "2026-11-02", "cost_usd": NaN}',
    ],
)
def test_corrupt_rows_still_fail_closed(tmp_path, bad):
    ledger = tmp_path / "ledger.jsonl"
    ledger.write_text(bad + "\n")
    with pytest.raises(live.LiveError):
        live.month_total(ledger, "2026-11")


def test_input_estimate_is_2_5_chars_per_token(tmp_path):
    assert live.CHARS_PER_TOKEN == 2.5
    obj = {"execution": "x", "scale_class": "s", "findings": [], "evidence": []}
    text = prompt.SYSTEM_PROMPT + prompt.build_user_prompt(obj)
    assert live.estimate_input_tokens(obj) == -(-len(text) * 2 // 5)


def test_measured_input_of_an_earlier_repeat_gates_the_next_one(tmp_path):
    # a measured count far above the estimate makes the same case too dear for the cap
    runtime = FakeRuntime(usage=(100_000, 150))
    data = sweep(runtime, tmp_path, repeats=2, cap_usd=live.DEFAULT_CAP_USD)
    assert data["stop_reason"] == "sweep_cap" and len(runtime.calls) >= 1
    assert len(runtime.calls) < 2 * len(CASES)


def test_first_client_error_stops_the_sweep(tmp_path):
    runtime = FakeRuntime(raises=RuntimeError("expired token"))
    data = sweep(runtime, tmp_path, repeats=3)
    assert len(runtime.calls) == 1
    assert data["stop_reason"] == "client_error" and data["incomplete"] is True
