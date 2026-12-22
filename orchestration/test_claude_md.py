"""Tests for the root CLAUDE.md check (short, ASCII, public-safe, paths exist)."""

import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CLAUDE_MD = REPO / "CLAUDE.md"
PATH_RE = re.compile(r"(?<![\w./-])((?:docs|\.claude)/[\w.*/-]*)")


def _text() -> str:
    return CLAUDE_MD.read_text(encoding="utf-8")


def test_claude_md_exists():
    assert CLAUDE_MD.is_file()


def test_claude_md_is_short():
    lines = _text().splitlines()
    assert len(lines) < 60, f"CLAUDE.md has {len(lines)} lines; limit is under 60"


def test_claude_md_is_ascii():
    text = _text()
    bad = sorted({c for c in text if ord(c) > 127})
    assert not bad, f"non-ASCII characters: {bad!r}"


def test_claude_md_has_no_private_markers():
    text = _text()
    for marker in ("@", "/home/", "~/", "arn:"):
        assert marker not in text, f"forbidden marker {marker!r} in CLAUDE.md"


def test_claude_md_has_no_12_digit_number():
    match = re.search(r"\b\d{12}\b", _text())
    assert match is None, "a 12-digit number (account id shape) is in CLAUDE.md"


def test_claude_md_paths_exist():
    missing = []
    for raw in sorted(set(PATH_RE.findall(_text()))):
        path = raw.rstrip(".")
        if "*" in path:
            if not list(REPO.glob(path)):
                missing.append(path)
        elif not (REPO / path).exists():
            missing.append(path)
    assert not missing, f"paths in CLAUDE.md do not exist: {missing}"
