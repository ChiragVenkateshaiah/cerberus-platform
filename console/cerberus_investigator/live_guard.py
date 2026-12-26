"""The live-path guards of the investigator (ADR 0039 D6 and D8; plan 21.11e, Opus pass item 3).

Stdlib only. This is console code, not `cerberus_core`. The live path (the server and
`eval_inv --live`) runs only when the AI home resolves to `~/.cerberus` exactly. On that home the
core checks the kill switch before every call (`GatedAdapter.complete`), so the default
`~/.cerberus/.ai-off` is checked too. A home that is not the default is refused before any call.

`eval_inv --live` holds `<ai_home>/inv-eval.lock` with flock for its whole run. The server path
checks that lock without blocking, before it offers or serves a live turn.
"""

import contextlib
import fcntl
import os
import stat
from pathlib import Path

EVAL_LOCK_NAME = "inv-eval.lock"
HOME_NAME = ".cerberus"
OWNER_MODE = stat.S_IRUSR | stat.S_IWUSR  # 0600, the mode of the lock file
HOME_MODE = stat.S_IRWXU  # 0700, the mode of a folder this code creates
REASONS = frozenset({"ai_home", "eval_running"})


class LiveRefused(Exception):
    """A live call or a live offer may not run. `reason` is one of REASONS (a fixed code)."""

    def __init__(self, reason: str):
        if reason not in REASONS:
            raise ValueError("unknown live refusal reason")
        super().__init__(reason)
        self.reason = reason


def expected_home() -> Path:
    """The one AI home of the live path: `~/.cerberus`, from the home of this user.

    When the home of this user cannot be found, Path.home() raises RuntimeError. That is refused
    as the AI home (fixed reason, no path in the message), so eval_routes and check_live refuse.
    """
    try:
        return Path.home() / HOME_NAME
    except RuntimeError as exc:
        raise LiveRefused("ai_home") from exc


def check_home(ai_home) -> None:
    """Refuse unless the AI home is `~/.cerberus`. The comparison uses the real paths (symlinks
    resolved), so a `CERBERUS_AI_HOME` that points elsewhere is refused here, before any call.
    Raises LiveRefused("ai_home").
    """
    if Path(ai_home).resolve() != expected_home().resolve():
        raise LiveRefused("ai_home")


def eval_running(ai_home) -> bool:
    """True while `eval_inv --live` holds the lock. A missing lock file is not held.

    The file is opened read-only and never created. Any error other than not-found means held
    (fail closed). A path that is not a regular file (a FIFO, a directory, a device) is held too.
    The open and the check do not block: O_NONBLOCK stops a FIFO from waiting for a writer.
    """
    path = Path(ai_home) / EVAL_LOCK_NAME
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return False
    except OSError:
        return True
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return True
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return True
        fcntl.flock(fd, fcntl.LOCK_UN)
        return False
    except OSError:
        return True
    finally:
        os.close(fd)


@contextlib.contextmanager
def eval_lock(ai_home):
    """Hold `<ai_home>/inv-eval.lock` for the whole run. Raises LiveRefused("eval_running") if held.

    The folder is created with mode 0700 when it is missing. The lock file is a regular file of
    this user, created with mode 0600 and never followed as a symlink.
    """
    home = Path(ai_home)
    try:
        os.makedirs(home, mode=HOME_MODE, exist_ok=True)
        fd = os.open(home / EVAL_LOCK_NAME, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, OWNER_MODE)
    except OSError as exc:
        raise LiveRefused("eval_running") from exc
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            raise LiveRefused("eval_running")
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise LiveRefused("eval_running") from exc
        yield
    finally:
        os.close(fd)  # closing the descriptor releases the flock
