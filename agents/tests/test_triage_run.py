"""The capped triage run (plan 18.8): dry run, live gates, ledger, never re-run. No AWS."""

import importlib
import json
import sys
from datetime import UTC, datetime

import pytest
from triage_helpers import RESULT, ScriptedClient, answer_turn, good_answer, impls, tool_use_turn

from agent_eval import bedrock, live
from triage import frozen, triage_loop, triage_run, triage_score

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
WINDOWS = {
    "run_id": "r1",
    "windows": [
        {"id": f"w{n:02d}", "from": f"2026-11-{24 + n}T08:30Z", "to": f"2026-11-{24 + n}T12:30Z"}
        for n in range(1, 7)
    ],
}


@pytest.fixture
def home(tmp_path):
    (tmp_path / "e1-windows" / "r1").mkdir(parents=True)
    (tmp_path / "e1-windows" / "r1" / "windows.json").write_text(json.dumps(WINDOWS))
    return tmp_path


def env_of(home):
    return {live.HOME_ENV: str(home)}


def run_main(home, *argv, turns=None, tools=True, clock=NOW):
    env = env_of(home)
    client = ScriptedClient(turns or [])
    factory = (lambda pid, region, role: client) if turns is not None else None
    tools_factory = (
        (lambda run_id: triage_loop.bind_tools(run_id, impls(RESULT))) if tools else None
    )
    code = triage_run.main(
        ["--run-id", "r1", *argv],
        client_factory=factory,
        tools_factory=tools_factory,
        env=env,
        now=lambda: clock,  # fmt: skip
    )
    return code, client


def one_window_turns(n):
    out = []
    for _ in range(n):
        start = "2026-11-25T09:30Z"
        out += [tool_use_turn(("series", {})), answer_turn(good_answer(start=start))]
    return out


LIVE = ["--live", "--max-usd", "0.25", "--profile-id", "us.vendor.model-v1:0",
        "--region", "ca-central-1"]  # fmt: skip


def test_dry_run_imports_no_boto3_and_makes_no_call(home, monkeypatch, capsys):
    # boto3 and botocore are made unimportable (None in sys.modules): any import of them raises
    monkeypatch.setitem(sys.modules, "boto3", None)
    monkeypatch.setitem(sys.modules, "botocore", None)
    monkeypatch.setitem(sys.modules, "botocore.config", None)
    for module in (bedrock, live, triage_loop, triage_run, triage_score, frozen):
        importlib.reload(module)
    code, client = run_main(home, tools=False)
    assert code == 0 and client.calls == []
    assert "DRY RUN" in capsys.readouterr().out


def test_dry_run_in_process_prints_the_plan_and_writes_nothing(home, capsys):
    code, client = run_main(home, tools=False)
    out = capsys.readouterr().out
    assert code == 0 and "DRY RUN" in out and "to run now: 6" in out and "UNVERIFIED" in out
    assert "ledger missing" in out
    assert list(home.glob("*.jsonl")) == [] and not (home / "e1-answers").exists()
    assert client.calls == []


def test_dry_run_does_not_need_the_tools_or_a_client(home):
    assert run_main(home, tools=False)[0] == 0


def test_live_needs_max_usd_profile_region_and_a_higher_cap_flag(home, capsys):
    assert run_main(home, "--live", turns=[])[0] == 2
    assert "--max-usd" in capsys.readouterr().err
    assert run_main(home, "--live", "--max-usd", "0.25", turns=[])[0] == 2  # no profile
    assert run_main(home, *LIVE[:3], "--profile-id", "p", "--region", "x", turns=[])[0] == 2
    big = [*LIVE]
    big[2] = "1.25"
    assert run_main(home, *big, turns=[])[0] == 2
    assert "--allow-higher-cap" in capsys.readouterr().err


def test_live_refuses_without_the_athena_bucket_variable(home, capsys):
    code, _ = run_main(home, *LIVE, "--init-ledger", turns=[], tools=False)
    err = capsys.readouterr().err
    assert code == 2 and "KELVORA_ATHENA_RESULTS_BUCKET" in err
    assert not (home / live.LEDGER_NAME).exists()


def test_live_refuses_without_a_ledger_unless_init(home, capsys):
    assert run_main(home, *LIVE, turns=[])[0] == 2
    assert "--init-ledger" in capsys.readouterr().err


def test_kill_switch_and_missing_windows_refuse(home, capsys):
    (home / live.KILL_NAME).write_text("")
    assert run_main(home, *LIVE, "--init-ledger", turns=[])[0] == 2
    (home / live.KILL_NAME).unlink()
    (home / "e1-windows" / "r1" / "windows.json").unlink()
    assert run_main(home, turns=[])[0] == 2
    assert "windows" in capsys.readouterr().err


