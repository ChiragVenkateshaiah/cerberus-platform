"""Local-only evaluation of the rules r1 against a dev truth (laptop only).

    python fraud_eval.py --truth-dir <dev truth dir> \\
        --run-dir <out>/rtr_bulk/run_id=e1-dev-001 --snapshot snapshot.json.gz

Scores the pacs.008 events of days 8-14 and prints COUNTS only: no id, no account.
Per fraud type: positives in the scored days, TP and FN (flag = review or block).
False positives are counted once (a non-fraud payment has no type) and by reason
code. Also the base rate, the flag rate and two trivial comparators. The rules are
frozen BEFORE this runs (README, freeze protocol): never tune them on this output.

It reads the truth, so it is NOT part of the package and the API sources never
import it. It refuses a truth dir inside a git checkout.
"""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import build_snapshot as bs  # noqa: E402
import generate_rtr as g  # noqa: E402
import rules  # noqa: E402


def load_truth(truth_dir):
    _, ok = g.read_truth_pair(truth_dir)
    if not ok:
        sys.exit("error: truth.json and truth.sha256 do not match or are missing")
    with open(Path(truth_dir) / "truth.json", encoding="utf-8") as f:
        return json.load(f)


def evaluate(payloads, labels, snap):
    """payloads: iterable of pacs.008 payloads; labels: {end_to_end_id: type}.
    Return a dict of counts only."""
    types = sorted(set(labels.values()))
    res = {
        "scored": 0,
        "skipped_invalid": 0,
        "positives": {t: 0 for t in types},
        "tp": {t: 0 for t in types},
        "fn": {t: 0 for t in types},
        "fp": 0,
        "fp_by_reason": {},
        "flagged": 0,
        "blocked": 0,
        "cmp_p99_flagged": 0,
        "cmp_p99_tp": 0,
    }
    for p in payloads:
        req, bad = rules.validate(
            {
                "end_to_end_id": p["end_to_end_id"],
                "amount": p["amount"],
                "currency": p["currency"],
                "debtor_agent": p["debtor_agent"],
                "creditor_agent": p["creditor_agent"],
                "debtor_account": p["debtor_account"],
                "creditor_account": p["creditor_account"],
            }
        )
        if req is None:
            res["skipped_invalid"] += 1
            continue
        res["scored"] += 1
        total, reasons = rules.score(req, snap)
        decision = rules.decision_of(total)
        flagged = decision != "allow"
        label = labels.get(p["end_to_end_id"])
        big = snap.p99_cents > 0 and req["amount_cents"] >= snap.p99_cents
        res["flagged"] += flagged
        res["blocked"] += decision == "block"
        res["cmp_p99_flagged"] += big
        if label is not None:
            res["positives"][label] += 1
            res["cmp_p99_tp"] += big
            res["tp" if flagged else "fn"][label] += 1
        elif flagged:
            res["fp"] += 1
            for r in reasons:
                res["fp_by_reason"][r] = res["fp_by_reason"].get(r, 0) + 1
    return res


def report(res):
    pos = sum(res["positives"].values())
    n = res["scored"]
    lines = [f"scored={n} positives={pos} flagged={res['flagged']} blocked={res['blocked']}"]
    lines.append(f"skipped_invalid={res['skipped_invalid']}")
    tp = sum(res["tp"].values())
    if n and pos and res["flagged"]:
        base, flag = pos / n, res["flagged"] / n
        lines.append(
            f"base_rate={base:.6f} flag_rate={flag:.6f} precision={tp / res['flagged']:.4f} "
            f"recall={tp / pos:.4f} lift={(tp / res['flagged']) / base:.2f}"
        )
    for t in sorted(res["positives"]):
        lines.append(
            f"type={t} positives={res['positives'][t]} tp={res['tp'][t]} fn={res['fn'][t]}"
        )
    lines.append(f"fp_total={res['fp']}")
    for r in sorted(res["fp_by_reason"]):
        lines.append(f"fp_reason={r} count={res['fp_by_reason'][r]}")
    lines.append(
        f"comparator_flag_all flagged={n} tp={pos} fp={n - pos}; "
        f"comparator_amount_ge_p99 flagged={res['cmp_p99_flagged']} tp={res['cmp_p99_tp']} "
        f"fp={res['cmp_p99_flagged'] - res['cmp_p99_tp']}"
    )
    lines.append("note: circular check, same generator family as the rules; counts only")
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--truth-dir", required=True)
    ap.add_argument("--run-dir", required=True, help="rtr_bulk/run_id=<id> folder of bronze parts")
    ap.add_argument("--snapshot", required=True, help="snapshot.json.gz built from days 1-7")
    args = ap.parse_args(argv)
    truth_dir = Path(args.truth_dir).expanduser()
    g.check_paths(Path(args.run_dir), truth_dir, "dev")
    truth = load_truth(truth_dir)
    labels = {f["end_to_end_id"]: f["type"] for f in truth["fraud"]}
    snap = rules.load_snapshot(args.snapshot)
    files = bs.part_files(args.run_dir, first=bs.HISTORY_DAYS, count=10_000)
    print(report(evaluate(bs.read_payloads(files), labels, snap)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
