# Kelvora Digital Bank (fictional): RTR participant readiness, engagement report

> **Draft only. Do not publish.** This draft is not to be published until the owner salt and the sealed truth are released (ADR 0032 Decision 3 and the amendment of 2026-12-07, Decision 6, src: docs/adr/0032-e1-rtr-participant-readiness.md), and until the O1 name check is done (src: docs/engagements/e1-rtr/brief.md, Open owner checks). The live runs have not happened. Every number is either a repo fact with its source on the same line, or a placeholder for a live result.

Kelvora Digital Bank (fictional) is a fictional federally regulated digital bank. It plans to join Canada's Real-Time Rail (RTR) in a later 2027 access wave (src: docs/engagements/e1-rtr/brief.md, Customer). This is the case study for engagement E1 (src: docs/engagements/README.md).

Context, real events only. The RTR launched on 2026-11-09, with phased access into 2027 (src: docs/plans/2026-11-27-fde-engagements.md, Sources table; V, the news sites were not re-read for this draft). OSFI Guideline E-23 takes effect on 2027-05-01 (src: docs/plans/2026-11-27-fde-engagements.md, Sources table, which marks the date UNVERIFIED; docs/adr/0032-e1-rtr-participant-readiness.md cites the OSFI page as V; U, because the page was not re-read for this draft).

## The customer and the ask

Kelvora Digital Bank (fictional) has a batch-era data stack and no 24/7 operations. Its board worries about fraud on irrevocable instant payments (src: docs/engagements/e1-rtr/brief.md, Problem).

The bank asks for three things (src: docs/engagements/e1-rtr/brief.md, Problem):

- RTR payment data landed and reconciled.
- A fraud score on every payment inside a latency budget.
- Fast diagnosis of issuer-side incidents.

All payments, incidents and participant IDs are synthetic. No real bank is a customer, and no logo is used (src: docs/engagements/e1-rtr/brief.md, Customer).

## Constraints

Residency, stated plainly. Data at rest is in ca-central-1 (V, design, src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 5 and Decision 6). The Terraform state metadata for the customer root is in us-east-1, and that is a stated limit (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 5).

Inference is not pinned to Canada. Haiku inference runs in a Region that AWS picks from us-east-1, us-east-2, us-west-2 and ca-central-1 (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 8 and Honest limits). Haiku may route in Canada. The day-1 profile check is still open (src: docs/adr/0032-e1-rtr-participant-readiness.md, action 5), and the source Region may be us-east-1 (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 8).

The second model row, Ergo, has no Canadian route. Its masked tool output goes to us-east-1 and the other US Regions (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 6).

Inputs to the model are masked aggregates. The tools never select remittance text (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 8).

Money. The E1-Core stop is $20 of attributable spend. The AI cap is $3 inside it for December 2026 only (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 4). The December budget alert is $40 (src: docs/adr-status.md, December exception; docs/adr/0032-e1-rtr-participant-readiness.md, Decision 11).

Teardown. The root tears down to zero dollars, and there is no public endpoint (src: docs/engagements/e1-rtr/brief.md, Constraints). The fraud API uses IAM (SigV4) authorisation, so it is not public (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7).

## What was built

The scope is in ADR 0032 Decision 1. The code is in the repository. The live runs are not done (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 1).

- A seeded, deterministic `rtr` generator for envelope v1 events with a pacs.008 and pacs.002 subset (src: transform/rtr/generate_rtr.py; docs/adr/0032-e1-rtr-participant-readiness.md, Decision 2).
- The customer root, `terraform/envs/customer-kelvora`, with its own buckets, Glue database, Athena workgroup, Lambda and API (src: terraform/envs/customer-kelvora/).
- Silver and gold dbt models in `transform/dbt_rtr`, with data-quality checks, reconciliation and a residency check (src: transform/dbt_rtr; transform/rtr/reconcile.py; transform/rtr/rtr_data_quality.py; transform/rtr/residency_check.py).
- A rules fraud API behind API Gateway with IAM authorisation (src: terraform/envs/customer-kelvora/fraud_api.tf; docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7).
- A triage agent v0 with five fixed Athena tools and a capped model loop (src: agents/triage/rtr_tools.py; Makefile, triage). The Lambda log-statistics tool is not in v0, which deviates from ADR 0032 Decision 8 (src: docs/plans/2026-12-05-18-8-triage-agent-eval.md, Owner answers).

## How the eval was made fair

