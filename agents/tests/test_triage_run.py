"""The capped triage run (plan 18.8): dry run, live gates, ledger, never re-run. No AWS."""

import importlib
import json
import os
import stat
import sys
from datetime import UTC, datetime

import pytest
from triage_helpers import (
    GOOD_MODEL,
    RESULT,
    ScriptedClient,
    answer_turn,
    freeze_root,
    good_answer,
    impls,
    tool_use_turn,
)

from agent_eval import bedrock, live
from triage import freeze, frozen, triage_loop, triage_run, triage_score

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
RUN = "e1-dev-r1"  # a dev run id: the freeze gate lets it through (PR C)
WINDOWS = {
    "run_id": RUN,
    "windows": [
        {"id": f"w{n:02d}", "from": f"2026-11-{24 + n}T08:30Z", "to": f"2026-11-{24 + n}T12:30Z"}
        for n in range(1, 7)
    ],
}


@pytest.fixture
def home(tmp_path):
    (tmp_path / "e1-windows" / RUN).mkdir(parents=True)
    (tmp_path / "e1-windows" / RUN / "windows.json").write_text(json.dumps(WINDOWS))
    return tmp_path


def env_of(home):
    return {live.HOME_ENV: str(home)}


def run_main(home, *argv, turns=None, tools=True, clock=NOW, run=RUN, root=None):
    env = env_of(home)
    client = ScriptedClient(turns or [])
    factory = (lambda pid, region, role: client) if turns is not None else None
    tools_factory = (
        (lambda run_id: triage_loop.bind_tools(run_id, impls(RESULT))) if tools else None
    )
    code = triage_run.main(
        ["--run-id", run, *argv],
        client_factory=factory,
        tools_factory=tools_factory,
        env=env,
        now=lambda: clock,
        root=root,  # fmt: skip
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
    modules = (bedrock, live, triage_loop, triage_run, triage_score, frozen)
    # reload() rebinds every class in place (a new ToolError), and other modules keep the old
    # one: restore each module namespace afterwards so later tests in any order see one class.
    saved = [(m, dict(m.__dict__)) for m in modules]
    try:
        for module in modules:
            importlib.reload(module)
        code, client = run_main(home, tools=False)
    finally:
        for module, namespace in saved:
            module.__dict__.clear()
            module.__dict__.update(namespace)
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
    (home / "e1-windows" / RUN / "windows.json").unlink()
    assert run_main(home, turns=[])[0] == 2
    assert "windows" in capsys.readouterr().err


def test_a_live_run_records_each_window_and_books_the_ledger(home, capsys):
    code, client = run_main(home, *LIVE, "--init-ledger", "--allow-higher-cap",
                            turns=one_window_turns(6))  # fmt: skip
    assert code == 0  # cap 0.25 against about $0.03 worst case each is enough for all six
    recs = sorted((home / "e1-answers" / RUN).glob("w*.json"))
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
    first = json.loads((home / "e1-answers" / RUN / "w01.json").read_text())
    assert first["status"] == "stopped" and first["stop_reason"] == "input_cap_exceeded"
    # a second run (a resume) has nothing left to do and calls nothing
    code2, client2 = run_main(home, *LIVE, turns=[])
    assert code2 == 0 and client2.calls == []
    assert json.loads((home / "e1-answers" / RUN / "w01.json").read_text()) == first


def test_a_resume_runs_only_windows_with_no_record(home):
    run_main(home, *LIVE, "--init-ledger", turns=one_window_turns(2) + [])
    # the script ran dry on window 3: an AssertionError is an internal error and stops the run
    done = sorted(p.name for p in (home / "e1-answers" / RUN).glob("w*.json"))
    assert done == ["w01.json", "w02.json", "w03.json"]  # w03 saved as stopped (client_error)
    code, client = run_main(home, *LIVE, turns=one_window_turns(3))
    assert code == 0 and len(client.calls) == 6
    assert len(list((home / "e1-answers" / RUN).glob("w*.json"))) == 6


def test_the_run_cap_stops_before_a_window_that_could_break_it(home, capsys):
    args = ["--live", "--max-usd", "0.035", "--profile-id", "us.vendor.model-v1:0",
            "--region", "ca-central-1", "--init-ledger"]  # fmt: skip
    code, _ = run_main(home, *args, turns=one_window_turns(6))
    assert code == 1  # worst case $0.03025 each plus what is spent: the third would break $0.035
    assert len(list((home / "e1-answers" / RUN).glob("w*.json"))) == 2
    assert "run_cap" in capsys.readouterr().out


def test_the_first_client_error_stops_the_run_and_books_the_worst_case(home, capsys):
    from agent_eval.bedrock import BedrockError

    class Boom:
        def converse_turn(self, *a):
            raise BedrockError("the Converse call failed: X")

    env = env_of(home)
    code = triage_run.main(
        ["--run-id", RUN, *LIVE, "--init-ledger"],
        client_factory=lambda *a: Boom(),
        tools_factory=lambda rid: triage_loop.bind_tools(rid, impls(RESULT)),
        env=env,
        now=lambda: NOW,  # fmt: skip
    )
    assert code == 1
    assert "stopped on w01: the Converse call failed: X" in capsys.readouterr().err
    stub = json.loads((home / "e1-answers" / RUN / "w01.json").read_text())
    assert stub["status"] == "stopped" and stub["stop_reason"] == "client_error"
    assert len(list((home / "e1-answers").glob(f"{RUN}/w*.json"))) == 1  # then the run stopped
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
    assert len(list((home / "e1-answers" / RUN / "repeat").glob("w*.json"))) == 5
    assert len(list((home / "e1-answers" / RUN).glob("w*.json"))) == 6


def test_worst_case_per_investigation_matches_adr_0032_decision_10():
    p = live.Prices(1.0, 5.0, 0.0)
    assert round(triage_run.worst_case_usd(p), 4) == 0.0275
    assert triage_loop.MAX_IN_TOKENS == 20_000 and triage_loop.MAX_OUT_TOKENS == 1_500


# ---- 18.8 PR C: --limit and the freeze gate -----------------------------------------------------

SEALED = "r1"  # not an e1-dev-* id: the sealed-run rules apply


@pytest.fixture
def sealed_home(home):
    doc = {**WINDOWS, "run_id": SEALED}
    (home / "e1-windows" / SEALED).mkdir(parents=True)
    (home / "e1-windows" / SEALED / "windows.json").write_text(json.dumps(doc))
    return home


def no_side_effects(home, client):
    assert client.calls == []
    assert not (home / live.LEDGER_NAME).exists() and not (home / "e1-answers").exists()


def test_limit_runs_only_the_first_n_pending_windows(home):
    code, client = run_main(home, *LIVE, "--init-ledger", "--limit", "2", turns=one_window_turns(2))
    assert code == 0 and len(client.calls) == 4
    done = sorted(p.name for p in (home / "e1-answers" / RUN).glob("w*.json"))
    assert done == ["w01.json", "w02.json"]
    code, client = run_main(home, *LIVE, "--limit", "1", turns=one_window_turns(1))  # w03 next
    assert code == 0 and len(client.calls) == 2
    assert (home / "e1-answers" / RUN / "w03.json").exists()
    assert not (home / "e1-answers" / RUN / "w04.json").exists()


def test_limit_shows_in_the_dry_run_and_must_be_one_to_eight(home, capsys):
    assert run_main(home, "--limit", "3", tools=False)[0] == 0
    out = capsys.readouterr().out
    assert "to run now: 3" in out
    assert "already recorded: 0" in out  # --limit trims the list; it records nothing
    for bad in ("0", "9", "-1"):
        assert run_main(home, "--limit", bad, tools=False)[0] == 2
    assert "--limit must be from 1 to 8" in capsys.readouterr().err


def test_the_dry_run_prints_the_freeze_status_and_nothing_else_happens(home, capsys):
    code, client = run_main(home, tools=False)
    out = capsys.readouterr().out
    assert code == 0 and "freeze: state draft, no drift" in out
    no_side_effects(home, client)


def test_a_dev_id_is_allowed_in_draft_and_with_drift(home, tmp_path, capsys):
    root = freeze_root(tmp_path / "root")  # draft, placeholders
    code, _ = run_main(home, *LIVE, "--init-ledger", turns=one_window_turns(6), root=root)
    assert code == 0 and "state draft" in capsys.readouterr().out
    with (root / "agents/triage/triage_loop.py").open("a", encoding="utf-8") as fh:
        fh.write("# drift\n")
    (home / "e1-answers" / RUN / "w01.json").unlink()
    code, client = run_main(home, *LIVE, turns=one_window_turns(1), root=root)
    assert code == 0 and len(client.calls) == 2
    assert "DRIFT in loop, freeze_hash" in capsys.readouterr().out


def test_a_sealed_id_is_refused_in_draft(sealed_home, tmp_path, capsys):
    root = freeze_root(tmp_path / "root", models=[GOOD_MODEL])
    code, client = run_main(sealed_home, *LIVE, "--init-ledger", turns=[], run=SEALED, root=root)
    assert code == 2 and "not frozen" in capsys.readouterr().err
    no_side_effects(sealed_home, client)


def test_a_sealed_id_is_refused_on_hash_drift(sealed_home, tmp_path, capsys):
    root = freeze_root(tmp_path / "root", models=[GOOD_MODEL], state="frozen")
    with (root / "agents/triage/triage_score.py").open("a", encoding="utf-8") as fh:
        fh.write("# drift\n")
    code, client = run_main(sealed_home, *LIVE, "--init-ledger", turns=[], run=SEALED, root=root)
    assert code == 2 and "drift" in capsys.readouterr().err
    no_side_effects(sealed_home, client)


def test_a_sealed_id_is_refused_for_a_profile_or_region_not_in_the_models(
    sealed_home, tmp_path, capsys
):
    root = freeze_root(tmp_path / "root", models=[GOOD_MODEL], state="frozen")
    for profile, region in (("us.vendor.other-v1:0", "ca-central-1"),
                            ("us.vendor.model-v1:0", "us-east-1")):  # fmt: skip
        args = ["--live", "--max-usd", "0.25", "--profile-id", profile, "--region", region,
                "--init-ledger"]  # fmt: skip
        code, client = run_main(sealed_home, *args, turns=[], run=SEALED, root=root)
        assert code == 2 and "not the frozen one" in capsys.readouterr().err
        no_side_effects(sealed_home, client)


def test_a_sealed_id_with_a_hand_frozen_placeholder_file_is_refused(sealed_home, tmp_path, capsys):
    root = freeze_root(tmp_path / "root")
    path = freeze.path_of(root)
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["state"] = "frozen"
    path.write_text(freeze.dumps(doc), encoding="utf-8")
    args = ["--live", "--max-usd", "0.25", "--profile-id", "UNSET", "--region", "UNSET"]
    code, client = run_main(sealed_home, *args, "--init-ledger", turns=[], run=SEALED, root=root)
    assert code == 2
    no_side_effects(sealed_home, client)


def test_a_sealed_id_passes_the_gate_when_frozen_and_matching(sealed_home, tmp_path):
    root = freeze_root(tmp_path / "root", models=[GOOD_MODEL], state="frozen")
    code, client = run_main(sealed_home, *LIVE, "--init-ledger", "--allow-higher-cap",
                            turns=one_window_turns(6), run=SEALED, root=root)  # fmt: skip
    assert code == 0 and len(client.calls) == 12


def test_a_missing_freeze_file_refuses_a_sealed_id(sealed_home, tmp_path, capsys):
    code, client = run_main(sealed_home, *LIVE, "--init-ledger", turns=[], run=SEALED,
                            root=tmp_path / "empty")  # fmt: skip
    assert code == 2
    no_side_effects(sealed_home, client)


def test_a_sealed_id_cannot_use_limit_or_repeat(sealed_home, tmp_path, capsys):
    root = freeze_root(tmp_path / "root", models=[GOOD_MODEL], state="frozen")
    for extra in (["--limit", "2"], ["--repeat"]):
        code, client = run_main(sealed_home, *extra, *LIVE, "--init-ledger", turns=[],
                                run=SEALED, root=root)  # fmt: skip
        assert code == 2 and "e1-dev-* run ids only" in capsys.readouterr().err
        no_side_effects(sealed_home, client)
    assert run_main(sealed_home, "--limit", "2", tools=False, run=SEALED, root=root)[0] == 2


def test_the_default_role_is_the_customer_root_triage_role_not_the_ops_agent(home):
    from triage import triage_run

    args = triage_run.parse_args(["--run-id", RUN])
    assert args.role_name == "cerberus-kelvora-triage-agent"


def test_the_error_name_adds_a_plain_aws_error_code_and_nothing_else():
    from agent_eval.bedrock import _error_name

    class E(Exception):
        def __init__(self, code):
            self.response = {"Error": {"Code": code, "Message": "arn:aws:iam::1:role/x"}}

    assert _error_name(E("AccessDeniedException")) == "E (AccessDeniedException)"
    assert _error_name(E("bad code with arn:aws:x")) == "E"  # not a plain word: dropped
    assert _error_name(ValueError("x")) == "ValueError"


def test_the_aws_message_shows_only_when_asked_and_is_masked(monkeypatch):
    from agent_eval.bedrock import _error_name

    message = "bad id arn:aws:bedrock:us-east-1:123456789012:x 123456789012"

    class E(Exception):
        response = {"Error": {"Code": "ValidationException", "Message": message}}

    monkeypatch.delenv("CERBERUS_AI_SHOW_ERROR", raising=False)
    assert _error_name(E()) == "E (ValidationException)"
    monkeypatch.setenv("CERBERUS_AI_SHOW_ERROR", "1")
    out = _error_name(E())
    assert "bad id <arn> <account>" in out and "1234" not in out and "arn:aws" not in out


def test_sidecar_content_folder_and_file_modes(tmp_path):
    timings = {"model_calls": [1200, 750], "tools": {"t1": 300}}
    path = triage_run.write_latency(tmp_path, "w01", timings)
    assert path == tmp_path / "latency" / "w01.json"
    assert json.loads(path.read_text(encoding="utf-8")) == {
        "schema": 1,
        "window_id": "w01",
        "latency_ms": timings,
    }
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert stat.S_IMODE((tmp_path / "latency").stat().st_mode) == 0o700
    assert not list((tmp_path / "latency").glob("*.tmp"))


def test_a_leftover_tmp_file_with_a_loose_mode_is_replaced_at_0600(tmp_path):
    folder = tmp_path / "latency"
    folder.mkdir(mode=0o700)
    (folder / "w01.tmp").write_text("old")
    (folder / "w01.tmp").chmod(0o644)
    path = triage_run.write_latency(tmp_path, "w01", {"model_calls": [5], "tools": {}})
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert json.loads(path.read_text())["latency_ms"] == {"model_calls": [5], "tools": {}}


def test_hostile_values_are_clamped_or_dropped(tmp_path):
    doc = triage_run.latency_doc(
        "w01",
        {
            "model_calls": [-5, 3_600_001, True, 1.5, float("nan"), "7"],
            "tools": {
                "t1": 9_999_999,
                "t2": True,
                "t3": 2.5,
                "x" * 41: 1,
                "bad\n": 4,
                7: 5,
                "é": 6,
                "": 7,
            },
        },
    )
    assert doc["latency_ms"] == {
        "model_calls": [0, 3_600_000],
        "tools": {"t1": 3_600_000, "x" * 40: 1},
    }


def test_the_bounds_keep_six_model_calls_and_eighteen_tools(tmp_path):
    doc = triage_run.latency_doc(
        "w01",
        {"model_calls": [1] * 10, "tools": {f"t{n}": 1 for n in range(30)}},
    )
    assert len(doc["latency_ms"]["model_calls"]) == 6
    assert len(doc["latency_ms"]["tools"]) == 18


@pytest.mark.parametrize(
    "timings",
    [None, "x", [], {}, {"model_calls": [], "tools": {}}, {"model_calls": "1", "tools": 2}],
)
def test_no_usable_latency_writes_nothing(tmp_path, timings):
    assert triage_run.write_latency(tmp_path, "w01", timings) is None
    assert not (tmp_path / "latency").exists()


def test_a_live_run_writes_one_sidecar_per_window_and_the_records_are_unchanged(home, capsys):
    code, client = run_main(home, *LIVE, "--init-ledger", "--allow-higher-cap",
                            turns=one_window_turns(6))  # fmt: skip
    assert code == 0
    base = home / "e1-answers" / RUN
    assert len(list(base.glob("w*.json"))) == 6
    sidecars = sorted((base / "latency").glob("w*.json"))
    assert [p.name for p in sidecars] == [f"w{n:02d}.json" for n in range(1, 7)]
    doc = json.loads(sidecars[0].read_text())
    assert set(doc) == {"schema", "window_id", "latency_ms"}
    assert len(doc["latency_ms"]["model_calls"]) == 2
    assert list(doc["latency_ms"]["tools"]) == ["t1"]
    assert all(type(ms) is int and 0 <= ms <= 3_600_000 for ms in doc["latency_ms"]["model_calls"])
    rec = json.loads((base / "w01.json").read_text())
    assert set(rec) == {"schema", "window_id", "status", "stop_reason", "raw_answer",
                        "transcript", "usage"}  # fmt: skip
    assert len(client.calls) == 12


@pytest.mark.parametrize("exc", [OSError("disk full"), RuntimeError("odd")])
def test_a_failed_sidecar_write_keeps_the_saved_record(home, monkeypatch, capsys, exc):
    def broken(*args, **kwargs):
        raise exc

    monkeypatch.setattr(triage_run, "write_latency", broken)
    code, _ = run_main(home, *LIVE, "--init-ledger", "--allow-higher-cap",
                       turns=one_window_turns(6))  # fmt: skip
    base = home / "e1-answers" / RUN
    assert code == 0 and len(list(base.glob("w*.json"))) == 6
    assert "latency not written for w01" in capsys.readouterr().err


TIMINGS = {"model_calls": [1200, 750], "tools": {"t1": 300}}


def test_a_planted_symlink_at_the_tmp_name_is_removed_not_followed(tmp_path):
    victim = tmp_path / "victim.txt"
    victim.write_text("keep")
    folder = tmp_path / "latency"
    folder.mkdir(mode=0o700)
    (folder / "w01.tmp").symlink_to(victim)
    path = triage_run.write_latency(tmp_path, "w01", TIMINGS)
    assert victim.read_text() == "keep"  # the target is never written
    assert path.is_file() and not path.is_symlink()
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert not (folder / "w01.tmp").exists()


def test_a_symlinked_latency_folder_is_refused_and_nothing_is_written_outside(tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    base = tmp_path / "base"
    base.mkdir()
    (base / "latency").symlink_to(outside, target_is_directory=True)
    with pytest.raises(OSError, match="not a real folder"):
        triage_run.write_latency(base, "w01", TIMINGS)
    assert list(outside.iterdir()) == []


def test_an_existing_folder_with_mode_0777_is_tightened_to_0700(tmp_path):
    folder = tmp_path / "latency"
    folder.mkdir()
    folder.chmod(0o777)
    path = triage_run.write_latency(tmp_path, "w01", TIMINGS)
    assert stat.S_IMODE(folder.stat().st_mode) == 0o700
    assert stat.S_IMODE(path.stat().st_mode) == 0o600


@pytest.mark.parametrize("window_id", ["../w01", "w1", "w01/../x", "W01", ""])
def test_a_bad_window_id_is_refused_and_nothing_is_written(tmp_path, window_id):
    with pytest.raises(ValueError):
        triage_run.write_latency(tmp_path, window_id, TIMINGS)
    assert not (tmp_path / "latency").exists() and not (tmp_path.parent / "x.json").exists()


def test_a_failed_write_removes_the_tmp_file(tmp_path, monkeypatch):
    def broken(src, dst):
        raise OSError("no rename")

    monkeypatch.setattr(os, "replace", broken)
    with pytest.raises(OSError, match="no rename"):
        triage_run.write_latency(tmp_path, "w01", TIMINGS)
    assert list((tmp_path / "latency").iterdir()) == []
