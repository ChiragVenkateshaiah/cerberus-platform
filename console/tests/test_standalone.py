"""`--standalone` (step 21.23g): the launcher console/scripts/tui.sh and the private server.

The real script and real server processes, with a fake `bun` on PATH and a temp HOME,
CERBERUS_HOME and TMPDIR. No test reads or writes the real ~/.cerberus, and only processes of the
temp HOME are killed.
"""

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

from cerberus_app import service

REPO = Path(__file__).resolve().parents[2]
CONSOLE = REPO / "console"
SCRIPT = CONSOLE / "scripts" / "tui.sh"
MODULES = (b"cerberus_app.standalone", b"cerberus_app.service")
PLAIN = ["--conditions=browser", "src/main.tsx"]
USAGE = "Usage: make tui ARGS='--standalone [directory] [--last]'\n"
VARIABLES = "--standalone does not use CERBERUS_INV_URL or CERBERUS_INV_TOKEN_FILE. Unset them.\n"

# records its arguments and environment, then lives until `quit` exists (a minute at most)
FAKE_BUN = """#!/bin/sh
env -0 >"$FAKE_RECORD/env"
printf '%s\\0' "$@" >"$FAKE_RECORD/argv.tmp"
mv "$FAKE_RECORD/argv.tmp" "$FAKE_RECORD/argv"
n=0
while [ ! -e "$FAKE_RECORD/quit" ] && [ "$n" -lt 1200 ]; do sleep 0.05; n=$((n + 1)); done
"""


def processes(home: Path, module: bytes = MODULES[0]) -> list[int]:
    """The server processes of this temp HOME, and no other."""
    found = []
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            if module not in (entry / "cmdline").read_bytes().split(b"\0"):
                continue
            if f"HOME={home}".encode() in (entry / "environ").read_bytes().split(b"\0"):
                found.append(int(entry.name))
        except OSError:
            continue
    return found


def wait_for(check, seconds=20.0):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.02)
    raise AssertionError("timed out")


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


class Box:
    def __init__(self, root: Path):
        self.home = root / "home"
        self.start = root / "start"
        self.tmp = root / "tmp"
        self.record = root / "record"
        bin_dir = root / "bin"
        for folder in (self.home, self.start, self.tmp, self.record, bin_dir, root / "c-home"):
            folder.mkdir()
        bun = bin_dir / "bun"
        bun.write_text(FAKE_BUN)
        bun.chmod(0o755)
        self.state = self.home / ".cerberus"
        self.env = {
            "PATH": os.pathsep.join([str(bin_dir), os.environ.get("PATH", "")]),
            "HOME": str(self.home),
            "CERBERUS_HOME": str(root / "c-home"),
            "TMPDIR": str(self.tmp),
            "FAKE_RECORD": str(self.record),
        }
        self.spawned: list[subprocess.Popen] = []

    def popen(self, command: list[str], env=None) -> subprocess.Popen:
        number = len(self.spawned)
        with (
            open(self.record / f"out{number}", "wb") as out,
            open(self.record / f"err{number}", "wb") as err,
        ):
            proc = subprocess.Popen(  # noqa: S603 - the script under test and fixed words
                command,
                cwd=self.start,
                env={**self.env, **(env or {})},
                stdin=subprocess.DEVNULL,
                stdout=out,
                stderr=err,
            )
        proc.number = number
        self.spawned.append(proc)
        return proc

    def tui(self, *words, env=None, py=sys.executable) -> subprocess.Popen:
        return self.popen(["bash", str(SCRIPT), str(py), *words], env=env)  # noqa: S607

    def output(self, proc) -> tuple[str, str]:
        number = proc.number
        return (
            (self.record / f"out{number}").read_text(),
            (self.record / f"err{number}").read_text(),
        )

    def refused(self, *words, env=None) -> tuple[int, str, str]:
        proc = self.tui(*words, env=env)
        proc.wait(timeout=40)
        return (proc.returncode, *self.output(proc))

    def argv(self) -> list[str]:
        path = self.record / "argv"
        wait_for(path.exists)
        return path.read_text().split("\0")[:-1]

    def client_env(self) -> dict[str, str]:
        pairs = (self.record / "env").read_text().split("\0")[:-1]
        return dict(pair.split("=", 1) for pair in pairs)

    def folders(self) -> list[Path]:
        return sorted(self.tmp.glob("cerberus-standalone-*"))

    def quit(self, proc) -> None:
        (self.record / "quit").touch()
        assert proc.wait(timeout=20) == 0

    def private(self, *words, env=None):
        """Start a private client; (process, folder, port) after the fake client runs."""
        proc = self.tui(*words, env=env)
        argv = self.argv()
        assert argv[:3] == [*PLAIN, "--server"]
        assert argv[3].startswith("http://127.0.0.1:")
        (folder,) = self.folders()
        return proc, folder, int(argv[3].rsplit(":", 1)[1])

    def gone(self, folder: Path) -> None:
        wait_for(lambda: not processes(self.home) and not folder.exists())

    def nothing_started(self) -> None:
        assert self.folders() == []
        assert processes(self.home) == []

    def flag(self, data: bytes) -> None:
        self.state.mkdir(mode=0o700, exist_ok=True)
        path = self.state / "service.disabled"
        path.write_bytes(data)
        path.chmod(0o600)


