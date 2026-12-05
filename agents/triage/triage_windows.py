"""The investigation windows the triage agent reads (plan 18.8).

`make rtr-windows` (transform/rtr/rtr_windows.py) writes ~/.cerberus/e1-windows/<run_id>/
windows.json from the truth: `{"run_id", "windows": [{"id", "from", "to"}]}`. The ids are
opaque and the order is shuffled. This reader fails closed: any other key (a label would be
one), a bad id, a bad time or a run id that differs from the folder
raises WindowsFileError. It never reads the truth.
"""

import json
import re
from pathlib import Path

from agent_eval import live

from .triage_answer import minute_text

RUN_ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
ID_RE = re.compile(r"w\d{2,3}")
REPEAT_COUNT = 5  # ADR 0032 Decision 9: the repeat is 5 investigations


class WindowsFileError(ValueError):
    """The windows file is missing or malformed. Never a pass."""


def check_run_id(run_id):
    if not isinstance(run_id, str) or not RUN_ID_RE.fullmatch(run_id):
        raise WindowsFileError("the run id is not valid")
    return run_id


def windows_path(run_id, home=None):
    home = live.ai_home() if home is None else Path(home)
    return home / "e1-windows" / check_run_id(run_id) / "windows.json"


def parse_windows(doc, run_id):
    """The list of windows of a parsed document, or WindowsFileError."""
    if not isinstance(doc, dict) or set(doc) != {"run_id", "windows"}:
        raise WindowsFileError("the windows file keys must be exactly run_id and windows")
    if doc["run_id"] != run_id:
        raise WindowsFileError("the windows file belongs to another run id")
    windows = doc["windows"]
    if not isinstance(windows, list) or not windows:
        raise WindowsFileError("the windows list is empty or not a list")
    seen = set()
    for item in windows:
        if not isinstance(item, dict) or set(item) != {"id", "from", "to"}:
            raise WindowsFileError("a window must hold exactly id, from and to")
        wid, lo, hi = item["id"], minute_text(item["from"]), minute_text(item["to"])
        if not isinstance(wid, str) or not ID_RE.fullmatch(wid) or wid in seen:
            raise WindowsFileError("a window id is not valid or is repeated")
        if lo is None or hi is None or lo >= hi:
            raise WindowsFileError("a window time is not valid")
        seen.add(wid)
    return [{"id": w["id"], "from": w["from"], "to": w["to"]} for w in windows]


def load_windows(run_id, home=None, path=None):
    path = Path(path) if path else windows_path(run_id, home)
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise WindowsFileError(f"cannot read the windows file: {type(exc).__name__}") from exc
    return parse_windows(doc, run_id)


def repeat_ids(windows, count=REPEAT_COUNT):
    """The first `count` window ids in file order (the file order is a shuffle)."""
    return [w["id"] for w in windows[:count]]
