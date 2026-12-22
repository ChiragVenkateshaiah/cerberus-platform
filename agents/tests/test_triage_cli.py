"""18.8 PR B: `make triage FINDING=<window id>` runs one capped investigation, fail-open. No AWS."""

import json
from datetime import UTC, datetime

import pytest
from triage_helpers import RESULT, ScriptedClient, answer_turn, good_answer, impls, tool_use_turn

from agent_eval import live
from triage import triage_cli, triage_loop

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
WINDOWS = {
    "run_id": "r1",
    "windows": [{"id": "w01", "from": "2026-11-25T08:30Z", "to": "2026-11-25T12:30Z"}],
}
ENV_EXTRA = {
    "RUN_ID": "r1",
    "TRIAGE_PROFILE_ID": "us.vendor.model-v1:0",
    "TRIAGE_REGION": "ca-central-1",
}


@pytest.fixture
def home(tmp_path):
    (tmp_path / "e1-windows" / "r1").mkdir(parents=True)
    (tmp_path / "e1-windows" / "r1" / "windows.json").write_text(json.dumps(WINDOWS))
    live.init_ledger(tmp_path / live.LEDGER_NAME)
    return tmp_path


def run(home, finding="w01", env_extra=None, turns=None, tools=True):
    env = {live.HOME_ENV: str(home), **ENV_EXTRA, **(env_extra or {})}
    client = ScriptedClient(turns or [])
    seen = {}

    def client_factory(profile, region, role):
        seen["args"] = (profile, region, role)
        return client

    code = triage_cli.main(
        [finding],
        env=env,
        tools_factory=(lambda run_id: triage_loop.bind_tools(run_id, impls(RESULT)))
        if tools
        else None,
        client_factory=client_factory,
        now=lambda: NOW,
    )
    return code, client, seen


def ledger_kinds(home):
    lines = (home / live.LEDGER_NAME).read_text().splitlines()[1:]
    return [json.loads(line)["kind"] for line in lines]


@pytest.mark.parametrize("finding", ["", "bad id!", "x" * 200, "a;b", "w01\n"])
def test_a_bad_finding_id_runs_nothing_and_exits_0(home, finding, capsys):
    code, client, _ = run(home, finding)
    assert code == 0 and client.calls == [] and "Nothing was run" in capsys.readouterr().out
    assert ledger_kinds(home) == []


def test_without_the_variables_it_says_what_is_missing(home, capsys):
    code, client, _ = run(home, env_extra={"RUN_ID": ""})
    out = capsys.readouterr().out
    assert code == 0 and "RUN_ID" in out and "TRIAGE_PROFILE_ID" in out and "Nothing was run" in out
    assert client.calls == [] and ledger_kinds(home) == []


def test_one_investigation_prints_the_validated_answer_and_books_the_ledger(home, capsys):
    turns = [tool_use_turn(("series", {"issuer": "p03"})), answer_turn(good_answer())]
    code, client, seen = run(home, turns=turns)
    out = capsys.readouterr().out
    assert code == 0 and len(client.calls) == 2
    assert seen["args"][:2] == ("us.vendor.model-v1:0", "ca-central-1")
    shown = json.loads(out.split(": ", 2)[2])
    assert shown["status"] == "answered" and shown["issuer_cited"] is True
    assert shown["answer"]["issuer"] == "p03" and shown["usage"]["calls"] == 2
    assert ledger_kinds(home) == ["reserve", "settle"]
    assert not (home / "e1-answers").exists()  # no answer record: it never takes an eval slot


@pytest.mark.parametrize("what", ["kill", "no_ledger", "unknown_window", "ceiling"])
def test_the_gates_refuse_and_nothing_is_called(home, what, capsys):
    finding = "w01"
    if what == "kill":
        (home / live.KILL_NAME).write_text("")
    elif what == "no_ledger":
        (home / live.LEDGER_NAME).unlink()
    elif what == "unknown_window":
        finding = "w99"
    else:
        live.append_ledger(
            home / live.LEDGER_NAME,
            {
                "date": "2026-12-01",
                "sweep_id": "x",
                "case_id": "c",
                "kind": "reserve",
                "cost_usd": live.ceiling_for("2026-12"),
            },  # fmt: skip
        )
    code, client, _ = run(home, finding, turns=[])
    assert code == 0 and client.calls == [] and "Nothing was run" in capsys.readouterr().out


def test_a_failure_is_fail_open_and_the_worst_case_stays_booked(home, capsys):
    class Boom:
        def converse_turn(self, *a):
            raise RuntimeError("arn:aws:iam::<ACCOUNT_ID>:role/x secret")

    code = triage_cli.main(
        ["w01"],
        env={live.HOME_ENV: str(home), **ENV_EXTRA},
        tools_factory=lambda run_id: triage_loop.bind_tools(run_id, impls(RESULT)),
        client_factory=lambda *a: Boom(),
        now=lambda: NOW,
    )
    out = capsys.readouterr().out
    assert code == 0 and "arn:" not in out and "secret" not in out and "worst case" in out
    assert ledger_kinds(home) == ["reserve", "settle"]


def test_the_default_tools_without_the_bucket_variable_are_fail_open(home, capsys):
    code, client, _ = run(home, turns=[], tools=False)
    out = capsys.readouterr().out
    assert code == 0 and "not available" in out and "Nothing was run" in out
    assert client.calls == [] and ledger_kinds(home) == []
