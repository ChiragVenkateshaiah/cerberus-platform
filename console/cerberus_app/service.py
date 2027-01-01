"""The shared service (step 21.23f; ADR 0050 Amendment 2): one background `serve` per state folder.

    python -m cerberus_app service start | set disabled true | unset disabled
    python -m cerberus_app.service <start folder>     (the child; `start` runs it)

The child is the investigator server with the defaults of a plain `serve`: cerberus scope, fake
model, no decision marks, no live reads and no Bedrock. It binds an ephemeral port on 127.0.0.1.
It stops by itself: idle, hard maximum, or the disabled flag. No command sends it a signal.

State files in ~/.cerberus (folder 0700, files 0600):
  service.lock      flock held by the running service for its whole life
  service.port      "<port> <pid>\\n", written after the server has started
  service.disabled  "true\\n" or "false\\n"; only set and unset write it
"""

import fcntl
import os
import re
import secrets
import signal
import stat

# The one exception to the ADR 0024 rule 5 ban: `start` runs this interpreter on this module
# (ADR 0050 Amendment 2: the shared service starts nothing but the Cerberus server).
import subprocess  # noqa: TID251
import sys
import threading
import time
from pathlib import Path

from cerberus_app import server

IDLE_SECONDS = 1800.0
MAX_SECONDS = 43200.0
WAIT_SECONDS = 10.0  # the longest wait of `start` and of `set disabled true`
POLL_SECONDS = 0.5  # the watcher

LOCK_FILE = "service.lock"
PORT_FILE = "service.port"
DISABLED_FILE = "service.disabled"
MAX_PORT_BYTES = 32
_PORT_RECORD = re.compile(rb"([1-9][0-9]{0,4}) ([1-9][0-9]{0,9})\n")
_MAX_PID = 2**31 - 1

# child exit codes
EXIT_LOCKED = 3  # a service already holds service.lock
EXIT_OTHER_SERVER = 4  # another server holds console.lock
EXIT_FAILED = 5  # disabled, or any other error

CONSOLE_DIR = Path(__file__).resolve().parents[1]

USAGE_LINE = "Usage: cerberus_app service start | set disabled true | unset disabled"
DISABLED_LINE = "The shared service is disabled. Run: service unset disabled."
OTHER_SERVER_LINE = "Cannot start: another server holds this state folder."
FAILED_LINE = "The shared service did not start."
STOPPED_LINE = "Disabled. The shared service is not running."
STILL_RUNNING_LINE = "Disabled. The service did not stop in time."
ENABLED_LINE = "Enabled. Nothing was started."
FLAG_LINE = "Cannot write the disabled flag."
_URL_TEXT = "at http://127.0.0.1:{port}/ (fake model). It stops after 30 minutes idle or 12 hours."


class Untrusted(Exception):
    """A state file or folder that fails the type, owner or mode check. No text, no path."""


# ---- the state files -------------------------------------------------------------------


def state_dir() -> Path:
    return Path.home() / ".cerberus"


def _private_dir(path: Path) -> None:
    """A real folder (not a link) of this user, set to 0700."""
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise Untrusted
    if stat.S_IMODE(info.st_mode) != 0o700:
        path.chmod(0o700)


