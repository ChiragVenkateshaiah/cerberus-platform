"""Cerberus 18.4 pass B -- the reference baselines for the E1 rtr set.

B0 is the shipped detector rule. B1 is a reachability reference: it shows that the
planted incidents can be found by a tuned statistical method, and which decoy
exclusions it needs. Both read bronze parts only. They never read the truth; the
calibration tool (calibrate.py) reads the truth to score them. The definitions are
recorded in docs/plans/2026-12-05-rtr-generator-effects.md.

Pure Python standard library, Python 3.10 safe.
"""

import array
import bisect
import json
import math
from pathlib import Path

import generate_rtr as g

MINUTE = 60_000
N_MIN = g.DAYS * 1440
METRICS = ("reject", "pending", "slow", "pattern")
SLOW_MS = 20_000  # a pacs.002 later than 20 s
PAD_MIN = 60  # an investigation window is padded by 60 minutes each side

# B0
BUCKET_MIN = 5
B0_P = 0.001
B0_MIN_COUNT = 3
B0_FINDING_BUCKETS = 3  # flagged buckets of one (issuer, metric) ...
B0_FINDING_SPAN = 6  # ... within 6 buckets (30 minutes)

# B1
B1_H = 5.0
B1_BLIP_MIN = 15
B1_NETWORK_ISSUERS = 6
B1_BATCH_CREDITORS = 300
B1_BATCH_VOLUME_X = 2.5  # the window volume against the issuer's usual volume at that hour
B1_NETWORK_SLACK_MIN = 10

_DATE_DAY = {}


def _day_of(text: str) -> int:
    day = _DATE_DAY.get(text)
    if day is None:
        day = (g.parse_now(text + "T00:00:00Z") - g.window_start_ms()) // g.DAY_MS
        _DATE_DAY[text] = day
    return day


def fast_ms(text: str) -> int:
    """ms since the window start for 'YYYY-MM-DDTHH:MM:SS.mmmZ'."""
    return (
        _day_of(text[:10]) * g.DAY_MS
        + int(text[11:13]) * g.HOUR_MS
        + int(text[14:16]) * MINUTE
        + int(text[17:19]) * 1000
        + int(text[20:23])
    )


class Data:
    """Per-issuer, per-minute counts of a bronze run."""

    def __init__(self):
        self.vol = [array.array("I", bytes(4 * N_MIN)) for _ in range(8)]
        self.hits = [
            [array.array("I", bytes(4 * N_MIN)) for _ in range(8)] for _ in METRICS
        ]  # [metric][issuer][minute]
        self.cred_min = [array.array("I") for _ in range(8)]
        self.cred_acct = [array.array("Q") for _ in range(8)]
        self.payments = 0

    def sort_creditors(self):
        for d in range(8):
            order = sorted(range(len(self.cred_min[d])), key=self.cred_min[d].__getitem__)
            self.cred_min[d] = array.array("I", [self.cred_min[d][i] for i in order])
            self.cred_acct[d] = array.array("Q", [self.cred_acct[d][i] for i in order])


def ingest(run_dir) -> Data:
    """Read the bronze parts of one run in order and join each pacs.008 to its pacs.002."""
    data = Data()
    pending = {}
    pattern = set(g.PATTERN_AMOUNTS)
    index = {p: i for i, p in enumerate(g.PARTICIPANTS)}
    for part in sorted(Path(run_dir).glob("dt=*/part-*.json")):
        with part.open(encoding="utf-8") as fh:
            for line in fh:
                r = json.loads(line)
                p = r["payload"]
                e2e = p["end_to_end_id"]
                ms = fast_ms(r["occurred_at"])
                if r["event_type"] == "pacs.008":
                    acct = int(p["creditor_account"][5:], 16)
                    pending[e2e] = (ms, index[p["debtor_agent"]], p["amount"] in pattern, acct)
                    continue
                ms8, d, is_pattern, acct = pending.pop(e2e)
                minute = ms8 // MINUTE
                data.vol[d][minute] += 1
                data.payments += 1
                status = p["status"]
                if status == "RJCT":
                    data.hits[0][d][minute] += 1
                elif status == "PDNG":
                    data.hits[1][d][minute] += 1
                if ms - ms8 > SLOW_MS:
                    data.hits[2][d][minute] += 1
                if is_pattern:
                    data.hits[3][d][minute] += 1
                data.cred_min[d].append(minute)
                data.cred_acct[d].append(acct)
    data.sort_creditors()
    return data


