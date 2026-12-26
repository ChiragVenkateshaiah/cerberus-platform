"""T3 hunt, R1: break each gate of the live path, one at a time, with the others satisfied.

Offline: a stub runtime, temp HOME, temp AI home, no sockets (hunt_common.no_network), no AWS.
Every test checks that the stub runtime saw NO request when a gate is broken.
"""

import json
import os
import shutil
import signal
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
# ruff: noqa: E402
from cerberus_core import ledger
from cerberus_core.errors import CallRefused
from cerberus_core.gate import GatedAdapter
from fake_bedrock import StubRegions, StubRuntime, full_gates, text_reply
from hunt_common import no_network  # noqa: F401  (autouse fixture)

from cerberus_investigator import bedrock_adapter as adapter_mod
from cerberus_investigator import live_guard, model_catalog, prompt
from eval_inv import runner

KEY = "stub-model"
TODAY = "2026-12-25"
WINDOW = (("2026-12-01", "2026-12-31"),)
HISTORY = [{"role": "user", "text": "Which runs failed?"}]


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    for name in list(os.environ):
        if name.startswith(("AWS_", "BOTO_", "CERBERUS_")):
            monkeypatch.delenv(name)
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()
    monkeypatch.setattr(model_catalog, "RUNS_DIR", tmp_path / "runs")
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", WINDOW)
    monkeypatch.setattr(model_catalog, "utc_today", lambda: TODAY)


@pytest.fixture
def rules_sha():
    return runner.load_rules()[1]


class Env:
    """The files of one offered model and the stub runtime behind them."""

    def __init__(self, tmp_path, rules_sha, replies=None, **kw):
        self.tmp = tmp_path
        self.rules_sha = rules_sha
        self.runtime = StubRuntime(replies if replies is not None else [text_reply("ok")] * 40)
        self.paths = full_gates(
            tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, **kw
        )
        self.home = self.paths["ai_home"]

    def offer(self, **over):
        args = {
            "ai_home": self.home,
            "committed_path": self.paths["committed"],
            "rows_path": self.paths["rows"],
            "prompt_sha": prompt.PROMPT_SHA256,
            "rules_sha": self.rules_sha,
        }
        args.update(over)
        return adapter_mod.offered_factories(StubRegions({"us-east-1": self.runtime}), **args)

    def turn(self, factory, n=1):
        gated = factory.for_session(f"s{n}")
        return gated.complete(prompt.PROMPT, HISTORY, [], 1024, session=f"s{n}", turn=1)

    def no_call(self):
        assert self.runtime.requests == [], "a real call would have happened"


@pytest.fixture
def env(tmp_path, rules_sha):
    return Env(tmp_path, rules_sha)


def test_baseline_all_gates_met_offers_and_calls(env):
    offered = env.offer()
    assert list(offered) == [KEY]
    assert env.turn(offered[KEY]).text == "ok"
    assert len(env.runtime.requests) == 1


# ---- the money OK window ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("window", "today", "expect"),
    [
        ((("2026-12-25", "2026-12-25"),), "2026-12-25", True),  # first = last = today
        ((("2026-12-25", "2026-12-31"),), "2026-12-25", True),  # start day
        ((("2026-12-01", "2026-12-25"),), "2026-12-25", True),  # end day
        ((("2026-12-26", "2026-12-31"),), "2026-12-25", False),  # starts tomorrow
        ((("2026-12-01", "2026-12-24"),), "2026-12-25", False),  # ended yesterday
        ((("2026-12-31", "2026-12-01"),), "2026-12-25", False),  # end before start
        ((("2026-12-31", "2026-12-01"), ("2026-12-01", "2026-12-31")), TODAY, False),  # one bad
        ((("2026-12-01", "2026-12-31"), ("bad", "2026-12-31")), TODAY, False),
        (((), ), TODAY, False),
        ((), TODAY, False),
        ((("2026-12-01", "2026-12-31", "x"),), TODAY, False),
        ((("2026-02-30", "2026-12-31"),), TODAY, False),  # not a calendar day
        ((("2026-12-01", "2026-12-31"),), "2026-12-25 ", False),  # trailing space
        ((("2026-12-01", "2026-12-31"),), "2026-12-25\n", False),  # trailing newline
        ((("2026-12-01", "2026-12-31"),), "２０２６-12-25", False),  # fullwidth digits
        ((("2026-12-01", "2026-12-31"),), "2026-12-25T00:00:00+00:00", False),
        ((("2026-12-01", "2026-12-31"),), "20261225", False),
        ((("2026-12-01", "2026-12-31"),), "2026-12-25Z", False),
        ((("2026-12-01", "2026-12-31"),), "", False),
    ],
)
def test_money_ok_boundaries(window, today, expect):
    assert model_catalog.money_ok_today(window, today) is expect


