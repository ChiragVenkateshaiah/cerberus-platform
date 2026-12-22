# E1 discovery brief: RTR participant readiness

Date: 2026-12-05. Program: [ADR 0031](../../adr/0031-fde-engagement-program.md).
Design: [ADR 0032](../../adr/0032-e1-rtr-participant-readiness.md) (Accepted
2026-12-05). Checklist: [engagements README](../README.md).

## Customer

Kelvora Digital Bank (fictional) is a federally regulated digital bank. It
plans to join Canada's Real-Time Rail (RTR) in a later 2027 access wave. All
data, payments, incidents and participant IDs in this engagement are
synthetic. No real bank is a customer and no logo is used.

## Problem

Kelvora (fictional) has a batch-era data stack and no 24/7 operations. Its
board worries about fraud on irrevocable instant payments. It asks for three
things:
- RTR payment data landed and reconciled.
- A fraud score on every payment inside a latency budget.
- Fast diagnosis of issuer-side incidents.

Model risk is framed on OSFI Guideline E-23 (effective 2027-05-01).

## Constraints

- Data at rest is in `ca-central-1`. Inference runs in a Region that AWS
  picks from us-east-1, us-east-2, us-west-2 and ca-central-1; it cannot be pinned to
  Canada (Claude Haiku 4.5, `us.` profile). Inputs are masked aggregates. Terraform state metadata for the customer root stays in
  `us-east-1` (a stated limit).
- Same AWS account, separate Terraform root `envs/customer-kelvora` and a
  separate read-only agent role. A second account is E2.
- E1-Core ceiling is $20 of attributable spend, with the $2 AI cap inside it.
  December 2026 has a dated owner OK (budget alert $40, E1 stop $20).
- The root tears down to $0. No public endpoint. Truth stays on the laptop.

## Success criteria

Agreed before any build. Numbers are from ADR 0032.
1. Payments land in bronze, silver and gold in `ca-central-1`. Reconciliation
   breaks are found and explained. A residency check passes.
2. Rules fraud API: warm server p99 under 50 ms. Cold-start p99 and client p99
   are reported, not targeted.
3. Triage agent: on 30 sealed incidents, issuer and start time (within 5
   minutes) both correct in at least 24 of 30. Every number is cited. At most 1
   false finding on 5 clean windows. A miss is published.
4. Cost per million payments and per agent investigation are reported.
5. Teardown proof: nothing left in the account, no `engagement=e1` resource.

## Out of scope

E1-Plus (gradient-boosted model, model card, drift, held-out fault types, real
data), a second account (E2), a UI, streaming, Databricks, provisioned
concurrency, Bedrock Guardrails and Agents, a public endpoint, and 14.4 and
14.6 (ADR 0032 Decision 12). Not claimed: RTR-scale throughput, latency from a
bank network, model-grade fraud detection.

## What ships

| # | Artifact | Core or Plus |
|---|---|---|
| 1 | This brief | Core |
| 2 | ADR 0032 (design) and the 18.11 Well-Architected ADR | Core |
| 3 | Terraform root `envs/customer-kelvora`, with the `rtr` generator and dbt silver and gold | Core |
| 4 | Rules fraud API and triage agent v0, eval report on 30 sealed incidents, baseline vs agent, failures shown | Core |
| 4 | Gradient-boosted model vs rules, precision/recall curve | Plus |
| 5 | Platform proof: data quality, SLO, cost per unit, residency check, teardown to $0 | Core |
| 6 | Demo of 2 to 3 minutes through the console terminal | Core |
| 7 | Handoff pack: runbook, known limits, what I would do next | Core |
| 7 | Model card, E-23-style validation note, drift checks | Plus |
| 8 | Engagement report (article) as a customer case study | Core |

E1-Plus is a later decision with its own ceiling. If the agent stalls by day
10, the agent and eval move to E1-Plus and a SQL anomaly detector is the baseline.

## Open owner checks

All open. None is ticked.
- O1: name and trademark search for Kelvora (fictional): CIPO wordmark (Kelvora, Kelvera,
  Kelvara, Velora), OSFI list, Payments Canada member list, GitHub and domain.
- Employer-agreement check (engagement does not open if it fails).
- Service Quotas raise of "Managed policies per user" from 10 to 20, before 18.5.
- Budgets alert to $40 by hand on 2026-12-07.
- Day-1 `get-inference-profile` check from `ca-central-1` (ADR 0032 action 5).

## Sources

| Claim | Status | Source |
|---|---|---|
| RTR launched 2026-11-09, phased access into 2027 | V (per the plan; not re-read for this brief) | https://thelogic.co/news/exclusive/payments-canada-rtr-phased-rollout/ and https://www.ibtimes.co.uk/canada-real-time-rail-instant-payments-launch-1831406 |
| OSFI E-23 effective 2027-05-01 | V | https://www.osfi-bsif.gc.ca/en/guidance/guidance-library/guideline-e-23-model-risk-management-2027 |
| Bedrock cross-Region inference serves requests from other Regions | V | https://docs.aws.amazon.com/bedrock/latest/userguide/geographic-cross-region-inference.html |
| Haiku 4.5 `us.` and `global.` profiles used from Canada | V (blog) | https://aws.amazon.com/blogs/machine-learning/accelerate-generative-ai-innovation-in-canada-with-amazon-bedrock-cross-region-inference |
| Haiku 4.5 inference Region is picked by AWS from us-east-1, us-east-2, us-west-2 and ca-central-1; it cannot be pinned to Canada | V (AWS Bedrock Haiku 4.5 model card; live `get-inference-profile` denied for `cerberus-admin`, so the day-1 check stays open) | AWS Bedrock Haiku 4.5 model card |
| RTR ISO 20022 message set used by RTR (payload follows public pacs.008 and pacs.002 only) | U (not read) | none |
| Kelvora is not a real company name | U (web search of real bank names 2026-12-02; CIPO, OSFI, Payments Canada not reachable) | ADR 0032 Context |
| AWS and AI token prices; the $17 a month standing forecast | U (not read; forecast) | none |