# --- B0: the shipped detector rule ------------------------------------------
def poisson_upper_tail(count: int, mu: float) -> float:
    """P(X >= count) for X ~ Poisson(mu), by summing the pmf upward."""
    if count <= 0:
        return 1.0
    if mu <= 0:
        return 0.0
    log_mu = math.log(mu)
    k = count
    term = math.exp(-mu + k * log_mu - math.lgamma(k + 1))
    total = 0.0
    while True:
        total += term
        k += 1
        term *= mu / k
        if k > mu and term < total * 1e-14:
            return min(total, 1.0)


def b0_findings(data: Data) -> list:
    """Flag 5-minute buckets with an upper-tail p < 0.001 and a count of at least 3.

    A finding is at least 3 flagged buckets of one (issuer, metric) within 30 minutes;
    overlapping qualifying spans merge. Its start is its first flagged bucket and its
    score is the sum of ln p over its flagged buckets (lower is stronger)."""
    out = []
    n_buckets = N_MIN // BUCKET_MIN
    for m, name in enumerate(METRICS):
        for d, issuer in enumerate(g.PARTICIPANTS):
            total_n = sum(data.vol[d])
            total_c = sum(data.hits[m][d])
            if not total_n or not total_c:
                continue
            rate = total_c / total_n
            flagged = {}
            vol, hits = data.vol[d], data.hits[m][d]
            for b in range(n_buckets):
                lo = b * BUCKET_MIN
                c = sum(hits[lo : lo + BUCKET_MIN])
                if c < B0_MIN_COUNT:
                    continue
                mu = rate * sum(vol[lo : lo + BUCKET_MIN])
                if c <= mu:
                    continue
                p = poisson_upper_tail(c, mu)
                if p < B0_P:
                    flagged[b] = math.log(p) if p > 0 else -745.0
            keys = sorted(flagged)
            spans = []  # (first, last) bucket of each qualifying 30-minute span
            for i, b in enumerate(keys):
                inside = [x for x in keys[i:] if x < b + B0_FINDING_SPAN]
                if len(inside) >= B0_FINDING_BUCKETS:
                    last = b + B0_FINDING_SPAN - 1
                    if spans and b <= spans[-1][1]:
                        spans[-1] = (spans[-1][0], last)
                    else:
                        spans.append((b, last))
            for first, last in spans:
                members = [x for x in keys if first <= x <= last]
                out.append(
                    {
                        "issuer": issuer,
                        "metric": name,
                        "start_min": members[0] * BUCKET_MIN,
                        "score": sum(flagged[x] for x in members),
                    }
                )
    return out


def b0_answer(findings: list, start_min: int, end_min: int):
    """The strongest finding that starts in the padded window: (issuer, start ms) or None."""
    best = None
    for f in findings:
        if start_min - PAD_MIN <= f["start_min"] <= end_min + PAD_MIN:
            if best is None or f["score"] < best["score"]:
                best = f
    return (best["issuer"], best["start_min"] * MINUTE) if best else None


# --- B1: one-minute CUSUM with three decoy exclusions -------------------------
def _anscombe(x: float) -> float:
    return 2.0 * math.sqrt(x + 0.375)


