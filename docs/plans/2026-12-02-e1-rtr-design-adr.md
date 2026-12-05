# Plan: ADR 0032, the E1 design (RTR participant readiness)

Date: 2026-12-02. Source: the decision agent's plan for Phase 18.2, with the
owner's answers and a bucket measurement of 2026-12-02 folded in. The ADR is
[ADR 0032](../adr/0032-e1-rtr-participant-readiness.md), Proposed. The
engagement plan is [the FDE engagements plan](2026-11-27-fde-engagements.md).
The program rules are in [ADR 0031](../adr/0031-fde-engagement-program.md). The
hand-off that made this ADR first in line is Decision 4 of
[ADR 0033](../adr/0033-phase-17-well-architected-review.md).

Marks: **V** = verified from a file in this repository or from a read-only AWS
read; **U** = unverified (from memory, not read, or not yet run).

## Question

How do we build E1-Core so that it is honest, resident in Canada, under the
cost ceiling, and leaves nothing behind? E1 opens about 2026-12-07. ADR 0033
Decision 4 says ADR 0032 answers the silver-job and envelope question first.

Pillars that drive the decision: Security, Cost Optimization and Operational
Excellence. Reliability and Performance Efficiency only shape what the p99
claims say. Sustainability touches retention.

## Facts

- (V) E1-Core ceiling is $20, with an AI cap of $2 inside it. A month above the
  $20 guardrail needs a dated owner OK in `docs/adr-status.md` (ADR 0031
  Decision 5). The owner approved December at a $40 alert with a $20 E1 stop, to
  be recorded with ADR 0032 (ADR 0031 Context).
- (U) The standing forecast is about $17 a month, so headroom is about $3. It is
  a stated forecast, not measured. See the measurement below: the headroom is
  smaller than that figure suggests.
- (V) There are two silver Spark jobs today: `transform/spark/promote_payments_spark.py`
  (key `transaction_id`, `event_type`, ADR 0017) and
  `transform/spark/promote_downloads_spark.py` (key `event_id`). The separate
  job is accepted debt owned by 13.5 (ADR 0030 Decision 9). Phase 13.5 reads
  "one silver job across payments, downloads and streaming".
- (V) Envelope v1 has seven fields and a UUIDv7-layout `event_id`. It binds
  `downloads` only and is an input to 13.1 (ADR 0030 Decision 7).
- (V) The `s3_medallion` buckets are versioned. Bronze has only a transition to
  Standard-IA and no non-current version expiry
  (`terraform/modules/s3_medallion/main.tf`, lines 37-42 and 81-97).
- (V) Spark compute (`dev-compute`, EKS) is in `us-east-1`. `dev-launch` uses a
  partial S3 backend in `us-east-1` (`terraform/envs/dev-launch/versions.tf`).
- (V) The eval harness replays reviews only (`agents/agent_eval/score.py`:
  three-way split, fails closed, `BAR_INCIDENTS = 5`). The masking and
  untrusted-text rules are in `agents/cerberus_agents/tools.py` (`_scrub`) and
  `evidence.py`.
- (V) PR #235 adds the live Bedrock path: a shared ledger
  `~/.cerberus/ai-spend.jsonl`, a $0.25 per-sweep cap, `total_max_attempts=1`
  and the `.ai-off` kill switch. Its prices ($1 in, $5 out per million tokens)
  are (U). #235 assumes the `cerberus-ops-agent` role from #234.
- (V) Bedrock: the Haiku 4.5 agreement is Active, and one `us.` call succeeded
  from `us-east-1` on 2026-11-28. AWS says to check the destinations with
  `GetInferenceProfile` from each source Region. An AWS blog shows `us.` and
  `global.` Haiku 4.5 profiles used from Canada. A `ca.` profile is not shown
  (U until the day-1 call).
- (V) OSFI Guideline E-23 takes effect on 2027-05-01.
- (U) The RTR ISO 20022 usage guidelines were not read. The payload is modelled
  on the public pacs.008 and pacs.002 structure only.

**Measured 2026-12-02 (read-only, owner machine), bronze bucket by prefix.**

| Prefix | Current | Non-current versions | Delete markers |
|---|---|---|---|
| `payments_bulk/` | 100.32 GiB | 4,721 versions, 300.97 GiB | 27,068 |
| `downloads_cdn/` | 0.37 GiB | none | none |
| `payments/` | 0.05 GiB | none | none |
| `downloads_bulk/` | purged the same day (12,016 deletions, 145.28 GiB, owner read on 2026-12-02 including versions; not committed) | | |

