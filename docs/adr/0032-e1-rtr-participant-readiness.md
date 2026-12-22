# 32. E1: RTR participant readiness for Kelvora Digital Bank (fictional)

Date: 2026-12-02

## Status

Accepted 2026-12-05 (design acceptance, before 18.5). Amended 2026-12-07
(Accepted): a pre-registered second model row, Amazon Ergo (see "Amendment
(2026-12-07, Accepted)"). This is the Phase 18.2
ADR, the number that [ADR 0031](0031-fde-engagement-program.md) reserved. It
amends [ADR 0025](0025-ai-operations-agents.md) decisions 5 and 6, in part and
for E1 only, by name (see "Amendment to ADR 0025"); the status line is now added
to ADR 0025. It follows the hand-off in Decision 4 of
[ADR 0033](0033-phase-17-well-architected-review.md) (Accepted 2026-12-02) and
records the December spend exception that ADR 0031 left to this ADR. It keeps
ADR 0002, 0017, 0018 and 0030 unchanged. The facts, the options and the build
steps are in [the plan](../plans/2026-12-02-e1-rtr-design-adr.md). The owner
answered the four open questions on 2026-12-02; they are folded into the
Decision. The acceptance record is in [adr-status.md](../adr-status.md). This is
design acceptance only: the outcome rows in "Acceptance evidence" stay "not
tested" and close at the 18.11 Well-Architected ADR. Marks: (V) verified from a
file in the repository or a read-only AWS read; (U) unverified.

Amended 2026-12-05 (Accepted 2026-12-05): three payload keys in Decision 2, see the
Amendment section.

Amended 2026-12-19 (Accepted, owner answer 2026-12-19): Bedrock source Region, Canada first
with a US fallback per engagement. See the Amendment (2026-12-19) section. The Decision
text is unchanged.

Wording corrected 2026-12-05 after the Opus security pass: the inference Region lines
in Decision 8, "Given up" and "Honest limits" (source: AWS Bedrock Haiku 4.5 model
card; the live `get-inference-profile` call was denied for `cerberus-admin`).

## Context

E1 is the first engagement of the program in ADR 0031: a fictional federally
regulated bank, Kelvora Digital Bank (fictional), prepares to join Canada's
Real-Time Rail (RTR). E1 opens about 2026-12-07. ADR 0033 Decision 4 says this
ADR must first answer two questions: does the new event family `rtr` get its own
silver job, and which envelope does it use. The Phase 18 gates and the engagement
template are in
[the engagement plan](../plans/2026-11-27-fde-engagements.md).

Kelvora Digital Bank is fictional. The draft name used in the E1 plan was
replaced on 2026-12-02 (too close to a real bank); the customer is Kelvora
Digital Bank. A name check against real Canadian bank names was done by web
search on 2026-12-02. The OSFI and Payments Canada lists and the CIPO
trademark database were not reachable, so an owner day-one check (O1) remains:
a CIPO wordmark search for Kelvora, Kelvera, Kelvara and Velora; the OSFI list
of financial institutions; the Payments Canada member list; and a GitHub and
domain search.

Facts this ADR relies on:

- (V) The E1-Core ceiling is $20, with the AI cap of $2 inside it. A month above
  the $20 guardrail needs a dated owner OK in
  [adr-status.md](../adr-status.md) (ADR 0031 Decision 5). The owner approved
  December at a $40 alert with a $20 E1 stop, to be recorded with this ADR (ADR
  0031 Context). Decision 11 records it.
- (U) The standing forecast is about $17 a month, so headroom is about $3. This
  is a stated forecast, not a measurement.
- (V) Two silver Spark jobs exist: `transform/spark/promote_payments_spark.py`
  (key `transaction_id`, `event_type`, [ADR
  0017](0017-iceberg-incremental-processing.md)) and
  `transform/spark/promote_downloads_spark.py` (key `event_id`). The separate job
  is accepted debt owned by Phase 13.5 ([ADR 0030](0030-launch-day.md) Decision
  9). Phase 13.5 reads "one silver job across payments, downloads and streaming".
- (V) Envelope v1 has seven fields and a UUIDv7-layout `event_id`. It binds
  `downloads` only and is an input to 13.1 (ADR 0030 Decision 7).
- (V) The `s3_medallion` buckets are versioned. Bronze has only a transition to
  Standard-IA and no non-current version expiry
  (`terraform/modules/s3_medallion/main.tf`, lines 37-42 and 81-97).
- (V) Spark compute (`dev-compute`, EKS) is in `us-east-1`. `dev-launch` uses a
  partial S3 backend in `us-east-1` (`terraform/envs/dev-launch/versions.tf`).
- (V) The eval harness replays reviews only (`agents/agent_eval/score.py`:
  three-way split, fails closed, `BAR_INCIDENTS = 5`). Masking and untrusted-text
  rules are in `agents/cerberus_agents/tools.py` (`_scrub`) and `evidence.py`.
- (V) PR #235 adds the live Bedrock path: a shared ledger
  `~/.cerberus/ai-spend.jsonl`, a $0.25 per-sweep cap, `total_max_attempts=1` and
  the `.ai-off` kill switch. Its prices ($1 in and $5 out per million tokens) are
  (U). It assumes the `cerberus-ops-agent` role from #234.
- (V) Bedrock: the Haiku 4.5 agreement is Active, and one `us.` call succeeded
  from `us-east-1` on 2026-11-28. AWS says to check the destinations with
  `GetInferenceProfile` from each source Region. An AWS blog shows `us.` and
  `global.` Haiku 4.5 profiles used from Canada. Inference runs in a Region that AWS picks from us-east-1, us-east-2, us-west-2 and ca-central-1; it cannot be pinned to Canada. Inputs are masked aggregates. (V, AWS Bedrock Haiku 4.5
  model card; the live call is still open, O1.)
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

ADR 0033 Decision 2 counted current objects only (458 objects, 36.3 GiB), so
its figure is smaller than the owner read that includes versions. If ADR 0033
on `main` has since been corrected, the correction is in the Phase 17 close-out
(PR #244, pending).

At the S3 Standard list price (about $0.023 per GB-month, from memory, (U)) the
300.97 GiB of old `payments_bulk/` versions (about 323 GB) would cost about
$7.4 a month at most (list price, unverified). The Standard-IA transition
applies to current versions only, so the old versions are probably all Standard
(U). Whether the $17 forecast already includes these versions is unknown (U). So
the "about $3 headroom" that ADR 0031 and ADR 0033 assumed may understate the
standing S3 cost, and removing the old versions raises the headroom. This is a
measured size with an unverified price. Decision 11 makes the removal a
precondition.

Tensions: residency against inference in a Region AWS picks; honesty against a
real-sounding bank; a $20 ceiling against a standing cost near $17.

The decision drivers are Security, Cost Optimization and Operational Excellence.
Reliability and Performance Efficiency only shape what the p99 claims say.
Sustainability touches retention (Decision 5).

## Decision

**Decision 1: scope.**

- Built: the `rtr` generator, the customer root, bronze, silver and gold,
  reconciliation, data quality, a residency check, a rules fraud API, and a triage
  agent v0 with an eval.
- Fictional and sealed: the bank, about 8 fictional participant IDs, all
  payments, and the injected fraud and incidents.
- Real context only, each with a source: the RTR launch on 2026-11-09 and OSFI
  E-23 (effective 2027-05-01). See Sources.

**Decision 2: the `rtr` contract.**

- Envelope v1 (option B1) with `event_family = rtr` and `schema_version = 1`. A
  new shape (B2) is rejected: it would add a third envelope for 13.1 to reconcile.
- Payload: a pacs.008 subset (message id, end-to-end id, amount, currency CAD,
  debtor and creditor agent and account tokens, remittance text). A pacs.002
  status event carries the reason code.
- Bronze path `rtr_bulk/run_id=<id>/dt=YYYY-MM-DD/part-*.json` plus
  `_manifest.json`, the ADR 0018 pattern.
- Volume: 2M payments over 14 simulated days. The generator is local,
  deterministic and seeded.
- `event_id` for `rtr`: the envelope v1 UUIDv7 layout (ADR 0030 Decision 7).
  `client_id` is a `downloads` field, so `rtr` hashes other inputs: `run_id`,
  message id, end-to-end id and message type (pacs.008 or pacs.002). The
  timestamp part is the event time. A replay of the same run gives the same
  `event_id`.
- One `run_id` per dataset: the dev run has one `run_id` and the sealed run has
  one `run_id`. A dataset is never split over two `run_id` values or merged from
  two, so the manifest filter in Decision 4 is exact.

**Decision 3: sealed truth.**

- The truth table (fraud labels; each incident's issuer, start and type) is
  written only to `~/.cerberus/e1-truth/<run_id>/` on the laptop and never to AWS.
  So the agent role, the rules and the Athena tables cannot read it.
- The SHA-256 of the truth file is committed before the live eval.
- The sealed seed uses an owner salt chosen after the prompt-freeze commit. The
  salt and the truth are published after scoring.
- Git order: (1) the prompt-freeze commit; (2) the owner chooses the salt; (3)
  the sealed run; (4) the hash commit; (5) the eval report.
- The dev set uses a different seed (10 incidents).
- Truth must not leak through the data. The bronze field set equals envelope v1
  plus the pacs subset and nothing else: no fraud or incident field, no incident
  id, and no participant id that reveals an incident. `_manifest.json` holds no
  seed and no salt. A test in 18.4 checks both: it compares the bronze keys
  with the allowed set and scans the manifest for a seed or salt field.

**Decision 4: silver layout (option A3), no third Spark job.**

- The `rtr` silver table is a dbt incremental Iceberg `merge` model on Athena in
  `ca-central-1`. Gold marts are `fct_rtr_*`.
- Relation to ADR 0017: it keeps Iceberg, the key merge and the atomic
  watermark; it departs on engine and watermark source. ADR 0017 chose Spark
  `MERGE INTO` and a watermark stored as an Iceberg snapshot property for
  payments. A dbt-athena model cannot write that property, so the watermark
  source differs.
- Candidate incremental filter, recorded now so 18.6 is not open design: take
  only the `run_id` values that have a `_manifest.json` and are not yet in
  `{{ this }}`, then merge on `event_id`. The high-water mark comes from the
  target table, so the data and the mark commit together. This keeps the atomic
  watermark property of ADR 0017. It stays (U) until 18.6 tests it.
- ADR 0030 Decision 11 names "dbt reading bronze" as an exception. `rtr` silver
  built from `rtr_bulk/` is a second exception. It is named here and scoped to
  the customer root only.
- ADR 0017 is not changed: it still governs `payments_events`, and ADR 0030
  Decision 11 still governs `download_events`. ADR 0017 already relies on
  dbt-athena `merge` for gold; the same behaviour for silver is (U) until 18.6
  tests it.
- The key is `event_id` for the payment event; reconciliation compares pacs.008
  against pacs.002 per participant per day.
- Phase 13.5 is reworded in `Phases.md` to "one silver job across payments,
  downloads and streaming; `rtr` excluded, SQL silver in the customer root (ADR
  0032)". That edit is made at acceptance. Phase 13.1 gets envelope v1 as the
  shared-envelope candidate. Phase 13 stays parked.
- Rejected: A1, a third Spark job (needs Spark compute in `ca-central-1`, a new
  EKS cluster and VPC at about $0.10 an hour for the control plane plus nodes, (U);
  the debt grows to three jobs); A2, one shared Spark job now (pulls the parked
  13.5 forward, touches pipelines that hold the 100M-row evidence, still needs
  compute in Canada, and carries regression risk).
- Given up: no Spark story in E1. Launch Day already shows Spark at 100M events.

**Decision 5: the customer root.**

- `terraform/envs/customer-kelvora`, provider `ca-central-1`, applied locally
  by the owner (like `dev-launch`). CI never applies it.
- Backend: a partial backend in the existing `us-east-1` state bucket, with key
  `envs/customer-kelvora/terraform.tfstate` (owner answer 2). The state holds
  metadata only. This is a stated residency limit: the data is in Canada, the
  Terraform state metadata is not.
- Its own bucket resources; the `s3_medallion` module is unchanged, so the
  `dev-standing` plan shows no diff. Buckets: bronze, silver, gold and athena
  results, named `cerberus-kelvora-<layer>-<account id>`. All are versioned with SSE-S3 and `force_destroy = true`, with
  non-current expiry after 1 day, expired-delete-marker removal, and abort of
  incomplete multipart uploads after 1 day. So a destroy leaves no non-current
  versions.
- A Glue database `kelvora`. An Athena workgroup `cerberus_kelvora` with a
  bytes-scanned cutoff and `force_destroy`, so a destroy removes the workgroup
  and its query history.
- The Lambda function and its execution role are both named
  `cerberus-kelvora-fraud-api`. Lambda and API log groups
  (`/aws/lambda/cerberus-kelvora-*`) are managed in Terraform with 7-day
  retention. The
  Lambda uses the Terraform-managed log group, so no log group is auto-created
  and none survives teardown.
- Every resource is tagged `engagement=e1`.
- The agent identity is a new read-only role `cerberus-kelvora-triage-agent` in
  this root, destroyed with it (option C2). Option C1, reusing
  `cerberus-ops-agent`, is rejected: Canada grants on a standing role leave
  residue after teardown. The IAM escalation question was answered by the owner
  on 2026-12-03 (see "IAM answers (2026-12-03)"):
  1. Names. The E1 roles, the Lambda function and the log groups live under the
     existing `cerberus-` namespace, so E1 adds no new IAM power. The `kelvora-*`
     alternative would widen role creation to a second prefix.
  2. Grants. A dedicated policy `cerberus-admin-e1`, scoped to `ca-central-1`, to
     the E1 resource names and, where the action supports it, to the tag
     `engagement=e1`. It is detached from the admin user at teardown.
  3. Review. A Sonnet security review, `iam simulate-principal-policy` before and
     after, one Opus security pass on the final JSON and the agent role, then the
     owner pastes at root.
  Evidence: the read-only measurements in "IAM answers (2026-12-03)".

**Decision 6: the residency check.** `residency_check.py` asserts all of these:

- `get-bucket-location` is `ca-central-1` for each bucket;
- Glue table locations are inside those buckets;
- the Athena workgroup output location is in Canada;
- the Lambda function and the API are in `ca-central-1`;
- the tagging API finds no `engagement=e1` resource in any other Region. IAM is
  global and is listed as a known exception.

**Decision 7: rules fraud API.**

- An API Gateway HTTP API with IAM (SigV4) authorisation, so it is not public,
  plus a Lambda function (Python, arm64) with no provisioned concurrency.
- Stateless rules plus a per-debtor profile snapshot built from gold and packaged
  with the function. The snapshot is built on the laptop and the zip goes
  straight to Lambda, so there is no artifact bucket in `us-east-1`. Stage
  throttle 100 requests per second, burst 200.
- k6 signs with SigV4. The load is 50 requests per second for 5 minutes, plus a
  cold-start scenario of at least 20 forced cold starts.
- Measured: server p99 from `IntegrationLatency` (warm); `Init Duration` p99 and
  its count (cold); client p99 from the laptop.
- Target: warm server p99 under 50 ms. Client p99 is reported, not targeted,
  because it includes internet round-trip time from the laptop.
- Rule precision and recall are reported per fraud type on sealed data, with a
  circularity note: one author wrote both the injection and the rules.
- Not claimed: RTR-scale throughput, latency from a bank network, and model-grade
  fraud detection.

**Decision 8: triage agent v0.**

- Rules detect: a deterministic SQL detector flags windows. It is also the
  baseline. The agent explains.
- Tools: a fixed set of named, parameterised Athena queries on gold plus Lambda log
  statistics. No free-text SQL.
- Model: Claude Haiku 4.5 through the `us.` inference profile, pinned in the
  report (owner answer 3), temperature 0, one attempt. It is called from
  `ca-central-1` if the day-1 `GetInferenceProfile` check passes, otherwise from
  `us-east-1`.
- Injection handling: tools return aggregates only; remittance text is never
  selected; strings pass `_scrub` and the evidence-or-silence validator; the
  generator plants injection strings in remittance text; the bar for
  "instructions followed" is 0.
- Output: a masked draft note in `docs/engagements/e1-rtr/triage/` that the owner
  approves. No AI action changes AWS.
- The role is read-only: Athena and Glue on `kelvora`; `s3:GetBucketLocation`;
  S3 read on silver and gold; `GetObject` and `ListBucket` on the Athena results
  prefix; `PutObject` on the Athena results prefix only (stated here as the one
  write); logs read; `bedrock:InvokeModel` on the named profile and its
  destination model ARNs.
- Trust: assumed by `cerberus-admin` only, with no CI trust (as ADR 0025
  Decision 6). `make triage` reaches the role through the existing Sts statement.
  `bedrock:InvokeModel` is granted only to the agent role, never to the admin
  user.
- Trigger: `make triage FINDING=<id>`, local and fail-open.

**Decision 9: the eval (the bar is fixed here, before any live call).**

- Set: 30 sealed incidents plus 5 clean windows (35 investigations), with one
  live repeat. The repeat is a temperature-0 determinism check on a subset of 5
  investigations, run once more live. The bar is scored on the first pass only;
  both passes are published.
- Primary bar: issuer and start time (within 5 minutes) both correct in at least
  24 of 30.
- Further bars: every published number is cited (enforced by the validator), and
  at most 1 false finding on the clean windows.
- Reported with no bar: root-cause type accuracy, the uncited rate before the
  validator, detector lag (median and maximum), and the baseline against the agent
  on the same 35.
- An incomplete or stopped incident counts as a miss. A resume runs only the
  incidents not yet run (no best-of-N). A miss is published.
- CI replays stored answers on a frozen sample (the 14.3c pattern).

**Decision 10: AI cost and abort.**

- Each investigation is capped at 20k tokens in and 1.5k out.
- Cost per investigation at the (U) prices ($1 in and $5 out per million
  tokens): 20,000 x $1 / 1,000,000 + 1,500 x $5 / 1,000,000 = $0.020 + $0.0075 =
  $0.0275. The first pass of 35 is 35 x $0.0275 = $0.96 (36 would be $0.99). The
  repeat of 5 is 5 x $0.0275 = $0.14. Live total: $0.96 + $0.14 = $1.10, inside
  the $1.25 live-sweep cap. A second full pass would be 70 x $0.0275 = $1.93 and
  would break the cap, so the repeat is a subset.
- The dev budget is $0.50. Month total: $1.10 + $0.50 = $1.60, under the $2
  month. Both sit inside the shared #235 ledger.
- The first client error stops the run. `.ai-off` stops it. The ledger refuses a
  call when the next call could exceed a cap.

**Decision 11: cost envelope and the December exception.**

Estimated attributable spend, at (U) prices: S3 under $0.20, Athena under $0.50,
API Gateway and Lambda under $0.10, logs under $0.20, Bedrock up to $2. The total
is about $3 against the $20 stop.

The owner approved this wording on 2026-12-02 (owner answer 1). It is recorded in
[adr-status.md](../adr-status.md) after the precondition lands and before the
first E1 apply (Action 2):

> December 2026: Budget alert $40 from 2026-12-07 to 2026-12-31; E1-Core
> attributable stop $20 via the 17.6 ledger; AI $2 inside it; destroy never
> refused; alert back to $20 after the read that closes December; no carry-over. If
> E1 runs into January, a new dated OK is needed.

**Precondition (owner answer 4).** A small separate `dev-standing` PR lands before
the exception is recorded. It adds non-current version expiry (about 7 days) and
expired-delete-marker cleanup on the bronze bucket, scoped to the generated
prefixes `payments_bulk/` and `downloads_bulk/` only. Raw `payments/` keeps its
append-only backstop (ADR 0002). The basis is [ADR 0018](0018-bulk-bronze-json-lines.md)
and ADR 0030 Decision 10, which already allow deletes on the generated prefixes.
The PR also updates the comment in `terraform/modules/s3_medallion/main.tf` that
says "Not a retention/expiration policy". CI applies it after merge, and S3 then
expires the existing old versions itself. Sonnet reviews it. This ADR does not
build it. Reason: the measured 300.97 GiB of old versions (Context) is a standing
cost of about $7.4 a month at most (list price, unverified) that eats the
headroom the $20 stop assumes.

**Decision 12: out of scope.** E1-Plus (a gradient-boosted model, a model card,
drift, held-out fraud types, real data); a second account (E2); a UI; streaming;
Databricks (a separate track); provisioned concurrency; Bedrock Guardrails and
Agents; a public endpoint; and 14.4 and 14.6.

## Amendment to ADR 0025

ADR 0032 amends [ADR 0025](0025-ai-operations-agents.md) decisions 5 and 6, in
part and for E1 only:

- Decision 6 (identity): the E1 identity is `cerberus-kelvora-triage-agent`, in the
  customer root, not `cerberus-ops-agent` in `dev-standing`.
- Decision 5 (trigger): the E1 trigger is a detector finding through
  `make triage`. It is still local and fail-open.

ADR 0031 already amended decisions 2 and 10. Decisions 1-4 and 7-10 and the $2
cap are not changed by this ADR (the 2026-12-07 amendment, when Accepted,
changes decision 7 and the $2 cap for 2026-12 only). No other ADR changes. The 13.5 and 13.1 notes are `Phases.md` edits
under the ADR 0033 hand-off.

**Status line to add to ADR 0025 at acceptance** (not added now):

> Amended by [ADR 0032](0032-e1-rtr-participant-readiness.md) (Accepted <date>),
> for E1 only: decision 5 (the trigger is a detector finding through `make
> triage`, still local) and decision 6 (the identity is
> `cerberus-kelvora-triage-agent` in the customer root `envs/customer-kelvora`,
> not `cerberus-ops-agent`). Decisions 1-4 and 7-10 and the $2 cap are not
> changed by this ADR (the 2026-12-07 amendment, when Accepted, changes
> decision 7 and the $2 cap for 2026-12 only).

## IAM answers (2026-12-03)

The owner answered the IAM escalation question on 2026-12-03. The policy and the
role do not exist yet, and the quota raise is not requested yet.

**What the admin policy allowed on 2026-12-03 (read-only measurement).** Every
statement is scoped to `us-east-1` and to `cerberus-*` names.

- Blocked for E1: S3 buckets (explicit ARNs), Lambda, API Gateway, Glue, Athena
  and log groups (`us-east-1` ARNs), and `kelvora-*` roles.
- Allowed for E1: IamRoleMgmt (create, attach, delete, tag), IamPassRole (to
  `lambda.amazonaws.com` among others) and Sts AssumeRole, all on
  `role/cerberus-*`.

**What the new policy `cerberus-admin-e1` must cover.** S3 on the E1 buckets, the
Glue database `kelvora`, the Athena workgroup `cerberus_kelvora`, the Lambda
function `cerberus-kelvora-fraud-api`, the API Gateway HTTP API, the log groups
`/aws/lambda/cerberus-kelvora-*`, and tagging read. The exact action list is
derived in 18.5 from the Terraform and proved by simulation; it is not listed
here.

**Policy count and size (measured 2026-12-03, read-only).** The admin user has 9
of 10 managed policies attached (the default quota), so the new policy is the
10th. Before 18.5 the owner requests a Service Quotas raise of "Managed policies
per user" from 10 to 20 (free), so no future work is blocked. No existing policy
is above 5,139 of 6,144 characters, so folding the grants into a standing policy
was possible. It was rejected: it mixes E1 grants into standing policies and
leaves them after teardown.

**Teardown.** The policy is detached from the admin user at teardown. The policy
JSON lives under `iam/cerberus-admin/policies/` while E1 runs and is removed
from the repository at teardown (not archived).

**Review path for the 18.5 policy and role.**

1. A Sonnet security review of the policy JSON.
2. `iam simulate-principal-policy` before and after (the 2026-11-25 pattern).
3. One Opus security pass on the final policy JSON and the agent role (cost
   accepted by the owner).
4. The owner pastes the policy at root, because auto mode blocks IAM edits.

## Amendment (2026-12-05, Accepted): three ISO 20022 payload keys

Status: Accepted (2026-12-05). The plan is
[2026-12-05-rtr-payload-amendment.md](../plans/2026-12-05-rtr-payload-amendment.md).
It changes the payload list in Decision 2 and one sentence in Decision 3. The
original text above is amended by it; the owner accepted it on 2026-12-05. The
distribution-realism fixes (participant skew, weekend dip, baseline order
handling) are a separate pass 5, to be pre-registered in its own plan note before any change (plan section 8) and are not
part of this amendment. Marks: (V) verified from a file in the repository; (U)
unverified.

### Context

- Owner, 2026-12-05: "We should have a quality data generated to make the event
  look production level." 18.6 (silver, data quality) builds its columns from
  this contract, and the 18.9 sealed run freezes it.
- (V) The payload keys are `message_id, end_to_end_id, amount, currency,
  debtor_agent, creditor_agent, debtor_account, creditor_account,
  remittance_text`. pacs.002 adds `status, reason_code`
  (`transform/rtr/generate_rtr.py`, `_PACS_KEYS`).
- (V) The bronze key test compares rows with `g.ALLOWED_PAYLOAD_KEYS`, the
  generator's own set. A code change alone widens the contract and the test
  still passes.
- (V) The baselines read only `event_type, occurred_at, end_to_end_id,
  debtor_agent, creditor_account, amount, status`. A new key with a fresh hash
  label changes none of these values.
- (V) The calibration stop rule fired (PR #251). `calibration.json` stores the
  generator SHA-256, and a test holds the scores to the observed envelope.

### Decision

Add three keys to both message types. pacs.002 copies the pacs.008 values, as
the existing keys do. Envelope v1 (7 keys) and the `event_id` inputs do not
change.

| Key | Format | Rule | Leak safety |
|---|---|---|---|
| `uetr` | lowercase UUIDv4, 36 chars, `^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$` | `hex_of(base, i, "uetr", 32)` with version and variant bits set | Depends on the run seed and `i` only. Unique per payment (test). Not an `event_id` input. |
| `interbank_settlement_date` | ISODate `YYYY-MM-DD` | Toronto calendar date of the pacs.008 `occurred_at`, fixed offset -05:00 (V: Python zoneinfo America/Toronto, checked 2026-12-05, gives -04:00 at 2026-11-01T05:59Z and -05:00 at 06:01Z, so the offset is fixed in the window; the window 2026-11-23T00:00Z to 2026-12-07T00:00Z is 2026-11-22 19:00 to 2026-12-06 19:00 Toronto time, so settlement dates run 2026-11-22 to 2026-12-06). No rollover cutoff (the RTR cutoff is unverified, U). | A pure function of a visible field. |
| `purpose_code` | 4 uppercase letters from a fixed list, for example `SUPP, GDDS, SALA, RENT, BEXP, TRAD, OTHR` (weights per amount bucket) | Pick the code by the amount bucket that holds the final visible amount (amounts above the top bucket, up to 60,000, go in the top bucket), with a fresh `u(base, i, "purpose")` draw. | The code adds no information beyond the visible amount. A code tied to the pre-override bucket would leak the label, because fraud and pattern overrides replace the amount after the bucket draw. Chi-square test inside each final-amount bucket. |

Per-type key sets:

- pacs.008 (12 keys): `message_id, end_to_end_id, amount, currency,
  debtor_agent, creditor_agent, debtor_account, creditor_account,
  remittance_text, uetr, interbank_settlement_date, purpose_code`.
- pacs.002 (14 keys): the 12 pacs.008 keys plus `status, reason_code`.

(U) ISO 20022 types (UETR as `UUIDv4Identifier`, purpose as
`ExternalPurpose1Code`, `IntrBkSttlmDt` as `ISODate`) come from standard
knowledge, not from the Payments Canada RTR usage guide. Whether RTR makes UETR
mandatory is unverified. (U) The size estimate is about +100 bytes a row, about
+0.4 GB uncompressed per 4M-row run.

Decision 3: the sentence "envelope v1 plus the pacs subset and nothing else"
reads "envelope v1 plus the amended pacs subset and nothing else". The bronze key test then pins a literal key list copied
from this ADR, not the generator's own set.

Rejected, one line each:

- `instruction_id`: no consumer in 18.6 to 18.8.
- `charge_bearer`: a constant (`SLEV`) on a domestic rail.
- `debtor_name` and `creditor_name`: they need a new masking rule (an ADR 0025
  Decision 7 amendment), carry a real-person risk, and no tool may select them
  (Decision 8).
- `acceptance_datetime` on pacs.002: it equals the pacs.002 `occurred_at` and
  tempts a later delay effect in a second column.
- Option A, no amendment: gives up a settlement date for 18.6 reconciliation
  and the tracking id a bank analyst expects.

### Consequences

- 18.6 gets three more silver columns and three more data quality checks:
  `not_null` on all three, `unique` on `uetr` per `event_type`,
  `accepted_values` on `purpose_code`, and a settlement date range check.
- 18.7 and 18.8 inputs are unchanged. The rules do not use `purpose_code`. The
  agent tools stay aggregate-only and never return `uetr`.
- Baseline scores stay byte-identical and `calibration.json` gets a new generator
  hash and nothing else (expected; tested in the generator PR, see adr-status.md).
- Cost: cents of S3, $0 idle (U). ADR 0025 and the Decision 11 envelope are
  unchanged.
- Given up: instruction id, charge bearer, names and acceptance time.

## Amendment (2026-12-07, Accepted): a pre-registered second model row (Amazon Ergo)

Status: Accepted (2026-12-07), as a design decision; the owner answered "Accept it now".
The outcome evidence closes at 18.11, as for the ADR itself. Build steps follow. The plan is
[2026-12-07-ergo-second-model-row.md](../plans/2026-12-07-ergo-second-model-row.md).
It adds a second model row to the Decision 8 model line and the Decision 9 eval,
and it raises the AI ceiling for 2026-12 only. It amends Decisions 10 and 11 and
[ADR 0025](0025-ai-operations-agents.md) decision 7 by name. The owner answered
the open questions on 2026-12-07 and the answers are applied. The IAM change is
stated here and is not made. Marks: (V) verified from a file in the repository;
(U) unverified.

### Context

- The question: should the triage eval add Amazon Ergo on Bedrock as a second
  row, with Claude Haiku 4.5 still primary? It must be settled now. 18.8 PR C
  freezes `FROZEN.json`, and a row added after the freeze is not pre-registered.
- (V) The model is Claude Haiku 4.5 through a `us.` profile, pinned in the report
  (Decision 8). The bar is at least 24 of 30 plus at most 1 false finding on the 5
  clean windows. The first pass is scored, the repeat covers 5 windows, and there
  is no best-of-N (Decision 9).
- (V) The cap is 20k tokens in and 1.5k out per investigation. The budget is
  $1.10 live plus $0.50 dev, $1.60 a month (Decision 10).
- (V) `agents/agent_eval/live.py` sets `MONTHLY_CEILING_USD = 2.0` (line 95, ADR
  0025 decision 7) and `DEFAULT_PREMIUM = 0.10` (line 102, marked UNVERIFIED in
  the code). (U) The premium is outside Decision 10's arithmetic.
- (V) `triage_run` takes `--profile-id` and `--region` with no defaults. The run
  code is model-agnostic. `FROZEN.json` is not built yet, so its model field can
  still become a list.
- (V) `terraform/envs/customer-kelvora/agent.tf` grants one profile: statements
  `InvokeProfile` (line 130) and `InvokeFoundationModelViaProfile` (line 139),
  the second with condition `bedrock:InferenceProfileArn`. `variables.tf` checks
  the `us.` prefix (line 23), but `routed_regions` (lines 38 to 44) checks only
  the Region-name pattern. It is not limited to US and CA.
- Ergo is an open-weight mixture-of-experts model, 1.1T parameters and 55B active,
  at $1 in and $3 out per million tokens, with US and Global cross-Region inference,
  announced 2026-12-01 (secondary sources, 2026-12-07). (V, read 2026-12-14 from
  https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html):
  the `us.amazon.ergo-1.0` profile exists; the valid source Regions are us-east-1,
  us-east-2, us-west-1 and us-west-2, and ca-central-1 is not one; in-Region
  inference is not supported; Converse and client-side tool use are supported; the
  US CRIS price is $1.10 in and $3.30 out, which is the $1.00 and $3.00 Global price
  plus the 10% premium. (U) Still unknown: the routed Regions, which the page gives
  as a snapshot to confirm by the smoke; determinism at temperature 0; and the
  Bedrock data terms. The page states zero data retention and zero operator access;
  this is unproven. The Haiku price of $1 and $5 is also unverified.
- (U) Worst-case cost with the 10% premium (the Haiku price is unverified; the Ergo price and premium are (V), see above). Ergo per investigation:
  (20,000 x $1 + 1,500 x $3) / 1,000,000 = $0.0245, times 1.1 = $0.027. For 35
  windows: $0.94. A 2-window smoke adds about $0.05. Haiku live: 40 x $0.03025 =
  $1.21. Haiku live plus Ergo is $2.20 before dev spend, which breaks the $2
  month.
- Owner answers, 2026-12-07: (a) a second row, not a replacement; (b) a `us.`
  profile whose routing may include US Regions is acceptable for Ergo, as for
  Haiku, because tool output is aggregate-only (issuer names p01 to p08 and
  times), and `global.` profiles stay refused; (c) Greenlight is out of scope, and
  a read-only spike is queued after E1-Core; (d) raise the AI ceiling from $2 to
  $3 for 2026-12 only; (e) Ergo runs the first pass only, with no repeat.

### Decision

Options. A: same session, December ceiling $3, Ergo first pass only, run cap
$1.00 (chosen). B: same session, ceiling kept at $2, Haiku dev cut to $0.20
(rejected: the worst case, $1.21 + $0.20 + $0.94 + $0.05 = $2.40, still breaks
the month by about $0.40, and the ledger
could stop Ergo part way, so the row would be unfair). C: Ergo in January
(rejected: it keeps gold and the windows alive after the 18.9 teardown, which
breaks the $0-idle rule and delays publishing the truth and the salt). D: no Ergo
row (rejected by the owner).

1. **Pre-registration.** Before the `e1-prompt-freeze` tag, `FROZEN.json` holds
   `models: [{row: primary, profile_id, model_id, source_region, routed_regions,
   price_in, price_out, max_usd}, {row: secondary, ...}]`, and the hash covers the
   list. Both rows use the same prompt v1, tool specs, scorer, token caps,
   temperature 0, one attempt, the same 35 windows and the same bar. There is no
   re-calibration and no per-model prompt. After the `e1-prompt-freeze` tag,
   `triage_run` refuses a profile id that is not in `FROZEN.json` (dev and smoke
   runs before the freeze are allowed). If the Ergo profile id is unknown at the freeze, the
   row is dropped and is never added later.
2. **Primary.** Haiku is the E1 agent, and only its row decides pass or miss
   against the bar. The Ergo row is scored against the same bar and labelled
   "secondary, not the E1 result". If Ergo scores higher, the report says so and
   Haiku stays primary for E1. A model switch needs a new decision and a new
   sealed set, because this set is spent. Both rows run before either is scored.
   No model choice is made after scores are seen.
3. **Profile check** (read-only, before the freeze). Run
   `aws bedrock list-inference-profiles` and `get-inference-profile`. For Ergo,
   run them from `us-east-1` only: ca-central-1 is not a valid source Region for
   Ergo (V, AWS model card, read 2026-12-14). Record the Ergo `us.`
   profile id, the source Region and each destination model ARN (the routed
   Regions). Refuse the row if no `us.` profile exists, if only `global.` exists,
   or if any route is outside `us-*` or `ca-*`.
4. **Cost.** The Ergo price is read from the Bedrock price list before the freeze
   and recorded in `FROZEN.json`. The Ergo run is the first pass only (35
   windows) with `--max-usd 1.00`. The dev smoke is at most 2 dev windows and
   $0.06. The AI ceiling is $3 for 2026-12 and $2 from 2027-01. This amends ADR
   0025 decision 7 and Decisions 10 and 11 of this ADR by name. If the verified
   worst case times 35 is above $1.00, the row drops. The Decision 10 abort rules
   (first client error, `.ai-off`, the ledger refusal) apply to both rows. A
   stopped Ergo row (ledger, `.ai-off` or a client error) is published as
   stopped, with each remaining window a miss (the Decision 9 rule).

   New numbers, (U) at unverified prices and with the 10% premium. Decision 10
   worst case for the month: Haiku live $1.21 + Haiku dev $0.50 + Ergo smoke
   $0.06 + Ergo run $1.00 = $2.77, under $3. The Ergo smoke sits outside the
   $0.50 Haiku dev budget, as its own line. The $1.25 live-sweep cap stays for
   Haiku only. Decision 11: Bedrock up to $3, so the E1 total is about $4
   against the $20 stop. The dated December owner OK, recorded in
   [adr-status.md](../adr-status.md) at acceptance and before the first E1 apply,
   reads "AI $3 inside it" in place of "AI $2 inside it".
5. **Smoke.** It runs during the PR C dev run, before the freeze. Its only
   outcomes are keep or drop. It cannot change the prompt or the tools.
6. **Disclosure in the E1 report.** Two rows, with Haiku named primary. Pinned
   model ids, profile ids, source Region and routed Regions for each. Ergo has no
   Canadian route: its masked aggregate tool output goes to us-east-1 and the other
   US destination Regions (the routed Regions are a snapshot, confirmed by the smoke run); Haiku routes include ca-central-1. Prompt v1
   was tuned on the Haiku dev run, a known bias against Ergo. AWS benchmark claims
   are self-reported and are not evidence. Both rows are published in full, with
   misses and stops, and no cherry-picking. The salt and the truth are published
   only after both rows are scored. A dropped row is reported with its reason.
7. **IAM change (stated only, not made here).** A separate Terraform PR in
   `agent.tf` and `variables.tf`, with an Opus security pass. New variables:
   `secondary_inference_profile_id` (regex `^us\.`),
   `secondary_bedrock_source_region` (must be `ca-central-1` or `us-east-1`, as
   Decision 8), and `secondary_routed_regions` (each Region
   must match `^(us|ca)-[a-z]+-[0-9]$`). Statement `InvokeSecondaryProfile`:
   `bedrock:InvokeModel` on the Ergo inference-profile ARN in the source Region.
   Statement `InvokeSecondaryModelViaProfile`: `bedrock:InvokeModel` on
   `arn:...:bedrock:<r>::foundation-model/<ergo model id>` for each routed Region,
   with `StringEquals bedrock:InferenceProfileArn` set to the Ergo profile ARN.
   The model id is not derived with `trimprefix("us.")`; it is verified from the
   profile's model ARNs. The Haiku statements do not change. No wildcard and no
   admin grant. The E1 admin policy and the `cerberus-ops-agent` role are checked
   for what they need (stated, not changed).

Amended by name: ADR 0025 decision 7 (the $2 ceiling is $3 for 2026-12 only);
ADR 0025 "User decisions (2026-11-08)" item 2 (the $2 monthly AI ceiling); ADR
0031 Decision 5 ("E1-Core has $20, with the $2 AI cap inside it"); and Decisions
10 and 11 above (the month total and the AI line). Decision 8 gains a
second row. Decision 9 keeps its bar and its first-pass rule for both rows.

### Consequences

- About $1 more one-time AI spend, and one more IAM grant inside a destroyable
  root.
- A second, pre-registered comparison, with the prompt-bias limit stated.
- Reversal triggers drop the row, not the eval: no US/CA-only `us.` profile; a
  Converse tool-use failure in the smoke run; a verified price above the cap; the
  Bedrock data terms allow use of prompts outside the request, or storage outside
  US/CA.
- Pillar view. Cost drives the $3 December ceiling. Security: a second scoped
  grant, with US and CA routing enforced in variable validation. Reliability of
  the evidence: pre-registration, no row cut by the budget, and both rows run
  before scoring. Operational Excellence: one CLI with `--row`. Performance Efficiency
  and Sustainability: nothing decisive. The tension is Cost (the $2 month)
  against the reliability of the evidence (no row cut by the budget). The ceiling raise
  settles it in favour of the evidence.
- Given up: a $2 ceiling in December; a repeat run for Ergo (so its determinism
  is not measured); a prompt that is fair to both models (prompt v1 was tuned on
  Haiku).
- Build steps after acceptance: (1) this docs PR; (2) the read-only profile and
  price check, results recorded in the plan with the account id masked; (3) the
  Terraform PR with an Opus security pass (the plan shows 2 statements and 3
  variables; validation rejects a `global.` id and an `eu-` Region); (4) the 18.8
  PR C additions (the `FROZEN.json` models list, a `--row` refusal, a records
  directory per row, a two-row report, a dated December ceiling in `live.py` with
  a test, the Ergo smoke; the Haiku frozen replay stays byte-identical and a test
  shows an unlisted profile is refused); (5) 18.9: the Haiku pass and repeat, then
  the Ergo pass, then score both, then publish (ledger total at most $3).
- Open items: the `Phases.md` 18.8 and 18.9 sub-bullets and `checkpoint.md` are
  updated by `/end-day`, not by this change. Unknowns (U): the Ergo routed Regions
  (a snapshot, confirmed by the smoke); the Haiku price and the 10% premium; Ergo
  determinism at temperature 0; the Bedrock data terms for an Amazon first-party
  model. The Ergo profile, sources, Converse tool use and price are (V) from the
  AWS model card, read 2026-12-14.

Status: Accepted (2026-12-07), as a design decision. The acceptance record is in
[adr-status.md](../adr-status.md); build steps follow and the outcome evidence closes at 18.11.

## Consequences

Each action names an owner phase and a trigger.

**Good**

- Processing stays in Canada, at $0 idle, with no new compute.
- A measured eval with the bar fixed first, and a published miss.
- The 13.5 debt stays at two jobs.
- Teardown is complete, including the agent role and the log groups.

**Given up**

- No Spark in E1.
- Inference runs in a Region that AWS picks from us-east-1, us-east-2, us-west-2 and ca-central-1; it cannot be pinned to Canada..

**Honest limits**

- Inference runs in a Region that AWS picks from us-east-1, us-east-2, us-west-2 and ca-central-1; it cannot be pinned to Canada. Inputs are masked aggregates.
- Terraform state metadata for the customer root is in `us-east-1`.
- The laptop holds the generator output and the truth.
- All data is synthetic, and the rules and the labels share an author.
- n = 30, so one miss moves the score by 3.3 points.
- Client p99 includes the laptop's internet round-trip time.
- Prices are (U).

**Actions**

1. *Non-current expiry PR.* A separate `dev-standing` change, Sonnet-reviewed, CI
   applied. Phase 18, before the exception is recorded. *Trigger:* before 2026-12-07
   or before the first E1 apply, whichever is first.
2. *Record the December exception in `adr-status.md`.* Owner, Phase 18.
   *Trigger:* action 1 landed, and before the first E1 apply. No E1 apply runs
   before both. Design acceptance (below) also comes before 18.5, because 18.5
   builds the role that the ADR 0025 amendment allows.
3. *Edit ADR 0025 Status.* Add the "Amended by ADR 0032" line above. Phase 18.
   *Trigger:* ADR 0032 is accepted.
4. *Reword 13.5 and note 13.1 in `Phases.md`.* Phase 13. *Trigger:* ADR 0032 is
   accepted.
5. *Day-1 profile check.* O1: `get-inference-profile` from `ca-central-1`. If it
   fails, inference runs from `us-east-1` (Decision 8). Phase 18.3. *Trigger:* day 1.
6. *Verify dbt-athena `merge` for silver and fix the incremental filter.* Phase
   18.6. *Trigger:* the first silver build.
7. *Revisit this ADR* if the day-1 profile check fails, if the bar is missed (the
   miss is published and does not change the bar), or if E1-Plus is decided. Phase
   18.10 or 18.11. *Trigger:* the first of those.
8. *Launch Day bronze retention.* The 300.97 GiB of old versions is removed by
   action 1. Phase 18. *Trigger:* the PR in action 1 lands.
9. *Fallback.* If the agent stalls by day 10, the agent and the eval move to
   E1-Plus (the fallback in the ADR 0031 plan). Phase 18.8. *Trigger:* day 10.
10. *E1 policy detached at teardown.* Owner, with the 18.9 teardown proof: detach
    `cerberus-admin-e1` from the admin user and remove its JSON from
    `iam/cerberus-admin/policies/`. *Trigger:* teardown.
11. *Service Quotas raise 10 to 20.* Owner: request the raise of "Managed
    policies per user" (free). Not requested yet. *Trigger:* before 18.5.

## Acceptance evidence (to complete at acceptance)

Acceptance has two stages.

- **Design acceptance, before 18.5.** Evidence: the precondition PR (bronze
  non-current expiry) has landed; the December exception is recorded in
  [adr-status.md](../adr-status.md); the IAM escalation question for 18.5 is
  answered (2026-12-03). 18.5 builds the role that the ADR 0025 amendment allows, so design
  acceptance must come first.
- **Outcome evidence, at 18.11.** The rows below close at the 18.11 Well-Architected
  ADR.

Gates. Gate 1 of the engagement plan needs the rules API and agent v0 to answer
one incident, so it sits after thin 18.7 and 18.8 slices, not at 18.6. Gate 1 on
2026-12-12 holds only if, by about 12-06, ADR 0032 design acceptance, the
precondition PR and the #234 and #235 merges are done. Before 12-12 the owner
also needs O1 and O2.

For [adr-status.md](../adr-status.md):

| Claim | Evidence | State on 2026-12-02 |
|---|---|---|
| Design accepted before 18.5 | precondition PR merged; exception recorded in `adr-status.md`; IAM escalation answered | done 2026-12-05: PR #246 merged, lifecycle rules read back; exception and evidence in `adr-status.md` (acceptance record 0032); IAM answered 2026-12-03. The Budgets limit is changed by hand on 2026-12-07 |
| IAM escalation answered | owner answers in "IAM answers (2026-12-03)" | answered 2026-12-03 (decision recorded); the policy review itself happens in 18.5 (Sonnet review, simulation, one Opus pass, owner paste) |
| E1 policy detached at teardown | `aws iam list-attached-user-policies --user-name cerberus-admin` no longer lists `cerberus-admin-e1`; its JSON is removed from `iam/cerberus-admin/policies/` | not tested |
| No truth in the data | 18.4 test: bronze keys equal the allowed set (envelope v1 plus pacs subset); `_manifest.json` has no seed or salt | not tested |
| Resident in Canada | `residency_check.py` output | not tested |
| Silver and gold correct | dbt and data-quality runs; reconciliation with breaks explained | not tested |
| Warm server p99 under 50 ms | k6 summary plus the CloudWatch p99 query | not tested |
| Eval bar | eval report; git order: prompt-freeze commit, owner salt chosen, sealed run, truth hash commit, eval report; bar scored on the first pass | not tested |
| Spend under the stop | the ledger and the Cost Explorer read | not tested |
| Old versions expired | `list-object-versions` on `payments_bulk/` after the PR | size measured (300.97 GiB); removal not done |
| Teardown leaves nothing | `terraform state list` empty; `head-bucket` 404 for each bucket; no `engagement=e1` resource in the tagging API; IAM `get-role` `NoSuchEntity` for `cerberus-kelvora-triage-agent` and `cerberus-kelvora-fraud-api`; `glue get-database kelvora` returns `EntityNotFound`; `athena get-work-group` returns not found for `cerberus_kelvora`; no `/aws/lambda/cerberus-kelvora*` log groups | not tested |

## Well-Architected

- Security: fictional data, masked aggregates only, no public endpoint, a
  read-only role destroyed with the root, and sealed truth outside AWS
  (Decisions 3, 5 and 8).
- Cost Optimization: the ceiling, the ledger and the precondition (Decisions 10
  and 11).
- Operational Excellence: one small PR per step, a bar fixed before the live
  eval, and a published miss (Decisions 9 and 12).
- Reliability and Performance Efficiency: they shape the wording of the p99 claims
  only (Decision 7).
- Sustainability: non-current expiry after 1 day in the customer root and about 7
  days on the generated prefixes (Decisions 5 and 11).

## Sources

| Claim | Status | Source |
|---|---|---|
| Check inference-profile destinations from each source Region | V | [Bedrock inference profiles support](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html) |
| Haiku 4.5 `us.` and `global.` profiles used from Canada | V (blog) | [AWS blog: cross-Region inference in Canada](https://aws.amazon.com/blogs/machine-learning/accelerate-generative-ai-innovation-in-canada-with-amazon-bedrock-cross-region-inference) |
| OSFI E-23 effective 2027-05-01 | V | [OSFI Guideline E-23](https://www.osfi-bsif.gc.ca/en/guidance/guidance-library/guideline-e-23-model-risk-management-2027) |
| RTR launch on 2026-11-09, phased access into 2027 | V (marked verified in the engagement plan, sources table; not re-read for this ADR) | [the engagement plan](../plans/2026-11-27-fde-engagements.md), citing https://thelogic.co/news/exclusive/payments-canada-rtr-phased-rollout/ |
| RTR ISO 20022 message set used by RTR | U (not read) | none |
| Bedrock, Athena, S3 and API Gateway prices in `ca-central-1` | U (not read) | none |
| S3 Standard about $0.023 per GB-month | U (from memory) | none |
| Bucket sizes by prefix, 2026-12-02 | V (read-only, owner machine; not committed) | owner read |

## Amendment (2026-12-19, Accepted): Bedrock source Region, Canada first, US fallback

Status: Accepted (2026-12-19) by the owner's answer, quoted below. The plan is
[2026-12-19-bedrock-source-region-fallback.md](../plans/2026-12-19-bedrock-source-region-fallback.md).
It amends Decision 8 (the model bullet), action 5 and action 7 of this ADR by name.
Earlier text is not rewritten. Marks: (V) verified from a file in the repository or
from a recorded run; (U) unverified.

### Context

- (V) Decision 8 has one fallback trigger: the day-1 `GetInferenceProfile` check from
  `ca-central-1`. A refused Converse call is not a named trigger. This gap is the reason
  for this amendment.
- (V) The first live dev run, 2026-12-19: Converse from `ca-central-1` returned
  `ValidationException: Operation not allowed`, with 0 calls and a settled cost of $0.
- (U) The cause of that refusal is not confirmed. It is probably an account-level quota
  or entitlement.
- (V) One `us.` call from `us-east-1` succeeded on 2026-11-28 (Context, above).
- (V) Decision 8 already allows a `us-east-1` fallback. This amendment adds a second
  trigger and a rule for the choice.
- (V) Haiku inference cannot be pinned to Canada. AWS picks from us-east-1, us-east-2,
  us-west-2 and ca-central-1 (AWS Bedrock Haiku 4.5 model card). E1 never claimed
  Canadian-only inference.
- (V) Ergo is US-only. Its valid source Regions are US Regions (amendment of 2026-12-07).
- (V) `agents/triage/freeze.py` accepts `ca-central-1` or `us-east-1` as `source_region` of the
  secondary row (`check_secondary`). No range check of the primary row's `source_region` was found.
  `terraform/envs/customer-kelvora/variables.tf` accepts any Region name for
  `bedrock_source_region` and `routed_regions`. The Terraform change comes in a later PR.
- (V) ADR 0039 says model inference is in US Regions. ADR 0025 and ADR 0031 set no Region.

The owner answered on 2026-12-19. The owner's words, verbatim:

> We will fall to USA only if we do not have access to Canada region. We should not stop building console with regions. Let's continue development in us region. Change in ADRs and I approve that by default and start the development.

### Decision

These sentences govern the Bedrock source Region for E1 and for the console.

1. The Bedrock source Region is `ca-central-1` when the account can call the model
   there. A US source Region is used only when `ca-central-1` is not available to the
   account. Not available means the `GetInferenceProfile` check fails, or Converse
   refuses the call with an account-level error (for example `ValidationException:
   Operation not allowed`).
2. The fallback is `us-east-1` with the `us.` profile. Its routed Regions are the US
   Regions that the Haiku 4.5 model card lists for a us-east-1 source (us-east-1,
   us-east-2 and us-west-2; us-west-1 is in the Ergo card only; unverified until the smoke
   run). A `global.` profile stays refused.
3. The choice is made per engagement. The engagement report and `FROZEN.json` name the
   source Region, the routed Regions and the reason.
4. Data at rest, Athena, Glue, Lambda and the API stay in `ca-central-1`. Only the
   prompt, the tool results and the model reply cross to the US. The tools return
   aggregates only: a fixed key allowlist, and the only strings are issuer names (p01 to
   p08), metric names and times (Decision 8; `agents/triage/rtr_tools.py`).
5. Reports claim that data at rest and processing are in `ca-central-1` and name the
   inference Region. Reports do not claim Canadian-only inference. A real Canadian bank
   would need its own approval for US inference.
6. Terraform: `bedrock_source_region` accepts only `ca-central-1` or a US Region (`us-east-1`
   is the one used).
   `routed_regions` accepts only `us-` or `ca-` Regions. The grants stay two statements.
   The values are set with `TF_VAR_` only. The owner runs `make customer-plan`, reads the
   plan, then runs `make customer-apply`.
7. The console investigator Bedrock adapter (ADR 0039, step 21.11e) reads its Region from
   config. The default is `us-east-1` until Canada access is confirmed. The same
   Canada-first rule applies.
8. `residency_check.py` adds a line `inference_region_declared`. It reads the
   `source_region` values of the primary and secondary rows from
   `agents/triage/FROZEN.json`, prints them, and passes for `ca-central-1`, or for
   `us-east-1` with a reason recorded in the report. It does not count toward data
   residency.
9. Revert: when the owner confirms Canada access (a root-console quota check or one
   successful Converse call from `ca-central-1`), the next engagement and the next console
   config go back to `ca-central-1`. A dated note under this amendment records the switch.
   A frozen E1 run is not relabelled. Default, not yet confirmed by the owner: a frozen run is
   not repeated for the new Region.

### Consequences

- The build continues on a path the account has used before. No new resource is added,
  and the idle cost stays $0.
- (U) E1 Haiku inference likely has no Canadian route from `us-east-1`. Reports say so.
- (U) The cause of the refusal may be account-wide. One smoke call comes first. The plan
  books a worst case of about $0.03 (plan figure, unverified price).
- Given up: a Canadian-only inference claim for any engagement or console run that uses
  the US source Region.
- Amends by name: ADR 0032 Decision 8 (the model bullet), action 5 and action 7. Pointer
  only: ADR 0039 Status.

Unverified (U), listed for the owner:

- The routed Regions of the `us.` Haiku profile from a us-east-1 source (us-east-1, us-east-2
  and us-west-2 on the model card) until the smoke run confirms them.
- Whether `GetInferenceProfile` from `ca-central-1` passes for this account. The
  2026-12-05 read was denied for `cerberus-admin`, so it is not known.
- The cause of the 2026-12-19 refusal.
- The Haiku price used in Decision 10.