The bar was fixed before any live call. At least 24 of 30 sealed incidents must have the right issuer and start time within 5 minutes. At most 1 false finding is allowed on the 5 clean windows (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 9).

The prompt, the tools, the scorer and the model rows are frozen before the sealed run. The freeze uses the `e1-prompt-freeze` tag and `FROZEN.json` (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 1; Makefile, triage-freeze).

The labels are sealed. The truth file stays on the laptop and is never written to AWS. Its SHA-256 is committed before the live eval (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 3).

The git order is fixed: the prompt-freeze commit, then the owner salt, then the sealed run, then the hash commit, then the eval report (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 3).

Two model rows run on the same 35 windows with the same bar. Haiku is the primary row and decides pass or miss. Ergo is the secondary row and is scored against the same bar. Both rows run before either is scored (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 2).

There is no best-of-N run. A stopped or incomplete investigation counts as a miss, and a miss is published (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 9).

The salt and the truth are published only after both rows are scored (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 6).

The known bias is stated. The prompt was tuned on the Haiku dev run, and Ergo ran a first pass only, with no repeat (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 6 and Consequences).

## Results

The full results are in [eval-report.md](eval-report.md). This section only links to it.

[[LIVE: results summary, eval-report.md generated block]]

## What missed

[[LIVE: what missed, the misses and stops of both rows in eval-report.md]]

## Cost

The estimate before the run was about $4 of attributable spend against the $20 stop (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 4). The Haiku price is unverified (U). The Ergo price was read from the AWS model card on 2026-12-14 (V). The total replaces the earlier estimate of about $3 in ADR 0032 Decision 11 (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 4).

Actual cost: [[LIVE: cost, Cost Explorer filtered by the engagement=e1 tag, and the 17.6 ledger]]

Cost per million payments: [[LIVE: cost_per_million_payments, the Cost Explorer total divided by the payments in the sealed run]]

## Teardown

The teardown proof is the empty check after the destroy (src: docs/engagements/e1-rtr/o3-fraud-api-runbook.md, step h).

[[LIVE: teardown, make customer-check output after make customer-destroy]]

## What I would do next

- E1-Plus is a separate decision with its own ceiling (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 12).
- A read-only Greenlight spike follows E1-Core (src: docs/plans/2026-12-07-ergo-second-model-row.md, owner answer (c)).
- The handoff pack lists the known limits, the non-claims and the return triggers for Phase 13 and Phase 15 (src: docs/engagements/e1-rtr/handoff-pack.md).

## Sources

| Claim | Status | Source |
|---|---|---|
| Kelvora Digital Bank is fictional | V | docs/engagements/e1-rtr/brief.md, Customer |
| Kelvora is not a real company name | U | docs/engagements/e1-rtr/brief.md, Sources (web search only; CIPO, OSFI and Payments Canada not reached) |
| RTR launched 2026-11-09, phased access into 2027 | V | docs/plans/2026-11-27-fde-engagements.md, Sources table (not re-read for this draft) |
| OSFI E-23 effective 2027-05-01 | U | docs/plans/2026-11-27-fde-engagements.md marks it UNVERIFIED; ADR 0032 cites the OSFI page as V, not re-read |
| The three asks | V | docs/engagements/e1-rtr/brief.md, Problem |
| Data at rest in ca-central-1 (design) | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 5 and Decision 6 |
| State metadata in us-east-1 | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 5 |
| Inference Region picked by AWS, not pinned to Canada | V | docs/adr/0032-e1-rtr-participant-readiness.md, Honest limits |
| Ergo has no Canadian route | V | docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 6 |
| $20 E1-Core stop; $3 AI cap for December 2026 | V | docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 4 |
| Estimate about $4 total (replaces about $3) | V (the amendment); U (prices) | docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 4 and Decision 11 |
| Fraud API is IAM-authorised, not public | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7 |
| Eval bar: 24 of 30; at most 1 false finding on 5 clean windows | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 9 |
| Prompt freeze and two model rows | V | docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decisions 1 and 2 |
| Sealed truth stays on the laptop; hash before the live eval | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 3 |
| Salt and truth published after both rows are scored | V | docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 6 |
| Lambda log-statistics tool dropped in v0 | V | docs/plans/2026-12-05-18-8-triage-agent-eval.md, Owner answers |
| Prices unverified | U | docs/adr/0032-e1-rtr-participant-readiness.md, Honest limits |
| Teardown proof is the empty check | V | docs/engagements/e1-rtr/o3-fraud-api-runbook.md, step h |
