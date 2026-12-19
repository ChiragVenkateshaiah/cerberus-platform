"""Check that the console threat model names only files, symbols and lines that exist.

Every backticked token in docs/security/console-threat-model.md is read as follows:
- `path::needle` names a file under the repo root that must hold the needle. A needle
  that starts with test_ must be a test def (`def needle(`) in that file. Any other
  needle is a plain substring, so a symbol such as server.py::Guard or a quoted title
  works too.
- `path:LINE` names a file and a line. LINE must be from 1 to the file's line count.
- Any other token that has a slash and ends in a known extension (.py .ts .tsx .md
  .json .yml .yaml .sh .mjs .toml .txt .jsonc), or ends in a slash (a folder), must
  exist under the repo root. A token that starts with a slash is a URL route, not a
  repo path, and is not checked.

Tokens inside fenced code blocks are skipped. A doc that does not exist yet is skipped
with a note.

Known limit: the check proves that a name exists. It does not prove that the control
works. A line number can drift and still be in range, so it can name the wrong line.

Usage: python3 orchestration/check_threat_model.py
Exit: 0 ok or skipped, 1 findings, 2 usage.
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOC = "docs/security/console-threat-model.md"
PATH_EXTS = (
    ".py",
    ".ts",
    ".tsx",
    ".md",
    ".json",
    ".yml",
    ".yaml",
    ".sh",
    ".mjs",
    ".toml",
    ".txt",
    ".jsonc",
)

FENCE = re.compile(r"^\s*(```|~~~)")
TOKEN = re.compile(r"`([^`]+)`")
LINE_REF = re.compile(r"([^\s:]+):(\d+)")
PLAIN_PATH = re.compile(r"[A-Za-z0-9._\-/]+")


def repo_file(root, rel):
    """Return the path when rel is a file under the repo root, else None."""
    if not rel or Path(rel).is_absolute():
        return None
    path = root / rel
    return path if path.is_file() else None


def check_token(token, root):
    """Return (checked, messages) for one backticked token."""
    if "::" in token:
        rel, _, needle = token.partition("::")
        path = repo_file(root, rel)
        if path is None:
            return True, [f"file not found: {rel}"]
        if not needle:
            return True, [f"empty needle after :: in {rel}"]
        text = path.read_text(encoding="utf-8")
        if needle.startswith("test_"):
            if not re.search(rf"^\s*def {re.escape(needle)}\(", text, re.M):
                return True, [f"test not found in {rel}: def {needle}"]
        elif needle not in text:
            return True, [f"text not found in {rel}: {needle}"]
        return True, []

    ref = LINE_REF.fullmatch(token)
    if ref:
        rel, line = ref.group(1), int(ref.group(2))
        path = repo_file(root, rel)
        if path is None:
            return True, [f"file not found: {rel}"]
        count = len(path.read_text(encoding="utf-8").splitlines())
        if not 1 <= line <= count:
            return True, [f"line {line} past end of {rel} ({count} lines)"]
        return True, []

    is_path = (
        PLAIN_PATH.fullmatch(token)
        and "/" in token
        and not token.startswith("/")
        and (token.endswith(PATH_EXTS) or token.endswith("/"))
    )
    if not is_path:
        return False, []
    if token.endswith("/"):
        exists = not Path(token).is_absolute() and (root / token).is_dir()
    else:
        exists = repo_file(root, token) is not None
    if not exists:
        return True, [f"path not found: {token}"]
    return True, []


def findings_for(lines, root=ROOT):
    """Return (checked token count, [(line number, message), ...]) for one doc."""
    checked = 0
    found = []
    in_fence = False
    for no, line in enumerate(lines, 1):
        if FENCE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        for token in TOKEN.findall(line):
            counted, messages = check_token(token, root)
            checked += counted
            found.extend((no, message) for message in messages)
    return checked, found


def main(argv, root=ROOT):
    if argv:
        print("usage: check_threat_model.py", file=sys.stderr)
        return 2
    path = root / DOC
    if not path.is_file():
        print(f"skip  {DOC} (not on this branch)")
        return 0
    lines = path.read_text(encoding="utf-8").splitlines()
    checked, found = findings_for(lines, root)
    for no, message in found:
        print(f"{DOC}:{no}: {message}")
    if found:
        print(f"threat model: {len(found)} finding(s) in {checked} checked token(s)")
        return 1
    print(f"threat model: ok ({checked} checked token(s))")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
