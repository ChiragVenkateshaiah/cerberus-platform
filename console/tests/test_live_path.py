"""The live path of the investigator (ADR 0039 D5 to D8; plan 21.11e, Opus pass 2026-12-25 items
1 to 3, 14 and 15). Offline: a stub runtime and temp folders. No AWS, no network, and no real
profile id or price: the values here are the test's own.

Covers: the committed prices and profile id and the reduced owner file (D5); the first-eval route
with no eval row, the run record and its hashes (item 1); the runtime config check (item 2); the
AI home guard and the default kill switch (item 3); the eval lock (item 1).
"""

import contextlib
import hashlib
import json
import os
import shutil
import stat
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

# The live path imports the investigator app (pydantic). The plain console step has no app
# packages, so it skips this file; the strict step sets CERBERUS_REQUIRE_APP.
if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
# ruff: noqa: E402  (the imports below need the agents and console paths)
from cerberus_core import ledger
from cerberus_core.errors import CallRefused
from cerberus_core.gate import GatedAdapter
from fake_bedrock import (
    TEST_DAY_EPOCH,
    StubRegions,
    StubRuntime,
    full_gates,
    pin_spend_clock,
    runtime_config,
    text_reply,
)

from cerberus_investigator import app as inv_app
from cerberus_investigator import bedrock_adapter as adapter_mod
from cerberus_investigator import live_guard, model_catalog, prompt
from cerberus_investigator.store import Store
from eval_inv import __main__ as eval_main
from eval_inv import record, runner

KEY = "stub-model"
TODAY = "2026-12-25"
HISTORY = [{"role": "user", "text": "Which runs failed?"}]
WINDOW = (("2026-12-01", "2026-12-31"),)
ANSWER = "Two runs failed."


@pytest.fixture(autouse=True)
def spend_clock_is_december(monkeypatch):
    """The ledger month is 2026-12 (the table). See fake_bedrock.pin_spend_clock."""
    pin_spend_clock(monkeypatch)


@pytest.fixture(autouse=True)
def money_ok_for_today(monkeypatch):
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", WINDOW)
    monkeypatch.setattr(model_catalog, "utc_today", lambda: TODAY)


@pytest.fixture(autouse=True)
def home_and_runs_in_temp(tmp_path, monkeypatch):
    """The live path reads ~/.cerberus and the run records: both are temp folders in tests."""
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()
    monkeypatch.setattr(model_catalog, "RUNS_DIR", tmp_path / "runs")


@pytest.fixture
def rules_sha():
    return runner.load_rules()[1]


def _factories(tmp_path, rules_sha, runtime, **kw):
    """The offered factories of the stub model, from the committed-format files of this test."""
    paths = full_gates(
        tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, **kw
    )
    offered = adapter_mod.offered_factories(
        StubRegions({"us-east-1": runtime}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
    )
    return offered, paths


def _live_turn(tmp_path, rules_sha, runtime):
    offered, paths = _factories(tmp_path, rules_sha, runtime)
    return offered[KEY].for_session("session-a"), paths


def _call(gated):
    return gated.complete(prompt.PROMPT, HISTORY, [], 1024, session="s", turn=1)


def _eval_setup(monkeypatch, tmp_path, rules_sha, runtime, **kw):
    """The committed and row files as `eval_inv` reads them, in a temp investigator folder."""
    paths = full_gates(
        tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, **kw
    )
    folder = tmp_path / "investigator"
    folder.mkdir(exist_ok=True)
    shutil.copy(paths["committed"], folder / model_catalog.COMMITTED_FILE)
    shutil.copy(paths["rows"], folder / model_catalog.ROWS_FILE)
    monkeypatch.setattr(eval_main, "INVESTIGATOR", folder)
    monkeypatch.setattr(eval_main, "RUNTIME_FOR", StubRegions({"us-east-1": runtime}))
    return paths, folder


def _result(case_id, kind, passed=True):
    return runner.Result(
        case_id=case_id,
        kind=kind,
        rule="stub-rule",
        passed=passed,
        outcome="turn_done",
        reasons=(),
        cited=0,
        expected=0,
        model_calls=1,
        tool_calls=0,
        tool_results=0,
        tool_refused=0,
        max_input_tokens=0,
        transcript_sha256="0" * 64,
    )


def _summary(rules_sha):
    results = tuple(_result(f"s{i}", "session") for i in range(20)) + (_result("i1", "injection"),)
    return runner.Summary(
        results=results, prompt_sha256=prompt.PROMPT_SHA256, rules_sha256=rules_sha
    )


# ---- D5: the committed profile id and prices, and the reduced owner file -------------------


def test_the_owner_file_keeps_only_the_region_choice_and_the_limits(tmp_path):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha="0" * 64)
    owner = model_catalog.read_owner_config(paths["ai_home"] / model_catalog.OWNER_FILE)
    assert set(owner[KEY]) == {"source_region", "region_reason", "max_usd", "canada_confirmed"}


