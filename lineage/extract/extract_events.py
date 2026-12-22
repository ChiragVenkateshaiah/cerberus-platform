"""Cerberus 10.2 lineage L1 -- offline OpenLineage event extractor.

Reads saved Spark driver logs and dbt CloudWatch text, finds the OpenLineage
RunEvents the producers printed to the console (the runner entrypoints fall
back to console output when OPENLINEAGE_URL is unset), and writes them as
files in the collector's bucket layout:

    events/received_date=YYYY-MM-DD/<epoch_ms>-<ns>-<job>-<eventType>-<runId8>.json

Offline only: standard library, no network, no cloud calls. A later step (L2)
sends the written files. The key logic below is a copy of
lineage/collector/handler.py (`_slug`, `_object_key`); a parity test in
lineage/extract/tests fails when the two drift.

The console line shapes (Spark log4j line, dbt-ol line, CloudWatch prefix)
are UNVERIFIED: the extractor tolerates prefix variants by taking the first
`{` on a line. Real samples from a local run are still needed.

Output is a DRY RUN unless --out DIR is given. Bytes: a single-line event is
written exactly as it appeared (the JSON text from its `{` to its closing
`}`). A pretty-printed multi-line event is re-serialised with sorted keys and
compact separators (",", ":"), UTF-8, no ASCII escaping.

`now` for the key is --received-date at 00:00 UTC, else the date part of the
first event's eventTime. The wall clock is never read.

Only the FIRST `{` on a line is used; a line with an earlier brace is skipped
as malformed (fails closed, visible). Two distinct events that map to one key
(same job, eventType and first 8 chars of runId) are a collision: exit 1 and
nothing is written, also with --allow-skips. The key layout must stay equal to
the collector's, so the keys cannot be made unique here.

Directory input skips symlinks (counted in the summary); binary files are read
as text with replacement characters and normally yield no events.

Exit codes: 0 ok; 1 a candidate was malformed (nothing written unless
--allow-skips), a key collision, or the input had OpenLineage/eventType markers
but no events; 2 bad path or bad arguments.
"""

import argparse
import json
import re
import sys
from datetime import date, datetime, timezone
from pathlib import Path

EVENTS_PREFIX = "events/"
MAX_BLOCK_BYTES = 1_048_576
EXCERPT = 80
MARKERS = ("OpenLineage", "eventType")

_TS = (
    r"(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?"
    r"|\d{2}/\d{2}/\d{2} \d{2}:\d{2}:\d{2})"
)
# Timestamp, optional [stream], optional level, optional logger. Used for the
# continuation lines of a pretty-printed block; the first line of an event is
# found by its first `{` instead.
_PREFIX = re.compile(
    rf"^\s*(?:{_TS})?\s*(?:\[[^\]]*\]\s*)?"
    r"(?:(?:TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\b\s*)?"
    r"(?:[\w.$-]+\s*[:-]+\s+)?"
)


def _slug(value, fallback):
    """Copy of handler._slug."""
    keep = [c if (c.isalnum() or c in "-_.") else "-" for c in str(value or fallback)]
    return "".join(keep)[:120] or fallback


def object_key(doc, now):
    """Copy of handler._object_key (runId and eventType are always present here)."""
    job = doc.get("job") or {}
    run = doc.get("run") or {}
    parts = [
        f"{int(now.timestamp() * 1000)}",
        _slug(job.get("namespace"), "ns"),
        _slug(job.get("name"), "job"),
        _slug(doc.get("eventType"), "event"),
        _slug(run.get("runId"), "run")[:8],
    ]
    return f"{EVENTS_PREFIX}received_date={now:%Y-%m-%d}/{'-'.join(parts)}.json"


def _excerpt(text):
    text = " ".join(text.split())
    return text if len(text) <= EXCERPT else text[: EXCERPT - 3] + "..."


class _Block:
    """Incremental brace matcher: feed text pieces, get the end of the object."""

    def __init__(self):
        self.depth = 0
        self.in_str = False
        self.esc = False
        self.offset = 0

    def feed(self, piece):
        """Index (in all text fed so far) after the closing brace, or -1."""
        for i, ch in enumerate(piece):
            if self.in_str:
                if self.esc:
                    self.esc = False
                elif ch == "\\":
                    self.esc = True
                elif ch == '"':
                    self.in_str = False
            elif ch == '"':
                self.in_str = True
            elif ch == "{":
                self.depth += 1
            elif ch == "}":
                self.depth -= 1
                if self.depth == 0:
                    return self.offset + i + 1
        self.offset += len(piece)
        return -1


def _classify(doc):
    """'event', 'skip' (carries eventType but is not a valid event) or 'not_event'."""
    if not isinstance(doc, dict) or "eventType" not in doc:
        return "not_event"
    job = doc.get("job")
    run = doc.get("run")
    ok = (
        isinstance(doc["eventType"], str)
        and doc["eventType"]
        and isinstance(job, dict)
        and job.get("name")
        and isinstance(run, dict)
        and run.get("runId")
        and isinstance(doc.get("eventTime"), str)
    )
    if not ok:
        return "skip"
    try:
        date.fromisoformat(doc["eventTime"][:10])
    except ValueError:
        return "skip"
    return "event"


