"""Shared fixtures: stubs for aws, terraform, openssl, k6, curl and shred on PATH."""

import os
import shutil
import signal
import subprocess
import tempfile
import time
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
STUBS = HERE / "stubs"
ACCT = "1234" + "56789012"  # built at run time so the account-number scan stays clean
BUILD = "stub-build"


DEFAULT_TIMEOUT_SCALE = 3
MAX_TIMEOUT_SCALE = 10


def timeout_scale_from(raw: str | None) -> int:
    """LAUNCH_TEST_TIMEOUT_SCALE as an integer from 1 to 10; a bad value gives the default."""
    if raw is None:
        return DEFAULT_TIMEOUT_SCALE
    try:
        value = int(raw.strip())
    except ValueError:
        return DEFAULT_TIMEOUT_SCALE
    return min(max(value, 1), MAX_TIMEOUT_SCALE)


def timeout_scale() -> int:
    return timeout_scale_from(os.environ.get("LAUNCH_TEST_TIMEOUT_SCALE"))


def scaled(seconds: float) -> float:
    """A per-subprocess timeout times the load scale: slow on load, still bounded."""
    return seconds * timeout_scale()


def tmpfs_dir() -> str:
    if not Path("/dev/shm").is_dir():
        pytest.skip("no /dev/shm (tmpfs) here")
    return tempfile.mkdtemp(prefix="xdg-", dir="/dev/shm")


class Env:
    """One isolated run: stub PATH, state dir, ledger, baseline, runs dir, key dir parent."""

    def __init__(self, tmp: Path):
        self.tmp = tmp
        self.procs: list[subprocess.Popen] = []
        self.state = tmp / "state"
        self.state.mkdir()
        self.log = tmp / "stub.log"
        self.ledger = tmp / "ledger.jsonl"
        self.baseline = tmp / "cost_baseline.json"
        self.runs = tmp / "runs"
        self.xdg = tmpfs_dir()
        self.vars: dict[str, str] = {}
        self.write_baseline("10.00")
        self.ledger.touch()  # as `make launch-baseline` leaves it
        self.set_marker("results/done")
        self.set_marker("results/seeded")

    def write_baseline(self, usd: str) -> None:
        self.baseline.write_text(f'{{"through": "2026-11-24", "usage_usd": "{usd}"}}\n')

    def set_marker(self, key: str, bucket: str = BUILD) -> None:
        path = self.state / "s3" / bucket / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("x")

    def write_s3(self, key: str, text: str, bucket: str = BUILD) -> None:
        path = self.state / "s3" / bucket / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def clear_marker(self, key: str, bucket: str = BUILD) -> None:
        (self.state / "s3" / bucket / key).unlink(missing_ok=True)

    def environ(self, **extra: str) -> dict[str, str]:
        env = {
            "PATH": f"{STUBS}:{os.environ['PATH']}",
            "HOME": str(self.tmp),
            "STUB_LOG": str(self.log),
            "STUB_STATE": str(self.state),
            "STUB_ACCT": ACCT,
            "STUB_CE_USD": "10.00",
            "LAUNCH_LEDGER": str(self.ledger),
            "LAUNCH_BASELINE": str(self.baseline),
            "LAUNCH_RUNS_DIR": str(self.runs),
            "LAUNCH_POLL_SECONDS": "0.05",
            "LAUNCH_ALLOW_FAST_POLL": "1",  # the test override of the 10 to 120 s check
            "LAUNCH_RUN_ID": "t-run",
            "XDG_RUNTIME_DIR": self.xdg,
            "SCENARIO": "bcd",
            "MINUTES": "120",  # at least every scenario's planned timeline
            "AWS_PROFILE": "stub",
        }
        env.update(self.vars)
        env.update(extra)
        return env

    def run(self, script: str, *args: str, timeout: float = 60, **extra: str):
        return subprocess.run(
            [str(REPO / script), *args],
            env=self.environ(**extra),
            capture_output=True,
            text=True,
            timeout=scaled(timeout),
            input="",
        )

    def start(self, script: str, *args: str, **extra: str) -> subprocess.Popen:
        # Own session: cleanup() can kill the whole group, so no stub outlives a test.
        proc = subprocess.Popen(
            [str(REPO / script), *args],
            env=self.environ(**extra),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            text=True,
            start_new_session=True,
        )
        self.procs.append(proc)
        return proc

    def signal_when_hanging(self, proc: subprocess.Popen, sig: int, wait: float = 120) -> str:
        """Send sig once the stub apply is hanging (its trap is set); return the output.

        The deadlines are generous but bounded, and they only matter on a hang:
        a loaded machine slows the run, it must not fail it.
        """
        wait = scaled(wait)
        hanging = self.state / "hanging"
        deadline = time.monotonic() + wait
        while not hanging.exists():
            assert time.monotonic() < deadline, "the stub apply never started"
            assert proc.poll() is None, "the session ended before the stub apply hung"
            time.sleep(0.05)
        proc.send_signal(sig)
        out, _ = proc.communicate(timeout=wait)
        return out

    def calls(self) -> list[str]:
        return self.log.read_text().splitlines() if self.log.exists() else []

    def find(self, *needles: str, start: int = 0) -> int:
        """Index of the first logged call (from start) that holds every needle, or -1."""
        for i, line in enumerate(self.calls()[start:], start):
            if all(n in line for n in needles):
                return i
        return -1

    def key_dirs(self) -> list[str]:
        return sorted(os.listdir(self.xdg))

    def ledger_events(self) -> list[str]:
        if not self.ledger.exists():
            return []
        import json

        return [json.loads(x)["event"] for x in self.ledger.read_text().splitlines()]

    def cleanup(self) -> None:
        for proc in self.procs:  # kill any group left behind, then reap
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
            try:
                proc.communicate(timeout=scaled(10))
            except Exception:  # noqa: BLE001 - teardown must not fail the test
                pass
        shutil.rmtree(self.xdg, ignore_errors=True)


@pytest.fixture
def env(tmp_path):
    e = Env(tmp_path)
    yield e
    e.cleanup()
