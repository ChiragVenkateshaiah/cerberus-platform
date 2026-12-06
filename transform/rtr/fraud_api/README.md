# Rules fraud API (E1, task 18.7, PR1)

A stateless rules scorer for the fictional Kelvora bank (ADR 0032 Decision 7).
It runs as one Lambda behind an HTTP API in `terraform/envs/customer-kelvora`.
PR1 holds the code and offline tests. The k6 test, the SigV4 helper and the
Terraform `source_dir` change come in PR2. Plan:
[2026-12-05-18-7-fraud-api-k6.md](../../../docs/plans/2026-12-05-18-7-fraud-api-k6.md).

These API rules are not the Decision 8 baseline. B0 is the SQL incident detector.
This API scores one payment before it settles.

## Files

| File | Role | Packaged |
|---|---|---|
| `rules.py` | validator, snapshot reader, rules r1 | yes |
| `handler.py` | Lambda entry, log line, response | yes |
| `build_snapshot.py` | laptop: bronze days 1-7 to `snapshot.json.gz` | no |
| `fraud_eval.py` | laptop: counts against a local dev truth | no |

`make fraud-package SNAPSHOT=<path>` copies `handler.py`, `rules.py` and the snapshot into
`terraform/envs/customer-kelvora/.build/package/` (git-ignored). The sealed snapshot is
never committed.

## Request and response

Request: 7 fields, all strings: `end_to_end_id`, `amount`, `currency`, `debtor_agent`,
`creditor_agent`, `debtor_account`, `creditor_account`. `amount` is parsed to integer
cents: digits, an optional dot and 1-2 decimals, above zero. A float never holds an
amount. Other fields (`uetr`, `remittance_text`) are never read.

Response (200): `end_to_end_id`, `score` (0-100), `decision`, `reasons` (codes only),
`rules_version` (`r1`), `snapshot_id`. Decision: allow below 40, review 40-79, block 80 and
over. A bad request gets 400 with `{"error":"invalid_request","fields":[names]}`: field
names only, never a value. The log line holds the score, decision, reason codes,
snapshot id and handler time. It holds no account or id value.

## What the rules know

The rules see the 7 request fields and the snapshot. Nothing else.

| Input | Source |
|---|---|
| `amount` (cents) | request |
| `debtor_account` | request, and the snapshot row `[n, p95, max, near_threshold_n]` |
| `creditor_account` | request, and the snapshot row `[agent index, ...]` |
| `creditor_agent` | request, compared with the agents the snapshot saw for that account |
| `end_to_end_id` | request, echoed in the response, not scored |
| `currency`, `debtor_agent` | request, validated, not scored |
| `p99_cents` | snapshot: p99 of all history amounts |

The snapshot comes from the first 7 of the 14 window days (bronze `pacs.008` only). The
scored days are 8-14. The rules never see a label, a fault window, a decoy or a seed.

## Fail closed

The handler loads the snapshot at Init. A missing or corrupt snapshot raises, so a
deployment without a snapshot fails visibly. A scoring API that silently allows every
payment would be wrong. Only the unit tests skip the load (`SCORING_API_TEST_NO_LOAD=1`,
set in `tests/conftest.py`) and inject a snapshot.

## Rules r1 (frozen)

| Code | Fires when | Points |
|---|---|---|
| `STRUCT_BAND` | amount in [9,000.00, 10,000.00) | 45 |
| `STRUCT_REPEAT` | band amount and the debtor has history in the band | +30 |
| `LARGE_P99` | amount at least the snapshot p99 | 40 |
| `LARGE_VS_DEBTOR` | amount at least 3 x debtor p95, and 5 or more payments | +30 |
| `MULE_ACCT_AGENT` | creditor seen under 2 or more agents, or not under this `creditor_agent` | 60 |
| `NEW_PAYEE` | creditor account not in the snapshot | 15 |

The score is the sum, capped at 100.

- (assumed) The 10,000.00 reporting threshold is a stated convention of this engagement.
  No rail rule was read for it.
- (artifact) `MULE_ACCT_AGENT` works only because the synthetic set holds accounts that
  appear under many agents. Real data may not.
- (U) `STRUCT_REPEAT` only counts inside the band. The plan wording was open on this.
- (U) The 64-character cap on text fields is a generous guess.

## Freeze protocol

The rules, weights and thresholds above are committed BEFORE dev truth is read, and
BEFORE the sealed salt is chosen. After the freeze commit:

1. No change to `rules.py` thresholds or weights for any evaluation result. A change
   needs a new `rules_version` and a new pre-registration, and the old result stays.
2. `fraud_eval.py` runs on dev truth only after the freeze commit. Report precision and
   recall per fraud type with the circularity note below.
3. The sealed salt is chosen after that. The sealed result is reported as it is.

Circularity note: the rules and the generator come from the same author and the same
set of ideas. A good score shows the rules find what the generator plants. It does not
show that they find real fraud.

`fraud_eval.py` prints the base rate, flag rate, precision, recall and lift, and
`skipped_invalid` (rows the validator refused). Also report two trivial
comparators (flag all; amount at or above p99 only).

## Run

```
python3 transform/rtr/fraud_api/build_snapshot.py \
  --run-dir <out>/rtr_bulk/run_id=e1-dev-001 --out ~/.cerberus/e1-snapshot/snapshot.json.gz
python3 transform/rtr/fraud_api/fraud_eval.py --truth-dir <dev truth dir> \
  --run-dir <out>/rtr_bulk/run_id=e1-dev-001 --snapshot ~/.cerberus/e1-snapshot/snapshot.json.gz
make fraud-package
```

`fraud_eval.py` prints counts only (positives, TP and FN per type, FP in total and by
reason code). It refuses a truth dir inside a git checkout. Its pytest is skipped when
the truth or `CERBERUS_DEV_BRONZE` is absent.

## Tests

`transform/rtr/tests/test_fraud_api.py` (run by `make verify`, in the rtr generator
step). It covers each rule at the 8,999.99 / 9,000.00 / 9,999.99 / 10,000.00 boundaries,
bad input, the 39/40/79/80 thresholds, no echo, a scan of the API and builder sources for
truth reads, the snapshot (size cap, key set, determinism), and a microbenchmark of 10,000
in-process calls with a synthetic 32,000-key snapshot (p99 under 5 ms, load under 500 ms).
The microbenchmark proves the code is fast in process. It says nothing about the warm
server p99 target of 50 ms: PR2 measures that.