def b1_excursions(data: Data) -> list:
    """CUSUM excursions that reach h = 5 sd, per (issuer, metric).

    z is the Anscombe-transformed minute count against its expected value (the issuer's
    14-day rate times the minute volume). The reference value k is half the shift that
    a doubled rate causes. An excursion runs from the minute the sum leaves zero until
    it returns to zero; its peak is the largest sum. The onset is the Page estimate: the
    minute after the last zero of the sum before the first crossing of h, which is the
    minute the excursion began."""
    out = []
    for m, name in enumerate(METRICS):
        for d, issuer in enumerate(g.PARTICIPANTS):
            total_n = sum(data.vol[d])
            total_c = sum(data.hits[m][d])
            if not total_n or not total_c:
                continue
            rate = total_c / total_n
            vol, hits = data.vol[d], data.hits[m][d]
            s = 0.0
            run = peak = peak_at = None
            for t in range(N_MIN):
                n = vol[t]
                if n:
                    mu = rate * n
                    base = _anscombe(mu)
                    z = _anscombe(hits[t]) - base
                    k = 0.5 * (_anscombe(2 * mu) - base)
                    s = s + z - k
                if s <= 0.0:
                    if run is not None and peak >= B1_H:
                        out.append(_exc(issuer, name, run, peak_at, peak))
                    s, run = 0.0, None
                    continue
                if run is None:
                    run, peak, peak_at = t, s, t
                elif s > peak:
                    peak, peak_at = s, t
            if run is not None and peak >= B1_H:
                out.append(_exc(issuer, name, run, peak_at, peak))
    return out


def _exc(issuer, metric, run, peak_at, peak):
    return {
        "issuer": issuer,
        "metric": metric,
        "run_start": run,
        "onset": run,
        "peak_at": peak_at,
        "peak": peak,
    }


def b1_exclusions(data: Data, excursions: list) -> list:
    """Drop network-wide effects, many-payee batches and blips. Return the survivors."""
    keep = []
    for e in excursions:
        lo, hi = e["run_start"] - B1_NETWORK_SLACK_MIN, e["peak_at"] + B1_NETWORK_SLACK_MIN
        firing = {x["issuer"] for x in excursions if x["run_start"] <= hi and x["peak_at"] >= lo}
        if len(firing) >= B1_NETWORK_ISSUERS:
            continue
        if e["peak_at"] - e["onset"] < B1_BLIP_MIN:
            continue
        if _is_batch(data, e):
            continue
        keep.append(e)
    return keep


def _is_batch(data: Data, e: dict) -> bool:
    """A many-payee batch: at least 300 distinct creditors over the excursion span, and a
    volume of at least 2.5 times the issuer's usual volume over the same hours."""
    d = g.PARTICIPANTS.index(e["issuer"])
    lo, hi = e["onset"], e["peak_at"] + 1
    mins = data.cred_min[d]
    a, b = bisect.bisect_left(mins, lo), bisect.bisect_left(mins, hi)
    if len(set(data.cred_acct[d][a:b])) < B1_BATCH_CREDITORS:
        return False
    span, slot = hi - lo, lo % 1440
    here = sum(data.vol[d][lo:hi])
    same = [
        sum(data.vol[d][day * 1440 + slot : day * 1440 + slot + span])
        for day in range(g.DAYS)
        if day * 1440 + slot + span <= N_MIN
    ]
    usual = sum(same) / len(same)
    return here >= B1_BATCH_VOLUME_X * usual


def b1_answer(survivors: list, start_min: int, end_min: int):
    """The strongest surviving excursion whose onset is in the padded window."""
    best = None
    for e in survivors:
        if start_min - PAD_MIN <= e["onset"] <= end_min + PAD_MIN:
            if best is None or e["peak"] > best["peak"]:
                best = e
    return (best["issuer"], best["onset"] * MINUTE) if best else None


def b1_findings_in(survivors: list, start_min: int, end_min: int) -> int:
    return sum(1 for e in survivors if start_min - PAD_MIN <= e["onset"] <= end_min + PAD_MIN)


def b0_findings_in(findings: list, start_min: int, end_min: int) -> int:
    return sum(1 for f in findings if start_min - PAD_MIN <= f["start_min"] <= end_min + PAD_MIN)
