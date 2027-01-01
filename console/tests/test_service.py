"""The shared service (step 21.23f): start, stop, the state files and the watcher.

Real child processes on an ephemeral loopback port, with a temp HOME and a temp CERBERUS_HOME. No
test reads or writes the real ~/.cerberus, and only processes of the temp HOME are killed.
"""

# The `data` fixture is a test parameter, which ruff reads as a redefinition (F811).
# ruff: noqa: F811
import contextlib
import http.client
import json
import os
import signal
import stat
import subprocess  # noqa: TID251
import sys
import time
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")
    pytest.importorskip("uvicorn")

import fakes
from test_hunt_concurrency import HOLD_SCRIPT, Gate, new_session, turn
from test_hunt_support import TOKEN, RealServer, data  # noqa: F401  (fixtures)

from cerberus_app import server, service
from cerberus_investigator import app as inv_app
from cerberus_investigator.adapter import FakeAdapter

REPO = Path(__file__).resolve().parents[2]
CONSOLE = REPO / "console"
STARTED = "The shared service started at http://127.0.0.1:"
RUNNING = "The shared service is already running at http://127.0.0.1:"


def processes(home: Path) -> list[int]:
    """The service processes of this temp HOME, and no other."""
    found = []
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            command = (entry / "cmdline").read_bytes().split(b"\0")
            if b"cerberus_app.service" not in command:
                continue
            if f"HOME={home}".encode() in (entry / "environ").read_bytes().split(b"\0"):
                found.append(int(entry.name))
        except OSError:
            continue
    return found


def wait_for(check, seconds=10.0):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.02)
    raise AssertionError("timed out")


