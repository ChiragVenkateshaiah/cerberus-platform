# Plan: Cerberus as an FDE portfolio, with real-world events as customer engagements

Date: 2026-11-27, revised 2026-11-29. Status: Proposed (reviewed by Opus
2026-11-29; the program ADR is 0031). Planner: `/decision`. Follows Phase 17.

Owner direction (2026-11-27): target Forward Deployed Engineer (FDE) roles
first, AI Engineer second and Cloud Engineer (data and AI workloads) third,
for the Canadian job market. New work is framed as FDE engagements.

## 1. Thesis

> Cerberus is the data platform AI runs on, deployed the way an FDE deploys it.

Each event becomes an engagement with a fictional customer, with success
criteria agreed up front and an AI component with a measured evaluation. The
platform underneath (Terraform, medallion layout, data quality, SLOs, cost
discipline) is the proof that the AI is production-grade. It is not the
headline.

## 2. The engagement template

Every engagement ships all eight artifacts.

| # | Artifact | What a hiring manager reads in it |
|---|---|---|
| 1 | Discovery brief (1 page): customer, problem, constraints, success criteria, out of scope | scoping an ambiguous problem |
| 2 | ADR (next free number) | written trade-offs |
| 3 | Deployable module: one Terraform root | deploying into someone else's environment |
| 4 | AI component and eval report: labelled set, metrics, baseline vs AI, failure cases shown | AI quality measured like p99 |
| 5 | Platform proof: data quality, SLO, cost per unit, teardown to $0. Mandatory in every engagement, so reliability evidence ships each time | production discipline |
| 6 | Demo: 2 to 3 minute recording of the scenario end to end | communicating to a customer |
| 7 | Handoff pack: runbook, model card, known limits, "what I would do next" | leaving the customer self-sufficient |
| 8 | Engagement report (LinkedIn article) written as a customer case study | the story recruiters see |

