"""Server-side latency of the fraud API from its access log (18.7). Standard library only.

    python3 launch/fraud_latency.py EVENTS.jsonl [--reports REPORTS.txt]
                                    [--window-start MS] [--window-end MS]
    python3 launch/fraud_latency.py REPORTS.txt --init-count

EVENTS is a file of JSON lines, one access-log event each (the `message` of a
filter-log-events event; the runbook's jq step also adds `timestamp`, epoch
milliseconds). A line counts when its status is 200 and `integrationLatency` is a
number (or a numeric string). The window, when given, keeps lines whose `timestamp` is
in [start, end]; it fails if a kept-status line has no timestamp.

Percentile: nearest rank. Sort the n values, take the value at rank ceil(p / 100 * n),
counted from 1. No interpolation.

A warm result must hold no cold start. The command exits 1 if EVENTS, or the file named
by --reports (the Lambda REPORT lines of the same window), holds an "Init Duration".
--init-count reads REPORT lines and prints how many have an "Init Duration" and the
nearest-rank p99 of those durations. The output is counts and milliseconds only: no
request id, no account, no body.
"""

import argparse
import json
import math
import re
import sys

INIT_RE = re.compile(r"Init Duration:\s*([0-9]+(?:\.[0-9]+)?)\s*ms")


def nearest_rank(sorted_values, p):
    """Nearest-rank percentile of an ascending list; None for an empty list."""
    if not sorted_values:
        return None
    rank = max(1, math.ceil(p / 100 * len(sorted_values)))
    return sorted_values[rank - 1]


def _number(v):
    """A finite, non-negative number or a numeric string; else None (NaN, Infinity, bool)."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        f = float(v)
        return f if math.isfinite(f) and f >= 0 else None
    if isinstance(v, str):
        try:
            return float(v) if re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", v.strip()) else None
        except ValueError:
            return None
    return None


def _lines(path):
    with open(path, encoding="utf-8") as f:
        return [ln for ln in f.read().splitlines() if ln.strip()]


def init_count(path):
    durations = sorted(float(m.group(1)) for ln in _lines(path) if (m := INIT_RE.search(ln)))
    return {"init_count": len(durations), "init_p99_ms": nearest_rank(durations, 99)}


def latency(path, window_start=None, window_end=None):
    """Return (result dict, error text or None)."""
    values, skipped_status, skipped_latency, skipped_window, unparsed = [], 0, 0, 0, 0
    for ln in _lines(path):
        try:
            ev = json.loads(ln)
        except ValueError:
            unparsed += 1
            continue
        if not isinstance(ev, dict):
            unparsed += 1
            continue
        if str(ev.get("status")) != "200":
            skipped_status += 1
            continue
        raw = ev.get("integrationLatency")
        ms = _number(raw)
        if ms is None:
            # A number that is not a valid latency (NaN, Infinity, negative, bool) is a
            # bad line; a missing or non-numeric latency is a skipped line.
            if isinstance(raw, (bool, int, float)):
                unparsed += 1
            else:
                skipped_latency += 1
            continue
        if window_start is not None or window_end is not None:
            ts = _number(ev.get("timestamp"))
            if ts is None:
                return None, "a 200 line has no numeric timestamp, so the window cannot apply"
            if (window_start is not None and ts < window_start) or (
                window_end is not None and ts > window_end
            ):
                skipped_window += 1
                continue
        values.append(ms)
    values.sort()
    res = {
        "n": len(values),
        "p50_ms": nearest_rank(values, 50),
        "p95_ms": nearest_rank(values, 95),
        "p99_ms": nearest_rank(values, 99),
        "skipped_non_200": skipped_status,
        "skipped_no_latency": skipped_latency,
        "skipped_outside_window": skipped_window,
        "unparsed_lines": unparsed,
    }
    return res, None


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("file")
    ap.add_argument("--init-count", action="store_true")
    ap.add_argument("--reports", help="REPORT lines of the same warm window")
    ap.add_argument("--window-start", type=int)
    ap.add_argument("--window-end", type=int)
    args = ap.parse_args(argv)
    try:
        if args.init_count:
            print(json.dumps(init_count(args.file)))
            return 0
        for path in (args.file, args.reports):
            if path and any("Init Duration" in ln for ln in _lines(path)):
                print(
                    "fraud_latency: an Init Duration line is in a warm file; refused",
                    file=sys.stderr,
                )
                return 1
        res, err = latency(args.file, args.window_start, args.window_end)
    except UnicodeDecodeError:
        print("fraud_latency: a file is not valid UTF-8", file=sys.stderr)
        return 2
    except OSError as e:
        print(f"fraud_latency: cannot read a file ({type(e).__name__})", file=sys.stderr)
        return 2
    if err:
        print(f"fraud_latency: {err}", file=sys.stderr)
        return 1
    if res["n"] == 0:
        print("fraud_latency: no 200 line with a latency", file=sys.stderr)
        return 1
    print(json.dumps(res))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