class Box:
    def __init__(self, root: Path):
        self.home = root / "home"
        self.start = root / "start"
        for folder in (self.home, self.start, root / "cerberus-home"):
            folder.mkdir()
        self.state = self.home / ".cerberus"
        self.env = {
            "PATH": os.environ.get("PATH", ""),
            "HOME": str(self.home),
            "CERBERUS_HOME": str(root / "cerberus-home"),
            "PYTHONPATH": os.pathsep.join([str(CONSOLE), str(REPO / "agents")]),
        }
        self.spawned: list[subprocess.Popen] = []

    def popen(self, *words, env=None, code=None) -> subprocess.Popen:
        command = ["-c", code] if code else ["-m", "cerberus_app", "service"]
        proc = subprocess.Popen(  # noqa: S603 - this interpreter and fixed test code
            [sys.executable, *command, *words],
            cwd=self.start,
            env=env or self.env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.spawned.append(proc)
        return proc

    def cli(self, *words, env=None) -> tuple[int, str, str]:
        proc = self.popen(*words, env=env)
        out, err = proc.communicate(timeout=40)
        return proc.returncode, out, err

    def record(self) -> tuple[int, int]:
        return service.read_port_record(self.state)

    def token(self) -> str:
        return (self.state / "console.token").read_text()

    def flag(self) -> bytes:
        return (self.state / "service.disabled").read_bytes()


@pytest.fixture()
def box(tmp_path, monkeypatch):
    made = Box(tmp_path)
    for name in ("HOME", "CERBERUS_HOME", "PYTHONPATH"):
        monkeypatch.setenv(name, made.env[name])
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    yield made
    for proc in made.spawned:
        if proc.poll() is None:
            proc.kill()
        proc.communicate(timeout=10)
    for pid in processes(made.home):
        with contextlib.suppress(OSError):
            os.kill(pid, signal.SIGKILL)


def request(port: int, path: str, token: str | None = None) -> int:
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        headers = {} if token is None else {"X-Cerberus-Token": token}
        connection.request("GET", path, headers=headers)
        response = connection.getresponse()
        response.read()
        return response.status
    finally:
        connection.close()


# ---- start, set disabled, unset --------------------------------------------------------


def test_start_writes_private_records_and_a_second_start_keeps_pid_and_token(box):
    code, out, err = box.cli("start")
    assert (code, err) == (0, "")
    port, pid = box.record()
    assert out == (f"{STARTED}{port}/ (fake model). It stops after 30 minutes idle or 12 hours.\n")
    assert port not in (8765, 8811)
    assert processes(box.home) == [pid]
    assert (box.state / "service.port").read_bytes() == f"{port} {pid}\n".encode()
    assert stat.S_IMODE(box.state.stat().st_mode) == 0o700
    for name in ("service.lock", "service.port", "console.token"):
        assert stat.S_IMODE((box.state / name).stat().st_mode) == 0o600, name
    assert request(port, "/api/health") == 200
    assert request(port, "/api/inv/models", box.token()) == 200
    token = box.token()
    code, out, err = box.cli("start")
    assert (code, err) == (0, "")
    assert out.startswith(f"{RUNNING}{port}/ (fake model).")
    assert (box.record(), box.token()) == ((port, pid), token)
    # the lock of the running service is held: a second child stops at it and changes nothing
    assert service._take_lock(box.state / "service.lock") is None
    child = box.popen(
        str(box.start),
        code="import sys; from cerberus_app import service; sys.exit(service.run(sys.argv[1]))",
    )
    assert child.wait(timeout=20) == service.EXIT_LOCKED
    assert (box.record(), box.token()) == ((port, pid), token)


def test_a_planted_record_with_a_live_pid_is_not_taken_for_a_running_service(box):
    box.state.mkdir(mode=0o700, exist_ok=True)
    record = box.state / "service.port"
    record.write_bytes(f"1 {os.getpid()}\n".encode())
    record.chmod(int("600", 8))
    code, out, err = box.cli("start")
    assert (code, err) == (0, "")
    port, pid = box.record()
    assert pid != os.getpid()
    assert out.startswith(f"The shared service started at http://127.0.0.1:{port}/ (fake model).")


def test_disable_stops_the_service_start_then_refuses_and_unset_starts_nothing(box):
    assert box.cli("start")[0] == 0
    pid = box.record()[1]
    assert box.cli("set", "disabled", "true") == (0, f"{service.STOPPED_LINE}\n", "")
    wait_for(lambda: pid not in processes(box.home))
    assert box.flag() == b"true\n"
    assert stat.S_IMODE((box.state / "service.disabled").stat().st_mode) == 0o600
    assert not (box.state / "service.port").exists()
    assert box.cli("start") == (1, "", f"{service.DISABLED_LINE}\n")
    assert not processes(box.home)
    assert box.cli("unset", "disabled") == (0, f"{service.ENABLED_LINE}\n", "")
    assert box.flag() == b"false\n"
    assert not processes(box.home) and not (box.state / "service.port").exists()


def test_a_server_that_holds_the_state_folder_keeps_its_token_and_keeps_running(box):
    holder = box.popen(
        code="import time; from cerberus_investigator.app import build; i = build(); "
        "print('ready', flush=True); time.sleep(60)"
    )
    assert holder.stdout.readline() == "ready\n"
    token = box.token()
    assert box.cli("start") == (1, "", f"{service.OTHER_SERVER_LINE}\n")
    assert box.token() == token
    assert box.cli("set", "disabled", "true")[0] == 0
    assert holder.poll() is None and box.token() == token


def test_a_record_left_by_sigkill_is_stale_and_the_next_start_works(box):
    assert box.cli("start")[0] == 0
    port, pid = box.record()
    os.kill(pid, signal.SIGKILL)
    wait_for(lambda: pid not in processes(box.home))
    assert (box.state / "service.port").exists()
    code, out, _ = box.cli("start")
    assert code == 0 and out.startswith(STARTED)
    assert box.record()[1] != pid


def test_sigterm_removes_the_port_record(box):
    assert box.cli("start")[0] == 0
    pid = box.record()[1]
    os.kill(pid, signal.SIGTERM)
    wait_for(lambda: pid not in processes(box.home))
    assert not (box.state / "service.port").exists()


def test_the_child_gets_no_aws_variable_and_an_absolute_pythonpath(box):
    relative = os.pathsep.join(
        os.path.relpath(p, box.start) for p in box.env["PYTHONPATH"].split(os.pathsep)
    )
    env = {**box.env, "PYTHONPATH": relative, "AWS_PROFILE": "canary", "AWS_": ""}
    assert box.cli("start", env=env)[0] == 0
    entries = Path(f"/proc/{box.record()[1]}/environ").read_bytes().split(b"\0")
    names = dict(e.split(b"=", 1) for e in entries if e)
    assert not [n for n in names if n.startswith(b"AWS_")]
    assert all(os.path.isabs(p) for p in names[b"PYTHONPATH"].split(os.pathsep.encode()))


def test_a_bad_config_prints_the_serve_line_and_starts_nothing(box):
    config = box.start / "cerberus.json"
    config.write_text('{"scope":"generic"}')
    config.chmod(0o600)
    code, out, err = box.cli("start")
    assert (code, out) == (2, "")
    assert err.startswith("cerberus: config error: ") and err.count("\n") == 1
    assert not processes(box.home)


def test_a_start_that_times_out_ends_only_its_own_child(box, capsys, monkeypatch):
    monkeypatch.chdir(box.start)
    other = box.popen(code="import time; time.sleep(60)")
    assert service.start(wait=0) == 1
    assert capsys.readouterr().err == f"{service.FAILED_LINE}\n"
    assert not processes(box.home)
    assert other.poll() is None


def test_a_start_that_times_out_after_a_disable_prints_the_disabled_line(box, capsys, monkeypatch):
    monkeypatch.chdir(box.start)
    real = subprocess.Popen

    def popen_then_disable(*args, **kwargs):
        child = real(*args, **kwargs)
        flag = box.state / "service.disabled"
        flag.write_bytes(b"true\n")
        flag.chmod(0o600)
        return child

    monkeypatch.setattr(service.subprocess, "Popen", popen_then_disable)
    assert service.start(wait=0) == 1
    assert capsys.readouterr().err == f"{service.DISABLED_LINE}\n"
    assert not processes(box.home)


def test_a_disabled_child_fails_before_it_writes_a_token(box):
    assert service.enable() == 0
    (box.state / "service.disabled").write_bytes(b"true\n")
    assert service.run(str(box.start)) == service.EXIT_FAILED
    assert not (box.state / "console.token").exists()


# ---- the stop rules --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("now", "started", "last_used", "disabled", "expected"),
    [
        (1799.9, 0.0, 0.0, False, None),
        (1800.0, 0.0, 0.0, False, "idle"),
        (43199.9, 0.0, 43000.0, False, None),
        (43200.0, 0.0, 43000.0, False, "lifetime"),
        (43200.0, 0.0, 0.0, False, "lifetime"),
        (1.0, 0.0, 1.0, True, "disabled"),
    ],
)
def test_stop_reason_boundaries(now, started, last_used, disabled, expected):
    assert service.stop_reason(now, started, last_used, disabled) == expected


