# 33. Phase 17 Well-Architected review

Date: 2026-12-02

## Status

Proposed. This is the 17.10 ADR. The owner decides acceptance. The facts, the
options and the build steps are in
[the plan](../plans/2026-12-02-adr-0033-phase-17-well-architected.md). The owner
answered the three open questions on 2026-12-02; they are in the Decision.
Milestone `phase-17-launch-day-complete`: see the last section (added at
close-out). This ADR amends no earlier ADR.

## Context

Phase 17 (Launch Day, [ADR 0030](0030-launch-day.md)) is done except for 17.7
(the results document) and this subtask, 17.10. This review records Phase 17
against the Well-Architected Framework. It also settles three things that ADR
0030 left to 17.10: the retention of the launch data, the 13.5 rewording, and
the hand-offs to the parked Phases 13 and 15 ([ADR
0031](0031-fde-engagement-program.md), Decision 4). Gate 0 of Phase 18 needs
Phase 17 closed.

**What Phase 17 built.** One line each:

- 17.1: ADR 0030, the launch day, a second event family and a per-session
  delivery edge (Accepted 2026-11-28, #222).
- 17.2: the deterministic generator `generate_bulk_downloads.py` (#194).
- 17.3: `modules/launch_edge` and `envs/dev-launch` (#192, #195, #196).
- 17.4: session tooling: scenarios, k6 scripts, the byte guard and the
  `launch-*` Make targets (#199).
- 17.5: the silver job `promote_downloads_spark.py`, `launch-exercise`, the dbt
  marts and the data-quality suite (#197, #198).
- 17.6: the live runs. Run A on 2026-11-27, Runs B, C, D and P on 2026-11-28,
  the 1M and 100M exercises, and `launch_check ok` (#221).
- 17.8: the LinkedIn article (draft #205).
- 17.9: the teardown proof and the Cost Explorer read (2026-12-02).

**Baseline.** The baseline is milestone 8 (`phase-8-scale-validation-complete`,
2026-11-12), at 18 HIGH, 18 MEDIUM, 16 NONE, 5 N/A. It is the last saved
milestone: `list-milestones` (read 2026-12-02) shows 8, 7, 6, 5, 4 and so on.
Milestone 9 was never saved. Whether the "now" answers of [ADR
0026](0026-phase-9-well-architected-review.md) were written is not known; the
owner reads `get-lens-review` before any write (build step 1 in the plan).

**Facts, read on 2026-12-02.**

- Cost (`observability/launch/extracts/cost.json`, Cost Explorer Usage,
  credits excluded): the November usage total is $15.38. The pre-launch baseline
  is $11.21 through 2026-11-24 (`launch/cost_baseline.json`). November usage
  cost after 2026-11-24 (standing days included, credits excluded) is $4.17
  above the baseline, against the $25 stop rule and the $40 ceiling. Run days
  were $0.74 (11-27) and $1.86 (11-28); the standing days were $0.33 to $0.44.
  The ledger estimate was $6.63, higher than the $4.17 measured, so the ledger
  over-estimated. That is the safe direction for a stop rule.
- The Budget limit was set back from $40 to $20 on 2026-12-02. The three alerts
  are unchanged (`describe-budgets`: limit 20.0, 3 notifications).
- Teardown: `observability/launch/runs/s1128094243-bcd/destroy-2026-11-28.txt`
  shows `launch_check` 0 for 21 resource types and 22 resources destroyed.
- Storage: `downloads_bulk/` is 458 objects, 36.3 GiB. `downloads_cdn/` is 40
  objects, 383.7 MiB (real edge logs). At the S3 Standard list price (about
  $0.023 per GB-month, from memory) 36.3 GiB is about $0.80 a month. Bronze
  has a default 30-day transition to Standard-IA
  (`terraform/modules/s3_medallion/main.tf` lines 81-97), so the real figure
  may be lower. The 2026-11-27 and 2026-11-28 objects are under 30 days old, so
  they are still Standard today. This ADR says about $0.4 to $0.8 a month,
  unverified. The silver size is not measured.
- The standing forecast is about $17 a month (a stated forecast, ADR 0031 and
  [the E1 plan](../plans/2026-11-27-fde-engagements.md); not measured), so
  about $3 of headroom (derived from that forecast) is left under the $20
  budget.
- Not tested in ADR 0030: signature checks before the `/license*` Function; the
  nftables quota stopping traffic (357.5 of 390.4 GB used, so it never fired);
  and a silver rerun adding nothing on EKS (local Spark only, #198).
- Other debts: the `isp_minute` pull returned 636,982 rows against a 20,000 cap
  (a fix is planned in 17.7); `console-edge` is not root-pasted (#236 open); the
  standing edge still accepts TLS 1.0 and 1.1 (default `*.cloudfront.net`
  certificate; the trigger is a custom domain, ADR 0026 Consequence 5).

**What waits for 17.7.** The results document, the 17.7 pulls and the fix to the
`isp_minute` pull. This ADR cites no number from that document, which is not
written.

**The decision drivers.** Cost (about $3 of headroom under $20, derived from
the stated $17 forecast) and Reliability
(a stack that is destroyed and rebuilt every session, and has to leave nothing).
Sustainability is touched by the retention choice.

## Decision

**Decision 1: the answer rule.** An answer changes only if its evidence is in
merged code **and** has a live record (a run record, a verdict file, a CI result
or a read-only AWS read). A per-session edge that was proven once counts, with
the note "per-session, $0 idle". An answer with no measured claim behind it is
not written. This follows ADR 0026 Decision 1 and ADR 0023 Decision 2:
milestones cannot be edited, so the record must match what was shipped.

**Decision 2: retention (owner answer 1, option B2).** After the 17.7 pulls,
the owner deletes the full prefix `s3://<bronze bucket>/downloads_bulk/` and
only that prefix. Its measured size before the delete is 458 objects, 36.3 GiB
(2026-12-02). These stay:

- `downloads_cdn/` (real edge logs; they cannot be re-made);
- the silver `download_events` table and the gold marts (the evidence for 17.7,
  and for Phase 15 when it returns);
- the committed run records.

The generator is deterministic (#194, ADR 0030 Decision 7), so a rebuild is one
100M-event exercise. Cross-run determinism on EKS was not re-checked, so a
rebuild is "probably identical, not proven". The delete is verified when
`aws s3 ls --recursive --summarize` shows 0 objects under
`s3://<bronze bucket>/downloads_bulk/` and the silver row count is unchanged at
100,065,793 (as recorded in `docs/adr-status.md`). The saving is about $0.4 to
$0.8 a month, unverified (see Facts). It is owner-run and it is not done yet.

Options rejected: keep everything (B1, about $0.80 a month at the list price,
which is up to about a quarter of the roughly $3 headroom; both the price and
the forecast are unverified); delete all but the run records (B3, Phase 15 could
not query); Glacier Instant Retrieval (B4, more Terraform for cents).

**Decision 3: the two untested claims (option C1).** Accept both as gaps, with a
test-first trigger. The next `apply` of `modules/launch_edge` runs, before any
load:

- a bad-cookie `/license*` probe, where the Function invocation count must stay
  0 (proves the signature check runs first);
- a low-quota nftables smoke (proves the quota stops traffic).

The cost today is $0. Option C2 (run a session now to prove them) is rejected: it
spends money for a claim no one needs before the next launch.

**Decision 4: hand-offs and the parked-item check (option D1; owner answer 2).**
The Launch Day envelope and the silver-job question go to ADR 0032 (18.2, not
written yet; scope in [the E1 plan](../plans/2026-11-27-fde-engagements.md))
first, and then to 13.1.
ADR 0032 decides whether the third event family `rtr` gets its own silver job
or shares one job with payments and downloads. Phase 13.5 is reworded in
`Phases.md` to "Silver job and data-quality suite: one silver job across
payments, downloads and streaming (ADR 0033 hand-off; ADR 0032 decides first)".
This ADR does not choose the job layout. The results go to 17.7 and the README
now, and to Phase 15 when it returns.

Parked-item check (ADR 0031 Decision 4):

- Phase 13 stays parked. It returns if ADR 0032 picks streaming ingest for
  `rtr`, or if a later engagement needs a stream.
- Phase 15 stays parked. It returns when an engagement needs a public showcase,
  or when 11.2a-b closes.
- 9.6, 9.7, 11.2b and later, 12, 16.3 and 16.4 are unchanged.

Eval line (ADR 0031 Decision 7): no AI eval in Phase 17. The measured claim is
edge collapse, with the bar Miss = S3 GET: PASS (one POP).

**Decision 5: the milestone (owner answer 3, option A2).** The Tool answers are
written after this ADR is accepted. Milestone `phase-17-launch-day-complete` is
saved after 17.7 merges, in the close-out step, because the name says
"complete". Saving it now (A1) is rejected, as is waiting for 9.7 (A3: it is
parked, and the Tool has no per-phase scoping). The Tool writes happen in this
order:

1. The answers below, after acceptance, owner-run.
2. A read-back with `get-lens-review`, and the Overall table filled.
3. The milestone, after 17.7 merges.

### Pillar by pillar

Each pillar lists what is good, the gaps, and a decision per gap.

#### Security

**What is good.**

- The launch edge serves only to holders of a signed cookie. Run A showed 403
  without a cookie and 200 with one (`runs/s1127100843-a/curl.txt`).
- The licence path returned 403 before T0 and 200 after, with 144 checks and 0
  failures in the Run A k6 step, and `licence_unexpected` at 0.
- No client IP or account ID reaches bronze: the collect allowlist, and data
  quality check 10, which passes in `dq-rerun.json` (#212, #220).
- The edge has no standing cost and no standing exposure: it exists for a
  session and the destroy leaves nothing.

**Gaps and decisions.**

1. *No WAF on the launch edge.* **Accept**, per session, $0 idle (ADR 0030). The
   ADR 0026 Security gap 1 trigger covers the standing edge.
2. *The standing edge accepts TLS 1.0 and 1.1.* The default `*.cloudfront.net`
   certificate does not honour a minimum protocol version. **Carry.** *Trigger:*
   a custom domain (ADR 0026 Consequence 5).
3. *`console-edge` is not root-pasted* (#236 open). **Carry** to Phase 9; no
   Phase 17 change depends on it.
4. *Signature checks before the `/license*` Function: not tested.* **Test first**
   (Decision 3).
5. *The nftables quota stops traffic: not tested.* **Test first** (Decision 3).

**Tool changes.** Transit and edge: no change. No Security answer is written on
the two untested claims.

#### Reliability (driving pillar)

**What is good.**

- Teardown is proven: `launch_check` showed 0 for 21 types and 22 resources were
  destroyed (`destroy-2026-11-28.txt`). Run A also destroyed cleanly (operator
  log, not in the repo).
- The Spot instance terminates itself (`Client.InstanceInitiatedShutdown`, fix
  #210).
- A load of 1,005,321 k6 requests (1,000,002 to the licence path) ran with 0
  failed checks; the 1,005,325 log lines are k6 plus 4 curl.
- The stack is rebuilt from git for every session.

**Gaps and decisions.**

1. *A silver rerun adding nothing is tested on local Spark only* (#198).
   **Carry:** test it on EKS the next time the silver job runs there.
2. *The byte guard never fired live* (357.5 of 390.4 GB used); it is tested at
   its boundaries (#199). **Accept.**
3. *Two untested claims* (Security gaps 4 and 5). **Test first** (Decision 3).

**Tool changes (candidate).** Reliability testing and recovery: the teardown
proof and the 1M-request load test.

#### Performance Efficiency

**What is good.** The edge collapsed a launch-day surge: 8 edge Misses equalled 8
S3 GETs at one POP (`run-d-verdict.md`, PASS, collapse 50). Run C gave the same
result.

**Gaps and decisions.**

1. *The collapse is measured at one POP only.* **Accept.** *Trigger:* a claim
   about more than one POP.
2. *The `isp_minute` pull returned 636,982 rows against a 20,000 cap.* The grain
   does not match the cap. **Fix in 17.7** (planned); the Tool is not changed.

**Tool changes (candidate).** Performance caching and networking: the edge
collapse, PASS at one POP.

#### Cost Optimization (driving pillar)

**What is good.**

- November usage cost after 2026-11-24 (standing days included, credits
  excluded) is $4.17 above the baseline, against a $25 stop rule and a $40
  ceiling. The ledger estimated $6.63, higher than the $4.17 measured, so the
  ledger over-estimated, which is the safe direction.
- The Cost Explorer read of 2026-12-02 is the measured figure above (Cost
  Explorer, Usage), and the Budget is back at $20 with its three alerts
  unchanged.
- Nothing from Phase 17 bills at idle, except the stored data in Decision 2.

**Gaps and decisions.**

1. *About $0.4 to $0.8 a month for `downloads_bulk/`, unverified.* **Fix**
   (Decision 2), owner-run after the 17.7 pulls.
2. *Headroom is about $3 under $20* (derived from the stated forecast of about
   $17 a month, ADR 0031 and the E1 plan; not measured). **Accept.** The Phase 17 exception is not
   extended automatically (ADR 0031). Phase 18 needs its own explicit OK.
3. *The silver storage size is not measured.* **Measure** with the S3 size read
   in build step 1, before the Sustainability answer.

**Tool changes (candidate).** Cost monitoring and governance: the ledger, the
stop rule and the Cost Explorer read, proven ($6.63 estimate against $4.17
measured, Cost Explorer Usage).

#### Operational Excellence

**What is good.** Every session leaves a run record and a verdict file under
`observability/launch/runs/`. The renderer exists (`make launch-results-render`)
and the pulls are separate, read-only Make targets. Data quality ran 10 of 10
(`dq-rerun.json`; the `run.json` stage "failed" was false positives).

**Gaps and decisions.**

1. *17.7 is open.* Without the owner-run pulls, 20 figures read "not measured".
   **Fix in 17.7.**
2. *The `isp_minute` pull cap.* **Fix in 17.7**, as above.
3. *Duplicate silver code until 13.5.* **Accept**; reworded and handed to ADR
   0032 (Decision 4).

**Tool changes.** None proposed.

#### Sustainability

**What is good.** Every launch resource is destroyed after the session. The
generator is deterministic, so bulk data can be re-made instead of kept.

**Gap.** 36.3 GiB of re-makeable bronze is stored. **Fix** (Decision 2).

**Tool changes (candidate).** Data lifecycle: only after the `downloads_bulk/`
delete is done and verified. Not before.

## Overall

The table is filled after the Tool answers are written and the Tool is read
back (`get-lens-review`). No count is predicted here.

| Pillar | Milestone 8 HIGH | After the Phase 17 answers HIGH |
|---|---|---|
| Operational Excellence | 6 | |
| Security | 5 | |
| Reliability | 5 | |
| Performance Efficiency | 0 | |
| Cost Optimization | 2 | |
| Sustainability | 0 | |
| **Total (HIGH / MEDIUM / NONE / N/A)** | 18 / 18 / 16 / 5 | |

The milestone 8 column is from [ADR 0026](0026-phase-9-well-architected-review.md),
"Overall". The other column stays empty until the Tool is read back. Question
IDs come from `list-answers` at that time.

## Consequences

Each item names an owner phase and a trigger.

1. *Retention delete.* Owner, after the 17.7 pulls: delete
   `s3://<bronze bucket>/downloads_bulk/`, verify 0 objects and an unchanged
   silver row count. Phase 17. *Trigger:* the 17.7 pulls are done.
2. *Tool answers.* Owner-run, after acceptance; then read back and fill the
   Overall table. Phase 17. *Trigger:* this ADR is accepted.
3. *Milestone.* `phase-17-launch-day-complete`, saved after 17.7 merges. Phase
   17. *Trigger:* 17.7 merges.
4. *Test first on the next `launch_edge` apply.* The bad-cookie probe and the
   low-quota nftables smoke, before any load. Owner: the phase that next applies
   `launch_edge`. *Trigger:* the next apply.
5. *Silver job layout.* ADR 0032 decides first, then 13.1. Phases 18.2 and 13.
   *Trigger:* ADR 0032 is written.
6. *Phase 13 and Phase 15 return conditions.* As in Decision 4. Phases 13, 15.
   *Trigger:* the conditions in Decision 4.
7. *Silver rerun on EKS.* Phase 13 or 18. *Trigger:* the silver job next runs
   there; test then.
8. *The `isp_minute` pull fix.* Phase 17.7. *Trigger:* before the 17.7 render.
9. *The TLS floor on the standing edge.* Phase 9. *Trigger:* a custom domain.
10. *`console-edge` paste* (#236). Phase 9. *Trigger:* the next Phase 9 session
    that touches the console edge.
11. *Rebuild determinism on EKS.* Not re-checked. Phase 15 or 18. *Trigger:* the
    first rebuild after the delete; compare row counts with the kept silver
    table.

**Given up.** No WAF on the launch edge, one POP measured, a bulk data set that
has to be rebuilt if it is needed again, and two claims accepted as gaps until
the next apply.

## Acceptance evidence (to complete at acceptance)

| Claim | Evidence | State on 2026-12-02 |
|---|---|---|
| Phase 17 under budget | `cost.json`, $4.17 over baseline | tested |
| Budget back at $20 | `describe-budgets` (limit 20.0, 3 notifications) | tested |
| Destroy leaves nothing | `destroy-2026-11-28.txt` | tested |
| Retention done, size known | `s3 ls` before and after | size measured (36.3 GiB); delete not done |
| Tool answers written | `get-lens-review` before and after | not tested |
| Milestone saved | `list-milestones` | waits for 17.7 |
| Signature before Function; nftables quota | none | not tested (Decision 3 trigger) |
| Silver rerun idempotent on EKS | none | not tested (carried) |

## Milestone `phase-17-launch-day-complete` (added at close-out)

The counts, the retention delete result and the milestone save go here when the
milestone is saved after 17.7 merges.
