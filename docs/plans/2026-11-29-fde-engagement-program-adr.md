# Plan: ADR 0031, the FDE engagement program (18.1)

Date: 2026-11-29. Planner: `/decision`. Result:
[ADR 0031](../adr/0031-fde-engagement-program.md) (Accepted 2026-11-30). Parent plan:
[FDE engagements](2026-11-27-fde-engagements.md).

## Goal

Set one program rule for every engagement, so each design ADR only adds its
own facts. The ADR also amends ADR 0025 and the 2026-11-12 amendment of ADR
0021 by name, because 14.5 ships while 14.4 is deferred.

## Decisions

- **D1 Template.** Every engagement ships the plan's eight artifacts. Artifact
  5 (platform proof: data quality, SLO, cost per unit, teardown to $0) is
  mandatory. A phase without it cannot close.
- **D2 Selection (new work only).** FDE plus Canada, plus AI or cloud (plan
  section 2a). Work already on the roadmap keeps its place unless D4 changes
  it.
- **D3 Honesty.** Customers are fictional and every mention says "(fictional)".
  A web search before day 1 checks the name. No real company or logo. A real
  event is context only, with year, date and a source or UNVERIFIED. Every
  engagement document ends with a sources table. Residency wording: data at
  rest in `ca-central-1`, inference in US Regions through a cross-Region
  profile, prompts masked. Committed AI outputs are masked and cite evidence
  (ADR 0025 decision 7). The employment-agreement check runs before each
  engagement opens.
- **D4 Disposition.** Continue: 9.2 close-out, 9.4, Phase 10, 14.3, Phase 17
  close-out. Absorbed: 14.5 by 18.8; the triage half of 14.7 and the AI cost
  by 18.9. Deferred: 14.4, 14.6, the review half of 14.7, 14.8. Parked: 9.6,
  9.7, 11.2b onward, 12, 13, 15, 16.3 and 16.4. Revisit: each Well-Architected
  pass lists parked items; 9.6 returns before any public command endpoint;
  Phase 11 returns if an engagement needs a partner engine (Databricks stays a partner engine,
  shown side by side and never ranked: ADR 0027 decision 7, ADR 0028).
- **D5 Budget.** Each engagement ADR sets an attributable ceiling. E1-Core is
  $20 with the $2 AI cap inside. A month above $20 needs the owner's dated OK
  in `docs/adr-status.md` (ceiling, stop rule, dates, alert level), the ADR
  0030 Decision 12 pattern. The 17.6 ledger is reused; destroy is never
  refused; the alert returns to $20 after the closing read; exceptions never
  carry over; E1-Plus needs its own ceiling.
- **D6 Decisions versus ordinary work.** `/decision` for the program, each
  engagement design, E1-Plus (an amendment to 0032), the E2 multi-account
  decision (with an Opus security review), each Well-Architected ADR and any
  un-parking that changes an Accepted ADR. Everything else is ordinary work.
- **D7 Well-Architected.** One engagement is one phase; it closes with a pass,
  an ADR and a Tool milestone. The pass adds an eval line: metric, bar and a
  published miss.

## Amendments

ADR 0025 decision 2: triage (role 2) is built first as the E1 agent (18.8),
on the 14.2 core and the 14.3 eval; roles 1 and 3-5 are deferred; decision 10
places triage in Phase 18. ADR 0021 amendment, D4: 14.2a/b, the IAM step and
14.3 keep their place; 14.4 is deferred; 14.5 and the triage half of 14.7 move
to Phase 18; 14.6, the rest of 14.7 and 14.8 are deferred.

## Risks

Scope creep (E1-Plus only after Core is published). Employer (a failed check
means no engagement). Cadence (at least 7 owner-only sessions; dates move,
scope does not grow). Public AI output (masker and validator in CI on frozen
samples).

## Owner answers (2026-11-29)

1. Numbering agreed: 0031 program, 0032 E1 design, 17.10 takes 0033, E2 takes
   the next free number when written.
2. December is approved at a $40 alert with a $20 attributable stop rule for
   E1-Core, recorded as a dated exception with ADR 0032 (not in ADR 0031).
3. Park 16.4 together with 16.3.