def test_the_fixed_values():
    assert (service.IDLE_SECONDS, service.MAX_SECONDS) == (1800, 43200)
    assert (service.WAIT_SECONDS, service.POLL_SECONDS) == (10, 0.5)


def short_child(box, idle, maximum, extra="") -> subprocess.Popen:
    """A service child with short limits, given as arguments."""
    code = (
        f"import sys\n{extra}\nfrom cerberus_app import service\n"
        f"sys.exit(service.run('.', idle={idle}, maximum={maximum}, poll=0.05))"
    )
    child = box.popen(code=code)
    wait_for(lambda: box.record(), 20)
    return child


def test_token_requests_reset_idle_and_health_and_bad_tokens_do_not(box):
    child = short_child(box, idle=1.0, maximum=60)
    port = box.record()[0]
    token = box.token()
    end = time.monotonic() + 2.5
    while time.monotonic() < end:
        assert request(port, "/api/inv/models", token) == 200
        time.sleep(0.2)
    assert child.poll() is None
    end = time.monotonic() + 6
    while child.poll() is None and time.monotonic() < end:
        with contextlib.suppress(OSError, http.client.HTTPException):
            request(port, "/api/health")
            request(port, "/api/inv/models", "0" * 64)
        time.sleep(0.2)
    assert child.poll() == 0
    assert not (box.state / "service.port").exists()


@pytest.mark.parametrize("flag", ["busy", "streaming"])
def test_a_running_turn_or_stream_blocks_idle_but_not_the_hard_maximum(box, flag):
    patch = (
        "from cerberus_investigator import app as a\nreal = a.build\n"
        "def build(**kw):\n"
        "    inv = real(**kw)\n"
        "    session = a._Session()\n"
        f"    session.{flag} = True\n"
        "    inv._sessions['0' * 32] = session\n"
        "    return inv\n"
        "a.build = build"
    )
    began = time.monotonic()
    child = short_child(box, idle=0.5, maximum=4, extra=patch)
    time.sleep(2)
    assert child.poll() is None
    assert child.wait(timeout=10) == 0
    assert time.monotonic() - began >= 4


