# 31. The FDE engagement program

Date: 2026-11-29

## Status

Accepted (2026-11-30). This is the Phase 18.1 ADR. It amends
[ADR 0025](0025-ai-operations-agents.md) (decisions 2 and 10) and the
2026-11-12 amendment of [ADR 0021](0021-pipeline-status-and-alerting.md), both
by name and in part. It extends the dated budget exception pattern of
[ADR 0030](0030-launch-day.md) (Decision 12) and keeps the Databricks stance of
[ADR 0027](0027-public-showcase.md) and [ADR 0028](0028-databricks-free-edition.md).
It does not mark any ADR Accepted. The owner decides acceptance. The facts and
the engagement it starts are in
[the engagement plan](../plans/2026-11-27-fde-engagements.md). The decision
record is in [the decision plan](../plans/2026-11-29-fde-engagement-program-adr.md).

Amended by [ADR 0036](0036-cerberus-product-ops-packs-incident-lab.md) (Accepted 2026-12-08): decisions 1 and 2. Decision 1 (the eight-artifact template) applies to engagements only; the packs and the Incident Replay Lab are product work under decision 2; "E3" is reserved for an optional later lab engagement with its own ADR.

## Context

The owner wants this repository to read as one story for Forward Deployed
Engineer (FDE) roles in Canada, with AI or cloud work. Until now new phases were
chosen one at a time. The engagement plan proposes customer-style engagements.
The first, E1, is a fictional federally regulated bank that joins Canada's
Real-Time Rail. Without a program rule, each engagement would repeat the same
arguments about scope, honesty and money.

Facts this ADR relies on:

- (V) ADR 0025 decision 2 sets the agent role order: 1 reviewer, 2 triage,
  3 pre-flight, 4 cost guardian, 5 data-quality analyst. Decision 10 places the
  agents in Phase 14. The AI spend cap is $2 a month, with a platform forecast of about $17.2
  (ADR 0025 Context, 2026-11-08, with the 8.10 take).
- (V) The ADR 0021 amendment of 2026-11-12 moved 14.2 to 14.4 to run directly
  after Phase 10 and reserved an AI review panel.
- (V) ADR 0030 Decision 12 is a dated exception: a $40 account ceiling, a $25
  attributable stop rule, a ledger, refusals and an end date of 2026-11-30.
- (V) 14.7 needs one run reviewed (which needs 14.4) and one run triaged. Phase
  18 delivers only the triage half.
- (V) Owner answers of 2026-11-29: the numbering is 0031 for the program, 0032
  for the E1 design, 0033 for the 17.10 Well-Architected ADR, and the next free
  number for the E2 multi-account ADR when it is written. December spend is
  approved at a $40 alert with a $20 attributable stop rule for E1-Core. It is
  recorded as a dated exception with ADR 0032, not here. 16.4 is parked with
  16.3.

Tensions: a broad roadmap against a clear story; a real-sounding customer
against honesty; a $20 guardrail against a $17 baseline.

## Decision

1. **Template.** Every engagement ships the eight artifacts in the engagement
   plan. Artifact 5, the platform proof (data quality, SLO, cost per unit and a
   teardown to $0), is mandatory. A phase without it cannot close.
2. **Selection rule (new work only).** New work must be FDE-relevant and
   Canada-relevant, and must show AI or cloud skill (plan section 2a). Work
   already on the roadmap keeps its place unless Decision 4 changes it.
3. **Honesty rules.**
   - Customers are fictional. Every mention says "(fictional)". A web search
     before day 1 confirms the name is not a real company. No real company or
     logo is a customer or appears in the data.
   - A real event appears only as context, with its year and date and a source,
     or the label UNVERIFIED.
   - Every engagement document ends with a sources table (claim, status,
     source).
   - Residency wording: data at rest in `ca-central-1`; inference in US Regions
     through a cross-Region inference profile; prompts masked.
   - Committed AI outputs are masked and cite evidence (ADR 0025 decision 7).
   - The employment-agreement check runs before each engagement opens. A failed
     check means the engagement does not open.
