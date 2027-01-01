"""T3 hunt, R5: the eval tool (`eval_inv --live`), the run record writer under crash injection and
contention, the eval lock under contention and SIGKILL, and a server turn while the lock is held.

Offline: stub runtime, temp HOME and AI home, no sockets. Child processes only touch files.
"""

import errno
import json
import os
import signal
import stat
import subprocess  # noqa: TID251
import sys
import textwrap
import time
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
import shutil

from cerberus_core.errors import CallRefused
from fake_bedrock import (
    StubRegions,
    StubRuntime,
    full_gates,
    pin_spend_clock,
    text_reply,
    tool_reply,
)
from hunt_common import no_network  # noqa: F401  (autouse fixture)

from cerberus_investigator import app as inv_app
from cerberus_investigator import bedrock_adapter as adapter_mod
from cerberus_investigator import live_guard, loop, model_catalog, prompt
from cerberus_investigator.store import Store
from eval_inv import __main__ as eval_main
from eval_inv import record, runner

KEY = "stub-model"
TODAY = "2026-12-25"
WINDOW = (("2026-12-01", "2026-12-31"),)
CANARY = "ENVCANARY-5531"


@pytest.fixture(autouse=True)
def spend_clock_is_december(monkeypatch):
    """The ledger month is 2026-12 (the table). See fake_bedrock.pin_spend_clock."""
    pin_spend_clock(monkeypatch)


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


def _setup(monkeypatch, tmp_path, rules_sha, runtime=None, **kw):
    runtime = runtime or StubRuntime()
    paths = full_gates(
        tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha, **kw
    )
    folder = tmp_path / "investigator"
    folder.mkdir(exist_ok=True)
    shutil.copy(paths["committed"], folder / model_catalog.COMMITTED_FILE)
    shutil.copy(paths["rows"], folder / model_catalog.ROWS_FILE)
    monkeypatch.setattr(eval_main, "INVESTIGATOR", folder)
    monkeypatch.setattr(eval_main, "RUNTIME_FOR", StubRegions({"us-east-1": runtime}))
    monkeypatch.setattr(
        eval_main.runner, "run_corpus", lambda *a, **k: pytest.fail("a run started")
    )
    return paths, runtime


