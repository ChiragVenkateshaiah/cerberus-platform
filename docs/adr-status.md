# ADR status

The running note of ADR status (owner request, 2026-11-25). The full list of
ADRs with dates is generated in [traceability.md](traceability.md); this page
tracks what is open and why each newly Accepted ADR was accepted.

## Current

| ADRs | Status |
|---|---|
| 0001–0030 | Accepted |
| 0031 | Accepted (2026-11-30): the FDE engagement program |
| 0033 | Accepted (2026-12-02): the Phase 17 Well-Architected review |

0030 accepted 2026-11-28 after Run A (s1127100843-a) passed, by owner answer
of 2026-11-25. 0033 accepted 2026-12-02 in the Phase 17 close-out PR, after the
Tool answers, the read-back and milestone 9 (owner's chosen order).

## Rule from 2026-11-25

- The owner receives status updates. The agents carry the case for acceptance.
- Before an ADR moves to Accepted, its record below states: the design
  decisions, the pros and what was given up, what was tested (with the run,
  test or PR), and what is still unverified. A claim with no evidence is
  marked "not tested".
- The change to Accepted is its own PR with that record in it. The owner's
  "merge #N" is the final gate.
- The 17.10 Well-Architected ADR took 0033 (Accepted 2026-12-02).
- 0001–0029 were accepted before this rule and are not back-filled. Some of
  them (0027, 0028) were accepted as designs before they were built.

## Goals

An ADR's goal is reached when the ADR is Accepted under this rule.

| ADR | Goal name (proposed) | Well-Architected milestone |
|---|---|---|
| 0030 | Cerberus Launch Day | `phase-17-launch-day-complete` (saved 2026-12-02, milestone 9) |
| 0033 | Phase 17 Well-Architected review | `phase-17-launch-day-complete` (the same milestone) |

## Acceptance record: 0030 (Accepted 2026-11-28)

### Design decisions

Each line says what the decision gave up.

- CloudFront edge with signed cookies and no WAF. Gave up: WAF protection.
- One-time Spot k6 viewers. Gave up: one region and one source of load.
- Byte guard plus nftables quota. Gave up: CloudWatch metrics only notify;
  they do not control spend or traffic.
- `dev-launch` root, where the destroy leaves nothing (bronze, silver and gold
  excepted). Gave up: that data persists until 17.10.
- Two-meter Run D (edge Misses against S3 GETs). Gave up: one POP only.

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Admin permissions are sufficient | policy pasted and attached 2026-11-26; all launch applies and destroys succeeded under it | tested |
| Generator deterministic; IDs unique | unit tests #194; EKS/Glue runs `runs/dl-1000000-…` (990,776 events) and `runs/dl-100000000-…` (99,075,017) | tested offline; ran on EKS (cross-run determinism not re-checked) |
| Byte guard refuses over budget | #199 boundary tests; never fired live (357.5 of 390.4 GB used) | tested offline |
| nftables quota stops traffic | quota never reached in bcd | not tested |
| No cookie 403; signed cookie 200 | Run A, `runs/s1127100843-a/curl.txt` | tested |
| Licence 403 before T0, then 200 | Run A k6 step `licence:403`, 144/0 checks, `licence_unexpected` = 0 | tested |
| Signature checks run before the licence Function | — | not tested |
| Destroy leaves nothing; stage 2 time | `runs/s1128094243-bcd/destroy-2026-11-28.txt`: stage 2 11:37:18–11:41:09Z, 22 destroyed, `launch_check` 0 for 21 types; Run A destroy ok (operator log, not in repo) | tested |
| Spot instance terminates itself | Run A rerun, `Client.InstanceInitiatedShutdown` (read-only describe, not in repo); fix #210 | tested |
| Edge collapses a launch-day surge | `run-d-verdict.md`: 8 Miss = 8 S3 GETs, P=1, PASS, collapse 50; Run C the same | tested (one POP) |
| 1M-request load | bcd: 1,005,321 k6 requests (1,000,002 licence), 0 failed checks; 1,005,325 log lines = k6 + 4 curl | tested |
| No client IP or account ID in bronze | collect allowlist; DQ check 10 passes in `dq-rerun.json` (#212, #220) | tested |
| Silver load correct | silver 100,065,793 = the sum of both exercises; dbt PASS=35; DQ 10/10 (`run.json` stage "failed" was false positives; see `dq-rerun.json`) | tested |
| Silver rerun adds nothing | local Spark only (#198) | not tested on EKS/Glue |
| Spend under $25 attributable | `observability/launch/ledger.jsonl` $6.63 (estimates); Cost Explorer read in 17.9, 2026-12-01; $40/$25 reading confirmed by the owner 2026-11-28 | partly tested. The alert is at $40; return it to $20 after the 2026-12-01 read |

## Acceptance record: 0033 (Accepted 2026-12-02)

### Design decisions

Each line says what the decision gave up.

- Answer rule: a Tool answer changes only with merged code and a live record.
  Gave up: answers that are true but have no measured claim stay unwritten.
- Retention B2: delete the re-makeable `downloads_bulk/` prefix; keep
  `downloads_cdn/`, silver, gold and the run records. Gave up: a rebuild needs
  one 100M exercise, and cross-run determinism on EKS is not proven.
- Two untested claims accepted as gaps with a test-first trigger. Gave up: they
  stay unproven until the next `launch_edge` apply.
- Milestone `phase-17-launch-day-complete` saved after 17.7 merged. Gave up:
  nothing moved a bucket, so the milestone repeats milestone 8's counts.
- Order corrected while Proposed: answers (notes only), read-back, milestone,
  then acceptance in this PR (the ADR 0030 pattern).

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Phase 17 under budget | `observability/launch/extracts/cost.json`: $4.17 above the $11.21 baseline (#240) | tested |
| Budget back at $20 | `describe-budgets` 2026-12-02: limit 20.0, 3 notifications | tested |
| Destroy leaves nothing | `runs/s1128094243-bcd/destroy-2026-11-28.txt` | tested |
| Retention delete | `list-object-versions` on `downloads_bulk/`: 2,175 versions (145.28 GiB) and 9,841 delete markers before; 0 and 0 after; 12,016 deletions; owner-approved, permanent; script dry-run by default, one-off, not committed | tested |
| Nothing else lost | `downloads_cdn/` 40, `payments_bulk/` 1,299, `payments/` 287 current objects unchanged; silver `download_events` 100,065,793 rows (Athena count) | tested |
| Size correction | 36.3 GiB (458 objects) was current objects only; all versions were 145.28 GiB; about $3.3 a month at the list price | list price unverified |
| Tool answers written | five answers got an appended note (tracking-change-management, adapt-to-changes, monitor-usage, govern-usage, sus_data); read back: choices and risk unchanged | tested |
| Milestone saved | milestone 9 `phase-17-launch-day-complete`, 2026-12-02 19:06 IST: 18 / 18 / 16 / 5, same as milestone 8 | tested |
| Phase 9 answers never written | before the writes the workload read 18 / 18 / 16 / 5, last update 2026-11-12 | tested |
| 1M-request load test | `runs/s1128094243-bcd/results/c-0.json`: 1,001,681 k6 requests, 0 failed requests, 0 failed checks (3,360 passes) | tested |
| Signature checks run before the licence Function | — | not tested (trigger: the next `launch_edge` apply) |
| nftables quota stops traffic | — | not tested (same trigger) |
| Silver rerun adds nothing on EKS | — | not tested (trigger: the silver job next runs on EKS) |
| Rebuild determinism on EKS | — | not tested |
| Edge collapse beyond one POP | — | not tested |