def test_the_route_takes_the_committed_prices_and_profile_id(tmp_path, rules_sha):
    """The route reads the committed prices and profile id. The owner file cannot carry either."""
    offered, _ = _factories(tmp_path, rules_sha, StubRuntime(), prices=(2.5, 7.5))
    route = offered[KEY].route
    assert (route["price_in"], route["price_out"], route["profile_id"]) == (
        2.5,
        7.5,
        "us.stub.model-v1:0",
    )


@pytest.mark.parametrize(
    "missing", ["profile_id", "corpus_sha256", "record_sha256", "house_rules_sha256"]
)
def test_a_row_without_a_hash_or_profile_id_key_is_refused(tmp_path, rules_sha, missing):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    rows = json.loads(paths["rows"].read_text())
    del rows["rows"][0][missing]
    paths["rows"].write_text(json.dumps(rows))
    with pytest.raises(model_catalog.ConfigRefused):
        model_catalog.read_rows(paths["rows"])


def test_a_row_with_a_null_profile_id_is_refused(tmp_path, rules_sha):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    rows = json.loads(paths["rows"].read_text())
    rows["rows"][0]["profile_id"] = None
    paths["rows"].write_text(json.dumps(rows))
    with pytest.raises(model_catalog.ConfigRefused):
        model_catalog.read_rows(paths["rows"])


def test_a_row_for_another_profile_or_corpus_is_not_offered(tmp_path, rules_sha):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    rows = json.loads(paths["rows"].read_text())
    rows["rows"][0]["profile_id"] = "us.other.model-v1:0"
    paths["rows"].write_text(json.dumps(rows))
    offered = adapter_mod.offered_factories(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
    )
    assert offered == {}


def test_a_bad_committed_value_fails_the_whole_catalog_load_closed(tmp_path, rules_sha):
    """A committed price that is not a number refuses the catalog, so no model is offered."""
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    committed = json.loads(paths["committed"].read_text())
    committed["models"][0]["price_in"] = "1.0"
    paths["committed"].write_text(json.dumps(committed))
    offered = adapter_mod.offered_factories(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
    )
    assert offered == {}
    with pytest.raises(model_catalog.ConfigRefused):
        model_catalog.read_committed(paths["committed"])


def test_the_corpus_hash_is_read_from_the_committed_files(tmp_path):
    """The corpus hash comes from the files at load time. It is not a value a row can choose."""
    corpus = tmp_path / "corpus"
    corpus.mkdir()
    (corpus / "sessions.json").write_bytes(b"one")
    (corpus / "injection.json").write_bytes(b"two")
    expected = hashlib.sha256()
    for name, data in (("sessions.json", b"one"), ("injection.json", b"two")):
        expected.update(name.encode() + b"\n" + str(len(data)).encode() + b"\n" + data)
    assert model_catalog.corpus_sha256(corpus) == expected.hexdigest()
    (corpus / "injection.json").write_bytes(b"three")
    assert model_catalog.corpus_sha256(corpus) != expected.hexdigest()


def test_the_committed_corpus_hash_is_the_repo_corpus():
    real = model_catalog.corpus_sha256()
    assert len(real) == 64 and real == model_catalog.corpus_sha256(model_catalog.CORPUS_DIR)


# ---- item 1: the first eval route (no row), the run record and the eval lock --------------


def test_the_eval_route_needs_no_eval_row(tmp_path, rules_sha):
    paths = full_gates(
        tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, passing_row=False
    )
    routes = adapter_mod.eval_routes(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
    )
    assert list(routes) == [KEY]
    assert routes[KEY].route["eval_status"] == "eval-run"
    offered, _ = _factories(tmp_path, rules_sha, StubRuntime(), passing_row=False)
    assert offered == {}, "the server path still needs the row"


