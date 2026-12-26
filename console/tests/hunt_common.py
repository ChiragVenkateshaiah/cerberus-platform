"""Shared helpers of the T3 hunt tests (test_hunt_*.py). Offline: no network, no AWS.

`no_network` is an autouse fixture that each hunt module imports. It makes every socket connect
and every name lookup fail unless the target is loopback. Each attempt (allowed or blocked) is
appended to the list `ATTEMPTS` and to the file named by HUNT_GUARD_LOG when that variable is set,
so a run can show that no non-local connect was tried.
"""

import os
import socket

import pytest

ATTEMPTS: list = []
LOOPBACK = {"127.0.0.1", "::1", "localhost", ""}


def _log(kind: str, target, allowed: bool) -> None:
    line = f"{kind} {'ALLOW' if allowed else 'BLOCK'} {target!r}"
    ATTEMPTS.append(line)
    path = os.environ.get("HUNT_GUARD_LOG")
    if path:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(line + "\n")


def _host_of(address):
    if isinstance(address, tuple) and address:
        return address[0]
    return address  # a unix path or bytes: not loopback inet


def _is_loopback(host) -> bool:
    if isinstance(host, bytes):
        host = host.decode("latin-1")
    return isinstance(host, str) and host in LOOPBACK


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    real_connect = socket.socket.connect
    real_connect_ex = socket.socket.connect_ex
    real_getaddrinfo = socket.getaddrinfo

    def connect(self, address):
        host = _host_of(address)
        if self.family == socket.AF_UNIX:
            _log("connect-unix", address, True)
            return real_connect(self, address)
        if _is_loopback(host):
            _log("connect", address, True)
            return real_connect(self, address)
        _log("connect", address, False)
        raise OSError("hunt: non-local connect is blocked")

    def connect_ex(self, address):
        host = _host_of(address)
        if self.family == socket.AF_UNIX or _is_loopback(host):
            _log("connect_ex", address, True)
            return real_connect_ex(self, address)
        _log("connect_ex", address, False)
        raise OSError("hunt: non-local connect is blocked")

    def getaddrinfo(host, *args, **kwargs):
        if _is_loopback(host):
            _log("getaddrinfo", host, True)
            return real_getaddrinfo(host, *args, **kwargs)
        _log("getaddrinfo", host, False)
        raise OSError("hunt: name lookup is blocked")

    def create_connection(address, *args, **kwargs):
        host = _host_of(address)
        if not _is_loopback(host):
            _log("create_connection", address, False)
            raise OSError("hunt: non-local connect is blocked")
        _log("create_connection", address, True)
        raise OSError("hunt: create_connection is not used by the hunt tests")

    monkeypatch.setattr(socket.socket, "connect", connect)
    monkeypatch.setattr(socket.socket, "connect_ex", connect_ex)
    monkeypatch.setattr(socket, "getaddrinfo", getaddrinfo)
    monkeypatch.setattr(socket, "create_connection", create_connection)
    start = len(ATTEMPTS)
    yield ATTEMPTS
    blocked = [a for a in ATTEMPTS[start:] if " BLOCK " in a]
    assert not blocked, f"a non-local network attempt was tried: {blocked}"