@pytest.fixture()
def box(tmp_path):
    made = Box(tmp_path)
    yield made
    (made.record / "quit").touch()
    for proc in made.spawned:
        if proc.poll() is None:
            proc.kill()
        proc.wait(timeout=10)
    for module in MODULES:
        for pid in processes(made.home, module):
            with contextlib.suppress(OSError):
                os.kill(pid, signal.SIGKILL)


def mode(path: Path) -> int:
    return stat.S_IMODE(path.lstat().st_mode)


def test_a_private_server_has_its_own_folder_and_token_in_no_argv_env_or_output(box):
    proc, folder, port = box.private("--standalone", env={"AWS_FAKE_NAME": "x"})
    assert port not in (8765, 8811)
    assert mode(folder) == 0o700
    assert mode(folder / "console.token") == 0o600
    assert mode(folder / "server.port") == 0o600
    (pid,) = processes(box.home)
    assert (folder / "server.port").read_text() == f"{port} {pid}\n"
    assert box.client_env()["CERBERUS_INV_TOKEN_FILE"] == str(folder / "console.token")
    token = (folder / "console.token").read_text().strip()
    time.sleep(1.0)  # the server must still run while the client holds its descriptor
    assert request(port, "/api/inv/models", token) == 200
    assert request(port, "/api/inv/models") != 200
    server_env = (Path("/proc") / str(pid) / "environ").read_bytes()
    assert b"AWS_FAKE_NAME" not in server_env
    seen = [
        "\0".join(box.argv()),
        (box.record / "env").read_text(),
        (Path("/proc") / str(pid) / "cmdline").read_bytes().decode(),
        server_env.decode(errors="replace"),
    ]
    box.quit(proc)
    seen.extend(box.output(proc))
    assert not any(token in text for text in seen)
    box.gone(folder)


def test_a_directory_and_last_are_taken_and_only_last_reaches_the_client(box):
    proc, folder, _ = box.private("--standalone", str(box.start), "--last")
    assert box.argv()[4:] == ["--last"]
    (pid,) = processes(box.home)
    words = (Path("/proc") / str(pid) / "cmdline").read_bytes().split(b"\0")
    assert words[-2].decode() == str(box.start)
    box.quit(proc)
    box.gone(folder)


@pytest.mark.parametrize("ending", ["killed", "exited"])
def test_the_server_ends_with_its_client_and_removes_the_folder(box, ending):
    proc, folder, _ = box.private("--standalone")
    assert len(processes(box.home)) == 1
    if ending == "killed":
        proc.kill()
        proc.wait(timeout=10)
    else:
        box.quit(proc)
    box.gone(folder)


@pytest.mark.parametrize("number", [signal.SIGTERM, signal.SIGINT])
def test_a_signal_to_the_server_removes_the_folder(box, number):
    _, folder, _ = box.private("--standalone")
    (pid,) = processes(box.home)
    os.kill(pid, number)
    box.gone(folder)


