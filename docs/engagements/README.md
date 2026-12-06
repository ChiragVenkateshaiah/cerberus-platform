# Engagements

Each engagement is one phase. The rules are in
[ADR 0031](../adr/0031-fde-engagement-program.md) (Accepted 2026-11-30). The
first plan is [the E1 plan](../plans/2026-11-27-fde-engagements.md).

## Checklist for every engagement

Complete each item before the engagement opens, and keep it true until it
closes.

- [ ] **Employer check.** The employment-agreement check is done and recorded.
      A failed check means the engagement does not open.
- [ ] **Fictional customer.** The customer is fictional. Every mention says
      "(fictional)". A web search before day 1 shows the name is not a real
      company. No real company or logo is a customer or appears in the data.
- [ ] **Real events.** A real event appears only as context, with its year and
      date and a source, or the label UNVERIFIED.
- [ ] **Sources table.** Every engagement document ends with a table of claim,
      status and source.
- [ ] **Residency wording.** Data at rest is in `ca-central-1`. Inference runs
      in a Region that AWS picks from us-east-1, us-east-2, us-west-2 and ca-central-1;
      it cannot be pinned to Canada. Inputs are masked aggregates.
- [ ] **AI output.** Committed AI outputs are masked and cite evidence
      (ADR 0025 decision 7).
- [ ] **Ceiling and ledger.** The engagement ADR sets a ceiling for
      attributable spend. The 17.6 ledger records an entry before each apply.
      A month above $20 needs the owner's dated OK in
      [adr-status.md](../adr-status.md). Exceptions never carry over.
- [ ] **Template.** The eight artifacts are planned. The platform proof (data
      quality, SLO, cost per unit, teardown to $0) is mandatory.