ADR 0033 Decision 2 counted current objects only (458 objects, 36.3 GiB). If
ADR 0033 on `main` has since been corrected, the correction is in the Phase 17
close-out (PR #244, pending).

(V) for the sizes. At the S3 Standard list price (about $0.023 per GB-month, from
memory, U) the 300.97 GiB of old `payments_bulk/` versions (about 323 GB) would
cost about $7.4 a month at most (list price, unverified). The Standard-IA
transition applies to current versions only, so the old versions are probably
all Standard (U). Whether the $17 forecast already includes them is unknown (U).
So the "about $3 headroom" assumed by ADR 0031 and ADR 0033 may understate the
standing S3 cost. Removing the old versions raises the headroom.

## Constraints

- $0 idle. The customer root destroys and leaves nothing, including non-current
  versions and auto-created log groups.
- CI applies `dev-standing` only. The owner applies the customer root locally, as
  with `dev-launch`.
- Do not contradict ADR 0002, 0017 and 0018, 0025, 0030 Decisions 7 and 9, or
  0031 Decision 3.
- No Databricks (ADR 0034 is a separate track). No public endpoint.

## Options

**A. Silver layout for `rtr`.**

- A1: a third Spark job `promote_rtr_spark.py`. Needs Spark compute in
  `ca-central-1`: a new EKS cluster and VPC (the control plane is about $0.10 an
  hour plus nodes, U), or local Spark. The debt grows to three jobs. Effort M.
- A2: one shared Spark job now. It pulls the parked 13.5 forward, touches
  pipelines that hold the 100M-row evidence and still needs compute in Canada.
  Effort L, with regression risk.
- A3: `rtr` silver as a dbt incremental Iceberg `merge` model on Athena in
  `ca-central-1`. No Spark and no cluster. Cost is per byte scanned: a few GB,
  cents. It applies the ADR 0017 principles (Iceberg, key merge, incremental
  reads) on another engine, so ADR 0017 does not change. It keeps Iceberg, the
  key merge and the atomic watermark, and departs on engine and watermark source.
  The candidate filter (run_ids with a `_manifest.json` not yet in `{{ this }}`,
  then merge on `event_id`) is recorded in the ADR. It gives up a Spark
  story in E1, which Launch Day already shows at 100M events. The dbt-athena
  `merge` behaviour for silver is (U) until 18.6 tests it.

**B. Envelope.** B1: adopt envelope v1 from ADR 0030 for `rtr`. B2: a new shape.

**C. Agent identity.** C1: reuse `cerberus-ops-agent` in `dev-standing` (Canada
grants on a standing role, and residue after teardown). C2: a new read-only
`cerberus-kelvora-triage-agent` in the customer root, destroyed with the root; this
amends ADR 0025 Decision 6 for E1.

## Recommendation: A3 + B1 + C2

A3 keeps processing in Canada at $0 idle with no new compute, and leaves the
13.5 debt at two jobs. C2 makes the teardown complete and gives a clear "their
account" story. The cost is one owner-applied IAM role and one dedicated policy
(S tier; the IAM escalation question was answered on 2026-12-03, see below).

## ADR outline

Title: "32. E1: RTR participant readiness for Kelvora Digital Bank
(fictional)". Status: Proposed. Sections: Context (facts, the ADR 0033 Decision 4
hand-off, tensions: residency against inference in the US, honesty against a
real-sounding bank, $20 against about $17); twelve decisions; the amendment to
ADR 0025; Consequences; Acceptance evidence; Well-Architected; Sources.

Decisions in short:

1. Scope. Built: the `rtr` generator, the customer root, bronze, silver and gold,
   reconciliation, data quality, the residency check, a rules fraud API and a
   triage agent v0 with an eval. Fictional and sealed: the bank, about 8
   fictional participant IDs, all payments, the injected fraud and incidents.
   Real context only: the RTR launch on 2026-11-09 and OSFI E-23 (2027-05-01),
   each with a source.
2. `rtr` contract. Envelope v1 with `event_family = rtr` and `schema_version = 1`.
   Payload is a pacs.008 subset; a pacs.002 status carries the reason code.
   Bronze path `rtr_bulk/run_id=<id>/dt=YYYY-MM-DD/part-*.json` plus
   `_manifest.json` (ADR 0018 pattern). Volume 2M payments over 14 simulated
   days. The generator is local, deterministic and seeded.
