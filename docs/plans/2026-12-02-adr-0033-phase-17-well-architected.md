# Plan: ADR 0033, the Phase 17 Well-Architected review

Date: 2026-12-02. Source: the `decision` agent plan, tidied. The ADR is
[ADR 0033](../adr/0033-phase-17-well-architected-review.md), Proposed.

## Owner answers 2026-12-02

1. Retention: delete `s3://<bronze bucket>/downloads_bulk/` (that prefix
   only) after the 17.7 pulls (option B2).
2. Hand-offs: ADR 0032 first, then 13.1 (option D1).
3. Milestone `phase-17-launch-day-complete` is saved after 17.7 merges (option
   A2).

## Question

What does the Phase 17 pass record per pillar? Which Tool answers change? When
is milestone `phase-17-launch-day-complete` saved? Also: which launch data
persists (ADR 0030 gave this question to 17.10), and what is handed to Phases
13 and 15 (parked, ADR 0031 Decision 4)?

It is needed now because 17.10 is the last open subtask besides 17.7, and Gate
0 of Phase 18 needs Phase 17 closed.

## Facts

- Cost (`cost.json`, Cost Explorer Usage, credits excluded): November usage
  total $15.38. Baseline $11.21 through 2026-11-24
  (`launch/cost_baseline.json`). November usage cost after 2026-11-24 (standing
  days included, credits excluded) is $4.17 above the baseline, against the $25
  stop rule and the $40 ceiling. Run days: 11-27 $0.74 and 11-28 $1.86. Standing days
  $0.33 to $0.44. The ledger estimate was $6.63, higher than the $4.17
  measured, so the ledger over-estimated,
  which is the safe direction for a stop rule.
- The Budget limit was set back from $40 to $20 on 2026-12-02. The 3 alerts are
  unchanged.
- Teardown: `observability/launch/runs/s1128094243-bcd/destroy-2026-11-28.txt`
  shows `launch_check` 0 for 21 types and 22 resources destroyed.