Rules:
- **Customers are fictional and labelled so** (for example "Laurentide Digital
  Bank (fictional)"). No real company is named as a customer. No real bank or
  ISP appears in the data. No logos. Real events are cited only as context,
  with a source (see the table at the end).
- **"Their account":** E1 uses a separate Terraform root in the same AWS
  account, behind a separate "customer" IAM role. A second AWS account
  moves to E2 (section 5).
- **Labels come free:** the generators inject the faults and the fraud.
- **Employment agreement:** before any engagement opens, the owner checks that
  its domain does not conflict with the owner's employment agreement. This
  applies to all engagements.

## 2a. Target roles and the selection rule

| Order | Role | What leads the resume version | Proof every engagement carries |
|---|---|---|---|
| 1 | FDE (data/AI) | customer outcome | brief, deployment, demo, handoff |
| 2 | AI Engineer | eval numbers | labelled eval, baseline vs AI, failure cases |
| 3 | Cloud Engineer (data/AI workloads) | architecture, IaC, cost | Terraform module, security model, cost per unit, teardown proof |


**Selection rule (from 2026-11-27).** It applies to new work only. Work
already on the roadmap keeps its place unless section 6 says otherwise. A new
event, incident or concept enters Cerberus only if it meets both of:
1. **FDE:** it can be framed as a fictional customer with a real problem.
2. **Canada:** it is Canadian, or directly relevant to employers hiring in
   Canada (banks, payments, e-commerce, logistics, telecom, AI companies).

and at least one of:

3. **AI:** it carries an AI component whose quality can be measured with
   labels the generator produces.
4. **Cloud:** it exercises a cloud concept not yet shown (for example
   multi-region, cross-account, residency, edge, event-driven, private
   networking, cost controls).

Template artifact 5 stays mandatory either way.

## 3. The engagement roadmap

| # | Engagement (fictional customer) | Real event behind it (context only) | AI component and eval | Phase |
|---|---|---|---|---|
| E0 | Launch-day delivery for a game publisher | GTA VI release date 2026-11-19 (that the launch happened is unverified) | none | 17 |
| E1 | RTR participant readiness for a federally regulated digital bank joining Canada's Real-Time Rail (RTR) in a later wave | RTR launch 2026-11-09, phased access into 2027; a debit processing incident on 2026-02-05 (partly sourced) | rules fraud API (p99) and an incident-triage agent (root cause correct %, time to detect, hallucination rate) | 18 |
| E2 | Resilience assessment for the same customer, "month two"; second AWS account and cross-account deploy | a nationwide outage on 2022-07-08 (Rogers) (unverified); the AWS us-east-1 outage of 2025-10-20 (unverified) | diagnosis agent with read-only tools | 19 |
| E3 | Peak-season readiness for a Canadian merchant and 3PL | Shopify BFCM 2025: $14.6B; Canada Post share 62% to 26.7% (2019 to 2024) | ops copilot: text-to-SQL over gold with Athena guardrails | 20 |
| E4 | Real-time rail at India scale for a payment aggregator | UPI: 25.47 billion transactions in October 2026, about 800M a day | decline-reason analytics agent; UPI vs RTR comparison | 21 |
| E5 | Engagement and ranking for a streaming app | IPL 2027 (dates unverified; tentative 10 March to 15 May) | ranking model, NDCG@K offline, p99 online | 22 |
| E6 (optional) | Quick-commerce surge for a dark-store operator | none | demand forecast | only with public data |

E2 to E5 are directions, not commitments. Each is one phase, one at a time,
and ends with a Well-Architected pass and an ADR. E6 fails the Canada test and the
employment-agreement check; it stays out unless both change.

## 4. E1: RTR participant readiness (Phase 18)

**Discovery brief (draft).** *Laurentide Digital Bank (fictional)* is a
federally regulated digital bank. It joins Canada's Real-Time Rail in a 2027
access wave. It has a batch-era data stack, no 24/7 operations and a board
that worries about fraud on irrevocable instant payments. It asks for: RTR
payment data landed and reconciled, a fraud score on every payment within a
latency budget, and help diagnosing issuer-side incidents quickly. Model
risk is framed on OSFI Guideline E-23 (Model Risk Management). Its effective
date is UNVERIFIED and must be read from the OSFI site before it is cited.

**Success criteria (agreed up front):**
1. Payments land in bronze, silver and gold in `ca-central-1`. Reconciliation
   breaks are found and explained. A check shows that data at rest stays in
   `ca-central-1`.
2. The rules fraud API reports p99 latency with and without cold starts. The
   target is set in ADR 0032.
3. On 30 sealed injected incidents, the triage agent names the right issuer
   and start time (within 5 minutes) in at least 80% of cases, with every
   number in its summary traced to a query. A miss is still published.
4. Cost per million payments and per agent investigation are reported.
5. The customer root tears down to $0 (teardown proof).

**Residency, stated honestly.** Data at rest is in `ca-central-1`. Inference
runs in US Regions through a cross-Region inference profile (there is no
`ca.` profile), with prompts masked. The trade-off is written in ADR 0032.
See the Bedrock source in the last table.

**Components.**

| Component | In E1-Core? | Risk | Note |
|---|---|---|---|
| `rtr` generator with injected fraud and incidents, sealed truth table | yes | low | Phase 17.2 pattern; payload modelled on the public ISO 20022 credit-transfer structure |
| Customer root in `ca-central-1`, same account | yes | low to medium | new provider alias, Glue database and Athena workgroup |
| Silver, gold, reconciliation, data quality, residency check | yes | low | per-family silver debt grows to three, logged for Phase 13.5 |
| Rules fraud scoring API (API Gateway and Lambda), p99 by k6 | yes | medium | no provisioned concurrency |
| Triage agent v0 on the 14.2 core with Bedrock cross-Region inference | yes, v0 | medium to high | first LLM agent in the repo |
| Eval on 30 sealed incidents | yes | medium | report what is measured |
| Gradient-boosted model vs rules, model card, drift checks | E1-Plus | medium | needs iteration |
| Second AWS account, cross-account deploy, README deploy under an hour, thin UI | E2 | high | root steps, OIDC, state access |

**Tiers** (E2 takes the last table row and the resilience assessment).
- **E1-Core (the commitment):** the components marked "yes", a demo through
  the console terminal, and the engagement report.
- **E1-Plus (a separate later decision, with its own ceiling):**
  gradient-boosted model vs rules with a precision/recall curve, model card
  and E-23-style validation note, drift checks, held-out fault types, a
  real-data slice, the MCP server as a customer deliverable.
  Decided only after Core is published.

**Minimum publishable fallback** (if the agent stalls by day 10): publish the
data, reconciliation, rules fraud API, residency ADR and a deterministic SQL
anomaly detector as the triage baseline. The agent and eval move to E1-Plus.

**Tasks** (tiers per `.claude/commands/workflow.md`):

| # | Task | Tier |
|---|---|---|
| 18.0 | This plan saved; Phases.md, `docs/plan.md` and README get Phase 18 | T |
| 18.1 | ADR 0031: the engagement program (template, selection rule, honesty rules, phase disposition, budget policy). It amends ADR 0025 decision 2 and the ADR 0021 amendment of 2026-11-12, by name (section 6) | D (`/decision`) |
| 18.2 | ADR 0032: E1 design (customer role, residency and inference trade-off, ISO 20022 subset, fraud serving path, agent tools and limits, eval method, cost) | D (`/decision`) |
| 18.3 | Discovery brief `docs/engagements/e1-rtr/brief.md` | T |
| 18.4 | `rtr` generator, deterministic, labels in a sealed truth table | C |
| 18.5 | Customer root `envs/customer-laurentide` (`ca-central-1`), customer IAM role | S |
| 18.6 | Silver, gold, reconciliation, data-quality suite with residency check | C |
| 18.7 | Rules fraud API and k6 latency test | C |
| 18.8 | Triage agent v0 and eval harness (CI on a frozen sample). Whether the E1 agent uses cerberus-ops-agent or a new customer role is decided in ADR 0032; the security tier (S) covers its IAM (ADR 0025 decision 6) | C (S for its IAM) |
| 18.9 | Live run (owner): traffic, live eval on 30 incidents, teardown | none |
| 18.10 | Eval report, handoff pack, demo recording, engagement report | T |
| 18.11 | Well-Architected pass and ADR | D |

**Gates.**
- **Gate 0 (before E1 opens):** Phase 17 closed, and the 14.3a fixes merged.
  If not met, E1 starts when it is. The dates move; the scope does not grow.
- **Gate 1 (end of week 1):** a thin slice runs end to end in the customer
  root: generator, bronze, silver, one gold table, rules API, agent v0
  answers one incident. If not, cut the agent to the fallback.
- **Gate 2 (day 10):** first full eval run. Publish Core in week 2 whatever
  the score. Decide E1-Plus only after publishing.

**Day-1 checks** (owner, read-only or console, about 20 minutes):
- `aws bedrock list-inference-profiles --region ca-central-1`
- Lambda and API Gateway service quotas in `ca-central-1`
- the shared state backend is reachable for a `ca-central-1` root
- a web search to confirm the fictional bank's name is not real

**Budget (one budget).** E1-Core has a $20 ceiling. With the standing forecast of about $17 a month this does not fit inside a $20 month, so a month that goes above the guardrail needs the owner's explicit OK, as Phase 17 did; ADR 0031 records that policy. The Phase 17 exception is not extended automatically. The ADR 0025 AI spend cap of $2 stays; 30 Haiku triages cost about
$0.60 (estimate, to confirm in 18.9). E1-Plus is a separate later decision
with its own ceiling. Cost is tracked with the 17.6 ledger.

## 5. Why a second AWS account moves to E2

A second account needs Organizations setup, root-only steps, OIDC and state
access. E1-Core uses a same-account
"customer role" instead. The second account gets its own ADR (E2, the
multi-account decision; the next free number when written), and that ADR needs an Opus security review.

## 6. Disposition of the existing roadmap

E1 absorbs part of Phase 14:
- 14.5 (failure triage): delivered by 18.x (18.8).
- 14.7 (live check, AI cost): delivered by 18.x (18.9).
- 14.4 (run reviewer) and 14.6 (pre-flight rules) stay deferred.

ADR 0031 amends ADR 0025 decision 2 (role order: 1 reviewer, 2 triage) and
the ADR 0021 amendment of 2026-11-12 (Phase 14 header: 14.5-14.8 after Phase
13), by name, because delivering 14.5 while 14.4 is deferred changes that
order. ADR numbers: 0031 program, 0032 E1 design; E2 multi-account takes the next free
number when written (17.10 takes 0033).

Parked under the selection rule: 9.6, 9.7, 11.2b onward, 12, 13, 15, 16.3 and 16.4.
Phase 15 still lists 10.6 as a gate. 9.4 finishes (PRs #218, #219).

## 7. Schedule and gate 0

ADR 0030 was accepted on 2026-11-28 (#222). Gate 0 cannot pass on 2026-11-30.
Still open:
- 17.7 results document, 17.9 Cost Explorer read (Tuesday 2026-12-01), 17.10
  (ADR 0033)
- PRs #228, #229 and #230 (merge first)
- the 10.6 live runs

The 14.3a fixes are merged (#227). E1-Core starts about 2026-12-07; target
2026-12-20.

**Owner-only sessions** (at least 7; they set the pace):
1. the Bedrock check in `ca-central-1`
2. the first local apply of a new IAM role (ADR 0025 pattern)
3. the live traffic run
4. the live eval
5. teardown
6. ADR acceptance (0031, 0032)
7. publishing

## 8. Kickoff order

```
Week 1 (from 2026-11-30)
- Close Phase 17: 17.7, 17.9 (2026-12-01), 17.10.
- Merge PRs #228, #229, #230 and 14.3; run 10.6 live.
- /decision ADR 0031 (18.1).

Then
- /workflow 18.0; /decision 18.2 (ADR 0032)
- /workflow 18.3 to 18.8
- owner: 18.9 live run
- /workflow 18.10, then /decision 18.11
```

## Sources and status of claims

| Claim | Status | Source |
|---|---|---|
| RTR launched 2026-11-09, with phased access into 2027 | VERIFIED | https://thelogic.co/news/exclusive/payments-canada-rtr-phased-rollout/ and https://www.ibtimes.co.uk/canada-real-time-rail-instant-payments-launch-1831406 |
| A debit processing incident affected Interac debit on 2026-02-05 | PARTLY | https://isdown.app/status/tsys-merchant/incidents/530064-global-payments-system-incident-interac-debit-cards-processing-issue-rbc-tangerine-and-atb-banks-canada |
| GTA VI release date set to 2026-11-19 | VERIFIED | https://www.engadget.com/gaming/grand-theft-auto-vi-is-delayed-to-november-19-2026-211848530.html |
| The GTA VI launch took place | UNVERIFIED | none |
| Shopify BFCM 2025 sales of $14.6B | VERIFIED | https://www.shopify.com/news/bfcm-data-2025 |
| Canada Post parcel share fell from 62% (2019) to 26.7% (2024) | PARTLY | https://www.bnnbloomberg.ca/business/company-news/2025/07/07/private-delivery-firms-eye-bigger-market-share-as-strikes-plague-canada-post/ |
| UPI: 25.47 billion transactions in October 2026, about 800M a day | VERIFIED | https://www.freepressjournal.in/business/upi-transactions-hit-2547-billion-in-october-value-soars-to-3153-lakh-crore |
| IPL 2027 tentative dates, 10 March to 15 May | UNVERIFIED | https://www.newsx.com/sports/ipl-2027-dates-announced-bcci-secretary-devajit-saikia-reveals-major-schedule-change-tournament-could-start-on-march-10-236562/ |
| A nationwide Rogers outage on 2022-07-08 | UNVERIFIED | no source checked |
| AWS us-east-1 outage on 2025-10-20 | UNVERIFIED | no source checked |
| Bedrock cross-Region inference serves requests from other Regions | VERIFIED | https://docs.aws.amazon.com/bedrock/latest/userguide/geographic-cross-region-inference.html |
| OSFI Guideline E-23 effective date | UNVERIFIED | not read |
