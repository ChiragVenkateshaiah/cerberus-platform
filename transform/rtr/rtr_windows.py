"""Cerberus 18.8 -- write the investigation windows of an rtr run from its truth.

The triage agent gets windows, never labels. This tool reads the truth of one run (a path,
outside the repo) and writes ~/.cerberus/e1-windows/<run_id>/windows.json:

    {"run_id": "...", "windows": [{"id": "w01", "from": "<UTC>", "to": "<UTC>"}, ...]}

Every incident and every clean window gives one window: the truth range padded by 60 minutes
each side (the baselines' investigation window). The ids are opaque (w01, w02, ...) and the
order is a shuffle keyed by sha256(run_id | truth id), so neither the id nor the position
tells the kind. The shuffle key is not secret: the model never sees the run id, and the
key alone gives no label. No issuer, type, grade or kind is written. Clean and incident
windows share one width distribution in the generator (2, 3 or 4 hours); a test checks that
the width does not
leak the label.

    python3 transform/rtr/rtr_windows.py --run-id <id> [--truth FILE] [--out-root DIR]

Pure standard library, Python 3.10 safe. Local, no AWS.
"""

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import generate_rtr as g

PAD_MIN = 60  # the same padding as baselines.PAD_MIN
RUN_ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")


def _minute_text(ms: int) -> str:
    return g.iso(ms)[:16] + "Z"


def build(truth: dict, run_id: str) -> dict:
    """The windows document for one truth dict. Pure."""
    rows = [(r["id"], r["start"], r["end"]) for r in truth["incidents"]]
    rows += [(r["id"], r["start"], r["end"]) for r in truth["clean_windows"]]
    ids = [r[0] for r in rows]
    if len(set(ids)) != len(ids):
        raise ValueError("the truth has a duplicate window id")
    rows.sort(key=lambda r: hashlib.sha256(f"{run_id}|{r[0]}".encode()).hexdigest())
    windows = []
    pad = PAD_MIN * 60_000
    for n, (_tid, start, end) in enumerate(rows, 1):
        windows.append(
            {
                "id": f"w{n:02d}",
                "from": _minute_text(g.parse_ms(start) - pad),
                "to": _minute_text(g.parse_ms(end) + pad),
            }
        )
    return {"run_id": run_id, "windows": windows}


def dumps(doc: dict) -> str:
    return json.dumps(doc, sort_keys=True, indent=2) + "\n"


def write(truth_path, run_id: str, out_root) -> Path:
    if not RUN_ID_RE.fullmatch(run_id):
        raise ValueError("the run id is not valid")
    truth = json.loads(Path(truth_path).read_text(encoding="utf-8"))
    text = dumps(build(truth, run_id))
    out_dir = Path(out_root) / run_id
    path = out_dir / "windows.json"
    if path.exists():
        if path.read_text(encoding="utf-8") != text:
            raise ValueError("a different windows file exists for this run id; refusing")
        return path
    out_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.write_text(text, encoding="utf-8")
    return path


def main(argv=None) -> int:
    home = Path(os.environ.get("CERBERUS_AI_HOME") or Path.home() / ".cerberus")
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0], allow_abbrev=False)
    parser.add_argument("--run-id", required=True)
    parser.add_argument(
        "--truth", default=None, help="default: the sealed truth folder of the run id"
    )
    parser.add_argument("--out-root", default=None, help="default: <home>/e1-windows")
    args = parser.parse_args(argv)
    truth = args.truth or str(Path.home() / g.TRUTH_SEALED_REL / args.run_id / "truth.json")
    out_root = args.out_root or str(home / "e1-windows")
    try:
        path = write(truth, args.run_id, out_root)
    except (OSError, ValueError, KeyError) as exc:
        print(f"rtr-windows: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2
    print(f"rtr-windows: wrote {path.parent.name}/{path.name} (ids and times only, no labels)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
