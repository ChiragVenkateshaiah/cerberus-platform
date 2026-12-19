"""Run `bun audit --json` and write the counts-only file for the security snapshot (lane D).

    PYTHONPATH=console python orchestration/bun_audit_collect.py --out FILE [--cwd DIR] [--bun PATH]
    (make security-collect-bun)

The live call runs by the owner or in CI. It runs `bun audit --json` in console/ with a fixed
argument list (no shell). A hijacked PATH is out of scope: the owner and CI use it, and CI pins
Bun through setup-bun. The live call sends package names and versions to the registry audit
endpoint.

Exit 0 means no findings; exit 1 means findings. Both are results. Any other exit, a timeout, a
missing bun or a bad output writes `ran: false` with a fixed reason. The parsing is in
cerberus_landing.bun_audit.summarize (offline, tested).

The file holds counts only. It never holds a package name, an advisory id, a title or a URL.
`security.py --bun-audit FILE` reads it.
"""

import argparse
import json
import shutil
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

from cerberus_landing import bun_audit, security

CONSOLE = security.REPO / "console"
TIMEOUT_S = 120
VERSION_TIMEOUT_S = 20
MAX_OUTPUT_BYTES = 8 * 1024 * 1024
ARGV = ("audit", "--json")  # the Bun subcommand; never a shell string


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _version(bun: str) -> str:
    try:
        done = subprocess.run(
            [bun, "--version"], capture_output=True, timeout=VERSION_TIMEOUT_S, check=False
        )
        text = done.stdout.decode("ascii", errors="strict").strip()
    except (OSError, ValueError, subprocess.SubprocessError):
        return "unknown"
    return text if security._VERSION_RE.fullmatch(text) else "unknown"


def collect(bun: str | None, cwd: Path = CONSOLE, date: str | None = None) -> dict:
    """Run `bun audit --json` in `cwd` and return the counts-only document.

    Stdout is read by subprocess.run, so it is buffered in full. The 120 s timeout bounds the
    time and MAX_OUTPUT_BYTES is checked after the run. A report that is larger than the cap is
    refused. The buffering is therefore bounded by the timeout, not by a streaming read.
    """
    date = date or _now()
    if bun is None:
        return bun_audit.failed("unknown", date, "missing")
    version = _version(bun)
    try:
        done = subprocess.run(
            [bun, *ARGV], cwd=cwd, capture_output=True, timeout=TIMEOUT_S, check=False
        )
    except subprocess.TimeoutExpired:
        return bun_audit.failed(version, date, "timeout")
    except OSError:
        return bun_audit.failed(version, date, "failed")
    if len(done.stdout) > MAX_OUTPUT_BYTES:
        return bun_audit.failed(version, date, "bad_output")
    try:
        text = done.stdout.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return bun_audit.failed(version, date, "bad_output")
    return bun_audit.summarize(text, done.returncode, version, date)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="bun_audit_collect", allow_abbrev=False)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--cwd", type=Path, default=CONSOLE)
    parser.add_argument("--bun", default=None, help="the bun binary (default: found on PATH)")
    args = parser.parse_args(argv)
    doc = collect(args.bun or shutil.which("bun"), args.cwd)
    try:
        security.parse_bun_counts(doc)  # the same check the snapshot applies
    except security.ShowcaseError:
        doc = bun_audit.failed("unknown", doc["date"], "bad_output")
    security.write_atomic(args.out, (json.dumps(doc, indent=2) + "\n").encode())
    if doc["ran"]:
        c = doc["counts"]
        print(
            f"bun-audit: exit {doc['exit_code']}; critical {c['critical']}, high {c['high']}, "
            f"medium {c['medium']}, low {c['low']}, unknown {c['unknown']} (counts only)"
        )
    else:
        print(f"bun-audit: not run ({doc['reason']}); the row reads ran: false")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