- ADR 0030 evidence (`docs/adr-status.md`, acceptance record).
  Tested: edge collapse (8 Miss = 8 S3 GETs, one POP), 1M requests with 0
  failed checks, no client IP or account ID in bronze, silver 100,065,793 rows.
  Not tested: signature checks before the `/license*` Function; the nftables
  quota stopping traffic (357.5 of 390.4 GB used); a silver rerun adding
  nothing on EKS (local Spark only, #198).
- ADR 0030 "Still unverified" gives 17.10 the silver storage size. Its
  Consequences give 17.10 the bronze retention decision and the 13.5 rewording.
- Measured read-only on 2026-12-02: `downloads_bulk/` is 458 objects, 36.3 GiB;
  `downloads_cdn/` is 40 objects, 383.7 MiB (real edge logs). At the S3
  Standard list price (about $0.023 per GB-month, from memory, unverified)
  36.3 GiB is about $0.80 a month. Bronze has a default 30-day transition to
  Standard-IA (`terraform/modules/s3_medallion/main.tf` lines 81-97), so the
  real figure may be lower: about $0.4 to $0.8, unverified. The 2026-11-27 and
  2026-11-28 objects are under 30 days old, so they are still Standard today.
  The standing forecast is about $17 a month (a stated forecast, ADR 0031 and
  the E1 plan; not measured), so about $3 of headroom (derived from that
  forecast) under the $20 budget.
- Tool baseline: the last saved milestone is 8 (`phase-8-scale-validation-
  complete`, 2026-11-12), at 18 HIGH, 18 MEDIUM, 16 NONE, 5 N/A. Per-pillar
  HIGH (ADR 0026 "Overall"): OE 6, Sec 5, Rel 5, Perf 0, Cost 2, Sus 0. No
  milestone 9 exists (`list-milestones` shows 8, 7, 6, 5, 4 ...). Whether the
  ADR 0026 "now" answers were written is unknown; the owner reads
  `get-lens-review`.
- ADR 0031 Decision 4: Phases 13 and 15 are parked (with 9.6, 9.7, 11.2b+, 12,
  16.3 and 16.4). Each engagement's pass lists the parked items and returns any
  that pass Decision 2. Decision 7 adds an eval line.
- ADR 0032 (18.2, E1 design) is reserved and adds a third event family `rtr`.
- Other debts: the `isp_minute` pull returned 636,982 rows against a 20,000 cap
  (a fix is planned in 17.7); `console-edge` is not root-pasted (#236 open);
  the standing edge still accepts TLS 1.0 and 1.1 (default `*.cloudfront.net`
  certificate; trigger: a custom domain, ADR 0026 Consequence 5).
- No number from the 17.7 results document is cited (it is not written).

## Constraints

$20 a month and $0 idle. Retention must not add standing spend beyond the
headroom. Every Tool write is owner-run. Milestones cannot be edited (ADR 0023
Decision 2). The ADR must not contradict ADR 0030, 0031, 0018 (amended by 0030
Decision 10) or 0026. It amends none; the 13.5 rewording is a `Phases.md` edit,
which ADR 0030 asked for.

## Options

- A, milestone timing. A1 save now: rejected (the name says complete while 17.7
  is open; ADR 0026 owner answer 1 puts the milestone in the close-out PR
  only). A2 write answers after acceptance and save the milestone after 17.7
  merges: **chosen**. A3 wait for 9.7: rejected (parked, no per-phase scoping).
- B, retention. B1 keep all: about 5% of the budget, unmeasured at the time.
  B2 delete `downloads_bulk/` after the 17.7 pulls, keep `downloads_cdn/` (real
  edge logs cannot be re-made), silver `download_events` and the gold marts
  (evidence for 17.7 and Phase 15): **chosen**. The generator is deterministic
  (#194, ADR 0030 Decision 7) and a rebuild is one 100M exercise. Cross-run
  determinism on EKS was not re-checked, so "probably identical, not proven".
  B3 delete all but run records: rejected (Phase 15 could not query). B4
  Glacier IR: not recommended (more Terraform for cents).
- C, the two "not tested" claims. C1 accept them as gaps with a test-first
  trigger: the next apply of `modules/launch_edge` runs a bad-cookie `/license*`
  probe (Function invocations stay 0) and a low-quota nftables smoke before any
  load; cost now $0: **chosen**. C2 run a session now: rejected.
- D, hand-offs. D1 the envelope goes to ADR 0032 first, then 13.1; for the
  silver debt, ADR 0032 decides a third separate job or one shared job and 13.5
  is reworded; results go to 17.7 and the README now and to Phase 15 when it
  returns: **chosen**. D2 only 13.1 and 13.5: rejected.

## Recommendation

A2 + B2 + C1 + D1. Driving pillars: Cost and Reliability. No new standing
resource. No answer is written on an unmeasured claim (ADR 0026 Decision 1
rule).

Parked-item check (ADR 0031 Decision 4): 13 stays parked (it returns if ADR
0032 picks streaming ingest for `rtr`, or a later engagement needs one). 15
stays parked (it returns when an engagement needs a public showcase, or when
11.2a-b closes). The rest are unchanged.

Eval line (Decision 7): "No AI eval in Phase 17. The measured claim is edge
collapse, bar Miss = S3 GET, PASS (one POP)."

## ADR outline

0033 Phase 17 Well-Architected review, Proposed, pattern ADR 0026.

- Context: what Phase 17 built (17.1 to 17.9, one line each with PRs); the
  baseline (milestone 8) and the Tool counts read on the day; the facts; what
  waits for 17.7; the drivers (Cost headroom about $3, derived from a stated forecast; Reliability
  teardown and rebuild).
- Decision: D1 answer rule (merged code plus a live record changes an answer; a
  per-session edge proven once counts, noted "per-session, $0 idle"); D2
  retention (B2) with the measured size; D3 gaps (C1); D4 hand-offs and the
  parked-item check; D5 milestone after 17.7. Then pillar by pillar (good, gaps,
  a decision per gap): Security (no WAF accepted, per-session; TLS 1.0/1.1
  carried, trigger a domain; `console-edge` paste, Phase 9, #236; the two
  untested claims); Reliability (teardown proven; rerun idempotence not tested
  on EKS); Performance (collapse measured at one POP; the `isp_minute` grain
  against the cap); Cost (ledger against the bill; Budget at $20);
  Operational Excellence (run records, verdict files; the 17.7 pull fix);
  Sustainability (retention).
- Overall table: the milestone 8 column is filled; the rest after the read-back.
- Consequences, numbered, each with an owner phase and a trigger.

## Tool answers (candidates)

Question IDs come from `list-answers`; none are invented here. No HIGH or
MEDIUM prediction.

- Cost monitoring and governance: ledger, stop rule and Cost Explorer read
  proven ($6.63 estimate against $4.17 measured, Cost Explorer Usage).
- Reliability testing and recovery: teardown proof and a 1M-request load test.
- Performance caching and networking: edge collapse PASS, one POP.
- Sustainability data lifecycle: only after the B2 delete is done.
- Security transit and edge: no change.

## Build steps

1. Owner, read-only: `get-lens-review`, S3 sizes, `describe-budgets`.
2. Executor: ADR 0033 (Proposed) and the `Phases.md` edits. Opus review.
3. Owner: the 17.7 pulls, then the B2 delete of `downloads_bulk/` (verify
   `s3 ls` shows 0 objects and the silver row count is unchanged).
4. Owner: the Tool writes, then read back `get-lens-review` and fill the
   Overall table.
5. After 17.7 merges: save the milestone, then the acceptance PR (record in
   `docs/adr-status.md`) with "merge #N" as the gate; then check 17.10.

## Acceptance evidence

| Claim | Evidence | Today |
|---|---|---|
| Phase 17 under budget | `cost.json`, $4.17 over baseline | tested |
| Budget back at $20 | `describe-budgets` (read 2026-12-02: limit 20.0, 3 notifications) | tested |
| Destroy leaves nothing | `destroy-2026-11-28.txt` | tested |
| Retention done, size known | `s3 ls` before and after | size measured (36.3 GiB); delete not done |
| Tool answers written | `get-lens-review` before and after | not tested |
| Milestone saved | `list-milestones` | waits for 17.7 |
| Signature before Function; nftables quota | none | not tested (C1 trigger) |
| Silver rerun idempotent on EKS | none | not tested (carried) |

## Not verified by the planner

The Tool answers (no credentials then), whether the 9.7 "now" answers were
written, the TLS cause, the S3 list price, and the question IDs.
