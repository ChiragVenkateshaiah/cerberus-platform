# ADR status

The running note of ADR status (owner request, 2026-11-25). The full list of
ADRs with dates is generated in [traceability.md](traceability.md); this page
tracks what is open and why each newly Accepted ADR was accepted.

## Current

| ADRs | Status |
|---|---|
| 0001–0030 | Accepted |
| 0031 | Accepted (2026-11-30): the FDE engagement program |

0030 accepted 2026-11-28 after Run A (s1127100843-a) passed, by owner answer
of 2026-11-25.

## Rule from 2026-11-25

- The owner receives status updates. The agents carry the case for acceptance.
- Before an ADR moves to Accepted, its record below states: the design
  decisions, the pros and what was given up, what was tested (with the run,
  test or PR), and what is still unverified. A claim with no evidence is
  marked "not tested".
- The change to Accepted is its own PR with that record in it. The owner's
  "merge #N" is the final gate.
- The 17.10 Well-Architected ADR takes 0033.
- 0001–0029 were accepted before this rule and are not back-filled. Some of
  them (0027, 0028) were accepted as designs before they were built.

## Goals

An ADR's goal is reached when the ADR is Accepted under this rule.

| ADR | Goal name (proposed) | Well-Architected milestone |
|---|---|---|
| 0030 | Cerberus Launch Day | `phase-17-launch-day-complete` |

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