3. Sealed truth. The truth table is written only to
   `~/.cerberus/e1-truth/<run_id>/` on the laptop. Its SHA-256 is committed
   before the live eval. The sealed seed uses an owner salt chosen after the
   prompt-freeze commit. Salt and truth are published after scoring. Git order:
   prompt-freeze commit, salt chosen, sealed run, hash commit, eval report. The
   bronze field set is envelope v1 plus the pacs subset only, and `_manifest.json`
   holds no seed or salt (an 18.4 test). The dev set uses a different seed (10
   incidents).
4. Silver layout: A3. Gold marts `fct_rtr_*`. Reconciliation compares pacs.008
   against pacs.002 per participant per day. 13.5 is reworded; 13.1 gets
   envelope v1 as the shared-envelope candidate; Phase 13 stays parked.
5. Customer root `terraform/envs/customer-kelvora`, provider `ca-central-1`,
   partial backend in the existing `us-east-1` state bucket, applied locally.
6. Residency check `residency_check.py`.
7. Rules fraud API: API Gateway HTTP API with IAM (SigV4) auth plus Lambda
   (Python, arm64), no provisioned concurrency. k6 with SigV4. Warm server p99
   target under 50 ms; client p99 reported and not targeted.
8. Triage agent v0: rules detect, the agent explains. Claude Haiku 4.5 through the
   `us.` profile, pinned in the report (owner answer 3).
9. Eval with the bar fixed before any live call.
10. AI cost and abort rules.
11. Cost envelope and the December exception.
12. Out of scope.

## Owner answers 2026-12-02

1. **December exception wording: approved as written in Decision 11.** Alert $40
   from 2026-12-07 to 2026-12-31; E1-Core attributable stop $20 via the ledger;
   AI $2 inside it; destroy never refused; alert back to $20 after the read that
   closes December; no carry-over; a January run needs a new dated OK.
2. **Terraform state for the customer root stays in the existing `us-east-1`
   state bucket.** It holds metadata only. The ADR states this as a residency
   limit.
3. **Model: Claude Haiku 4.5, pinned in the report.**
4. **Old versions.** A small separate `dev-standing` PR adds non-current version
   expiry (about 7 days) and expired-delete-marker cleanup, scoped to the
   generated prefixes `payments_bulk/` and `downloads_bulk/` only. Raw
   `payments/` keeps its append-only backstop (ADR 0002). CI applies it after
   merge, and S3 then expires the existing old versions itself. Sonnet reviews
   it. It must land before the December exception is recorded.

## Owner answers 2026-12-03 (IAM escalation)

1. **Names.** E1 IAM roles live under the existing `cerberus-` namespace: the
   triage agent is `cerberus-kelvora-triage-agent` (was `kelvora-triage-agent`),
   the fraud-API execution role and the Lambda function are both
   `cerberus-kelvora-fraud-api`, and the log groups are
   `/aws/lambda/cerberus-kelvora-*`. Reason: the admin policy's IamRoleMgmt
   (create, attach, delete, tag), IamPassRole (to `lambda.amazonaws.com` among
   others) and Sts AssumeRole statements already match `role/cerberus-*`, so E1
   adds no new IAM power. The `kelvora-*` alternative would widen role creation
   to a second prefix. The Glue database stays `kelvora`, the S3 buckets become
   `cerberus-kelvora-<layer>-<account id>`, and the Athena workgroup is
   `cerberus_kelvora`.
2. **Grants.** A dedicated policy `cerberus-admin-e1`, scoped to `ca-central-1`,
   to the E1 resource names and, where the action supports it, to the tag
   `engagement=e1`. It is detached from the admin user at teardown (evidence:
   `aws iam list-attached-user-policies --user-name cerberus-admin` no longer
   lists it). Its JSON lives under `iam/cerberus-admin/policies/` while E1 runs
   and is removed at teardown. Measured 2026-12-03 (read-only): the admin user
   has 9 of 10 managed policies attached (the default quota), so the new policy
   is the 10th. Owner step before 18.5: request the Service Quotas raise of
   "Managed policies per user" from 10 to 20 (free); it is not requested yet. No
   existing policy is above 5,139 of 6,144 characters, so folding in was
   possible but rejected: it mixes E1 grants into standing policies and leaves
   them after teardown.
3. **Review path for 18.5.** A Sonnet security review of the policy JSON,
   `iam simulate-principal-policy` before and after (the 2026-11-25 pattern), one
   Opus security pass on the final policy JSON and the agent role (cost accepted
   by the owner), then the owner pastes at root (auto mode blocks IAM edits).
   `bedrock:InvokeModel` is granted only to the agent role, on the named
   inference profile and its destination model ARNs, never to the admin user.
   `make triage` reaches the role through the existing Sts statement. The policy
   does not exist yet.

