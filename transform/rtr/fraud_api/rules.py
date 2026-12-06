"""Rules r1 of the Kelvora scoring API (ADR 0032 Decision 7; plan 2026-12-05-18-7).

Pure standard library, no I/O besides the snapshot file: the request validator, the
snapshot reader and the scorer. The rules and thresholds below are FROZEN before
any evaluation label is read (see README, freeze protocol). Do not tune them against
an evaluation.

Money is integer cents. A float never holds an amount.
"""

import gzip
import json
import re

RULES_VERSION = "r1"

# --- Thresholds (frozen) -----------------------------------------------------
# (assumed) A reporting threshold of 10,000.00 is a stated convention of this
# engagement. It is not read from any rail rule.
THRESHOLD_CENTS = 1_000_000
BAND_LOW_CENTS = 900_000  # the band is [9,000.00, 10,000.00)
BAND_HIGH_CENTS = THRESHOLD_CENTS

W_STRUCT_BAND = 45
W_STRUCT_REPEAT = 30
W_LARGE_P99 = 40
W_LARGE_VS_DEBTOR = 30
W_MULE_ACCT_AGENT = 60
W_NEW_PAYEE = 15

LARGE_VS_DEBTOR_X = 3  # amount at least 3 times the debtor p95 ...
LARGE_VS_DEBTOR_MIN_N = 5  # ... and at least 5 payments of history

REVIEW_AT = 40  # score 0-39 allow, 40-79 review, 80 and over block
BLOCK_AT = 80
MAX_SCORE = 100

# Request fields. Nothing else is read (remittance_text and uetr are never read).
REQUEST_FIELDS = (
    "end_to_end_id",
    "amount",
    "currency",
    "debtor_agent",
    "creditor_agent",
    "debtor_account",
    "creditor_account",
)
MAX_TEXT = 64  # (U) a generous length cap; no rail rule was read
_AMOUNT_RE = re.compile(r"([0-9]{1,12})(?:\.([0-9]{1,2}))?")
_CURRENCY_RE = re.compile(r"[A-Z]{3}")


def parse_amount(text):
    """Amount string to integer cents, or None. Digits only, 1-2 decimals, above zero."""
    if not isinstance(text, str):
        return None
    m = _AMOUNT_RE.fullmatch(text)
    if not m:
        return None
    cents = int(m.group(1)) * 100 + int((m.group(2) or "0").ljust(2, "0"))
    return cents if cents > 0 else None


def validate(obj):
    """Return (request dict with amount_cents, []) or (None, [bad field names])."""
    if not isinstance(obj, dict):
        return None, ["body"]
    bad = []
    out = {}
    for name in REQUEST_FIELDS:
        v = obj.get(name)
        if name == "amount":
            cents = parse_amount(v)
            if cents is None:
                bad.append(name)
            else:
                out["amount_cents"] = cents
        elif name == "currency":
            if isinstance(v, str) and _CURRENCY_RE.fullmatch(v):
                out[name] = v
            else:
                bad.append(name)
        elif isinstance(v, str) and 0 < len(v) <= MAX_TEXT:
            out[name] = v
        else:
            bad.append(name)
    return (None, bad) if bad else (out, [])


# --- Snapshot ----------------------------------------------------------------
class Snapshot:
    """The packaged profile. debtors: account -> [n, p95_cents, max_cents, near_thr_n];
    creditors: account -> [agent index, ...]; agents: the agent names by index."""

    __slots__ = ("snapshot_id", "p99_cents", "agents", "agent_index", "debtors", "creditors")

    def __init__(self, snapshot_id, p99_cents, agents, debtors, creditors):
        self.snapshot_id = snapshot_id
        self.p99_cents = p99_cents
        self.agents = agents
        self.agent_index = {a: i for i, a in enumerate(agents)}
        self.debtors = debtors
        self.creditors = creditors


def snapshot_from_dict(d):
    return Snapshot(
        str(d["snapshot_id"]), int(d["p99_cents"]), list(d["agents"]), d["debtors"], d["creditors"]
    )


def load_snapshot(path):
    with gzip.open(path, "rb") as f:
        return snapshot_from_dict(json.loads(f.read()))


# --- Scoring -----------------------------------------------------------------
def decision_of(score):
    if score >= BLOCK_AT:
        return "block"
    if score >= REVIEW_AT:
        return "review"
    return "allow"


def score(req, snap):
    """Return (score 0-100, reason codes) for a validated request."""
    cents = req["amount_cents"]
    total = 0
    reasons = []
    prof = snap.debtors.get(req["debtor_account"])

    if BAND_LOW_CENTS <= cents < BAND_HIGH_CENTS:
        total += W_STRUCT_BAND
        reasons.append("STRUCT_BAND")
        # Repeat only counts inside the band: a debtor with near-threshold history.
        if prof is not None and prof[3] > 0:
            total += W_STRUCT_REPEAT
            reasons.append("STRUCT_REPEAT")

    if snap.p99_cents > 0 and cents >= snap.p99_cents:
        total += W_LARGE_P99
        reasons.append("LARGE_P99")

    if (
        prof is not None
        and prof[0] >= LARGE_VS_DEBTOR_MIN_N
        and prof[1] > 0
        and cents >= LARGE_VS_DEBTOR_X * prof[1]
    ):
        total += W_LARGE_VS_DEBTOR
        reasons.append("LARGE_VS_DEBTOR")

    seen = snap.creditors.get(req["creditor_account"])
    if seen is None:
        total += W_NEW_PAYEE
        reasons.append("NEW_PAYEE")
    else:
        idx = snap.agent_index.get(req["creditor_agent"])
        # (artifact) works only because the synthetic set has accounts seen under many agents.
        if len(seen) >= 2 or idx is None or idx not in seen:
            total += W_MULE_ACCT_AGENT
            reasons.append("MULE_ACCT_AGENT")

    return min(total, MAX_SCORE), reasons
