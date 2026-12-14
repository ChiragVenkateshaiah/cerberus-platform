"""Session files and the token file under ~/.cerberus (ADR 0039 D3, D4).

One session is one JSONL file, `sessions/<32 hex>.jsonl`: directory 0700, files 0600, no
symlink followed. The server is the only writer, so a client cannot forge a tool result.
Files older than 24 hours are deleted at start-up and on access; no daemon runs.
Text is masked before the write (`loop.bounded`, step 21.11b).
"""

import contextlib
import json
import os
import re
import secrets
import stat
import time
from pathlib import Path

SESSION_ID = re.compile(r"[0-9a-f]{32}")
TTL_SECONDS = 24 * 3600
MAX_SESSIONS = 100  # live files; a bound of this build, not of the ADR
MAX_FILE_BYTES = 4 * 1024 * 1024
TOKEN_FILE = "console.token"  # noqa: S105 - a file name, not a secret
SESSIONS_DIR = "sessions"


class StoreError(Exception):
    """Fixed text only: no path content and no file content."""


class SessionLimit(StoreError):
    pass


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


def _line(record: dict) -> bytes:
    return json.dumps(record, ensure_ascii=True, separators=(",", ":")).encode() + b"\n"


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

    def records(self, session_id: str) -> list[dict] | None:
        """All records, or None for a missing, linked, oversize or damaged file."""
        try:
            fd = os.open(self._path(session_id), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as handle:
                if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
                    return None
                raw = handle.read(MAX_FILE_BYTES + 1)
            if len(raw) > MAX_FILE_BYTES:
                return None
            found = [json.loads(line) for line in raw.splitlines()]
        except (OSError, ValueError, RecursionError):
            return None
        if not found or not all(isinstance(r, dict) for r in found):
            return None
        if found[0].get("t") != "session" or type(found[0].get("created")) not in (int, float):
            return None
        return found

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
        if type(header.get("created")) not in (int, float) or type(header.get("model")) is not str:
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

    def create(self, model: str, prompt_sha: str) -> str:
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
        _write_private(self._path(session_id), _line(header), os.O_CREAT | os.O_EXCL)
        return session_id

    def append(self, session_id: str, record: dict) -> None:
        # No O_CREAT: a session file that is gone does not come back.
        _write_private(self._path(session_id), _line(record), os.O_APPEND)
