"""Check that the E1 report drafts state no number without a source.

Every digit run in a draft must sit on a line that holds either:
- a repo fact marked `(src: path or ADR)`, or
- a live placeholder marked `[[LIVE: name, source]]`.

On a line with a placeholder and no `(src:`, the placeholder text is removed
first, so a number outside the placeholder still fails.

Every `(src: ...)` whose first token is a repo path (it has a slash, or it ends
in .md .py .json .yml .sh .tsx or .ts) must name a file that exists under the
repo root. A `#anchor` or `:line` suffix is dropped first. Tokens that start
with ADR or Phase are not paths. Only the first token of each `(src: ...)` is
checked.

Skipped: headings, fenced code, the text between the GENERATED markers, the
Sources table, and lines marked `<!-- ok -->`. Before the number check these
are stripped: dates, `ADR NNNN`, `#NNN`, `Phase N`, task ids (18.10), region
names and inline code spans (so version strings in code are skipped too).

Known limits: inline code spans are not checked for numbers (accepted gap), and
number words such as "three" or "twice" are not counted as numbers.

`--final` also fails on any `[[LIVE:` placeholder that is left in a draft.
A draft that does not exist yet is skipped with a note.

Usage: python3 orchestration/check_e1_drafts.py [--final]
Exit: 0 ok, 1 findings, 2 usage.
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DRAFT_DIR = "docs/engagements/e1-rtr"
DRAFTS = [
    "eval-report.md",
    "handoff-pack.md",
    "demo-script.md",
    "engagement-report.md",
]

BEGIN = "<!-- BEGIN GENERATED -->"
END = "<!-- END GENERATED -->"
OK_MARK = "<!-- ok -->"
LIVE = "[[LIVE:"
SRC = "(src:"
PATH_EXTS = (".md", ".py", ".json", ".yml", ".sh", ".tsx", ".ts")

FENCE = re.compile(r"^\s*(```|~~~)")
HEADING = re.compile(r"^\s*#")
SOURCES_HEADING = re.compile(r"^\s*#+\s*sources\b", re.IGNORECASE)
CODE_SPAN = re.compile(r"`[^`]*`")
LIVE_SPAN = re.compile(r"\[\[LIVE:[^\]]*\]\]")
SRC_TOKEN = re.compile(r"\(src:\s*([^,;)\s]+)")
STRIPS = [
    re.compile(r"\d{4}-\d{2}-\d{2}"),  # dates
    re.compile(r"\bADR\s+\d{4}\b"),  # ADR NNNN
    re.compile(r"#\d+"),  # #NNN
    re.compile(r"\bPhase\s+\d+\b"),  # Phase N
    # task ids of real phases only (9 to 21), and not when a unit or a percent sign follows, so that
    # a decimal such as 3.3 points or 17.5 ms is still a number that needs a source
    re.compile(
        r"(?<![\w$.])(?:9|1[0-9]|2[01])\.\d{1,2}[a-z]?(?!\w|\.\d|%|\s*(?:ms|s|MB|KB|GB|USD|points?|minutes?|hours?|seconds?)\b)"
    ),
    re.compile(r"\b[a-z]{2}-[a-z]+-\d+\b"),  # region names
]


def has_bare_number(line):
    text = CODE_SPAN.sub(" ", line)
    for pattern in STRIPS:
        text = pattern.sub(" ", text)
    return re.search(r"\d", text) is not None


def missing_src_paths(line, root):
    """Return the first-token repo paths of the (src: ...) on a line that are not files."""
    missing = []
    for match in SRC_TOKEN.finditer(line):
        token = match.group(1).strip("`")
        if token.startswith(("ADR", "Phase")):
            continue
        token = re.sub(r"#.*$", "", token)
        token = re.sub(r":\d+$", "", token)
        if "/" not in token and not token.endswith(PATH_EXTS):
            continue
        if not (root / token).exists():
            missing.append(token)
    return missing


def findings_for(lines, final=False, root=ROOT):
    """Return (line number, message) pairs for the lines of one draft."""
    found = []
    in_fence = False
    in_generated = False
    in_sources = False
    for no, line in enumerate(lines, 1):
        if BEGIN in line:
            in_generated = True
            continue
        if END in line:
            in_generated = False
            continue
        if in_generated:
            continue
        if FENCE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        if final and LIVE in line:
            found.append((no, "live placeholder left (--final)"))
        for token in missing_src_paths(line, root):
            found.append((no, f"(src:) file not found: {token}"))
        if HEADING.match(line):
            in_sources = bool(SOURCES_HEADING.match(line))
            continue
        if in_sources or OK_MARK in line or SRC in line:
            continue
        if LIVE in line:
            # a number outside the placeholder still needs a source
            line = LIVE_SPAN.sub(" ", line)
        if has_bare_number(line):
            found.append((no, "number without (src:) or [[LIVE: ]]"))
    return found


def main(argv, root=ROOT):
    if argv not in ([], ["--final"]):
        print("usage: check_e1_drafts.py [--final]", file=sys.stderr)
        return 2
    final = argv == ["--final"]
    total = 0
    for name in DRAFTS:
        rel = f"{DRAFT_DIR}/{name}"
        path = root / rel
        if not path.is_file():
            print(f"skip  {rel} (not on this branch)")
            continue
        lines = path.read_text(encoding="utf-8").splitlines()
        for no, message in findings_for(lines, final, root):
            print(f"{rel}:{no}: {message}")
            total += 1
    if total:
        print(f"e1 drafts: {total} finding(s)")
        return 1
    print("e1 drafts: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
