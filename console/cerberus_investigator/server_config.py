"""The server config: `cerberus.json` or `cerberus.jsonc`, global and project (ADR 0050 A2 D11).

Read once at start, when `cerberus_app` starts the investigator. Nothing writes it and nothing reads
it again. The client never reads it (D10), and the server never reads `cli.json`.

Precedence, low to high: defaults, the global file, the project file, the start flags. Objects
deep-merge; arrays and scalars replace.

A project file may only narrow: it picks a model from the global `models` list (or the fake model),
it may deny a permission, and it may set `agent`. It may not set `scope` or any gated key (D11.5).
Keys named token, key, secret, password or apiKey are refused at any depth (D11.9). No `{env:...}`
or `{file:...}` text is expanded.

`provider.ollama` is read from the global file only (ADR 0051 D2). Every other `provider.*` key and
every unknown key inside `ollama` is an error. `enabled: true` needs the generic scope.

`agent` is accepted by name pattern only; when a later slice consumes it, resolve it against a
built-in or global list (ADR 0050 Amendment 2 D11.5).

Any bad file is a ConfigError. Its text names the path and the key, never a value (D11.11).

The config folder itself is not checked. The uid and mode checks on the open descriptor protect
the content, and a removed file falls back to the strict defaults.
"""

import copy
import errno
import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path

from cerberus_investigator import scope as investigator_scope
from cerberus_investigator.adapter import FakeAdapter
from cerberus_investigator.jsonc import JsoncError, parse_jsonc

FILES = ("cerberus.json", "cerberus.jsonc")
GLOBAL_FOLDER = "cerberus"
GIT_MARK = ".git"
MAX_BYTES = 16384
WRITE_OTHERS = 0o022  # the group and world write bits (D11.10)
MAX_MODELS = 8
FLAGS_LABEL = "start flags"

# The v1 schema. Add a key here, and in the matching checks below.
NAME = re.compile(r"[a-z0-9][a-z0-9._:-]{0,63}", re.ASCII)  # models, agents and the model key
TOOL = re.compile(r"[a-z][a-z0-9_]{0,63}", re.ASCII)  # tool names in `permissions` (v1 choice)
GLOBAL_KEYS = frozenset({"scope", "model", "models", "agent", "permissions"})
PROJECT_KEYS = frozenset({"model", "agent", "permissions"})
PERMISSION_VALUES = ("allow", "deny", "ask")
PROJECT_PERMISSION_VALUES = ("deny",)  # a project file can only narrow (D11.5)
GATED = frozenset({"plugin", "mcp", "shell", "edit", "share", "provider"})  # ADR 0043 D3
SECRET_KEYS = frozenset({"token", "key", "secret", "password", "apikey"})  # D11.9
# provider.ollama (ADR 0051 D2). A model name is a NAME (no "/"); "ollama:" goes before it.
OLLAMA_PREFIX = "ollama:"
OLLAMA_KEYS = frozenset({"enabled", "url", "models", "model"})
OLLAMA_URL = re.compile(r"http://(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})", re.ASCII)
MAX_PORT = 65535
DEFAULTS = {"scope": investigator_scope.DEFAULT, "permissions": {}}


class ConfigError(Exception):
    """A bad config file or value. The text holds the path, the reason and the key; no value."""

    def __init__(self, path, reason: str, key: str | None = None):
        self.path = str(path)
        self.reason = reason
        self.key = key
        super().__init__(self.text())

    def text(self) -> str:
        tail = "" if self.key is None else f" ({self.key})"
        # a folder name can hold control bytes (an ESC sets a terminal mode): show them as text
        path = "".join(c if c.isprintable() else f"\\x{ord(c):02x}" for c in self.path)
        return f"{path}: {self.reason}{tail}"


@dataclass(frozen=True)
class ServerConfig:
    values: dict  # the merged settings; no file text
    warnings: tuple  # one line per ignored unknown key in the global file
    sources: tuple  # the file names that were read, global first (no folder)


def global_dir(env, home) -> Path:
    """The folder of the global file: $XDG_CONFIG_HOME if set and absolute, else ~/.config."""
    xdg = env.get("XDG_CONFIG_HOME", "")
    # a NUL byte is not a path: the value is ignored, like a relative one
    usable = bool(xdg) and "\x00" not in xdg and os.path.isabs(xdg)
    base = Path(xdg) if usable else Path(home) / ".config"
    return base / GLOBAL_FOLDER


def _show(key: str) -> str:
    """A key name for a message. A name that is not plain text is shown as a placeholder."""
    return key if re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", key) else "<key>"


def _exists(path: Path) -> bool:
    """True when the name exists (a link counts). A name that cannot be read is an error."""
    try:
        os.lstat(path)
    except (FileNotFoundError, NotADirectoryError):
        return False
    except OSError:
        raise ConfigError(path, "cannot be read") from None
    return True


def _in_folder(folder: Path) -> Path | None:
    """The config file of one folder, or None. Both names in one folder is an error."""
    present = [name for name in FILES if _exists(folder / name)]
    if len(present) == 2:
        raise ConfigError(folder, f"both {FILES[0]} and {FILES[1]} are here; keep one")
    return folder / present[0] if present else None


