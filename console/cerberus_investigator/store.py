"""Session files and the token file under ~/.cerberus (ADR 0039 D3, D4).

One session is one JSONL file, `sessions/<32 hex>.jsonl`: directory 0700, files 0600, no
symlink followed. The server is the only writer, so a client cannot forge a tool result.
Files older than 24 hours are deleted at start-up and on access; no daemon runs.
Text is masked before the write (`loop.bounded`, step 21.11b).
"""

import contextlib
import fcntl
import json
import os
import re
import secrets
import stat
import threading
import time
from pathlib import Path

SESSION_ID = re.compile(r"[0-9a-f]{32}")
TTL_SECONDS = 24 * 3600
# `created` is a Unix time in seconds (time.time()). The largest value is the last second of
# year 9999 in UTC, the largest date Python's datetime holds. NaN, Infinity and bigger values
# are damaged.
CREATED_MAX = 253402300799
MAX_SESSIONS = 100  # live files; a bound of this build, not of the ADR
MAX_FILE_BYTES = 4 * 1024 * 1024
# The session list reads less than the full bound (S1). By estimate from loop.py and context.py, a
# session the server wrote is about 0.5 MB at most (not measured by a test).
LIST_FILE_BYTES = 1024 * 1024  # one file read for the list; a bigger file is not listed
LIST_REQUEST_BYTES = 4 * 1024 * 1024  # all files read for one list request, in total
TOKEN_FILE = "console.token"  # noqa: S105 - a file name, not a secret
LOCK_FILE = "console.lock"
SESSIONS_DIR = "sessions"
# One lock for every session file in this process. `append` and `raw` take it, so a read never
# sees a record half written. The server is one process (`hold_lock`). The lock is held only for
# one file write or one file read, never across a model call. Lock order: the app lock first,
# then this one. Nothing takes the app lock while it is held.
_FILE_LOCK = threading.Lock()


class StoreError(Exception):
    """Fixed text only: no path content and no file content."""


class SessionLimit(StoreError):
    pass


class AlreadyRunning(StoreError):
    """Another server holds the state folder (S2). Its token and its sessions are not touched."""


def hold_lock(state_dir: Path):
    """Take the exclusive lock of the state folder, for as long as the returned file is open.

    The lock is `flock` on `console.lock`. The kernel drops it when the process ends, so a
    crashed server leaves no stale lock. A second start fails here, before any token is written.
    """
    _owned_dir(state_dir, follow=True)
    try:
        fd = os.open(state_dir / LOCK_FILE, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    except OSError:
        raise StoreError("the lock file cannot be used") from None
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        os.close(fd)
        raise AlreadyRunning("another console has this state folder") from None
    return os.fdopen(fd, "rb")  # closing this object releases the lock


def _owned_dir(path: Path, *, follow: bool) -> None:
    """Make `path` a directory that this user owns and no one else can write."""
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.stat() if follow else path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise StoreError("a state folder is not a private directory")
    mode = stat.S_IMODE(info.st_mode)
    wanted = mode & ~0o022 if follow else 0o700
    if mode != wanted:
        path.chmod(wanted)


def _write_private(path: Path, data: bytes, flags: int) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_NOFOLLOW | flags, 0o600)
    with os.fdopen(fd, "wb") as handle:
        os.fchmod(handle.fileno(), 0o600)  # whatever the umask was
        handle.write(data)


def write_token(state_dir: Path) -> str:
    """A new 256-bit token, written 0600. The rename replaces a symlink, never follows it."""
    _owned_dir(state_dir, follow=True)
    token = secrets.token_hex(32)
    temp = state_dir / f".{TOKEN_FILE}.{secrets.token_hex(8)}"
    _write_private(temp, token.encode(), os.O_CREAT | os.O_EXCL)
    temp.replace(state_dir / TOKEN_FILE)
    return token


def created_ok(value) -> bool:
    """Whether a header `created` is a usable time. NaN fails the range test, so it is refused."""
    return type(value) in (int, float) and 0 <= value <= CREATED_MAX


def _line(record: dict) -> bytes:
    return json.dumps(record, ensure_ascii=True, separators=(",", ":")).encode() + b"\n"


def parse(raw: bytes) -> list[dict] | None:
    """The records of a session file, or None when a line or the header is damaged."""
    try:
        found = [json.loads(line) for line in raw.splitlines()]
    except (ValueError, RecursionError):
        return None
    if not found or not all(isinstance(r, dict) for r in found):
        return None
    if found[0].get("t") != "session" or not created_ok(found[0].get("created")):
        return None
    if type(found[0].get("model")) is not str:  # no model: damaged, so 404 on every route
        return None
    return found