@pytest.mark.parametrize("number", [signal.SIGHUP, signal.SIGQUIT])
def test_a_hangup_or_quit_signal_does_not_cut_the_cleanup(box, number):
    proc, folder, port = box.private("--standalone")
    (pid,) = processes(box.home)
    os.kill(pid, number)
    time.sleep(0.5)  # the terminal sends these to both: the client's end stops the server
    token = (folder / "console.token").read_text().strip()
    assert request(port, "/api/inv/models", token) == 200
    box.quit(proc)
    box.gone(folder)


def test_a_running_shared_service_keeps_its_token_lock_and_port_files(box):
    env = {"PYTHONPATH": os.pathsep.join([str(CONSOLE), str(REPO / "agents")])}
    started = box.popen([sys.executable, "-m", "cerberus_app", "service", "start"], env=env)
    assert started.wait(timeout=40) == 0
    names = ("console.token", "console.lock", "service.lock", "service.port")
    before = {name: (box.state / name).read_bytes() for name in names}
    proc, folder, port = box.private("--standalone")
    shared_port, _ = service.read_port_record(box.state)
    assert port != shared_port
    assert (folder / "console.token").read_bytes() != before["console.token"]
    box.quit(proc)
    box.gone(folder)
    assert {name: (box.state / name).read_bytes() for name in names} == before
    assert len(processes(box.home, MODULES[1])) == 1


def test_set_disabled_true_does_not_stop_a_private_server(box):
    proc, folder, port = box.private("--standalone")
    env = {"PYTHONPATH": os.pathsep.join([str(CONSOLE), str(REPO / "agents")])}
    words = ["service", "set", "disabled", "true"]
    stopped = box.popen([sys.executable, "-m", "cerberus_app", *words], env=env)
    assert stopped.wait(timeout=40) == 0
    time.sleep(1.5)  # longer than the shared service's flag check
    assert len(processes(box.home)) == 1
    token = (folder / "console.token").read_text().strip()
    assert request(port, "/api/inv/models", token) == 200
    box.quit(proc)
    box.gone(folder)


@pytest.mark.parametrize("data", [b"true\n", b"yes\n", b""])
def test_a_set_or_bad_disabled_flag_gives_a_private_server(box, data):
    box.flag(data)
    proc, folder, _ = box.private()
    assert len(processes(box.home)) == 1
    box.quit(proc)
    box.gone(folder)


@pytest.mark.parametrize("data", [b"false\n", None])
def test_without_the_flag_the_client_runs_as_before(box, data):
    if data is not None:
        box.flag(data)
    words = [str(box.start), "--last"]
    proc = box.tui(*words)
    assert box.argv() == [*PLAIN, *words]
    box.nothing_started()
    box.quit(proc)


def test_plain_tui_needs_no_python_when_there_is_no_flag(box):
    proc = box.tui(py="/nonexistent/python")
    assert box.argv() == PLAIN
    box.quit(proc)


def test_a_flag_that_cannot_be_checked_starts_nothing(box):
    box.flag(b"true\n")
    proc = box.tui(py="/bin/false")
    assert proc.wait(timeout=20) == 1
    assert box.output(proc) == ("", "Cannot read the disabled flag.\n")
    assert not (box.record / "argv").exists()
    box.nothing_started()


def test_a_dangling_flag_symlink_gives_a_private_server(box):
    box.state.mkdir(mode=0o700)
    (box.state / "service.disabled").symlink_to(box.state / "nowhere")
    proc, folder, _ = box.private()
    box.quit(proc)
    box.gone(folder)


@pytest.mark.parametrize("words", [[], ["--standalone"]])
def test_a_missing_app_environment_gives_one_line_and_starts_nothing(box, words):
    if not words:
        box.flag(b"true\n")
    proc = box.tui(*words, py="/nonexistent/python")
    assert proc.wait(timeout=20) == 1
    line = "The app environment is missing. Run: make tui ARGS='--standalone'\n"
    assert box.output(proc) == ("", line)
    assert not (box.record / "argv").exists()
    box.nothing_started()


@pytest.mark.parametrize(
    ("words", "env"),
    [
        (["--server", "http://127.0.0.1:1"], {}),
        (["--server=x"], {}),
        (["--help"], {}),
        ([], {"CERBERUS_INV_URL": "http://127.0.0.1:1"}),
        ([], {"CERBERUS_INV_TOKEN_FILE": "token-file"}),
    ],
)
def test_a_named_server_passes_through_while_disabled(box, words, env):
    box.flag(b"true\n")
    proc = box.tui(*words, env=env)
    assert box.argv() == [*PLAIN, *words]
    box.nothing_started()
    box.quit(proc)