def test_a_live_run_records_each_window_and_books_the_ledger(home, capsys):
    code, client = run_main(home, *LIVE, "--init-ledger", "--allow-higher-cap",
                            turns=one_window_turns(6))  # fmt: skip
    assert code == 0  # cap 0.25 against about $0.03 worst case each is enough for all six
    recs = sorted((home / "e1-answers" / "r1").glob("w*.json"))
    assert len(recs) == 6 and len(client.calls) == 12
    rec = json.loads(recs[0].read_text())
    assert rec["status"] == "answered" and rec["usage"]["calls"] == 2
    assert set(rec) == {"schema", "window_id", "status", "stop_reason", "raw_answer",
                        "transcript", "usage"}  # fmt: skip
    rows = [json.loads(x) for x in (home / live.LEDGER_NAME).read_text().splitlines()][1:]
    kinds = [r["kind"] for r in rows]
    assert kinds == ["reserve", "settle"] * 6
    assert live.month_total(home / live.LEDGER_NAME, "2026-12") > 0


def test_a_stopped_window_is_saved_and_never_run_again(home):
    stop_turn = [answer_turn(good_answer(), tokens=(25_000, 100))]  # overran the input cap
    code, _ = run_main(home, *LIVE, "--init-ledger", turns=stop_turn + one_window_turns(5))
    assert code == 0
    first = json.loads((home / "e1-answers" / "r1" / "w01.json").read_text())
    assert first["status"] == "stopped" and first["stop_reason"] == "input_cap_exceeded"
    # a second run (a resume) has nothing left to do and calls nothing
    code2, client2 = run_main(home, *LIVE, turns=[])
    assert code2 == 0 and client2.calls == []
    assert json.loads((home / "e1-answers" / "r1" / "w01.json").read_text()) == first


def test_a_resume_runs_only_windows_with_no_record(home):
    run_main(home, *LIVE, "--init-ledger", turns=one_window_turns(2) + [])
    # the script ran dry on window 3: an AssertionError is an internal error and stops the run
    done = sorted(p.name for p in (home / "e1-answers" / "r1").glob("w*.json"))
    assert done == ["w01.json", "w02.json", "w03.json"]  # w03 saved as stopped (client_error)
    code, client = run_main(home, *LIVE, turns=one_window_turns(3))
    assert code == 0 and len(client.calls) == 6
    assert len(list((home / "e1-answers" / "r1").glob("w*.json"))) == 6


def test_the_run_cap_stops_before_a_window_that_could_break_it(home, capsys):
    args = ["--live", "--max-usd", "0.035", "--profile-id", "us.vendor.model-v1:0",
            "--region", "ca-central-1", "--init-ledger"]  # fmt: skip
    code, _ = run_main(home, *args, turns=one_window_turns(6))
    assert code == 1  # worst case $0.03025 each plus what is spent: the third would break $0.035
    assert len(list((home / "e1-answers" / "r1").glob("w*.json"))) == 2
    assert "run_cap" in capsys.readouterr().out


def test_the_first_client_error_stops_the_run_and_books_the_worst_case(home):
    from agent_eval.bedrock import BedrockError

    class Boom:
        def converse_turn(self, *a):
            raise BedrockError("the Converse call failed: X")

    env = env_of(home)
    code = triage_run.main(
        ["--run-id", "r1", *LIVE, "--init-ledger"],
        client_factory=lambda *a: Boom(),
        tools_factory=lambda rid: triage_loop.bind_tools(rid, impls(RESULT)),
        env=env,
        now=lambda: NOW,  # fmt: skip
    )
    assert code == 1
    stub = json.loads((home / "e1-answers" / "r1" / "w01.json").read_text())
    assert stub["status"] == "stopped" and stub["stop_reason"] == "client_error"
    assert len(list((home / "e1-answers").glob("r1/w*.json"))) == 1  # then the run stopped
    rows = [json.loads(x) for x in (home / live.LEDGER_NAME).read_text().splitlines()][1:]
    assert [r["kind"] for r in rows] == ["reserve", "settle"]  # one try, then stop
    worst = round(triage_run.worst_case_usd(live.Prices()), 6)
    assert rows[0]["cost_usd"] == worst and rows[1]["cost_usd"] == 0.0  # the worst case stays
    assert rows[1]["booked"] == "worst_case_estimate"


def test_the_repeat_needs_first_pass_records_and_uses_its_own_folder(home, capsys):
    assert run_main(home, "--repeat", turns=[])[0] == 2
    run_main(home, *LIVE, "--init-ledger", turns=one_window_turns(6))
    code, client = run_main(home, "--repeat", *LIVE, turns=one_window_turns(5))
    assert code == 0 and len(client.calls) == 10
    assert len(list((home / "e1-answers" / "r1" / "repeat").glob("w*.json"))) == 5
    assert len(list((home / "e1-answers" / "r1").glob("w*.json"))) == 6


def test_worst_case_per_investigation_matches_adr_0032_decision_10():
    p = live.Prices(1.0, 5.0, 0.0)
    assert round(triage_run.worst_case_usd(p), 4) == 0.0275
    assert triage_loop.MAX_IN_TOKENS == 20_000 and triage_loop.MAX_OUT_TOKENS == 1_500