class Result:
    def __init__(self):
        self.files = 0
        self.symlinks = 0
        self.markers = False
        self.events = []  # (source, line, doc, raw_bytes)
        self.skipped = []  # (source, line, excerpt)
        self.duplicates = 0
        self.not_event = 0
        self._seen = set()

    def add(self, source, line, text, multiline):
        try:
            doc, end = json.JSONDecoder().raw_decode(text)
        except ValueError:
            if "eventType" in text or "OpenLineage" in text or multiline:
                self.skipped.append((source, line, _excerpt(text)))
            return
        kind = _classify(doc)
        if kind == "not_event":
            self.not_event += 1
            return
        if kind == "skip":
            self.skipped.append((source, line, _excerpt(text)))
            return
        if multiline:
            raw = json.dumps(doc, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode(
                "utf-8"
            )
        else:
            raw = text[:end].encode("utf-8")
        ident = (doc["run"]["runId"], doc["eventType"], doc["job"]["name"])
        if ident in self._seen:
            self.duplicates += 1
            return
        self._seen.add(ident)
        self.events.append((source, line, doc, raw))

    def scan(self, source, text):
        self.files += 1
        if any(m in text for m in MARKERS):
            self.markers = True
        lines = text.replace("\r\n", "\n").split("\n")
        i = 0
        while i < len(lines):
            pos = lines[i].find("{")
            if pos < 0:
                i += 1
                continue
            rest = lines[i][pos:]
            if rest.strip() != "{":
                self.add(source, i + 1, rest, False)
                i += 1
                continue
            # A lone `{`: a pretty-printed block. Join until the braces balance.
            parts = ["{"]
            block = _Block()
            block.feed("{")
            size = 1
            j = i + 1
            end = -1
            while j < len(lines):
                part = lines[j][_PREFIX.match(lines[j]).end() :]
                parts.append(part)
                size += len(part) + 1
                end = block.feed("\n" + part)
                if end >= 0 or size > MAX_BLOCK_BYTES:
                    break
                j += 1
            if end < 0:
                self.skipped.append((source, i + 1, "unterminated block"))
                i += 1
                continue
            self.add(source, i + 1, "\n".join(parts)[:end], True)
            i = j + 1


def collect(paths):
    """Files to read and the number of symlinks skipped inside directories."""
    files = []
    links = 0
    for p in paths:
        path = Path(p)
        if path.is_dir():
            for f in sorted(path.rglob("*")):
                if f.is_symlink():
                    links += 1
                elif f.is_file():
                    files.append(f)
        elif path.is_file():
            files.append(path)
        else:
            raise FileNotFoundError(p)
    return files, links


def run(paths, out_dir, received_date, allow_skips, stream=None):
    stream = stream or sys.stdout
    try:
        files, links = collect(paths)
    except FileNotFoundError as exc:
        print(f"error: no such path: {exc}", file=sys.stderr)
        return 2
    res = Result()
    res.symlinks = links
    for f in files:
        res.scan(str(f), f.read_text(encoding="utf-8", errors="replace"))

    if received_date is None and res.events:
        received_date = date.fromisoformat(res.events[0][2]["eventTime"][:10])
    planned = []
    if res.events:
        now = datetime(
            received_date.year,
            received_date.month,
            received_date.day,
            tzinfo=timezone.utc,  # noqa: UP017 (3.10 compatible)
        )
        planned = [(object_key(doc, now), raw) for _, _, doc, raw in res.events]

    print(f"mode: {'WRITE' if out_dir else 'DRY RUN'}", file=stream)
    for key, _ in planned:
        print(f"  {key}", file=stream)
    print(f"files: {res.files}", file=stream)
    print(f"symlinks_skipped: {res.symlinks}", file=stream)
    print(f"events: {len(res.events)}", file=stream)
    print(f"skipped: {len(res.skipped)}", file=stream)
    for source, line, excerpt in res.skipped:
        print(f"  {source}:{line}: {excerpt}", file=stream)
    print(f"duplicates: {res.duplicates}", file=stream)
    print(f"not_event: {res.not_event}", file=stream)

    owners = {}
    for (key, _), (_, _, doc, _) in zip(planned, res.events, strict=True):
        label = _excerpt(f"{doc['job']['name']}, {doc['eventType']}, {doc['run']['runId']}")
        if key in owners:
            print(
                f"error: key collision: ({owners[key]}) and ({label}); nothing written",
                file=stream,
            )
            return 1
        owners[key] = label
    if res.skipped and not allow_skips:
        print("error: malformed candidates; nothing written", file=stream)
        return 1
    if not res.events and res.markers:
        print("error: markers found but 0 events extracted", file=stream)
        return 1
    if out_dir:
        for key, raw in planned:
            target = Path(out_dir) / key
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)
        print(f"wrote {len(planned)} file(s) under {out_dir}", file=stream)
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("inputs", nargs="+", metavar="INPUT", help="file or directory")
    ap.add_argument("--out", help="write files here (default: dry run)")
    ap.add_argument("--received-date", help="YYYY-MM-DD (default: first eventTime)")
    ap.add_argument("--allow-skips", action="store_true")
    args = ap.parse_args(argv)
    received = None
    if args.received_date:
        try:
            received = date.fromisoformat(args.received_date)
        except ValueError:
            ap.error("--received-date must be YYYY-MM-DD")
    return run(args.inputs, args.out, received, args.allow_skips)


if __name__ == "__main__":
    sys.exit(main())