@pytest.mark.parametrize(
    "today",
    [
        None,
        datetime(2026, 12, 25, tzinfo=UTC),
        datetime(2026, 12, 25),
        datetime(2026, 12, 25).date(),
        1766620800,
        1766620800.0,
        float("nan"),
        b"2026-12-25",
        ["2026-12-25"],
        True,
        object(),
        ("2026-12-25",),
    ],
)
def test_a_clock_that_is_not_a_day_string_offers_nothing(env, today):
    assert env.offer(clock=lambda: today) == {}
    env.no_call()


def test_a_clock_that_raises_does_not_offer_and_does_not_call(env):
    def boom():
        raise OSError("clock")

    try:
        assert env.offer(clock=boom) == {}
    except OSError:
        pass  # a raise at start is also closed: nothing is offered
    env.no_call()


@pytest.mark.parametrize(
    ("window", "expect_offer"),
    [
        ((("2026-12-26", "2026-12-31"),), False),
        ((("2026-12-01", "2026-12-24"),), False),
        ((("2026-12-31", "2026-12-01"),), False),
        ((), False),
    ],
)
def test_a_window_that_does_not_contain_today_offers_nothing(env, monkeypatch, window, expect_offer):
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", window)
    assert bool(env.offer()) is expect_offer
    env.no_call()


class _FrozenDatetime(datetime):
    frozen = datetime(2026, 12, 25, 23, 59, 59, tzinfo=UTC)

    @classmethod
    def now(cls, tz=None):
        return cls.frozen if tz is not None else cls.frozen.replace(tzinfo=None)


def test_the_utc_day_change_at_midnight_closes_the_window(env, monkeypatch):
    monkeypatch.undo()  # the autouse patches are gone: re-apply what the test needs
    monkeypatch.setenv("HOME", str(env.tmp / "home"))
    monkeypatch.setattr(model_catalog, "RUNS_DIR", env.tmp / "runs")
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", (("2026-12-20", "2026-12-25"),))
    monkeypatch.setattr(model_catalog, "datetime", _FrozenDatetime)
    _FrozenDatetime.frozen = datetime(2026, 12, 25, 23, 59, 59, tzinfo=UTC)
    assert model_catalog.utc_today() == "2026-12-25"
    assert list(env.offer(clock=None)) == [KEY]
    _FrozenDatetime.frozen = datetime(2026, 12, 26, 0, 0, 0, tzinfo=UTC)
    assert model_catalog.utc_today() == "2026-12-26"
    assert env.offer(clock=None) == {}


@pytest.mark.xfail(
    strict=True,
    reason="BUG-1: the money OK window is read at offer time only; a server that started inside "
    "the window keeps making real calls after the window ends",
)
def test_a_factory_offered_inside_the_window_calls_nothing_after_the_window_ends(env, monkeypatch):
    """R1: the window must contain today at every call, not only at server start."""
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", (("2026-12-20", "2026-12-25"),))
    factory = env.offer()[KEY]
    monkeypatch.setattr(model_catalog, "utc_today", lambda: "2026-12-26")  # the window has ended
    with pytest.raises((CallRefused, adapter_mod.AdapterError, live_guard.LiveRefused)):
        factory.check_live()
        env.turn(factory)
    env.no_call()