The ADR records these in "IAM answers (2026-12-03)", with two new actions
(policy detached at teardown; quota raise before 18.5).

## Amendment to ADR 0025 (to add at acceptance)

ADR 0032 amends ADR 0025 decisions 5 and 6, in part, for E1 only. ADR 0025 is
not edited while ADR 0032 is Proposed. When the owner accepts ADR 0032, add this
line to the Status section of
[ADR 0025](../adr/0025-ai-operations-agents.md):

> Amended by [ADR 0032](../adr/0032-e1-rtr-participant-readiness.md) (Accepted <date>),
> for E1 only: decision 5 (the trigger is a detector finding through `make
> triage`, still local) and decision 6 (the identity is
> `cerberus-kelvora-triage-agent` in the customer root `envs/customer-kelvora`,
> not `cerberus-ops-agent`). Decisions 1-4 and 7-10 and the $2 cap are not
> changed by this ADR.

ADR 0031 already amended decisions 2 and 10. No other ADR changes. The 13.5 and 13.1
notes are `Phases.md` edits under the ADR 0033 hand-off, already in `main`.

## Build steps (one small PR each)

- Precondition PR: bronze non-current expiry in `dev-standing` (owner answer 4).
- O1: owner day-1 read-only checks: `get-inference-profile` from `ca-central-1`,
  `ca-central-1` quotas, the backend reachable, the fictional-name search, the
  employer check.
- 18.3: brief with a sources table.
- 18.4: `rtr` generator, sealed truth, dev seed (a determinism test; no truth path
  under the repository).
- 18.5: customer root, role and `cerberus-admin-e1` policy (S tier; the IAM
  answers of 2026-12-03 and the review path; quota raise first; owner O2 first
  apply; the plan shows only `ca-central-1`; the `dev-standing` plan has no diff).
- 18.6: dbt silver and gold, reconciliation, data quality, `residency_check.py`.
- 18.7: fraud API and k6 script (live in O3).
- 18.8: triage v0 and eval on the #235 runtime (role parameterised, frozen-sample
  CI, dev set within $0.50).
- 18.9: O3 traffic and k6, O4 sealed eval, O5 teardown proof (owner; Gate 2 about
  12-17).
- 18.10: eval report, handoff, demo, article.
- 18.11: Well-Architected ADR. O6 acceptance, O7 publish.

Dependencies: #234 and #235 merge before 18.8 goes live. The fallback in the ADR
0031 plan applies if the agent stalls by day 10: the agent and the eval move to
E1-Plus.

Gate 1 sits after thin 18.7 and 18.8 slices, not at 18.6, because the engagement
plan's Gate 1 needs the rules API and agent v0 to answer one incident. Gate 1 on
2026-12-12 holds only if, by about 12-06, ADR 0032 design acceptance, the
precondition PR and the #234 and #235 merges are done. Before 12-12 the owner
also needs O1 and O2. Acceptance has two stages: design acceptance before 18.5
(precondition landed, December exception recorded, IAM escalation answered on 2026-12-03) and
outcome evidence at 18.11. The exception is recorded after the precondition
lands and before the first E1 apply.

## Sources

| Claim | Status | Source |
|---|---|---|
| Check inference-profile destinations from each source Region | V | https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html |
| Haiku 4.5 `us.` and `global.` profiles used from Canada | V (blog) | https://aws.amazon.com/blogs/machine-learning/accelerate-generative-ai-innovation-in-canada-with-amazon-bedrock-cross-region-inference |
| OSFI E-23 effective 2027-05-01 | V | https://www.osfi-bsif.gc.ca/en/guidance/guidance-library/guideline-e-23-model-risk-management-2027 |
| RTR ISO 20022 message set used by RTR | U (not read) | none |
| Bedrock, Athena, S3 and API Gateway prices in `ca-central-1` | U (not read) | none |

## Review point

The ADR 0017 and 0018 files were searched, not read in full, when the plan was
written. The reviewer checks the silver-method wording of Decision 4 against ADR
0017. Note for that check: ADR 0017 sets the silver watermark as an Iceberg
snapshot property written by Spark. A dbt-athena model cannot write that
property, so the `rtr` incremental filter is a different mechanism (U until 18.6).

## Amendment pointer

2026-12-05: the payload amendment (three ISO 20022 keys, Proposed) is planned in
[2026-12-05-rtr-payload-amendment.md](2026-12-05-rtr-payload-amendment.md).