@pytest.mark.parametrize(
    ("words", "env", "line"),
    [
        (["--server", "http://127.0.0.1:1"], {}, USAGE),
        (["--server=planted-word"], {}, USAGE),
        (["--standalone"], {}, USAGE),
        (["one", "two"], {}, USAGE),
        ([], {"CERBERUS_INV_URL": "planted-word"}, VARIABLES),
        ([], {"CERBERUS_INV_TOKEN_FILE": "planted-word"}, VARIABLES),
        (["/nonexistent/planted-word"], {}, "The folder must exist.\n"),
    ],
)
def test_standalone_refuses_and_starts_nothing(box, words, env, line):
    assert box.refused("--standalone", *words, env=env) == (1, "", line)
    assert not (box.record / "argv").exists()
    box.nothing_started()


def test_a_bad_config_gives_one_line_and_starts_nothing(box):
    (box.start / "cerberus.json").write_text("{")
    code, out, err = box.refused("--standalone")
    assert (code, out) == (2, "")
    assert err.startswith("cerberus: config error: ") and err.count("\n") == 1
    assert not (box.record / "argv").exists()
    wait_for(lambda: not processes(box.home))
    box.nothing_started()


def test_a_server_that_fails_gives_one_line_and_leaves_no_folder(box):
    proc = box.tui("--standalone", py="/bin/false")
    assert proc.wait(timeout=20) == 1
    assert box.output(proc) == ("", "The private server did not start.\n")
    box.nothing_started()


@pytest.mark.parametrize("words", [["--standalone"], []], ids=["server", "flag-check"])
def test_a_module_planted_in_the_start_folder_is_not_imported(box, words):
    if not words:
        box.flag(b"true\n")
    marker = box.record / "planted"
    package = box.start / "cerberus_app"
    package.mkdir()
    (package / "__init__.py").write_text(f"open({str(marker)!r}, 'w').close()\n")
    (package / "standalone.py").write_text("raise SystemExit(1)\n")
    proc, folder, _ = box.private(*words)
    assert not marker.exists()
    box.quit(proc)
    box.gone(folder)


@pytest.mark.parametrize(
    ("name", "bits"),
    [("cerberus-standalone-open", 0o755), ("other-folder", 0o700), ("link", 0o700)],
)
def test_the_server_refuses_and_keeps_a_folder_that_is_not_private(box, name, bits):
    folder = box.tmp / name
    if name == "link":
        target = box.tmp / "cerberus-standalone-target"
        target.mkdir(mode=0o700)
        folder = box.tmp / "cerberus-standalone-link"
        folder.symlink_to(target)
    else:
        folder.mkdir()
        folder.chmod(bits)
    (folder / "keep").write_text("keep")
    env = {"PYTHONPATH": os.pathsep.join([str(CONSOLE), str(REPO / "agents")])}
    words = ["-m", "cerberus_app.standalone", str(folder), str(box.start)]
    proc = box.popen([sys.executable, *words], env=env)
    assert proc.wait(timeout=20) == 5
    assert (folder / "keep").read_text() == "keep"


@pytest.mark.parametrize("provider", [False, True], ids=["no-provider", "ollama-enabled"])
def test_a_global_generic_file_leaves_the_private_server_in_the_cerberus_scope(box, provider):
    """ADR 0051 D1: the scope is hard-coded to cerberus here, which is narrower than the file."""
    folder = box.home / ".config" / "cerberus"
    folder.mkdir(parents=True)
    ollama = {"enabled": True, "url": "http://127.0.0.1:11434", "models": ["s"], "model": "s"}
    config = {"scope": "generic", **({"provider": {"ollama": ollama}} if provider else {})}
    (folder / "cerberus.json").write_text(json.dumps(config))
    (folder / "cerberus.json").chmod(0o600)
    proc, private, port = box.private("--standalone")
    token = (private / "console.token").read_text().strip()
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("GET", "/api/inv/policy", headers={"X-Cerberus-Token": token})
        assert json.loads(connection.getresponse().read())["scope"] == "cerberus"
    finally:
        connection.close()
    box.quit(proc)
    box.gone(private)