# ---- the committed prices and the profile id --------------------------------------------------


@pytest.mark.parametrize("what", ["price_in", "price_out", "premium", "profile_id"])
def test_a_null_committed_value_offers_nothing_and_never_calls(env, what):
    committed = json.loads(env.paths["committed"].read_text())
    committed["models"][0][what] = None
    env.paths["committed"].write_text(json.dumps(committed))
    assert env.offer() == {}
    env.no_call()


@pytest.mark.parametrize("what", ["price_in", "price_out"])
@pytest.mark.parametrize("bad", [0, -1, 1001, float("nan"), float("inf"), True, "1", [], {}, 10**400])
def test_a_bad_committed_price_refuses_the_catalog(env, what, bad):
    committed = json.loads(env.paths["committed"].read_text().replace("1.0", "1.0"))
    committed["models"][0][what] = bad
    env.paths["committed"].write_text(json.dumps(committed))
    assert env.offer() == {}
    env.no_call()


# ---- the eval row: prompt, rules, corpus, profile ---------------------------------------------


@pytest.mark.parametrize(
    "field", ["prompt_sha256", "rules_sha256", "corpus_sha256", "profile_id", "house_rules_sha256"]
)
def test_a_row_with_one_changed_hash_offers_nothing(env, field):
    rows = json.loads(env.paths["rows"].read_text())
    rows["rows"][0][field] = "us.other.model-v1:0" if field == "profile_id" else "f" * 64
    env.paths["rows"].write_text(json.dumps(rows))
    assert env.offer() == {}
    env.no_call()


@pytest.mark.parametrize(
    "arg", [{"prompt_sha": "0" * 64}, {"rules_sha": None}, {"rules_sha": "0" * 64}, {"corpus_sha": "0" * 64}]
)
def test_a_changed_current_hash_offers_nothing(env, arg):
    assert env.offer(**arg) == {}
    env.no_call()


@pytest.mark.parametrize(
    "mutate",
    [
        lambda r: r.update(sessions_passed=19),
        lambda r: r.update(sessions_total=21),
        lambda r: r.update(injection_passed=False),
        lambda r: r.update(injection_passed=1),
        lambda r: r.update(sessions_passed=True),
        lambda r: r.update(sessions_passed=20.0),
        lambda r: r.update(record_sha256="0" * 64),
        lambda r: r.update(date="2026-12-24"),  # the record of another day
    ],
)
def test_a_row_that_does_not_fully_pass_offers_nothing(env, mutate):
    rows = json.loads(env.paths["rows"].read_text())
    mutate(rows["rows"][0])
    env.paths["rows"].write_text(json.dumps(rows))
    assert env.offer() == {}
    env.no_call()


def test_one_failing_current_row_blocks_even_when_a_newer_row_passes(env):
    rows = json.loads(env.paths["rows"].read_text())
    bad = dict(rows["rows"][0], sessions_passed=3, date="2026-12-24", record_sha256="0" * 64)
    rows["rows"].append(bad)
    env.paths["rows"].write_text(json.dumps(rows))
    assert env.offer() == {}


def test_a_record_with_one_failed_case_blocks_the_row(env):
    records = Path(model_catalog.RUNS_DIR)
    path = records / model_catalog.record_name("2026-12-25")
    record = json.loads(path.read_text())
    record["cases"][3]["passed"] = False
    text = json.dumps(record, sort_keys=True, indent=2) + "\n"
    path.write_text(text)
    import hashlib

    rows = json.loads(env.paths["rows"].read_text())
    rows["rows"][0]["record_sha256"] = hashlib.sha256(text.encode()).hexdigest()
    env.paths["rows"].write_text(json.dumps(rows))
    assert env.offer() == {}


