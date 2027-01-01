"""A private server for one terminal client (step 21.23g; ADR 0050 D13 a and c).

    python -m cerberus_app.standalone <folder> <start folder>   (console/scripts/tui.sh runs it)

The defaults of the shared service (cerberus scope, fake model, no marks, no live reads, no
Bedrock), with its own state folder, so its own lock, token and ephemeral port. The launcher holds
the write end of stdin: end of file means that the client is gone, and the server stops. It has no
idle limit and no maximum lifetime, and it does not read the shared service's disabled flag.

<folder> is a fresh `cerberus-standalone-*` folder of this user, mode 0700. The server removes it
at its end. It prints the port on stdout after it listens, then sends stdout and stderr to
/dev/null: the client owns the terminal.
"""

import contextlib
import os
import shutil
import signal
import stat
import sys
import threading
from pathlib import Path

from cerberus_app import server, service

PREFIX = "cerberus-standalone-"
PORT_FILE = "server.port"

EXIT_FAILED = 1  # any other error; no output, the launcher prints its own fixed line
EXIT_CONFIG = 2  # the config error line was printed
EXIT_FOLDER = 5  # the folder is not ours: nothing is removed


def _private(folder: Path) -> bool:
    """A real `cerberus-standalone-*` folder (not a link) of this user, mode exactly 0700."""
    try:
        info = folder.lstat()
    except OSError:
        return False
    return (
        folder.name.startswith(PREFIX)
        and stat.S_ISDIR(info.st_mode)
        and info.st_uid == os.getuid()
        and stat.S_IMODE(info.st_mode) == 0o700
    )


def run(folder: Path, start: str) -> int:
    if not _private(folder):
        return EXIT_FOLDER
    investigator = None
    try:
        import uvicorn

        from cerberus_investigator.app import build
        from cerberus_investigator.server_config import ConfigError, load_server_config

        try:
            server_config = load_server_config(start, os.environ)
        except ConfigError as exc:  # the path, the reason and the key; never a value
            print(f"cerberus: config error: {exc}", file=sys.stderr, flush=True)
            return EXIT_CONFIG
        sock = server._bind(server.HOST, 0)  # an ephemeral port
        port = sock.getsockname()[1]
        investigator = build(state_dir=folder, scope="cerberus")  # fake model
        investigator.server_config = server_config
        app = server.create_app(port, investigator=investigator)
        config = uvicorn.Config(
            app,
            timeout_graceful_shutdown=2,
            log_level="warning",
            access_log=False,
            server_header=False,
            proxy_headers=False,
            ws="none",
        )
        _serve(uvicorn.Server(config), sock, folder, port)
        return 0
    except Exception:  # no output: it could name a path
        return EXIT_FAILED
    finally:
        if investigator is not None:
            investigator.state_lock.close()
        with contextlib.suppress(OSError):
            shutil.rmtree(folder)


def _serve(runner, sock, folder: Path, port: int) -> None:
    # uvicorn raises a caught signal again after its shutdown: these keep the cleanup running.
    # SIGHUP does not stop the server by itself; the end of the client does.
    for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(number, lambda *_: None)
    signal.signal(signal.SIGQUIT, signal.SIG_IGN)
    done = threading.Event()

    def client_gone():
        with contextlib.suppress(OSError):
            while os.read(0, 1024):
                pass
        runner.should_exit = True

    def announce():
        try:
            while not runner.started:
                if done.wait(0.05):
                    return
            service._write_record(folder / PORT_FILE, f"{port} {os.getpid()}\n".encode())
            print(port, flush=True)
            null = os.open(os.devnull, os.O_WRONLY)
            os.dup2(null, 1)
            os.dup2(null, 2)
            os.close(null)
        except Exception:  # a server that cannot be announced stops
            runner.should_exit = True

    # a daemon: it can stay blocked in the read when a signal stops the server
    threading.Thread(target=client_gone, name="standalone-client", daemon=True).start()
    announcer = threading.Thread(target=announce, name="standalone-port", daemon=True)
    announcer.start()
    try:
        runner.run(sockets=[sock])
    finally:
        done.set()
        announcer.join()


if __name__ == "__main__":
    sys.exit(run(Path(sys.argv[1]), sys.argv[2]) if len(sys.argv) == 3 else EXIT_FOLDER)
