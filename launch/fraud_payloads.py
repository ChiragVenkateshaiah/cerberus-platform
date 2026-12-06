"""Synthetic request bodies for the k6 test of the fraud API (18.7). Standard library only.

    python3 launch/fraud_payloads.py --count 5000 --seed 1 --out /tmp/payloads.json

Writes a JSON list of bodies with the 7 request fields (all strings, the amount as a
string such as "9500.00"). The same seed gives the same file. About 30 percent of the
amounts are in the band 9,000.00 to 9,999.99; the rest are ordinary. Accounts and agents
come from a small made-up pool. No `uetr` and no `remittance_text`. These bodies hold no
real data and no truth label.
"""

import argparse
import json
import random
import sys
from pathlib import Path

AGENTS = [f"AGT{i:03d}" for i in range(1, 9)]
ACCOUNTS = [f"ACCT{i:04d}" for i in range(1, 41)]
BAND_SHARE = 0.30


def amount(rng: random.Random, in_band: bool) -> str:
    cents = rng.randint(900_000, 999_999) if in_band else rng.randint(500, 899_999)
    return f"{cents // 100}.{cents % 100:02d}"


def make(count: int, seed: int) -> list[dict]:
    rng = random.Random(seed)
    out = []
    for i in range(count):
        debtor = rng.choice(ACCOUNTS)
        creditor = rng.choice([a for a in ACCOUNTS if a != debtor])
        out.append(
            {
                "end_to_end_id": f"E2E-{seed}-{i:06d}",
                "amount": amount(rng, rng.random() < BAND_SHARE),
                "currency": "CAD",
                "debtor_agent": rng.choice(AGENTS),
                "creditor_agent": rng.choice(AGENTS),
                "debtor_account": debtor,
                "creditor_account": creditor,
            }
        )
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--count", type=int, default=5000)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--out", required=True)
    args = ap.parse_args(argv)
    if not 1 <= args.count <= 1_000_000:
        print("fraud_payloads: --count must be 1 to 1000000", file=sys.stderr)
        return 2
    Path(args.out).write_text(json.dumps(make(args.count, args.seed)), encoding="utf-8")
    print(f"fraud_payloads: wrote {args.count} bodies")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