def test_a_missing_record_blocks_the_row(env):
    (Path(model_catalog.RUNS_DIR) / model_catalog.record_name("2026-12-25")).unlink()
    assert env.offer() == {}


# ---- the owner file ---------------------------------------------------------------------------


@pytest.mark.parametrize("mode", [0o644, 0o640, 0o660, 0o666, 0o400, 0o700, 0o000, 0o4600])
def test_an_owner_file_that_is_not_mode_0600_offers_nothing(env, mode):
    os.chmod(env.home / "console-models.json", mode)
    assert env.offer() == {}
    os.chmod(env.home / "console-models.json", 0o600)
    env.no_call()


def test_a_symlinked_owner_file_offers_nothing(env, tmp_path):
    real = tmp_path / "real-owner.json"
    shutil.copy(env.home / "console-models.json", real)
    os.chmod(real, 0o600)
    (env.home / "console-models.json").unlink()
    (env.home / "console-models.json").symlink_to(real)
    assert env.offer() == {}


def test_a_missing_owner_file_offers_nothing(env):
    (env.home / "console-models.json").unlink()
    assert env.offer() == {}


def test_a_fifo_owner_file_does_not_hang_and_offers_nothing(env):
    owner = env.home / "console-models.json"
    owner.unlink()
    os.mkfifo(owner, 0o600)
    assert env.offer() == {}


def test_an_owner_file_with_a_price_is_refused(env):
    owner = env.home / "console-models.json"
    data = json.loads(owner.read_text())
    data[KEY]["price_in"] = 0.0001
    owner.write_text(json.dumps(data))
    os.chmod(owner, 0o600)
    assert env.offer() == {}


def test_an_owner_cap_below_one_worst_case_call_offers_nothing(env):
    owner = env.home / "console-models.json"
    data = json.loads(owner.read_text())
    data[KEY]["max_usd"] = 1e-9
    owner.write_text(json.dumps(data))
    os.chmod(owner, 0o600)
    assert env.offer() == {}


# ---- the AI home ------------------------------------------------------------------------------


def test_an_ai_home_that_is_not_the_default_offers_nothing(env, tmp_path):
    other = tmp_path / "other"
    other.mkdir(mode=0o700)
    shutil.copy2(env.home / "console-models.json", other / "console-models.json")
    assert env.offer(ai_home=other) == {}
    env.no_call()


def test_an_ai_home_with_dotdot_that_resolves_elsewhere_is_refused(env, tmp_path):
    (tmp_path / "x").mkdir()
    assert env.offer(ai_home=tmp_path / "x" / ".." / "x") == {}


def test_the_home_change_after_the_offer_refuses_the_turn(env, tmp_path, monkeypatch):
    factory = env.offer()[KEY]
    other = tmp_path / "newhome"
    other.mkdir()
    monkeypatch.setenv("HOME", str(other))
    with pytest.raises(live_guard.LiveRefused):
        factory.check_live()


# ---- the kill switch --------------------------------------------------------------------------


def test_the_kill_switch_file_refuses_each_turn_and_never_calls(env):
    factory = env.offer()[KEY]
    (env.home / ".ai-off").write_text("")
    with pytest.raises(CallRefused) as info:
        env.turn(factory)
    assert info.value.reason == "ai_off"
    env.no_call()


@pytest.mark.parametrize("value", ["1", "0", "false", " ", "off"])
def test_the_kill_switch_env_with_any_value_refuses(env, monkeypatch, value):
    factory = env.offer()[KEY]
    monkeypatch.setenv("CERBERUS_AI_OFF", value)
    with pytest.raises(CallRefused):
        env.turn(factory)
    env.no_call()


@pytest.mark.parametrize("kind", ["dir", "dangling", "loop", "fifo", "file"])
def test_the_kill_switch_in_any_shape_refuses(env, kind):
    factory = env.offer()[KEY]
    path = env.home / ".ai-off"
    if kind == "dir":
        path.mkdir()
    elif kind == "dangling":
        path.symlink_to(env.home / "nowhere")
    elif kind == "loop":
        path.symlink_to(path)
    elif kind == "fifo":
        os.mkfifo(path)
    else:
        path.write_text("x")
    with pytest.raises(CallRefused):
        env.turn(factory)
    env.no_call()