def _read_record(path: Path, cap: int) -> bytes | None:
    """The bytes of a state file, None when it is absent. Anything odd raises Untrusted."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    except OSError:
        raise Untrusted from None
    try:
        info = os.fstat(fd)
        # nlink 0 is a file that a rename has just replaced: not a second link
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_uid != os.getuid()
            or info.st_nlink > 1
            or stat.S_IMODE(info.st_mode) & 0o077
        ):
            raise Untrusted
        data = os.read(fd, cap + 1)
    except OSError:
        raise Untrusted from None
    finally:
        os.close(fd)
    if len(data) > cap:
        raise Untrusted
    return data


def _write_record(path: Path, data: bytes) -> None:
    """Write through a new 0600 file, then rename. The rename replaces a link, never follows it."""
    temp = path.with_name(f".{path.name}.{secrets.token_hex(8)}")
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, "wb") as handle:
            os.fchmod(handle.fileno(), 0o600)  # whatever the umask was
            handle.write(data)
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def is_disabled(folder: Path | None = None) -> bool:
    """Fail closed: only an absent flag or an exact, private "false\\n" means enabled."""
    try:
        data = _read_record((folder or state_dir()) / DISABLED_FILE, len(b"false\n"))
    except Untrusted:
        return True
    return data is not None and data != b"false\n"


def read_port_record(folder: Path) -> tuple[int, int] | None:
    """(port, pid) from a record that passes every check, else None."""
    try:
        data = _read_record(folder / PORT_FILE, MAX_PORT_BYTES)
    except Untrusted:
        return None
    match = None if data is None else _PORT_RECORD.fullmatch(data)
    if match is None:
        return None
    port, pid = int(match[1]), int(match[2])
    return (port, pid) if port <= 65535 and pid <= _MAX_PID else None


def _take_lock(path: Path) -> int | None:
    """The open, locked descriptor, or None when another process holds the lock."""
    try:
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    except OSError:
        raise Untrusted from None
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1:
        os.close(fd)
        raise Untrusted
    os.fchmod(fd, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        os.close(fd)
        return None
    return fd


# ---- the child -------------------------------------------------------------------------


def boottime() -> float:
    return time.clock_gettime(time.CLOCK_BOOTTIME)  # it counts suspend time too


def stop_reason(
    now: float,
    started: float,
    last_used: float,
    disabled: bool,
    idle: float = IDLE_SECONDS,
    maximum: float = MAX_SECONDS,
) -> str | None:
    if disabled:
        return "disabled"
    if now - started >= maximum:
        return "lifetime"
    if now - last_used >= idle:
        return "idle"
    return None


class _Use:
    """The investigator, plus the time of the last request that held the token."""

    def __init__(self, investigator, clock):
        self.investigator = investigator
        self.clock = clock
        self.last_used = clock()

    async def __call__(self, scope, receive, send):
        if self.investigator._authorised(scope):  # a bad token is not use
            self.last_used = self.clock()
        await self.investigator(scope, receive, send)


def run(
    folder: str,
    *,
    idle: float = IDLE_SECONDS,
    maximum: float = MAX_SECONDS,
    poll: float = POLL_SECONDS,
    clock=boottime,
) -> int:
    """The child process. `folder` is the start folder of the server config."""
    state = state_dir()
    try:
        _private_dir(state)
        lock = _take_lock(state / LOCK_FILE)
    except (OSError, Untrusted):
        return EXIT_FAILED
    if lock is None:
        return EXIT_LOCKED
    try:
        if is_disabled(state):
            return EXIT_FAILED
        (state / PORT_FILE).unlink(missing_ok=True)  # a record of a service that was killed
        return _serve(folder, state, idle=idle, maximum=maximum, poll=poll, clock=clock)
    except Exception:  # no output: the parent prints its own fixed line
        return EXIT_FAILED
    finally:
        os.close(lock)


def _serve(folder: str, state: Path, *, idle, maximum, poll, clock) -> int:
    import uvicorn

    from cerberus_investigator.app import build
    from cerberus_investigator.server_config import load_server_config
    from cerberus_investigator.store import AlreadyRunning

    server_config = load_server_config(folder, os.environ)
    sock = server._bind(server.HOST, 0)  # an ephemeral port
    port = sock.getsockname()[1]
    try:
        investigator = build(scope="cerberus")  # fake model, no marks, no live reads
    except AlreadyRunning:
        sock.close()
        return EXIT_OTHER_SERVER
    investigator.server_config = server_config
    started = clock()
    use = _Use(investigator, clock)
    app = server.create_app(port, investigator=use)
    config = uvicorn.Config(
        app,
        timeout_graceful_shutdown=2,
        log_level="warning",
        access_log=False,
        server_header=False,
        proxy_headers=False,
        ws="none",
    )
    runner = uvicorn.Server(config)
    # uvicorn raises a caught signal again after its shutdown: these keep the cleanup running
    for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(number, lambda *_: None)
    done = threading.Event()

    def watch():
        written = False
        try:
            while True:
                if not written and runner.started:
                    record = f"{port} {os.getpid()}\n".encode()
                    _write_record(state / PORT_FILE, record)
                    written = True
                with investigator._lock:
                    if any(s.busy or s.streaming for s in investigator._sessions.values()):
                        use.last_used = clock()
                disabled = is_disabled(state)
                if stop_reason(clock(), started, use.last_used, disabled, idle, maximum):
                    break
                if done.wait(poll if written else min(poll, 0.05)):
                    return
        except Exception:  # noqa: S110 - a watcher that fails stops the service (below)
            pass
        runner.should_exit = True

    watcher = threading.Thread(target=watch, name="service-watch", daemon=True)
    watcher.start()
    try:
        runner.run(sockets=[sock])
    finally:
        done.set()
        watcher.join()
        (state / PORT_FILE).unlink(missing_ok=True)
        investigator.state_lock.close()  # before service.lock: a new start finds both free
    return 0


# ---- the commands ----------------------------------------------------------------------


def _say(text: str, code: int) -> int:
    print(text, file=sys.stdout if code == 0 else sys.stderr, flush=True)
    return code


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def _child_env(env) -> dict[str, str]:
    """No AWS variable reaches the child. PYTHONPATH is absolute: the child starts in console/."""
    child = {k: v for k, v in env.items() if not k.startswith(server.REFUSED_AWS_PREFIX)}
    if child.get("PYTHONPATH"):
        parts = child["PYTHONPATH"].split(os.pathsep)
        child["PYTHONPATH"] = os.pathsep.join(os.path.abspath(part) for part in parts)
    return child


def start(*, wait: float = WAIT_SECONDS) -> int:
    state = state_dir()
    try:
        _private_dir(state)
    except (OSError, Untrusted):
        return _say(FAILED_LINE, 1)
    if is_disabled(state):
        return _say(DISABLED_LINE, 1)
    try:
        folder = os.getcwd()
    except OSError:
        return _say("cerberus: config error: the start folder cannot be read", 2)
    try:
        from cerberus_investigator.server_config import ConfigError, load_server_config
    except ImportError:
        return _say(FAILED_LINE, 1)
    try:  # checked here so that the owner sees the reason; the child reads it again
        load_server_config(folder, os.environ)
    except ConfigError as exc:  # the path, the reason and the key; never a value
        return _say(f"cerberus: config error: {exc}", 2)
    child = subprocess.Popen(  # noqa: S603 - this interpreter and a fixed module
        [sys.executable, "-m", "cerberus_app.service", folder],
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        cwd=CONSOLE_DIR,
        env=_child_env(os.environ),
    )
    deadline = time.monotonic() + wait
    while time.monotonic() < deadline:
        # No network call here: a service writes its record only after it listens. Our child's
        # pid proves "started". Another pid counts only after our child found the lock held.
        code = child.poll()
        record = read_port_record(state)
        if record is not None and _alive(record[1]):
            port, pid = record
            if pid == child.pid or code == EXIT_LOCKED:
                what = "started" if pid == child.pid else "is already running"
                return _say(f"The shared service {what} {_URL_TEXT.format(port=port)}", 0)
        if code == EXIT_OTHER_SERVER:
            return _say(OTHER_SERVER_LINE, 1)
        if code is not None and code != EXIT_LOCKED:
            return _say(FAILED_LINE, 1)
        time.sleep(0.05)
    if child.poll() is None:  # only the child of this command
        child.terminate()
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
    # a `set disabled true` during this start is the reason, not a fault
    return _say(DISABLED_LINE if is_disabled(state) else FAILED_LINE, 1)


def disable(*, wait: float = WAIT_SECONDS) -> int:
    """Write the flag, then wait until the service gives up its lock. No signal is sent."""
    state = state_dir()
    try:
        _private_dir(state)
        _write_record(state / DISABLED_FILE, b"true\n")
    except (OSError, Untrusted):
        return _say(FLAG_LINE, 1)
    deadline = time.monotonic() + wait
    while True:
        try:
            lock = _take_lock(state / LOCK_FILE)
        except (OSError, Untrusted):
            lock = None
        if lock is not None:
            os.close(lock)
            return _say(STOPPED_LINE, 0)
        if time.monotonic() >= deadline:
            return _say(STILL_RUNNING_LINE, 1)
        time.sleep(0.05)


def enable() -> int:
    state = state_dir()
    try:
        _private_dir(state)
        _write_record(state / DISABLED_FILE, b"false\n")
    except (OSError, Untrusted):
        return _say(FLAG_LINE, 1)
    return _say(ENABLED_LINE, 0)


def command(argv: list[str]) -> int:
    """`cerberus_app service ...`: exactly three forms. A bad one is never echoed."""
    if argv == ["start"]:
        return start()
    if argv == ["set", "disabled", "true"]:
        return disable()
    if argv == ["unset", "disabled"]:
        return enable()
    return _say(USAGE_LINE, 2)


if __name__ == "__main__":
    sys.exit(run(sys.argv[1]) if len(sys.argv) == 2 else 2)
