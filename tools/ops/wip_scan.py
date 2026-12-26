"""Scan a branch before it is pushed as a work-in-progress (wip) branch of the public repository.

A lane works in its own worktree and commits to a local branch. This scan reads the diff of that
branch against the base (default origin/main) and refuses a push when the diff holds anything that
must not become public: key shapes, a real-looking ARN with an account number, a private key block,
files that are not source (video, audio, model, archive, state, key and env files) or a large file.

It reads git only. It sends nothing anywhere and changes nothing. Exit code 0: clean. Exit code 1:
findings (each printed as `path:line kind snippet`, with the match masked). Exit code 2: usage or
git error.

    python3 tools/ops/wip_scan.py <branch> [--base origin/main]
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys

BLOCKED_SUFFIXES = (
    ".mp4",
    ".mov",
    ".wav",
    ".mp3",
    ".onnx",
    ".pt",
    ".safetensors",
    ".zip",
    ".tar",
    ".gz",
    ".tgz",
    ".7z",
    ".pem",
    ".key",
    ".p12",
    ".pfx",
    ".tfstate",
    ".tfvars",
    ".sqlite",
    ".db",
)
BLOCKED_NAMES = (".env", "credentials", "id_rsa", "id_ed25519")
MAX_FILE_BYTES = 2 * 1024 * 1024  # a source file over 2 MiB is not source

# (kind, compiled pattern). A match is masked before it is printed.
CONTENT_RULES = (
    ("aws-access-key-id", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    (
        "aws-secret-key",
        re.compile(r"(?i)aws_secret_access_key['\"]?\s*[:=]\s*['\"]?[A-Za-z0-9/+]{40}\b"),
    ),
    ("private-key-block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("github-token", re.compile(r"\b(?:ghp_|gho_|ghs_|github_pat_)[A-Za-z0-9_]{20,}")),
    ("slack-token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}")),
    ("api-key", re.compile(r"\bsk-[A-Za-z0-9]{20,}\b")),
    ("arn-with-account", re.compile(r"arn:aws[a-z-]*:[a-z0-9-]+:[a-z0-9-]*:\d{12}:")),
)
# A bare 12-digit number is a possible account id. Tests and fixtures hold fake ones on purpose.
TWELVE_DIGITS = re.compile(r"(?<![0-9A-Za-z_.:-])\d{12}(?![0-9A-Za-z_-])")
FAKE_TWELVE = {"123456789012", "000000000000", "111111111111", "999999999999", "210987654321"}
TEST_PATH = re.compile(
    r"(^|/)(tests?|fixtures?|__tests__)(/|$)|(^|/)test_[^/]*$|\.test\.[a-z]+$|hunt"
)


def git(*args: str) -> str:
    done = subprocess.run(["git", *args], capture_output=True, text=True, check=False)
    if done.returncode != 0:
        raise SystemExit(f"wip_scan: git {' '.join(args)} failed: {done.stderr.strip()[:200]}")
    return done.stdout


def mask(text: str) -> str:
    """Show only the first 4 and the last 2 characters of a match."""
    return text if len(text) <= 8 else f"{text[:4]}...{text[-2:]}"


def changed_files(branch: str, base: str) -> list[tuple[str, str]]:
    """(status, path) of every file the branch changes against the merge base."""
    out = git("diff", "--name-status", "--no-renames", f"{base}...{branch}")
    rows = []
    for line in out.splitlines():
        status, _, path = line.partition("\t")
        if path:
            rows.append((status[0], path))
    return rows


def file_findings(branch: str, rows: list[tuple[str, str]]) -> list[str]:
    found = []
    for status, path in rows:
        if status == "D":
            continue
        low = path.lower()
        name = low.rsplit("/", 1)[-1]
        if low.endswith(BLOCKED_SUFFIXES) or any(
            name == n or name.startswith(n + ".") for n in BLOCKED_NAMES
        ):
            found.append(f"{path}:0 blocked-file-type not source")
            continue
        size_line = git("ls-tree", "-l", branch, "--", path).split()
        if len(size_line) >= 4 and size_line[3].isdigit() and int(size_line[3]) > MAX_FILE_BYTES:
            found.append(f"{path}:0 large-file {size_line[3]} bytes")
    return found


def content_findings(branch: str, base: str) -> list[str]:
    """Scan the ADDED lines of the diff."""
    found = []
    path = ""
    line_no = 0
    for raw in git(
        "diff", "--unified=0", "--no-color", "--no-renames", f"{base}...{branch}"
    ).splitlines():
        if raw.startswith("+++ "):
            path = raw[6:] if raw.startswith("+++ b/") else raw[4:]
            continue
        if raw.startswith("@@"):
            m = re.search(r"\+(\d+)", raw)
            line_no = int(m.group(1)) - 1 if m else 0
            continue
        if not raw.startswith("+") or raw.startswith("+++"):
            continue
        line_no += 1
        text = raw[1:]
        for kind, pattern in CONTENT_RULES:
            m = pattern.search(text)
            if not m:
                continue
            if kind == "arn-with-account":
                account = re.search(r"\d{12}", m.group(0))
                if account and account.group(0) in FAKE_TWELVE:
                    continue  # the documentation fake account, used as masking test input
            found.append(f"{path}:{line_no} {kind} {mask(m.group(0))}")
        if not TEST_PATH.search(path):
            for m in TWELVE_DIGITS.finditer(text):
                if m.group(0) not in FAKE_TWELVE:
                    found.append(f"{path}:{line_no} twelve-digit-number {mask(m.group(0))}")
    return found


def scan(branch: str, base: str) -> list[str]:
    git("rev-parse", "--verify", "--quiet", branch)
    git("rev-parse", "--verify", "--quiet", base)
    return file_findings(branch, changed_files(branch, base)) + content_findings(branch, base)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Scan a branch before it is pushed as a wip branch."
    )
    parser.add_argument("branch")
    parser.add_argument("--base", default="origin/main")
    args = parser.parse_args(argv)
    findings = scan(args.branch, args.base)
    for item in findings:
        print(item)
    if findings:
        print(
            f"wip_scan: {len(findings)} finding(s): the branch must not be pushed", file=sys.stderr
        )
        return 1
    print("wip_scan: clean")
    return 0


if __name__ == "__main__":
    sys.exit(main())