class Store:
    def __init__(self, state_dir: Path, now=time.time):
        _owned_dir(state_dir, follow=True)
        self.root = state_dir / SESSIONS_DIR
        _owned_dir(self.root, follow=False)
        self.now = now

    def _path(self, session_id: str) -> Path:
        if not SESSION_ID.fullmatch(session_id):
            raise StoreError("bad session id")
        return self.root / f"{session_id}.jsonl"

    def raw(self, session_id: str, cap: int = MAX_FILE_BYTES) -> bytes | None:
        """The file bytes, or None for a missing, linked, non-regular or bigger-than-`cap` file.

        The size is checked on the open descriptor before any byte is read, so an oversize file
        costs one stat, not a read. The read holds `_FILE_LOCK`, so it never meets an append.
        """
        try:
            with _FILE_LOCK:
                fd = os.open(self._path(session_id), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                with os.fdopen(fd, "rb") as handle:
                    info = os.fstat(handle.fileno())
                    if not stat.S_ISREG(info.st_mode) or info.st_size > cap:
                        return None
                    raw = handle.read(cap + 1)  # a file that grew since the stat is still refused
        except OSError:
            return None
        return raw if len(raw) <= cap else None

    def records(self, session_id: str, cap: int = MAX_FILE_BYTES) -> list[dict] | None:
        """All records, or None for a missing, linked, oversize or damaged file."""
        raw = self.raw(session_id, cap)
        return None if raw is None else parse(raw)

    def _header(self, path: Path) -> dict | None:
        """The header line (creation time, model), or None. Reads that line only."""
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as handle:
                if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
                    return None
                header = json.loads(handle.readline(4096))
        except (OSError, ValueError, RecursionError):
            return None
        if not isinstance(header, dict) or header.get("t") != "session":
            return None
        if not created_ok(header.get("created")) or type(header.get("model")) is not str:
            return None
        return header

    def exists(self, session_id: str) -> bool:
        """Whether the file is there with a readable header. Reads that line only."""
        return self._header(self._path(session_id)) is not None

    def listing(self) -> list[tuple[str, dict]]:
        """Every readable session as (id, header), newest first. Headers only, no turns."""
        found = []
        for path in self.root.glob("*.jsonl"):
            header = self._header(path) if SESSION_ID.fullmatch(path.stem) else None
            if header is not None:
                found.append((path.stem, header))
        return sorted(found, key=lambda item: item[1]["created"], reverse=True)

    def delete(self, session_id: str) -> bool:
        """Remove one session file. The id is checked by `_path`; no path comes from a client."""
        try:
            self._path(session_id).unlink()
        except FileNotFoundError:
            return False
        return True

    def purge(self, keep=frozenset()) -> None:
        """Delete expired and unreadable session files. `keep` holds ids with a turn running."""
        for path in self.root.glob("*.jsonl"):
            session_id = path.stem
            if not SESSION_ID.fullmatch(session_id) or session_id in keep:
                continue
            header = self._header(path)
            if header is None or self.now() - header["created"] > TTL_SECONDS:
                # A folder with a session name cannot be unlinked. It must not fail every request.
                with contextlib.suppress(OSError):
                    path.unlink(missing_ok=True)

    def create(self, model: str, prompt_sha: str, house=None) -> str:
        """A new session file. `house` is (sha256, text) of the house rules, or None (ADR 0046).

        With `house` set, a `house_rules` record follows the header. It is a record of its own, not
        a header field, because `_header` reads one 4 KB line and a rules text can be longer.
        """
        if sum(1 for _ in self.root.glob("*.jsonl")) >= MAX_SESSIONS:
            raise SessionLimit("too many sessions")
        session_id = secrets.token_hex(16)
        header = {
            "t": "session",
            "v": 1,
            "created": self.now(),
            "model": model,
            "prompt_sha256": prompt_sha,
        }
        data = _line(header)
        if house is not None:
            sha256, text = house
            data += _line({"t": "house_rules", "sha256": sha256, "text": text})
        _write_private(self._path(session_id), data, os.O_CREAT | os.O_EXCL)
        return session_id

    def append(self, session_id: str, record: dict) -> None:
        # No O_CREAT: a session file that is gone does not come back. The write holds `_FILE_LOCK`.
        with _FILE_LOCK:
            _write_private(self._path(session_id), _line(record), os.O_APPEND)