def test_the_eval_route_is_refused_outside_the_money_ok_window(tmp_path, rules_sha, monkeypatch):
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", (("2026-12-01", "2026-12-02"),))
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    routes = adapter_mod.eval_routes(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
    )
    assert routes == {}


@pytest.mark.parametrize(
    "prices, profile", [((None, None), "us.stub.model-v1:0"), ((1.0, 1.0), None)]
)
def test_the_eval_route_is_refused_without_a_committed_price_or_profile(
    tmp_path, rules_sha, prices, profile
):
    paths = full_gates(
        tmp_path,
        key=KEY,
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
        prices=prices,
        profile_id=profile,
    )
    routes = adapter_mod.eval_routes(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
    )
    assert routes == {}


def test_the_eval_route_refuses_an_ai_home_that_is_not_the_default(tmp_path, rules_sha):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    shutil.copy2(paths["ai_home"] / model_catalog.OWNER_FILE, elsewhere / model_catalog.OWNER_FILE)
    routes = adapter_mod.eval_routes(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=elsewhere,
        committed_path=paths["committed"],
        rows_path=paths["rows"],
    )
    assert routes == {}


def test_the_eval_route_for_a_call_books_the_reserve_and_the_settle(tmp_path, rules_sha):
    runtime = StubRuntime([text_reply(ANSWER, usage=(10, 5))])
    paths = full_gates(
        tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, passing_row=False
    )
    factory = adapter_mod.eval_routes(
        StubRegions({"us-east-1": runtime}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
    )[KEY]
    gated = factory.for_session("case-1")
    assert type(gated) is GatedAdapter
    answer = gated.complete(prompt.PROMPT, HISTORY, [], 1024, session="case-1", turn=1)
    assert answer.text == ANSWER
    kinds = [
        json.loads(line)["kind"]
        for line in (paths["ai_home"] / ledger.LEDGER_NAME).read_text().splitlines()[1:]
    ]
    assert kinds == ["reserve", "settle"]


def test_a_live_eval_refuses_when_the_record_of_today_exists(tmp_path, rules_sha, monkeypatch):
    paths, _ = _eval_setup(monkeypatch, tmp_path, rules_sha, StubRuntime())
    out = tmp_path / "records-out"
    out.mkdir()
    (out / model_catalog.record_name(TODAY)).write_text("{}\n")
    monkeypatch.setattr(eval_main.runner, "run_corpus", lambda *a, **k: pytest.fail("no run"))
    env = {"CERBERUS_MONEY_OK": TODAY}
    assert eval_main.main(["--model", KEY, "--live"], env=env, records_dir=out) == 2


def test_a_live_eval_refuses_while_another_run_holds_the_lock(
    tmp_path, rules_sha, monkeypatch, capsys
):
    _eval_setup(monkeypatch, tmp_path, rules_sha, StubRuntime())
    monkeypatch.setattr(eval_main.runner, "run_corpus", lambda *a, **k: pytest.fail("no run"))
    home = Path.home() / ".cerberus"
    with live_guard.eval_lock(home):
        env = {"CERBERUS_MONEY_OK": TODAY}
        assert (
            eval_main.main(["--model", KEY, "--live"], env=env, records_dir=tmp_path / "out") == 2
        )
    assert "eval_running" in capsys.readouterr().err


def test_a_live_eval_writes_one_record_and_leaves_the_rows_file_alone(
    tmp_path, rules_sha, monkeypatch, capsys
):
    _, folder = _eval_setup(monkeypatch, tmp_path, rules_sha, StubRuntime([text_reply(ANSWER)]))
    rows_before = (folder / model_catalog.ROWS_FILE).read_bytes()
    out = tmp_path / "out"

    def one_case_then_summary(adapter_for, **_kwargs):
        gated = adapter_for(SimpleNamespace(id="case-1"))
        gated.complete(prompt.PROMPT, HISTORY, [], 1024, session="case-1", turn=1)
        return _summary(rules_sha)

    monkeypatch.setattr(eval_main.runner, "run_corpus", one_case_then_summary)
    # The stub answer is the only text: it must not reach the record.
    env = {"CERBERUS_MONEY_OK": TODAY}
    code = eval_main.main(["--model", KEY, "--live"], env=env, records_dir=out)
    assert code == 0
    path = out / model_catalog.record_name(TODAY)
    body = json.loads(path.read_text())
    text = path.read_text()
    assert ANSWER not in text and "arn:" not in text.lower()
    assert "record_sha256" not in body["proposed_row"]
    assert body["proposed_row"]["sessions_total"] == 20
    assert body["proposed_row"]["injection_passed"] is True
    assert body["proposed_row"]["profile_id"] == "us.stub.model-v1:0"
    assert body["source_region"] == "us-east-1" and body["region_reason"] == "canada_not_confirmed"
    digest = model_catalog.record_sha256(out, TODAY)
    assert f"sha256 {digest}" in capsys.readouterr().out
    assert (folder / model_catalog.ROWS_FILE).read_bytes() == rows_before


def test_the_record_round_trip_is_offered_once_the_owner_commits_the_row(tmp_path, rules_sha):
    """The proposed row plus its record_sha256 is a passing row: the server offers the model."""
    paths = full_gates(
        tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, passing_row=False
    )
    body = record.build_record(
        run_id="r1",
        day=TODAY,
        route=adapter_mod.eval_routes(
            StubRegions({"us-east-1": StubRuntime()}),
            ai_home=paths["ai_home"],
            committed_path=paths["committed"],
            rows_path=paths["rows"],
        )[KEY].route,
        summary=_summary(rules_sha),
        ledger_micro=0,
        corpus_sha=model_catalog.corpus_sha256(),
    )
    (paths["records"] / model_catalog.record_name(TODAY)).unlink()  # full_gates wrote a stub
    _, digest = record.write_run_record(paths["records"], body)
    row = dict(body["proposed_row"], record_sha256=digest)
    routes = model_catalog.offered_routes(
        model_catalog.read_committed(paths["committed"]),
        [row],
        model_catalog.read_owner_config(paths["ai_home"] / model_catalog.OWNER_FILE),
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
        rows_path=paths["rows"],
        corpus_sha=model_catalog.corpus_sha256(),
        records_dir=paths["records"],
    )
    assert list(routes) == [KEY]


def test_a_changed_record_file_blocks_the_row(tmp_path, rules_sha):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    (paths["records"] / model_catalog.record_name(TODAY)).write_text("changed\n")
    offered = adapter_mod.offered_factories(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
    )
    assert offered == {}


def test_a_second_record_for_the_same_day_is_refused(tmp_path):
    body = {"date": TODAY, "model": KEY, "cases": []}
    record.write_run_record(tmp_path / "out", body)
    with pytest.raises(FileExistsError):
        record.write_run_record(tmp_path / "out", body)


def test_a_record_written_after_the_first_check_stops_the_run_before_any_call(
    tmp_path, rules_sha, monkeypatch
):
    """Another run writes today's record between the first check and the lock: no run starts."""
    _eval_setup(monkeypatch, tmp_path, rules_sha, StubRuntime())
    out = tmp_path / "out"
    out.mkdir()
    real_lock = live_guard.eval_lock

    @contextlib.contextmanager
    def lock_after_a_record_appears(home):
        (out / model_catalog.record_name(TODAY)).write_text("{}\n")
        with real_lock(home):
            yield

    monkeypatch.setattr(eval_main.live_guard, "eval_lock", lock_after_a_record_appears)
    monkeypatch.setattr(eval_main.runner, "run_corpus", lambda *a, **k: pytest.fail("no run"))
    env = {"CERBERUS_MONEY_OK": TODAY}
    assert eval_main.main(["--model", KEY, "--live"], env=env, records_dir=out) == 2
    assert [p.name for p in out.iterdir()] == [model_catalog.record_name(TODAY)]


@pytest.mark.parametrize("failing_call", ["fsync", "link"])
def test_a_failed_record_write_leaves_no_partial_final_file(tmp_path, monkeypatch, failing_call):
    """A write that fails midway (before the sync, or at the publish) leaves no final record and
    no temp file."""
    body = {"date": TODAY, "model": KEY, "cases": []}

    def disk_full(*_args, **_kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(record.os, failing_call, disk_full)
    with pytest.raises(OSError):
        record.write_run_record(tmp_path / "out", body)
    assert list((tmp_path / "out").iterdir()) == []


def test_a_record_write_never_overwrites_an_existing_record(tmp_path):
    out = tmp_path / "out"
    out.mkdir()
    final = out / model_catalog.record_name(TODAY)
    final.write_text("first\n")
    with pytest.raises(FileExistsError):
        record.write_run_record(out, {"date": TODAY, "model": KEY, "cases": []})
    assert final.read_text() == "first\n"
    assert [p.name for p in out.iterdir()] == [final.name]


def test_a_record_write_leaves_only_the_final_file(tmp_path):
    out = tmp_path / "out"
    path, digest = record.write_run_record(out, {"date": TODAY, "model": KEY, "cases": []})
    assert [p.name for p in out.iterdir()] == [path.name]
    assert hashlib.sha256(path.read_bytes()).hexdigest() == digest


def test_the_factory_needs_its_ai_home_as_an_argument(tmp_path):
    with pytest.raises(TypeError):
        adapter_mod.BedrockAdapterFactory({}, None)


def _home_cannot_be_found(monkeypatch):
    def no_home():
        raise RuntimeError("no home")

    monkeypatch.setattr(live_guard.Path, "home", no_home)


def test_a_home_that_cannot_be_found_is_a_fixed_ai_home_refusal(monkeypatch):
    _home_cannot_be_found(monkeypatch)
    with pytest.raises(live_guard.LiveRefused) as caught:
        live_guard.expected_home()
    assert caught.value.reason == "ai_home"


def test_the_eval_routes_are_empty_when_the_home_cannot_be_found(tmp_path, rules_sha, monkeypatch):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    _home_cannot_be_found(monkeypatch)
    routes = adapter_mod.eval_routes(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
    )
    assert routes == {}


def test_check_live_refuses_when_the_home_cannot_be_found(tmp_path, rules_sha, monkeypatch):
    paths = full_gates(
        tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, passing_row=False
    )
    factory = adapter_mod.eval_routes(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
    )[KEY]
    _home_cannot_be_found(monkeypatch)
    with pytest.raises(live_guard.LiveRefused) as caught:
        factory.check_live()
    assert caught.value.reason == "ai_home"


def test_the_ledger_total_counts_every_row_in_micro_dollars(tmp_path, monkeypatch):
    home = tmp_path / "ai"
    monkeypatch.setenv("CERBERUS_AI_HOME", str(home))
    res = ledger.reserve(
        "s", 1, 0.05, TEST_DAY_EPOCH, KEY, "us-east-1", "canada_not_confirmed", ai_home=home
    )
    ledger.settle(res, 0.02)
    assert record.ledger_total_micro(home) == 20000
    assert record.ledger_total_micro(tmp_path / "absent") == 0


def test_the_eval_lock_is_held_and_then_released(tmp_path):
    home = tmp_path / "ai"
    assert live_guard.eval_running(home) is False
    with live_guard.eval_lock(home):
        assert live_guard.eval_running(home) is True
    assert live_guard.eval_running(home) is False


def test_a_second_eval_lock_is_refused_at_once(tmp_path):
    home = tmp_path / "ai"
    with live_guard.eval_lock(home):
        with pytest.raises(live_guard.LiveRefused) as caught:
            with live_guard.eval_lock(home):
                pass
        assert caught.value.reason == "eval_running"


def test_a_symlink_lock_file_is_refused_and_counts_as_held(tmp_path):
    home = tmp_path / "ai"
    home.mkdir()
    target = tmp_path / "elsewhere.lock"
    target.write_text("")
    os.symlink(target, home / live_guard.EVAL_LOCK_NAME)
    with pytest.raises(live_guard.LiveRefused):
        with live_guard.eval_lock(home):
            pass
    assert live_guard.eval_running(home) is True


def test_the_server_refuses_a_live_turn_while_an_eval_run_holds_the_lock(tmp_path, rules_sha):
    offered, paths = _factories(tmp_path, rules_sha, StubRuntime([text_reply(ANSWER)]))
    inv = inv_app.Investigator("c3" * 32, Store(tmp_path / "state"), live_models=offered)
    state = inv_app._Session()
    with live_guard.eval_lock(paths["ai_home"]):
        with pytest.raises(inv_app.Refuse):
            inv._adapter_for(KEY, state, "session-1")
    adapter = inv._adapter_for(KEY, state, "session-1")
    assert type(adapter) is GatedAdapter


# ---- item 2: the runtime reports one attempt and the two timeouts -------------------------


def test_the_required_retry_and_timeout_values_are_one_five_and_thirty():
    assert adapter_mod.RUNTIME_ATTEMPTS == 1
    assert adapter_mod.CONNECT_TIMEOUT == 5
    assert adapter_mod.READ_TIMEOUT == 30
    assert vars(runtime_config()) == {"max_attempts": 1, "connect_timeout": 5, "read_timeout": 30}


@pytest.mark.parametrize(
    "over",
    [
        {"max_attempts": 2},
        {"max_attempts": 0},
        {"max_attempts": True},  # a bool is not a count
        {"max_attempts": 1.0},  # a float is not a count
        {"max_attempts": "1"},
        {"connect_timeout": 6},
        {"connect_timeout": 5.0},
        {"connect_timeout": "5"},
        {"read_timeout": 60},
        {"read_timeout": 30.0},
        {"read_timeout": True},
        {"read_timeout": None},
    ],
)
def test_a_runtime_with_a_wrong_retry_or_timeout_value_is_refused_before_the_call(
    tmp_path, rules_sha, over
):
    runtime = StubRuntime([text_reply(ANSWER)], config=runtime_config(**over))
    gated, _ = _live_turn(tmp_path, rules_sha, runtime)
    with pytest.raises(adapter_mod.AdapterError) as caught:
        _call(gated)
    assert caught.value.code == "no_runtime"
    assert runtime.requests == []


def test_a_runtime_with_no_config_is_refused_before_the_call(tmp_path, rules_sha):
    class NoConfig:
        def __init__(self):
            self.calls = 0

        def converse(self, **_kwargs):
            self.calls += 1
            return text_reply(ANSWER)

    runtime = NoConfig()
    gated, _ = _live_turn(tmp_path, rules_sha, runtime)
    with pytest.raises(adapter_mod.AdapterError) as caught:
        _call(gated)
    assert caught.value.code == "no_runtime"
    assert runtime.calls == 0


def test_the_right_retry_and_timeout_values_make_the_call(tmp_path, rules_sha):
    runtime = StubRuntime([text_reply(ANSWER)])
    gated, _ = _live_turn(tmp_path, rules_sha, runtime)
    assert _call(gated).text == ANSWER
    assert len(runtime.requests) == 1


# ---- item 3: the AI home is ~/.cerberus, and the default kill switch --------------------


def test_the_live_home_is_the_default_home_only(tmp_path):
    live_guard.check_home(Path.home() / ".cerberus")
    with pytest.raises(live_guard.LiveRefused) as caught:
        live_guard.check_home(tmp_path / "other")
    assert caught.value.reason == "ai_home"


def test_a_symlink_to_the_default_home_is_the_same_home(tmp_path):
    real = Path.home() / ".cerberus"
    real.mkdir(parents=True, exist_ok=True)
    link = tmp_path / "linked-home"
    os.symlink(real, link)
    live_guard.check_home(link)


def test_an_ai_home_elsewhere_offers_no_model(tmp_path, rules_sha):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    shutil.copy2(paths["ai_home"] / model_catalog.OWNER_FILE, elsewhere / model_catalog.OWNER_FILE)
    offered = adapter_mod.offered_factories(
        StubRegions({"us-east-1": StubRuntime()}),
        ai_home=elsewhere,
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules_sha,
    )
    assert offered == {}


def test_the_default_kill_switch_file_refuses_a_live_call(tmp_path, rules_sha):
    """The core checks `<ai_home>/.ai-off` on every call. On the default home that is the default
    file, so a live call is refused before the runtime is used."""
    (Path.home() / ".cerberus").mkdir(parents=True, exist_ok=True)
    (Path.home() / ".cerberus" / ".ai-off").touch()
    runtime = StubRuntime([text_reply(ANSWER)])
    gated, _ = _live_turn(tmp_path, rules_sha, runtime)
    with pytest.raises(CallRefused) as caught:
        _call(gated)
    assert caught.value.reason == "ai_off"
    assert runtime.requests == []


def test_the_owner_file_mode_is_still_read_as_owner_only(tmp_path, rules_sha):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    mode = stat.S_IMODE(os.stat(paths["ai_home"] / model_catalog.OWNER_FILE).st_mode)
    assert mode == model_catalog.OWNER_MODE