def test_one_turn_and_one_stream_are_shared_by_all_clients(tmp_path, data, monkeypatch):
    """Rule f: a serial adapter runs one turn for every client, and a session has one stream."""
    monkeypatch.setattr(inv_app, "gate", lambda adapter, *a, **k: fakes.passed_gate(adapter))
    gate = Gate()
    adapter = FakeAdapter(script=HOLD_SCRIPT)
    adapter.serial = True
    with RealServer(data, tmp_path, adapter=adapter, registry_factory=gate.factory) as srv:
        first, second = new_session(srv), new_session(srv)
        assert turn(srv, first)[0] == 202
        assert gate.entered.wait(10)
        status, raw = turn(srv, second)
        assert status == 409 and json.loads(raw)["error"] == "busy"
        streaming = http.client.HTTPConnection("127.0.0.1", srv.port, timeout=10)
        try:
            path = f"/api/inv/sessions/{first}/events"
            streaming.request("GET", path, headers={"X-Cerberus-Token": TOKEN})
            assert streaming.getresponse().status == 200
            assert request(srv.port, path, TOKEN) == 409
        finally:
            streaming.close()
            gate.release.set()


# ---- hostile argv ----------------------------------------------------------------------


@pytest.mark.parametrize(
    "argv",
    [
        [],
        ["stop"],
        ["start", "now"],
        ["Start"],
        ["set", "disabled"],
        ["set", "disabled", "false"],
        ["set", "disabled", "true", "canary"],
        ["unset", "disabled", "canary"],
        ["\x1b[31mcanary\x00\n"],
        ["canary" * 100000],
        ["--help"],
        ["\udcff"],
    ],
)
def test_a_bad_argument_prints_one_usage_line_and_echoes_nothing(box, capsys, argv):
    assert server.main(["service", *argv]) == 2
    assert capsys.readouterr() == ("", f"{service.USAGE_LINE}\n")
    assert not box.state.exists()


# ---- the state files -------------------------------------------------------------------

GOOD = {"service.lock": b"", "service.port": b"4242 1234\n", "service.disabled": b"false\n"}


def shape(state: Path, name: str, kind: str, monkeypatch) -> None:
    path = state / name
    other = state / "other"
    other.write_bytes(GOOD[name])
    other.chmod(0o600)
    if kind == "link":
        path.symlink_to(other)
    elif kind == "fifo":
        os.mkfifo(path, 0o600)
    elif kind == "folder":
        path.mkdir(mode=0o700)
    elif kind == "hardlink":
        os.link(other, path)
    else:
        content = {
            "oversize": b"x" * 64,
            "bad text": b"yes\n",
            "non-utf8": b"\xff\xfe\n",
        }.get(kind, GOOD[name])
        path.write_bytes(content)
        path.chmod(0o644 if kind == "0644" else 0o600)
        if kind == "foreign owner":
            real = os.getuid()
            monkeypatch.setattr(os, "getuid", lambda: real + 1)


KINDS = ["link", "fifo", "folder", "foreign owner", "0644", "hardlink"]
CONTENT = ["oversize", "bad text", "non-utf8"]


@pytest.mark.parametrize("kind", KINDS + CONTENT)
def test_a_bad_disabled_flag_counts_as_disabled(box, capsys, monkeypatch, kind):
    box.state.mkdir(mode=0o700)
    shape(box.state, "service.disabled", kind, monkeypatch)
    assert service.is_disabled(box.state) is True
    if kind != "foreign owner":  # that stub also changes the owner of the folder
        assert service.start() == 1
        assert capsys.readouterr().err == f"{service.DISABLED_LINE}\n"
        assert not processes(box.home)


def test_an_absent_or_exact_false_flag_is_enabled(box):
    assert service.is_disabled(box.state) is False
    box.state.mkdir(mode=0o700)
    assert service.is_disabled(box.state) is False
    cases = [(b"false\n", False), (b"false", True), (b"true\n", True), (b"", True)]
    for content, expected in cases:
        path = box.state / "service.disabled"
        path.write_bytes(content)
        path.chmod(0o600)
        assert service.is_disabled(box.state) is expected