def _search_folders(start: Path) -> list[Path]:
    """The folders to search, nearest first: from the start folder up to the git root (D11.2)."""
    chain = [start, *start.parents]
    for index, folder in enumerate(chain):
        if _exists(folder / GIT_MARK):
            return chain[: index + 1]
    return [start]  # no git root: the start folder only


def _project_file(start: Path) -> Path | None:
    for folder in _search_folders(start):
        found = _in_folder(folder)
        if found is not None:
            return found
    return None


def _start_folder(start_dir) -> Path:
    path = Path(os.path.realpath(start_dir))
    if not path.is_dir():
        raise ConfigError(start_dir, "the start folder is missing or is not a folder")
    return path


def _read(path: Path) -> bytes:
    """The bytes of one config file. Opened without following links; checked on the descriptor."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError as exc:
        reason = "a symbolic link" if exc.errno == errno.ELOOP else "unreadable"
        raise ConfigError(path, reason) from None
    try:
        info = os.fstat(fd)
    except OSError:
        os.close(fd)
        raise ConfigError(path, "unreadable") from None
    if not stat.S_ISREG(info.st_mode):
        os.close(fd)
        raise ConfigError(path, "not a regular file")
    try:
        with os.fdopen(fd, "rb") as handle:
            if info.st_nlink != 1:
                raise ConfigError(path, "the file has more than one link")
            if info.st_uid != os.getuid():
                raise ConfigError(path, "the owner is not the current user")
            if stat.S_IMODE(info.st_mode) & WRITE_OTHERS:
                raise ConfigError(path, "the file is group or world writable")
            raw = handle.read(MAX_BYTES + 1)  # one byte more, so a grown file is refused too
    except OSError:
        raise ConfigError(path, "unreadable") from None
    if len(raw) > MAX_BYTES:
        raise ConfigError(path, f"the file is larger than {MAX_BYTES} bytes")
    return raw


def _load_object(path: Path):
    try:
        text = _read(path).decode("utf-8")
    except UnicodeDecodeError:
        raise ConfigError(path, "the file is not UTF-8 text") from None
    try:
        return parse_jsonc(text)
    except JsoncError as exc:
        raise ConfigError(path, str(exc)) from None


def _no_secret_keys(path, data) -> None:
    """Refuse a secret-like key at any depth. Checked before any other key."""
    stack = [data]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            for key, child in node.items():
                if key.lower() in SECRET_KEYS:
                    raise ConfigError(path, "a secret-like key is not allowed", _show(key))
                stack.append(child)
        elif isinstance(node, list):
            stack.extend(node)


def _name(path, key: str, value) -> str:
    if not isinstance(value, str) or NAME.fullmatch(value) is None:
        raise ConfigError(path, "a name must match the v1 name pattern", key)
    return value


def _permissions(path, kind: str, value) -> dict:
    if not isinstance(value, dict):
        raise ConfigError(path, "permissions must be an object", "permissions")
    allowed = PROJECT_PERMISSION_VALUES if kind == "project" else PERMISSION_VALUES
    out = {}
    for tool, mode in value.items():
        if TOOL.fullmatch(tool) is None:
            raise ConfigError(path, "a tool name does not match the v1 pattern", "permissions")
        if not isinstance(mode, str) or mode not in PERMISSION_VALUES:
            raise ConfigError(
                path, 'a permission must be "allow", "deny" or "ask"', f"permissions.{tool}"
            )
        if mode not in allowed:
            raise ConfigError(
                path, "a project file may only deny a permission", f"permissions.{tool}"
            )
        out[tool] = mode
    return out


def _ollama(path, value) -> dict:
    """The checked `provider.ollama` object. No value is shown in an error."""
    at = "provider.ollama"
    if not isinstance(value, dict):
        raise ConfigError(path, "provider.ollama must be an object", at)
    for key in value:
        if key not in OLLAMA_KEYS:
            raise ConfigError(path, "unknown key", f"{at}.{_show(key)}")
    out = {"enabled": value.get("enabled", False)}
    if not isinstance(out["enabled"], bool):
        raise ConfigError(path, "enabled must be true or false", f"{at}.enabled")
    if "url" in value:
        url = value["url"]
        match = OLLAMA_URL.fullmatch(url) if isinstance(url, str) else None
        if match is None or int(match.group(2)) > MAX_PORT:
            raise ConfigError(
                path, "the url must be http://127.0.0.1:PORT or http://[::1]:PORT", f"{at}.url"
            )
        out["url"] = url
    if "models" in value:
        names = value["models"]
        if not isinstance(names, list) or not 1 <= len(names) <= MAX_MODELS:
            raise ConfigError(
                path, f"models must be a list of 1 to {MAX_MODELS} names", f"{at}.models"
            )
        out["models"] = [_name(path, f"{at}.models", name) for name in names]
    if "model" in value:
        out["model"] = _name(path, f"{at}.model", value["model"])
        if out["model"] not in out.get("models", []):
            raise ConfigError(path, "the model is not in provider.ollama.models", f"{at}.model")
    if out["enabled"]:
        for key in ("url", "models", "model"):
            if key not in out:
                raise ConfigError(path, "enabled needs url, models and model", f"{at}.{key}")
    return out


def _provider(path, value) -> dict:
    """The checked `provider` object of the global file: only `ollama` is open (ADR 0051 D2)."""
    if not isinstance(value, dict):
        raise ConfigError(path, "gated by ADR 0043 D3", "provider")
    for key in value:
        if key != "ollama":
            raise ConfigError(path, "gated by ADR 0043 D3", f"provider.{_show(key)}")
    return {key: _ollama(path, child) for key, child in value.items()}


def _value(path, kind: str, key: str, value, models, local):
    if key == "scope":
        if not isinstance(value, str):
            raise ConfigError(path, 'scope must be "cerberus" or "generic"', key)
        try:
            return investigator_scope.parse(value)
        except ValueError:
            raise ConfigError(path, 'scope must be "cerberus" or "generic"', key) from None
    if key == "models":
        if not isinstance(value, list) or not 1 <= len(value) <= MAX_MODELS:
            raise ConfigError(path, f"models must be a list of 1 to {MAX_MODELS} names", key)
        return [_name(path, key, name) for name in value]
    if key == "model":
        # "ollama:" and a 64-character name is longer than NAME allows, so it is checked here.
        if isinstance(value, str) and value.startswith(OLLAMA_PREFIX):
            if value.removeprefix(OLLAMA_PREFIX) not in local:
                raise ConfigError(path, "the model is not in provider.ollama.models", key)
            return value
        name = _name(path, key, value)
        if kind == "project" and name != FakeAdapter.id and name not in models:
            raise ConfigError(path, "the model is not in the global models list", key)
        return name
    if key == "agent":
        return _name(path, key, value)
    return _permissions(path, kind, value)  # "permissions"


def _check(path, data, kind: str, warnings: list, models=(), local=()) -> dict:
    """The validated values of one file. kind is "global", "project" or "flags"."""
    if not isinstance(data, dict):
        raise ConfigError(path, "the top level must be an object")
    _no_secret_keys(path, data)
    allowed = PROJECT_KEYS if kind == "project" else GLOBAL_KEYS
    out = {}
    if kind == "global" and "provider" in data:  # first: the model key needs its names
        out["provider"] = _provider(path, data["provider"])
        local = out["provider"].get("ollama", {}).get("models", [])
    for key, value in data.items():
        if key == "provider" and kind == "global":
            continue
        if key in GATED:
            raise ConfigError(path, "gated by ADR 0043 D3", key)
        if key not in allowed:
            if kind == "global":
                warnings.append(f"{path}: unknown key ignored ({_show(key)})")
                continue
            if kind == "project":
                raise ConfigError(path, "not allowed in a project file", _show(key))
            raise ConfigError(path, "unknown key", _show(key))
        out[key] = _value(path, kind, key, value, models, local)
    return out


def _merge(base: dict, extra: dict) -> dict:
    """Objects deep-merge; arrays and scalars replace. Nothing is shared with the inputs."""
    out = copy.deepcopy(base)
    for key, value in extra.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = _merge(out[key], value)
        else:
            out[key] = copy.deepcopy(value)
    return out


def load_server_config(start_dir, env=os.environ, home=None, overrides=None) -> ServerConfig:
    """The merged server config for a start in `start_dir`. Raises ConfigError for a bad file.

    `home` defaults to HOME in `env`. `overrides` are the start flags: a plain dict, checked like
    the global file, except that an unknown key is an error.
    """
    home_path = Path(home) if home is not None else Path(env.get("HOME") or Path.home())
    start = _start_folder(start_dir)
    warnings: list = []
    sources: list = []
    values = copy.deepcopy(DEFAULTS)

    global_path = _in_folder(global_dir(env, home_path))
    global_values: dict = {}
    if global_path is not None:
        global_values = _check(global_path, _load_object(global_path), "global", warnings)
        sources.append(global_path.name)
    models = global_values.get("models", [])
    local = global_values.get("provider", {}).get("ollama", {}).get("models", [])

    project_values: dict = {}
    project_path = _project_file(start)
    if project_path is not None:
        data = _load_object(project_path)
        project_values = _check(project_path, data, "project", warnings, models, local)
        sources.append(project_path.name)

    flags: dict = {}
    if overrides is not None:
        flags = _check(FLAGS_LABEL, overrides, "flags", warnings, models, local)

    for layer in (global_values, project_values, flags):
        values = _merge(values, layer)
    # After the merge: a flag that narrows the scope to cerberus stops the start too (fail closed).
    if values.get("provider", {}).get("ollama", {}).get("enabled"):
        try:
            investigator_scope.require_generic(values["scope"], "provider.ollama")
        except ValueError as exc:
            raise ConfigError(global_path, str(exc), "provider.ollama.enabled") from None
    return ServerConfig(values=values, warnings=tuple(warnings), sources=tuple(sources))