4. **Disposition of the roadmap.**
   - Continue: 9.2 close-out, 9.4, Phase 10, 14.3 (the base for the 18.8 eval)
     and the Phase 17 close-out.
   - Absorbed: 14.5 by 18.8; the triage half of 14.7 and the AI cost by 18.9.
   - Deferred: 14.4, 14.6, the review half of 14.7 and 14.8.
   - Parked: 9.6, 9.7, 11.2b onward, 12, 13, 15, 16.3 and 16.4.
   - Revisit triggers: each engagement's Well-Architected pass lists the
     parked items and returns any that pass Decision 2. 9.6 returns before any
     public command endpoint goes live (the 9.2 edge). Phase 11 returns if an
     engagement needs a partner engine. Databricks stays a partner engine,
     shown side by side and never ranked (ADR 0027 decision 7, ADR 0028).
5. **Budget.** Each engagement ADR sets a ceiling for attributable spend.
   E1-Core has $20, with the $2 AI cap inside it. A month above $20 needs the
   owner's dated OK in [adr-status.md](../adr-status.md): ceiling, stop rule,
   start and end date, and alert level. This is the ADR 0030 Decision 12
   pattern. The 17.6 ledger is reused: a baseline file, an entry before each
   apply, and a refusal when reported plus estimate plus next run exceeds the
   ceiling. Destroy is never refused. The alert returns to $20 after the read
   that closes the month. Exceptions never carry over. E1-Plus needs its own
   ceiling.
6. **Decisions and ordinary work.** These go through `/decision`: the program,
   each engagement design, E1-Plus (as an amendment to 0032), the E2
   multi-account decision (with an Opus security review), each phase's
   Well-Architected ADR, and any un-parking that changes an Accepted ADR.
   Ordinary work: briefs, generators, Terraform inside a decided design (S tier
   for IAM), evals, handoff packs and articles.
7. **Well-Architected.** One engagement is one phase. Each phase closes with a
   Well-Architected pass, an ADR and a Tool milestone, as today. The pass adds
   an eval line: the metric, the bar and a published miss.

## Amendment to ADR 0025

Amended by ADR 0031 (2026-11-29): decision 2. Role 2, failure triage, is built
first, as the E1 triage agent (18.8). It is built on the 14.2 core and the
14.3 eval. Roles 1 and 3-5 are deferred, and their order among themselves is
unchanged. Decision 10: triage is placed in Phase 18. Decisions 1 and 3-9 and
the $2 cap are unchanged. If ADR 0032 changes the trigger or the role for E1 (decisions 5 and 6), it
amends ADR 0025 by name. Region is set in ADR 0032.

## Amendment to ADR 0021 (the 2026-11-12 amendment)

D4 (Order) of that amendment is superseded in part. 14.2a/b, the IAM step and
14.3 keep their place. 14.4 no longer runs directly after 10.7; it is deferred.
14.5 and the triage half of 14.7 move to Phase 18. 14.6, the rest of 14.7 and
14.8 are deferred. The D3 panel stays, and its empty text stays true. D4 also kept 14.5-14.8
after Phase 13; Phase 18 overrides that part.

## Consequences

**Good**

- One story for the owner's target roles, built from engagements that each have
  a measured result.
- Honest claims: a fictional customer, sourced context and a published miss.
- Spend is gated by a ceiling, a ledger and a dated owner OK.

**Given up**

- The parked phases wait: 9.6, 9.7, 11.2b onward, 12, 13, 15, 16.3 and 16.4.
- Phase 14 stays incomplete.
- A month above $20 is a monthly exception, not a standing allowance.

**Risks**

- Scope creep. E1-Plus starts only after Core is published, and the gates cut
  scope to the fallback.
- Employer. A failed agreement check means the engagement does not open.
- Cadence. E1 needs at least 7 owner-only sessions. Dates move; scope does not
  grow.
- Public AI output. The masker and the validator run in CI on frozen samples.

**Revisit if**

- The cadence slips (E1-Core not published by its target date).
- The employer check fails.

## Well-Architected

- Cost: the ceiling and the ledger (Decision 5).
- Security: fictional data, masking and the employer check (Decision 3).
- Operational Excellence: the template and the gates (Decisions 1 and 7).
- Reliability, Performance and Sustainability are unchanged: this ADR adds
  nothing that runs while idle.