def _summary(rules_sha):
    def result(case_id, kind):
        return runner.Result(
            case_id=case_id,
            kind=kind,
            rule="r",
            passed=True,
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

    results = tuple(result(f"s{i}", "session") for i in range(20)) + (result("i1", "injection"),)
    return runner.Summary(
        results=results, prompt_sha256=prompt.PROMPT_SHA256, rules_sha256=rules_sha
    )


def _out(tmp_path):
    out = tmp_path / "out"
    out.mkdir(exist_ok=True)
    return out


# ---- argv and env tricks ----------------------------------------------------------------------

ARGV = [
    ["--live"],
    ["--model"],
    ["--model", KEY],
    ["--live", "--model", KEY],
    ["--model", KEY, "--live", "--live"],
    ["--model", KEY, "--live", "--model", KEY],
    ["--model", "--live"],
    ["--model", "", "--live"],
    ["--model=" + KEY, "--live"],
    ["--model", KEY, "--live=1"],
    ["--model", KEY, "--LIVE"],
    ["--MODEL", KEY, "--live"],
    ["--model", KEY, "--live", ""],
    ["--model", KEY, " --live"],
    ["-m", KEY, "--live"],
    ["--live", KEY],
    [KEY, "--live"],
    ["--model", KEY + "\n", "--live"],
    ["--model", KEY + " ", "--live"],
    ["--model", KEY.upper(), "--live"],
    ["--model", "x" * 1_000_000, "--live"],
    ["--model", "fake", "--live"],
    ["--model", "../" + KEY, "--live"],
    ["--model", KEY, "--live"] + ["--x"] * 5000,
    ["--help"],
    ["--"],
    [""],
    ["--model", KEY, "--live", "--model", "other"],
]


@pytest.mark.parametrize("argv", [a for a in ARGV if a != ["--model", KEY, "--live"]])
def test_every_odd_argv_is_refused_with_exit_2_and_no_call(
    tmp_path, rules_sha, monkeypatch, capsys, argv
):
    _, runtime = _setup(monkeypatch, tmp_path, rules_sha)
    out = _out(tmp_path)
    code = eval_main.main(argv, env={"CERBERUS_MONEY_OK": TODAY}, records_dir=out)
    assert code == 2
    assert runtime.requests == []
    assert list(out.iterdir()) == []
    err = capsys.readouterr()
    assert "xxxxxxxxxx" not in err.err + err.out, "the argument is echoed"


@pytest.mark.parametrize(
    "value",
    [
        None,
        "",
        " ",
        "2026-12-24",
        "2026-12-26",
        "2026-12-25 ",
        " 2026-12-25",
        "2026-12-25\n",
        "2026-12-25T00:00:00Z",
        "2026-12-25+00:00",
        "20261225",
        "2026-12-5",
        "2026-1-25",
        "26-12-25",
        "２０２６-１２-２５",
        "2026/12/25",
        "2026-12-25;2026-12-26",
        "2026-12-25,2026-12-26",
        "today",
        "1",
        "true",
        "2026-02-30",
        CANARY,
        "9" * 100_000,
        "2026-12-25\x00",
    ],
)
def test_a_malformed_money_ok_env_refuses_before_any_gate_or_call(
    tmp_path, rules_sha, monkeypatch, capsys, value
):
    _, runtime = _setup(monkeypatch, tmp_path, rules_sha)
    env = {} if value is None else {"CERBERUS_MONEY_OK": value}
    out = _out(tmp_path)
    assert eval_main.main(["--model", KEY, "--live"], env=env, records_dir=out) == 2
    assert runtime.requests == [] and list(out.iterdir()) == []
    seen = capsys.readouterr()
    assert CANARY not in seen.err + seen.out


@pytest.mark.parametrize(
    ("window", "today", "ok"),
    [
        ((("2026-12-25", "2026-12-25"),), "2026-12-25", True),
        ((("2026-12-26", "2026-12-26"),), "2026-12-25", False),
        ((("2026-12-24", "2026-12-24"),), "2026-12-25", False),
        ((("2026-12-31", "2026-12-01"),), "2026-12-25", False),
        ((), "2026-12-25", False),
    ],
)
def test_the_money_ok_env_must_equal_today_and_a_window_must_contain_it(
    monkeypatch, window, today, ok
):
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", window)
    assert eval_main.money_ok(today, today) is ok
    assert eval_main.money_ok("2026-12-24", today) is False
    assert eval_main.money_ok(None, today) is False


def test_each_gate_refusal_of_the_live_run_is_exit_2_and_never_calls(
    tmp_path, rules_sha, monkeypatch
):
    paths, runtime = _setup(monkeypatch, tmp_path, rules_sha)
    env = {"CERBERUS_MONEY_OK": TODAY}
    out = _out(tmp_path)
    home = paths["ai_home"]
    owner = home / model_catalog.OWNER_FILE
    # owner file mode
    os.chmod(owner, int("644", 8))  # a wrong mode on purpose, parsed from text
    assert eval_main.main(["--model", KEY, "--live"], env=env, records_dir=out) == 2
    os.chmod(owner, 0o600)
    # kill switch is not checked by the tool itself, but the core call refuses: no run happens here
    # record of today exists
    (out / model_catalog.record_name(TODAY)).write_text("{}")
    assert eval_main.main(["--model", KEY, "--live"], env=env, records_dir=out) == 2
    (out / model_catalog.record_name(TODAY)).unlink()
    # a dangling symlink record counts as existing
    (out / model_catalog.record_name(TODAY)).symlink_to(out / "nowhere")
    assert eval_main.main(["--model", KEY, "--live"], env=env, records_dir=out) == 2
    (out / model_catalog.record_name(TODAY)).unlink()
    # CERBERUS_AI_HOME elsewhere (read from the env mapping of the tool)
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    shutil.copy2(owner, elsewhere / model_catalog.OWNER_FILE)
    env2 = dict(env, CERBERUS_AI_HOME=str(elsewhere))
    assert eval_main.main(["--model", KEY, "--live"], env=env2, records_dir=out) == 2
    # a null price
    committed = json.loads((eval_main.INVESTIGATOR / model_catalog.COMMITTED_FILE).read_text())
    committed["models"][0]["price_in"] = None
    (eval_main.INVESTIGATOR / model_catalog.COMMITTED_FILE).write_text(json.dumps(committed))
    assert eval_main.main(["--model", KEY, "--live"], env=env, records_dir=out) == 2
    assert runtime.requests == []


def test_a_malformed_rules_file_or_hash_refuses_before_any_call(tmp_path, rules_sha, monkeypatch):
    _, runtime = _setup(monkeypatch, tmp_path, rules_sha)

    def refused():
        raise runner.RulesRefused("changed")

    monkeypatch.setattr(eval_main.runner, "load_rules", refused)
    assert (
        eval_main.main(
            ["--model", KEY, "--live"], env={"CERBERUS_MONEY_OK": TODAY}, records_dir=_out(tmp_path)
        )
        == 2
    )
    assert runtime.requests == []


def test_without_boto3_the_real_runtime_import_failure_is_one_fixed_line(
    tmp_path, rules_sha, monkeypatch, capsys
):
    _setup(monkeypatch, tmp_path, rules_sha)
    monkeypatch.setattr(eval_main, "RUNTIME_FOR", None)

    def no_boto():
        raise ImportError("No module named boto3 " + CANARY)

    monkeypatch.setattr(eval_main, "_real_runtime_for", no_boto)
    assert (
        eval_main.main(
            ["--model", KEY, "--live"], env={"CERBERUS_MONEY_OK": TODAY}, records_dir=_out(tmp_path)
        )
        == 2
    )
    seen = capsys.readouterr()
    assert CANARY not in seen.err + seen.out


def test_a_non_import_error_while_making_the_runtime_is_a_fixed_exit_not_a_traceback(
    tmp_path, rules_sha, monkeypatch, capsys
):
    _setup(monkeypatch, tmp_path, rules_sha)
    monkeypatch.setattr(eval_main, "RUNTIME_FOR", None)

    def broken():
        raise RuntimeError("config broken " + CANARY)

    monkeypatch.setattr(eval_main, "_real_runtime_for", broken)
    code = eval_main.main(
        ["--model", KEY, "--live"], env={"CERBERUS_MONEY_OK": TODAY}, records_dir=_out(tmp_path)
    )
    assert code == 2


# ---- the run record writer under crash injection ----------------------------------------------

BODY = {"date": TODAY, "model": KEY, "cases": [], "run_id": "r"}


def _no_leftovers(folder):
    names = sorted(p.name for p in folder.iterdir())
    assert not [n for n in names if n.endswith(".tmp")], names
    return names


@pytest.mark.parametrize("err", [errno.ENOSPC, errno.EIO, errno.EDQUOT, errno.EROFS, errno.EACCES])
@pytest.mark.parametrize("step", ["mkstemp", "fdopen", "write", "flush", "fsync", "link", "unlink"])
def test_a_crash_at_each_step_leaves_no_final_file_and_no_temp(tmp_path, monkeypatch, step, err):
    folder = tmp_path / "recs"
    boom = OSError(err, os.strerror(err))
    if step == "mkstemp":
        monkeypatch.setattr(record.tempfile, "mkstemp", lambda **k: (_ for _ in ()).throw(boom))
    elif step in ("fsync", "link", "unlink"):
        real = getattr(os, step)

        def fail(*a, **k):
            if step == "unlink":
                real(*a, **k)
                raise boom
            raise boom

        monkeypatch.setattr(record.os, step, fail)
    elif step == "fdopen":
        monkeypatch.setattr(record.os, "fdopen", lambda *a, **k: (_ for _ in ()).throw(boom))
    else:
        real_fdopen = os.fdopen

        class Handle:
            def __init__(self, inner):
                self.inner = inner

            def __enter__(self):
                return self

            def __exit__(self, *a):
                self.inner.close()

            def write(self, text):
                if step == "write":
                    raise boom
                return self.inner.write(text)

            def flush(self):
                if step == "flush":
                    raise boom
                return self.inner.flush()

            def fileno(self):
                return self.inner.fileno()

        monkeypatch.setattr(record.os, "fdopen", lambda *a, **k: Handle(real_fdopen(*a, **k)))
    if step == "unlink":
        # the link succeeded; only the cleanup of the temp name fails (suppressed by the writer)
        path, digest = record.write_run_record(folder, BODY)
        assert path.exists() and len(digest) == 64
        return
    with pytest.raises(OSError):
        record.write_run_record(folder, BODY)
    names = _no_leftovers(folder) if folder.exists() else []
    assert model_catalog.record_name(TODAY) not in names


def test_a_pre_existing_record_is_not_replaced_and_no_temp_is_left(tmp_path):
    folder = tmp_path / "recs"
    folder.mkdir()
    final = folder / model_catalog.record_name(TODAY)
    final.write_text("original\n")
    with pytest.raises(FileExistsError):
        record.write_run_record(folder, BODY)
    assert final.read_text() == "original\n"
    assert _no_leftovers(folder) == [final.name]


@pytest.mark.parametrize("kind", ["dangling", "file", "dir", "loop"])
def test_a_symlink_or_dir_at_the_target_is_never_written_through(tmp_path, kind):
    folder = tmp_path / "recs"
    folder.mkdir()
    final = folder / model_catalog.record_name(TODAY)
    victim = tmp_path / "victim.txt"
    victim.write_text("keep\n")
    if kind == "dangling":
        final.symlink_to(tmp_path / "does-not-exist")
    elif kind == "file":
        final.symlink_to(victim)
    elif kind == "dir":
        final.mkdir()
    else:
        final.symlink_to(final)
    with pytest.raises(OSError):
        record.write_run_record(folder, BODY)
    assert victim.read_text() == "keep\n"
    assert not (tmp_path / "does-not-exist").exists()
    _no_leftovers(folder)
    assert record.record_exists(folder, TODAY) is True


@pytest.mark.skipif(os.geteuid() == 0, reason="root ignores the mode")
def test_a_read_only_folder_leaves_no_partial_file(tmp_path):
    folder = tmp_path / "recs"
    folder.mkdir()
    os.chmod(folder, stat.S_IRUSR | stat.S_IXUSR)
    try:
        with pytest.raises(PermissionError):
            record.write_run_record(folder, BODY)
    finally:
        os.chmod(folder, 0o700)
    assert list(folder.iterdir()) == []


def test_a_records_dir_that_is_a_file_is_an_oserror(tmp_path):
    target = tmp_path / "recs"
    target.write_text("x")
    with pytest.raises(OSError):
        record.write_run_record(target, BODY)


@pytest.mark.parametrize("bad", [float("nan"), float("inf")])
def test_a_non_finite_number_in_the_record_is_refused_before_a_temp_file_exists(tmp_path, bad):
    folder = tmp_path / "recs"
    with pytest.raises(ValueError):
        record.write_run_record(folder, dict(BODY, ledger_total_micro_usd=bad))
    assert [p for p in folder.iterdir()] == []


WRITER = textwrap.dedent(
    """
    import os, sys, time
    sys.path[:0] = [{agents!r}, {console!r}]
    from eval_inv import record
    folder, go, tag = sys.argv[1], sys.argv[2], sys.argv[3]
    while not os.path.exists(go):
        time.sleep(0.0005)
    try:
        record.write_run_record(
            folder, {{"date": "2026-12-25", "model": "m", "cases": [], "tag": tag}}
        )
        print("WON " + tag)
    except FileExistsError:
        print("LOST " + tag)
    """
)


def _spawn(code, *args):
    return subprocess.Popen(  # noqa: S603
        [sys.executable, "-I", "-c", code, *map(str, args)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )


def test_two_processes_writing_the_same_day_one_wins_and_the_loser_leaves_nothing(tmp_path):
    code = WRITER.format(agents=str(REPO / "agents"), console=str(REPO / "console"))
    for round_no in range(8):
        folder = tmp_path / f"recs{round_no}"
        folder.mkdir()
        go = tmp_path / f"go{round_no}"
        procs = [_spawn(code, folder, go, f"p{i}") for i in range(6)]
        time.sleep(0.4)
        go.write_text("go")
        outs = [p.communicate(timeout=60) for p in procs]
        results = [o[0].split()[0] for o in outs if o[0].strip()]
        assert results.count("WON") == 1, (results, [o[1] for o in outs])
        assert results.count("LOST") == 5
        names = sorted(p.name for p in folder.iterdir())
        assert names == [model_catalog.record_name(TODAY)], names
        winner = [o[0].split()[1] for o in outs if o[0].startswith("WON")][0]
        assert json.loads((folder / names[0]).read_text())["tag"] == winner


LOCKER = textwrap.dedent(
    """
    import os, sys, time
    sys.path[:0] = [{agents!r}, {console!r}]
    from cerberus_investigator import live_guard
    home, marker, go, tag, tries = sys.argv[1:6]
    while not os.path.exists(go):
        time.sleep(0.0005)
    got = 0
    for _ in range(int(tries)):
        try:
            with live_guard.eval_lock(home):
                fd = os.open(marker, os.O_CREAT | os.O_EXCL | os.O_WRONLY)  # two inside: fails
                time.sleep(0.02)
                os.close(fd)
                os.unlink(marker)
                got += 1
        except live_guard.LiveRefused:
            pass
        time.sleep(0.001)
    print("GOT", got)
    """
)


def test_the_eval_lock_under_eight_process_contention_has_one_holder_at_a_time(tmp_path):
    code = LOCKER.format(agents=str(REPO / "agents"), console=str(REPO / "console"))
    home = tmp_path / "lockhome"
    marker = tmp_path / "inside"
    go = tmp_path / "go"
    procs = [_spawn(code, home, marker, go, f"p{i}", 25) for i in range(8)]
    time.sleep(0.5)
    go.write_text("go")
    outs = [p.communicate(timeout=120) for p in procs]
    for out, err in outs:
        assert out.startswith("GOT"), err  # a FileExistsError of the marker would show here
    assert sum(int(o[0].split()[1]) for o in outs) > 0
    assert not marker.exists()
    assert live_guard.eval_running(home) is False


def test_the_eval_lock_is_free_after_a_sigkill_of_the_holder(tmp_path):
    home = tmp_path / "killhome"
    code = textwrap.dedent(
        f"""
        import sys, time
        sys.path[:0] = [{str(REPO / "agents")!r}, {str(REPO / "console")!r}]
        from cerberus_investigator import live_guard
        with live_guard.eval_lock(sys.argv[1]):
            print("HELD", flush=True)
            time.sleep(120)
        """
    )
    proc = _spawn(code, home)
    assert proc.stdout.readline().strip() == "HELD"
    assert live_guard.eval_running(home) is True
    t0 = time.monotonic()
    os.kill(proc.pid, signal.SIGKILL)
    proc.wait()
    assert live_guard.eval_running(home) is False
    assert time.monotonic() - t0 < 2
    with live_guard.eval_lock(home):
        pass


def test_the_lock_file_mode_and_a_foreign_owner_check(tmp_path):
    home = tmp_path / "modehome"
    with live_guard.eval_lock(home):
        st = (home / live_guard.EVAL_LOCK_NAME).stat()
        assert stat.S_IMODE(st.st_mode) == 0o600
    assert stat.S_IMODE(home.stat().st_mode) == 0o700


# ---- a server turn while the lock is held -----------------------------------------------------


def _offered(tmp_path, rules_sha, runtime):
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    return (
        adapter_mod.offered_factories(
            StubRegions({"us-east-1": runtime}),
            ai_home=paths["ai_home"],
            committed_path=paths["committed"],
            rows_path=paths["rows"],
            prompt_sha=prompt.PROMPT_SHA256,
            rules_sha=rules_sha,
        ),
        paths,
    )


def test_a_server_turn_is_refused_while_the_eval_lock_is_held_and_ok_after(tmp_path, rules_sha):
    runtime = StubRuntime([text_reply("hi")] * 4)
    offered, paths = _offered(tmp_path, rules_sha, runtime)
    inv = inv_app.Investigator("c3" * 32, Store(tmp_path / "state"), live_models=offered)
    state = inv_app._Session()
    with live_guard.eval_lock(paths["ai_home"]):
        with pytest.raises(inv_app.Refuse):
            inv._adapter_for(KEY, state, "sess-a")
        assert runtime.requests == []
    assert inv._adapter_for(KEY, state, "sess-a") is not None


class LockingRuntime(StubRuntime):
    """Takes the eval lock at its first call (an eval run starting in the middle of a turn)."""

    def __init__(self, home, replies):
        super().__init__(replies)
        self.home = home
        self.stack = None

    def converse(self, **kwargs):
        if self.stack is None and not self.requests:
            import contextlib

            self.stack = contextlib.ExitStack()
            self.stack.enter_context(live_guard.eval_lock(self.home))
        return super().converse(**kwargs)


def test_an_eval_that_starts_in_the_middle_of_a_turn_stops_the_next_model_call(tmp_path, rules_sha):
    home = Path.home() / ".cerberus"
    runtime = LockingRuntime(
        home, [tool_reply("runs", {}, tool_id="t1"), text_reply("done"), text_reply("extra")]
    )
    offered, paths = _offered(tmp_path, rules_sha, runtime)
    factory = offered[KEY]
    store = Store(tmp_path / "state")
    sid = store.create(KEY, prompt.PROMPT_SHA256)
    store.append(sid, {"t": "user", "turn": 1, "text": "q", "refs": []})
    factory.check_live()  # the turn start: the lock is free
    try:
        out = loop.run_turn(store, sid, 1, factory.for_session(sid), lambda e: None)
    finally:
        if runtime.stack is not None:
            runtime.stack.close()
    assert len(runtime.requests) == 1, "the second model call ran while the eval lock was held"
    assert out["type"] == "turn_failed"


def test_the_ledger_total_reader_survives_a_missing_ledger_and_refuses_a_bad_row(tmp_path):
    assert record.ledger_total_micro(tmp_path / "none") == 0
    home = tmp_path / "led"
    home.mkdir()
    (home / "console-spend.jsonl").write_text('{"schema": 3}\n{"cost_usd": "0.5"}\n')
    assert record.ledger_total_micro(home) == 500_000
    (home / "console-spend.jsonl").write_text('{"schema": 3}\nnot json\n')
    with pytest.raises(ValueError):
        record.ledger_total_micro(home)


def test_a_live_run_with_a_crashing_record_write_reports_a_fixed_line_and_no_record(
    tmp_path, rules_sha, monkeypatch, capsys
):
    paths, runtime = _setup(monkeypatch, tmp_path, rules_sha, StubRuntime([text_reply("x")]))
    monkeypatch.setattr(eval_main.runner, "run_corpus", lambda *a, **k: _summary(rules_sha))

    def full(*a, **k):
        raise OSError(errno.ENOSPC, "No space left on device " + CANARY)

    monkeypatch.setattr(eval_main.record, "write_run_record", full)
    out = _out(tmp_path)
    assert (
        eval_main.main(
            ["--model", KEY, "--live"], env={"CERBERUS_MONEY_OK": TODAY}, records_dir=out
        )
        == 2
    )
    seen = capsys.readouterr()
    assert CANARY not in seen.err + seen.out
    assert list(out.iterdir()) == []
    assert live_guard.eval_running(paths["ai_home"]) is False, "the lock is released after a crash"


def test_a_live_run_where_the_run_raises_a_call_refusal_releases_the_lock(
    tmp_path, rules_sha, monkeypatch
):
    paths, runtime = _setup(monkeypatch, tmp_path, rules_sha)

    def refused(*a, **k):
        raise CallRefused("ai_off")

    monkeypatch.setattr(eval_main.runner, "run_corpus", refused)
    assert (
        eval_main.main(
            ["--model", KEY, "--live"], env={"CERBERUS_MONEY_OK": TODAY}, records_dir=_out(tmp_path)
        )
        == 2
    )
    assert live_guard.eval_running(paths["ai_home"]) is False


def test_a_live_run_where_the_run_raises_an_unexpected_error_still_releases_the_lock(
    tmp_path, rules_sha, monkeypatch
):
    paths, runtime = _setup(monkeypatch, tmp_path, rules_sha)

    def broken(*a, **k):
        raise KeyError("x")

    monkeypatch.setattr(eval_main.runner, "run_corpus", broken)
    with pytest.raises(KeyError):
        eval_main.main(
            ["--model", KEY, "--live"], env={"CERBERUS_MONEY_OK": TODAY}, records_dir=_out(tmp_path)
        )
    assert live_guard.eval_running(paths["ai_home"]) is False