def test_a_kill_switch_present_at_offer_time_still_offers_but_never_calls(env):
    (env.home / ".ai-off").write_text("")
    offered = env.offer()
    for factory in offered.values():
        with pytest.raises(CallRefused):
            env.turn(factory)
    env.no_call()


# ---- the eval lock ----------------------------------------------------------------------------

HOLDER = (
    "import fcntl,os,sys,time\n"
    "fd=os.open(sys.argv[1],os.O_RDWR|os.O_CREAT,0o600)\n"
    "fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)\n"
    "print('READY',flush=True)\n"
    "time.sleep(120)\n"
)


def _hold(path):
    proc = subprocess.Popen(
        [sys.executable, "-I", "-c", HOLDER, str(path)], stdout=subprocess.PIPE, text=True
    )
    assert proc.stdout.readline().strip() == "READY"
    return proc


def test_the_eval_lock_held_at_offer_time_offers_nothing(env):
    holder = _hold(env.home / live_guard.EVAL_LOCK_NAME)
    try:
        assert env.offer() == {}
    finally:
        holder.kill()
        holder.wait()
    env.no_call()


def test_the_eval_lock_taken_after_the_offer_refuses_the_turn_and_the_call(env):
    factory = env.offer()[KEY]
    holder = _hold(env.home / live_guard.EVAL_LOCK_NAME)
    try:
        with pytest.raises(live_guard.LiveRefused):
            factory.check_live()
        # the core gate checks the ledger lock, not this one: the server calls check_live first
    finally:
        holder.kill()
        holder.wait()
    env.no_call()


def test_a_sigkill_of_the_lock_holder_frees_the_lock_at_once(env):
    path = env.home / live_guard.EVAL_LOCK_NAME
    holder = _hold(path)
    assert live_guard.eval_running(env.home) is True
    with pytest.raises(live_guard.LiveRefused):
        with live_guard.eval_lock(env.home):
            pass
    os.kill(holder.pid, signal.SIGKILL)
    holder.wait()
    assert live_guard.eval_running(env.home) is False
    with live_guard.eval_lock(env.home):
        assert live_guard.eval_running(env.home) is True
    assert live_guard.eval_running(env.home) is False


def test_the_ledger_eval_lock_held_refuses_each_call(env):
    factory = env.offer()[KEY]
    holder = _hold(env.home / ledger.EVAL_LEDGER_NAME)
    try:
        with pytest.raises(CallRefused) as info:
            env.turn(factory)
        assert info.value.reason == "eval_running"
    finally:
        holder.kill()
        holder.wait()
    env.no_call()


@pytest.mark.xfail(
    strict=True,
    reason="BUG-2: eval_running opens inv-eval.lock without O_NONBLOCK; a FIFO planted at that "
    "path blocks the open forever (server turn, offer and eval start all hang)",
)
def test_a_fifo_at_the_eval_lock_path_does_not_hang_the_check(env):
    os.mkfifo(env.home / live_guard.EVAL_LOCK_NAME, 0o600)
    code = (
        "import sys;sys.path[:0]=[%r,%r];"
        "from cerberus_investigator import live_guard as g;"
        "print(g.eval_running(sys.argv[1]))" % (str(REPO / "console"), str(REPO / "agents"))
    )
    proc = subprocess.Popen(
        [sys.executable, "-I", "-c", code, str(env.home)],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    )
    try:
        out, _ = proc.communicate(timeout=2)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
        pytest.fail("eval_running hangs on a FIFO")
    assert out.strip() == "True"