@pytest.mark.parametrize("kind", KINDS + CONTENT)
def test_a_bad_port_record_is_not_read(box, monkeypatch, kind):
    box.state.mkdir(mode=0o700)
    shape(box.state, "service.port", kind, monkeypatch)
    assert service.read_port_record(box.state) is None


def test_the_port_record_bounds(box):
    box.state.mkdir(mode=0o700)
    path = box.state / "service.port"
    for content, expected in [
        (b"65535 1\n", (65535, 1)),
        (b"65536 1\n", None),
        (b"0 1\n", None),
        (b"1 0\n", None),
        (b"1 9999999999\n", None),
        (b"1 1", None),
        (b"1 1\n\n", None),
    ]:
        path.write_bytes(content)
        path.chmod(0o600)
        assert service.read_port_record(box.state) == expected, content


@pytest.mark.parametrize("kind", ["link", "fifo", "folder", "foreign owner", "hardlink"])
def test_a_bad_lock_file_is_refused(box, monkeypatch, kind):
    box.state.mkdir(mode=0o700)
    shape(box.state, "service.lock", kind, monkeypatch)
    with pytest.raises(service.Untrusted):
        service._take_lock(box.state / "service.lock")
    assert service.run(str(box.start)) == service.EXIT_FAILED
    assert not (box.state / "console.token").exists()


def test_a_lock_file_open_to_others_is_made_private(box):
    box.state.mkdir(mode=0o700)
    path = box.state / "service.lock"
    path.write_bytes(b"")
    path.chmod(0o644)
    os.close(service._take_lock(path))
    assert stat.S_IMODE(path.stat().st_mode) == 0o600


def test_a_linked_state_folder_is_refused(box, capsys):
    real = box.home / "real"
    real.mkdir(mode=0o700)
    box.state.symlink_to(real)
    assert service.start() == 1
    assert capsys.readouterr().err == f"{service.FAILED_LINE}\n"
    assert service.disable() == 1
    assert service.enable() == 1
    assert not list(real.iterdir())


def test_the_flag_write_replaces_a_link_and_keeps_its_target(box, capsys):
    box.state.mkdir(mode=0o700)
    target = box.home / "target"
    target.write_text("keep")
    (box.state / "service.disabled").symlink_to(target)
    assert service.enable() == 0
    assert target.read_text() == "keep" and box.flag() == b"false\n"
    assert sorted(p.name for p in box.state.iterdir()) == ["service.disabled"]


# ---- concurrency -----------------------------------------------------------------------


def test_eight_concurrent_starts_give_one_service(box):
    procs = [box.popen("start") for _ in range(8)]
    results = [(p.communicate(timeout=40), p.returncode) for p in procs]
    assert [code for _, code in results] == [0] * 8, results
    port, pid = box.record()
    assert all(f"http://127.0.0.1:{port}/" in out for (out, _), _ in results)
    wait_for(lambda: processes(box.home) == [pid])


def test_concurrent_start_and_disable_always_end_disabled_with_no_process(box):
    for _ in range(20):
        assert box.cli("unset", "disabled")[0] == 0
        start = box.popen("start")
        stop = box.popen("set", "disabled", "true")
        start.communicate(timeout=40)
        stop.communicate(timeout=40)
        assert stop.returncode == 0
        wait_for(lambda: not processes(box.home))
        assert box.flag() == b"true\n"


@pytest.mark.parametrize("provider", [False, True], ids=["no-provider", "ollama-enabled"])
def test_a_global_generic_file_leaves_the_service_in_the_cerberus_scope(box, provider):
    """ADR 0051 D1: the scope is hard-coded to cerberus here, which is narrower than the file."""
    folder = box.home / ".config" / "cerberus"
    folder.mkdir(parents=True)
    ollama = {"enabled": True, "url": "http://127.0.0.1:11434", "models": ["s"], "model": "s"}
    config = {"scope": "generic", **({"provider": {"ollama": ollama}} if provider else {})}
    (folder / "cerberus.json").write_text(json.dumps(config))
    (folder / "cerberus.json").chmod(0o600)
    assert box.cli("start")[0] == 0
    port, token = box.record()[0], box.token()
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("GET", "/api/inv/policy", headers={"X-Cerberus-Token": token})
        assert json.loads(connection.getresponse().read())["scope"] == "cerberus"
    finally:
        connection.close()
