"""The triage answer: a strict schema and a fail-closed citation validator (plan 18.8).

The model must reply with one JSON object:

    {"finding": bool, "issuer": str|null, "start": str|null, "type": str|null,
     "numbers": [{"label": str, "value": number, "cite": "t<N>:<path>"}], "note": str}

A cite names a tool result of the transcript (`t2`) and a path inside it (`rows.0.reject_rate`).
The cited value must exist in that result and equal the stated value. Rules:
- a malformed answer raises AnswerError (the run records a bad reply: a miss, never a pass);
- a number whose cite does not resolve or does not match is DROPPED and COUNTED;
- a digit run in the note that no kept number or the start explains is replaced and COUNTED;
- the issuer must appear in a tool result and the start must equal a timestamp in a tool
  result (and lie inside the window). A finding that fails either check is kept but marked
  not cited: the scorer counts it as a miss (owner answer, 2026-12-05).
Pure standard library. No AWS.
"""

import json
import math
import re
from datetime import datetime

TYPES = ("reject_surge", "pacs002_delay", "stuck_pending", "amount_burst", "other")
KEYS = {"finding", "issuer", "start", "type", "numbers", "note"}
NUMBER_KEYS = {"label", "value", "cite"}
MAX_NUMBERS = 12
MAX_LABEL = 60
MAX_NOTE = 400
ISSUER_RE = re.compile(r"[a-z][a-z0-9]{1,15}")
CITE_RE = re.compile(r"(t\d{1,2}):([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+){0,7})")
TIME_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d{1,3})?)?Z")
DIGITS_RE = re.compile(r"\d+(?:\.\d+)?")
WORD_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
ISSUER_TOKEN_RE = re.compile(r"p\d{2,3}")
CALL_TOKEN_RE = re.compile(r"t\d{1,2}")
CONTROL_RE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
DROPPED_MARK = "#"
REL_TOL = 1e-6
ABS_TOL = 5e-4  # a value rounded to 3 decimals still matches


class AnswerError(ValueError):
    """The answer is malformed. The text is fixed and never echoes the reply."""


def minute_text(text):
    """`YYYY-MM-DDTHH:MM` for a UTC timestamp string, else None."""
    if not isinstance(text, str):
        return None
    match = TIME_RE.fullmatch(text)
    if not match:
        return None
    y, mo, d, h, mi = (int(x) for x in match.groups())
    try:
        datetime(y, mo, d, h, mi)
    except ValueError:
        return None
    return f"{y:04d}-{mo:02d}-{d:02d}T{h:02d}:{mi:02d}"


def _no_constant(_name):
    raise ValueError("not finite")


def parse_reply(text):
    """The JSON object of a model reply, or AnswerError. No code fence is accepted."""
    if not isinstance(text, str) or not text.strip():
        raise AnswerError("empty reply")
    try:
        value = json.loads(text, parse_constant=_no_constant)
    except ValueError as exc:
        raise AnswerError("the reply is not JSON") from exc
    if not isinstance(value, dict):
        raise AnswerError("the reply is not an object")
    return value


def _text(value, limit):
    return isinstance(value, str) and 0 < len(value) <= limit


def _is_number(value):
    return not isinstance(value, bool) and isinstance(value, int | float) and math.isfinite(value)


def check_shape(raw):
    """The answer with every field checked, or AnswerError. No missing or extra key."""
    if not isinstance(raw, dict) or set(raw) != KEYS:
        raise AnswerError("the answer keys must be exactly the six of the schema")
    finding = raw["finding"]
    if not isinstance(finding, bool):
        raise AnswerError("finding must be true or false")
    issuer, start, kind = raw["issuer"], raw["start"], raw["type"]
    if finding:
        if not (isinstance(issuer, str) and ISSUER_RE.fullmatch(issuer)):
            raise AnswerError("issuer must be an issuer name when finding is true")
        if minute_text(start) is None:
            raise AnswerError("start must be a UTC time when finding is true")
        if kind not in TYPES:
            raise AnswerError("type must be one of the allowed types when finding is true")
    elif not (issuer is None and start is None and kind is None):
        raise AnswerError("issuer, start and type must be null when finding is false")
    numbers = raw["numbers"]
    if not isinstance(numbers, list) or len(numbers) > MAX_NUMBERS:
        raise AnswerError("numbers must be a short list")
    for item in numbers:
        if not isinstance(item, dict) or set(item) != NUMBER_KEYS:
            raise AnswerError("a number needs exactly label, value and cite")
        if not _text(item["label"], MAX_LABEL) or not _is_number(item["value"]):
            raise AnswerError("a number needs a short label and a finite value")
        if not isinstance(item["cite"], str):
            raise AnswerError("a cite must be a string")
    note = raw["note"]
    if not isinstance(note, str) or len(note) > MAX_NOTE:
        raise AnswerError("note must be a short string")
    return raw