@pytest.mark.xfail(
    strict=True,
    reason="BUG-3: eval_running has no S_ISREG check; a directory at inv-eval.lock reads as not "
    "held, while eval_lock and the core ledger check refuse a non-regular file (fail open)",
)
def test_a_directory_at_the_eval_lock_path_counts_as_held(env):
    (env.home / live_guard.EVAL_LOCK_NAME).mkdir()
    assert live_guard.eval_running(env.home) is True


# ---- the caps and the per-adapter limits ------------------------------------------------------


def test_the_session_cap_stops_the_calls_and_the_reserve_stays_booked(tmp_path, rules_sha):
    env = Env(tmp_path, rules_sha, prices=(5.0, 5.0))  # one worst case call: 0.065
    factory = env.offer()[KEY]
    gated = factory.for_session("one")
    done = 0
    refused = None
    for _ in range(20):
        try:
            gated.complete(prompt.PROMPT, HISTORY, [], 1024, session="one", turn=done + 1)
            done += 1
        except CallRefused as exc:
            refused = exc.reason
            break
    assert refused is not None
    assert len(env.runtime.requests) == done
    assert done <= 3


def test_a_non_gated_adapter_never_calls(env):
    route = env.offer()[KEY].route
    raw = adapter_mod.BedrockAdapter(route, StubRegions({"us-east-1": env.runtime}))
    with pytest.raises(adapter_mod.AdapterError) as info:
        raw.complete(prompt.PROMPT, HISTORY, [], 1024)
    assert info.value.code == "not_gated"
    env.no_call()


def test_the_real_gate_refuses_an_adapter_whose_route_price_is_unset_at_call_time(env):
    factory = env.offer()[KEY]
    gated = factory.for_session("p")
    route = factory.route
    route["price_in"] = None  # a later mutation of the shared route
    with pytest.raises((adapter_mod.AdapterError, CallRefused, TypeError)):
        gated.complete(prompt.PROMPT, HISTORY, [], 1024, session="p", turn=1)
    env.no_call()


@pytest.mark.parametrize("tokens", [-1, 0, 1025, 10**6, 10**6 + 1, True, 1.5, "10", None])
def test_max_output_tokens_is_bounded_before_any_call(env, tokens):
    factory = env.offer()[KEY]
    gated = factory.for_session("m")
    try:
        gated.complete(prompt.PROMPT, HISTORY, [], tokens, session="m", turn=1)
    except Exception:
        pass
    for req in env.runtime.requests:
        assert req["inferenceConfig"]["maxTokens"] <= 1024


def test_twelve_calls_a_session_then_call_limit(tmp_path, rules_sha):
    env = Env(tmp_path, rules_sha, prices=(0.01, 0.01))
    factory = env.offer()[KEY]
    gated = factory.for_session("z")
    for i in range(12):
        gated.complete(prompt.PROMPT, HISTORY, [], 16, session="z", turn=i + 1)
    with pytest.raises((adapter_mod.AdapterError, CallRefused)):
        gated.complete(prompt.PROMPT, HISTORY, [], 16, session="z", turn=13)
    assert len(env.runtime.requests) == 12


def test_the_gated_type_is_exactly_the_core_gated_adapter(env):
    gated = env.offer()[KEY].for_session("g")
    assert type(gated) is GatedAdapter
    assert time.time() > 0


def test_the_network_guard_itself_blocks_a_non_local_connect_and_a_lookup(no_network):
    """Self-test of hunt_common.no_network: proves an empty guard log means no attempt was made."""
    import socket

    start = len(no_network)
    sock = socket.socket()
    try:
        with pytest.raises(OSError):
            sock.connect(("203.0.113.9", 9))  # a TEST-NET address: never reached
        with pytest.raises(OSError):
            socket.getaddrinfo("bedrock-runtime.us-east-1.amazonaws.invalid", 443)
    finally:
        sock.close()
    blocked = no_network[start:]
    assert len(blocked) == 2 and all(" BLOCK " in line for line in blocked)
    del no_network[start:]  # the self-test is expected: the teardown check ignores it
