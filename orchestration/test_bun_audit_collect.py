"""The bun-audit collector (lane D). Offline: a fake `bun` script stands in for the real one.

The live `bun audit` call is run by the owner or by CI, not here. The package names in the sample
are invented, and none of them may reach the counts file.
"""

import json
import subprocess
import sys

import bun_audit_collect as collector  # pytest puts this directory on sys.path
from cerberus_landing import security  # needs PYTHONPATH=console

WHEN = "2026-12-19T09:00:00Z"
SAMPLE = {
    "made-up-pkg": [{"id": 1, "url": "https://x/GHSA-cfgh-2345-6789", "severity": "high"}],
    "other-pkg": [{"id": 2, "severity": "critical"}],
}


def _fake_bun(tmp_path, report_text, exit_code, version="1.5.0"):
    """A runnable stand-in for bun: `--version` prints the version, `audit` prints the report."""
    script = tmp_path / "bun"
    script.write_text(
        "#!" + sys.executable + "\n"
        "import sys\n"
        "if sys.argv[1:] == ['--version']:\n"
        f"    print({version!r})\n"
        "else:\n"
        f"    sys.stdout.write({report_text!r})\n"
        f"    sys.exit({exit_code})\n"
    )
    script.chmod(0o755)
    return script


def test_a_fake_bun_with_findings_is_a_result_with_counts_only(tmp_path):
    bun = _fake_bun(tmp_path, json.dumps(SAMPLE), 1)
    doc = collector.collect(str(bun), tmp_path, WHEN)
    assert doc["ran"] is True and doc["exit_code"] == 1 and doc["version"] == "1.5.0"
    assert doc["counts"]["high"] == 1 and doc["counts"]["critical"] == 1
    text = json.dumps(doc)
    for raw in ("made-up-pkg", "other-pkg", "GHSA", "https://"):
        assert raw not in text
    security.parse_bun_counts(doc)


def test_a_fake_bun_with_a_clean_report_is_ran_with_zero_counts(tmp_path):
    doc = collector.collect(str(_fake_bun(tmp_path, "{}", 0)), tmp_path, WHEN)
    assert doc["ran"] is True and doc["exit_code"] == 0
    assert set(doc["counts"].values()) == {0}


def test_a_fake_bun_with_bad_output_is_ran_false(tmp_path):
    doc = collector.collect(str(_fake_bun(tmp_path, "not json", 1)), tmp_path, WHEN)
    assert doc["ran"] is False and doc["reason"] == "bad_output"
    security.parse_bun_counts(doc)


def test_a_fake_bun_that_exits_two_is_ran_false_failed(tmp_path):
    doc = collector.collect(str(_fake_bun(tmp_path, "{}", 2)), tmp_path, WHEN)
    assert doc == {"ran": False, "version": "1.5.0", "date": WHEN, "reason": "failed"}


def test_a_missing_bun_is_ran_false_missing(tmp_path):
    doc = collector.collect(None, tmp_path, WHEN)
    assert doc == {"ran": False, "version": "unknown", "date": WHEN, "reason": "missing"}


def test_a_timeout_is_ran_false(monkeypatch, tmp_path):
    def slow(argv, **k):
        if argv[1:] == ["--version"]:
            return subprocess.CompletedProcess(argv, 0, stdout=b"1.5.0\n")
        raise subprocess.TimeoutExpired(cmd=argv, timeout=1)

    monkeypatch.setattr(collector.subprocess, "run", slow)
    doc = collector.collect("/bin/bun", tmp_path, WHEN)
    assert doc["ran"] is False and doc["reason"] == "timeout" and doc["version"] == "1.5.0"


def test_an_os_error_is_ran_false_failed(monkeypatch, tmp_path):
    def broken(argv, **k):
        raise OSError("cannot run")

    monkeypatch.setattr(collector.subprocess, "run", broken)
    doc = collector.collect("/bin/bun", tmp_path, WHEN)
    assert doc == {"ran": False, "version": "unknown", "date": WHEN, "reason": "failed"}


def test_the_argv_is_fixed_and_runs_in_the_console_directory(monkeypatch, tmp_path):
    calls = []

    def fake(argv, **k):
        calls.append((list(argv), k.get("cwd")))
        if argv[1:] == ["--version"]:
            return subprocess.CompletedProcess(argv, 0, stdout=b"1.5.0\n")
        return subprocess.CompletedProcess(argv, 0, stdout=b"{}")

    monkeypatch.setattr(collector.subprocess, "run", fake)
    doc = collector.collect("/opt/bun", tmp_path, WHEN)
    assert doc["ran"] is True
    assert calls[-1] == (["/opt/bun", "audit", "--json"], tmp_path)
    assert all(not isinstance(a, str) for a, _ in calls)  # a list, never a shell string


def test_the_real_console_directory_is_the_default_cwd():
    assert collector.CONSOLE == security.REPO / "console"
    assert (collector.CONSOLE / "bun.lock").is_file()


def test_main_writes_a_gated_counts_file_and_exits_zero(tmp_path):
    bun = _fake_bun(tmp_path, json.dumps(SAMPLE), 1)
    out = tmp_path / "bun-audit.json"
    assert collector.main(["--out", str(out), "--cwd", str(tmp_path), "--bun", str(bun)]) == 0
    doc = json.loads(out.read_text())
    assert doc["ran"] is True and doc["counts"]["critical"] == 1
    security.parse_bun_counts(doc)
    assert "made-up-pkg" not in out.read_text()


def test_main_with_no_bun_writes_ran_false(tmp_path, monkeypatch):
    monkeypatch.setattr(collector.shutil, "which", lambda name: None)
    out = tmp_path / "bun-audit.json"
    assert collector.main(["--out", str(out), "--cwd", str(tmp_path)]) == 0
    assert json.loads(out.read_text())["reason"] == "missing"
