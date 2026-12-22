"""Build the debtor-profile snapshot for the Kelvora scoring API (laptop only).

Reads bronze parts (rtr_bulk/run_id=<id>/dt=YYYY-MM-DD/part-NNNNN.json) of the
FIRST 7 days (sorted by the dt= folder) of the 14-day window. The API scores days
8-14. It reads bronze only and takes no label argument. Deterministic: same parts,
same bytes (sorted keys, gzip mtime 0). Cap: 2 MB gzipped.

    python build_snapshot.py --run-dir <out>/rtr_bulk/run_id=<id> --out snapshot.json.gz

Pure standard library, Python 3.10 safe.
"""

import argparse
import gzip
import hashlib
import json
import sys
from pathlib import Path

HISTORY_DAYS = 7
MAX_GZ_BYTES = 2 * 1024 * 1024
# (assumed) the same 10,000.00 convention as rules.py; the band is [9,000.00, 10,000.00).
BAND_LOW_CENTS = 900_000
BAND_HIGH_CENTS = 1_000_000


def day_dirs(run_dir):
    return sorted(p for p in Path(run_dir).iterdir() if p.is_dir() and p.name.startswith("dt="))


def part_files(run_dir, first=0, count=HISTORY_DAYS):
    """The part files of `count` day folders starting at day `first`, in sorted order."""
    out = []
    for d in day_dirs(run_dir)[first : first + count]:
        out += sorted(d.glob("part-*.json"))
    return out


def read_payloads(paths):
    """Yield the payload of each pacs.008 line of the given bronze parts."""
    for path in paths:
        with open(path, encoding="utf-8") as f:
            for line in f:
                row = json.loads(line)
                if row.get("event_type") == "pacs.008":
                    yield row["payload"]


def cents_of(text):
    whole, _, frac = text.partition(".")
    return int(whole) * 100 + int((frac + "00")[:2])


def rank(sorted_vals, pct):
    """Nearest-rank percentile with integer arithmetic."""
    n = len(sorted_vals)
    return sorted_vals[max(0, -(-n * pct // 100) - 1)]


def build(payloads):
    """Return the snapshot dict from an iterable of pacs.008 payload dicts."""
    amounts = {}  # debtor account -> [cents]
    agents_of = {}  # creditor account -> set of creditor_agent names
    every = []
    for p in payloads:
        c = cents_of(p["amount"])
        every.append(c)
        amounts.setdefault(p["debtor_account"], []).append(c)
        agents_of.setdefault(p["creditor_account"], set()).add(p["creditor_agent"])
    if not every:
        raise SystemExit("error: no pacs.008 events in the history days")
    agents = sorted({a for s in agents_of.values() for a in s})
    index = {a: i for i, a in enumerate(agents)}
    debtors = {}
    for acct, vals in amounts.items():
        vals.sort()
        near = sum(1 for v in vals if BAND_LOW_CENTS <= v < BAND_HIGH_CENTS)
        debtors[acct] = [len(vals), rank(vals, 95), vals[-1], near]
    creditors = {a: sorted(index[x] for x in s) for a, s in agents_of.items()}
    every.sort()
    body = {
        "history_days": HISTORY_DAYS,
        "p99_cents": rank(every, 99),
        "agents": agents,
        "debtors": debtors,
        "creditors": creditors,
    }
    canon = json.dumps(body, sort_keys=True, separators=(",", ":"))
    body["snapshot_id"] = hashlib.sha256(canon.encode("utf-8")).hexdigest()[:12]
    return body


def dump_gz(snapshot):
    raw = json.dumps(snapshot, sort_keys=True, separators=(",", ":")).encode("utf-8")
    data = gzip.compress(raw, compresslevel=9, mtime=0)
    if len(data) > MAX_GZ_BYTES:
        raise SystemExit(f"error: snapshot is {len(data)} bytes gzipped; cap is {MAX_GZ_BYTES}")
    return data


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--run-dir", required=True, help="rtr_bulk/run_id=<id> folder of bronze parts")
    ap.add_argument("--out", required=True, help="snapshot.json.gz to write")
    args = ap.parse_args(argv)
    files = part_files(args.run_dir)
    if not files:
        sys.exit("error: no part files under the first 7 dt= folders")
    snap = build(read_payloads(files))
    data = dump_gz(snap)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    print(
        f"snapshot_id={snap['snapshot_id']} debtors={len(snap['debtors'])} "
        f"creditors={len(snap['creditors'])} bytes_gz={len(data)}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