def resolve(transcript, cite):
    """(True, value) when a cite points into a tool result, else (False, None)."""
    match = CITE_RE.fullmatch(cite)
    if not match:
        return False, None
    call_id, path = match.groups()
    for entry in transcript:
        if entry.get("id") == call_id:
            node = entry.get("result")
            for part in path.split("."):
                if isinstance(node, dict) and part in node:
                    node = node[part]
                elif isinstance(node, list) and part.isdigit() and int(part) < len(node):
                    node = node[int(part)]
                else:
                    return False, None
            return True, node
    return False, None


def _matches(stated, found):
    if not _is_number(found):
        return False
    return math.isclose(stated, found, rel_tol=REL_TOL, abs_tol=ABS_TOL)


def _strings(node):
    """Every string key and value in a tool result."""
    if isinstance(node, dict):
        for key, value in node.items():
            yield str(key)
            yield from _strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from _strings(value)
    elif isinstance(node, str):
        yield node


def _renderings(value):
    out = {repr(value), f"{value:g}", f"{value:.3f}".rstrip("0").rstrip(".")}
    if float(value).is_integer():
        out.add(str(int(value)))
    return out


def _token_pattern(start):
    """Tokens of a note: the whole start (first), a word, or a number."""
    parts = [f"(?P<start>{re.escape(start)}Z?)" if start else "(?P<start>(?!))"]
    parts += [r"(?P<word>[A-Za-z_][A-Za-z0-9_]*)", r"(?P<num>\d+(?:\.\d+)?)"]
    return re.compile("|".join(parts))


def validate(raw, transcript, window):
    """Validate a parsed reply against the transcript. Returns the normalised result.

    `window` is {"from", "to"} (UTC strings). Raises AnswerError for a malformed answer.
    The result: answer (kept numbers, scrubbed note), numbers_in, numbers_dropped,
    note_digits, note_digits_dropped, issuer_cited, start_cited. Never raises for a bad cite.
    """
    check_shape(raw)
    kept, dropped = [], 0
    for item in raw["numbers"]:
        ok, found = resolve(transcript, item["cite"])
        if ok and _matches(item["value"], found):
            kept.append({"label": item["label"], "value": item["value"], "cite": item["cite"]})
        else:
            dropped += 1
    allowed = set()
    for item in kept:
        allowed |= _renderings(item["value"])
    start = minute_text(raw["start"]) if raw["finding"] else None
    seen = [s for entry in transcript for s in _strings(entry.get("result"))]
    issuers_seen = {s for s in seen if ISSUER_TOKEN_RE.fullmatch(s)}
    # The start is allowed only as a WHOLE token (with or without the Z), never in pieces.
    token = _token_pattern(start)
    note = CONTROL_RE.sub(" ", raw["note"])
    counts = {"total": 0, "dropped": 0}

    def scrub(match):
        if match.group("start"):
            return match.group(0)
        if match.group("num") is not None:
            counts["total"] += 1
            if match.group(0) in allowed:
                return match.group(0)
            counts["dropped"] += 1
            return DROPPED_MARK
        word = match.group(0)
        if not DIGITS_RE.search(word):
            return word
        if word in issuers_seen or CALL_TOKEN_RE.fullmatch(word):
            return word  # a name or a call id, not a number
        runs = len(DIGITS_RE.findall(word))
        counts["total"] += runs
        counts["dropped"] += runs
        return DIGITS_RE.sub(DROPPED_MARK, word)

    note = token.sub(scrub, note)
    note_total, note_dropped = counts["total"], counts["dropped"]
    issuer_cited = start_cited = False
    if raw["finding"]:
        issuer_cited = raw["issuer"] in seen
        lo, hi = minute_text(window["from"]), minute_text(window["to"])
        in_window = lo is not None and hi is not None and lo <= start <= hi
        start_cited = in_window and any(minute_text(s) == start for s in seen)
    published_uncited = 0
    for item in kept:
        ok, found = resolve(transcript, item["cite"])
        published_uncited += not (ok and _matches(item["value"], found))
    answer = {
        "finding": raw["finding"],
        "issuer": raw["issuer"],
        "start": start + "Z" if start else None,
        "type": raw["type"],
        "numbers": kept,
        "note": note,
    }
    return {
        "answer": answer,
        "numbers_in": len(raw["numbers"]),
        "numbers_dropped": dropped,
        "published_uncited": published_uncited,
        "note_digits": note_total,
        "note_digits_dropped": note_dropped,
        "issuer_cited": issuer_cited,
        "start_cited": start_cited,
    }
