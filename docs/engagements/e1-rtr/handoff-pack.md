# E1 handoff pack: Kelvora Digital Bank (fictional)

Draft dated 2026-12-17. Offline. The live runs have not happened, so this pack is not final. Every number is either a repo fact with its source on the same line, or a placeholder that names the command that will produce it. The placeholders must be filled, and the placeholders removed, before the pack is final (src: orchestration/check_e1_drafts.py, `--final`).

The customer is Kelvora Digital Bank (fictional), a fictional federally regulated digital bank. It plans to join Canada's Real-Time Rail (RTR) in a later 2027 access wave (src: docs/engagements/e1-rtr/brief.md, Customer).

This pack is artifact 7 of the engagement template (src: docs/plans/2026-11-27-fde-engagements.md, section 2).

## Runbook index

The owner runs every step. CI does not run these targets, and neither `make verify` nor an agent runs them (src: docs/engagements/e1-rtr/o3-fraud-api-runbook.md, header).

The fraud API steps are in the [O3 runbook](o3-fraud-api-runbook.md). That runbook covers `make fraud-package`, `make fraud-k6-warm`, `make fraud-k6-cold` and `make fraud-latency` (src: docs/engagements/e1-rtr/o3-fraud-api-runbook.md, Steps).

The other targets, with the one-line help text from the Makefile:

- `make rtr-upload`: copies the part files of a run to the bronze bucket, then the manifest last. Owner-run, AWS write (src: Makefile, rtr-upload help).
- `make rtr-load`: checks the bronze files against the manifest. Owner-run, read-only. Writes the run file only on a pass (src: Makefile, rtr-load help).
- `make rtr-silver`: dbt build of the silver model. Owner-run, AWS write. Refuses unless rtr-load passed (src: Makefile, rtr-silver help).
- `make rtr-gold`: dbt build of the gold marts. Owner-run, AWS write. Refuses unless rtr-load passed (src: Makefile, rtr-gold help).
- `make rtr-dq`: live data-quality checks on silver and gold. Owner-run, read-only. Exit 3 on any violation (src: Makefile, rtr-dq help).
- `make rtr-reconcile`: reconciles manifest, bronze, silver and gold. Owner-run, read-only. Writes a counts-only JSON file (src: Makefile, rtr-reconcile help).
- `make rtr-residency`: checks that the E1 data stays in ca-central-1. Owner-run, read-only (src: Makefile, rtr-residency help).
- `make customer-plan`: init, plan and a Region check of the customer root. Read-only, applies nothing (src: Makefile, customer-plan help).
- `make customer-apply`: applies the saved, checked plan. AWS write. Refuses a stale plan (src: Makefile, customer-apply help).
- `make customer-destroy`: destroys the customer root, the teardown to zero dollars. AWS write. Run `make customer-check` after it (src: Makefile, customer-destroy help).
- `make customer-check`: counts resources tagged `engagement=e1` in every Region. Read-only. Exit 1 on any leftover (src: Makefile, customer-check help).
- `make triage`: triages one window, `FINDING=<window id>`, with the Athena tools and the capped model loop. Local and fail-open (src: Makefile, triage help).

## Platform proof

The platform proof is mandatory for every engagement (src: docs/plans/2026-11-27-fde-engagements.md, section 2, artifact 5). Each value below is a placeholder. Do not write a value here until its command prints it.

- dq_result: [[LIVE: dq_result, make rtr-dq RUN_ID=<run_id>]]
- reconciliation_counts: [[LIVE: reconciliation_counts, docs/engagements/e1-rtr/reconciliation-<run_id>.json written by make rtr-reconcile RUN_ID=<run_id>]]
- warm_p99: [[LIVE: warm_p99, make fraud-latency on the warm access log, runbook step e]] Target is server p99 under 50 ms, warm (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7).
- cold_init_p99: [[LIVE: cold_init_p99, make fraud-latency with INIT=1 on the cold REPORT lines, runbook step f]] Reported, not targeted (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7).
- client_p99: [[LIVE: client_p99, client_p99_ms in the summary of make fraud-k6-warm, runbook step d]] Reported, not targeted (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7).
- cost_per_million_payments: [[LIVE: cost_per_million_payments, Cost Explorer filtered by the engagement=e1 tag, divided by the payments in the run, checked against the 17.6 ledger]]
- teardown_proof: [[LIVE: teardown_proof, make customer-check after make customer-destroy]]
- policy_detached: [[LIVE: policy_detached, aws iam list-attached-user-policies --user-name <ADMIN_USER>, the E1 policy must not be listed]] (src: docs/adr/0032-e1-rtr-participant-readiness.md, Acceptance evidence).
- residency_result: [[LIVE: residency_result, make rtr-residency]]

Tag notes:

- Terraform sets `engagement=e1` in the provider default tags, so each taggable resource carries it (src: terraform/envs/customer-kelvora/provider.tf, default_tags).
- Cost Explorer and Budgets count the tag only after the owner activates `engagement` as a cost allocation tag in Billing. This is a manual owner step (src: terraform/envs/customer-kelvora/README.md, Owner-only steps).
- Activation is not retroactive (src: terraform/envs/customer-kelvora/budget.tf, header).
- The delay before activation shows in Cost Explorer is not stated in the repo (U).

## Known limits

Each limit below is checked against the honest-limits list in ADR 0032. The last items come from other repo files, and each one names its file.

- Terraform state metadata for the customer root is in us-east-1. The data is in ca-central-1, but the state is not (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 5 and Honest limits; V).
- The laptop holds the generator output and the sealed truth. The truth is never written to AWS (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 3 and Honest limits; V).
- All data is synthetic (src: docs/adr/0032-e1-rtr-participant-readiness.md, Honest limits; V).
- One author wrote both the fraud injection and the rules, so the rule scores are circular (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7 and Honest limits; V).
- The set has n = 30 incidents, so one miss moves the score by 3.3 points (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 9 and Honest limits; V).
- Client p99 includes the laptop's internet round-trip time (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7 and Honest limits; V).
- Prices are unverified (src: docs/adr/0032-e1-rtr-participant-readiness.md, Honest limits and Decision 11; U). The Ergo price and premium were read from the AWS model card on 2026-12-14 (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Context; V). The Haiku price is unverified (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Context; U).
- The RTR ISO 20022 usage guidelines were not read. The payload follows the public pacs.008 and pacs.002 structure only (src: docs/adr/0032-e1-rtr-participant-readiness.md, Context; U).
- The Lambda log-statistics tool is absent from triage v0. ADR 0032 Decision 8 names it, but the owner dropped it on 2026-12-05 (src: docs/plans/2026-12-05-18-8-triage-agent-eval.md, Owner answers; agents/triage/triage_report.py, DEVIATION; V).
- Inference runs in a Region that AWS picks from us-east-1, us-east-2, us-west-2 and ca-central-1. It cannot be pinned to Canada. Inputs are masked aggregates (src: docs/adr/0032-e1-rtr-participant-readiness.md, Honest limits; V).
- The day-1 `GetInferenceProfile` check from ca-central-1 is still open (src: docs/adr/0032-e1-rtr-participant-readiness.md, action 5; V). Until it runs, inference may run from us-east-1 (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 8; V).
- The second model row, Ergo, has no Canadian route. Its masked tool output goes to US Regions (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 6; V).
- The triage prompt was tuned on the Haiku dev run, so it may favour Haiku (src: docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 6; V).

## Not claimed

- RTR-scale throughput is not claimed (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7; V).
- Latency from a bank network is not claimed (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7; V).
- Model-grade fraud detection is not claimed. The fraud API is a rules scorer (src: docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7; V).
- No compliance claim is made. The E1 ADR and the E1 plan make none (src: docs/adr/0032-e1-rtr-participant-readiness.md and docs/plans/2026-11-27-fde-engagements.md, search on 2026-12-17; V).
- OSFI Guideline E-23 is framing only. The brief frames model risk on it (src: docs/engagements/e1-rtr/brief.md, Problem; V). The ADR does not use the word "framing". The E-23 effective date is unverified (src: docs/plans/2026-11-27-fde-engagements.md, Sources table; U).

## What I would do next

- E1-Plus is a separate decision with its own ceiling. It holds the gradient-boosted model, the model card, the E-23-style validation note, drift checks, held-out fault types, a real-data slice and the MCP server as a customer deliverable (src: docs/plans/2026-11-27-fde-engagements.md, section 4, Tiers; docs/adr/0032-e1-rtr-participant-readiness.md, Decision 12). E1-Plus is not started.
- A Greenlight spike is read-only and queued after E1-Core (src: docs/plans/2026-12-07-ergo-second-model-row.md, owner answer (c)). Its scope is not in the repo (U).
- E2 is a second AWS account and a cross-account deploy (src: docs/plans/2026-11-27-fde-engagements.md, section 5; docs/adr/0032-e1-rtr-participant-readiness.md, Decision 5).
- Phase 13 returns if ADR 0032 picks streaming ingest for `rtr`, or if a later engagement needs a stream. ADR 0032 Decision 12 puts streaming out of scope (src: docs/adr/0033-phase-17-well-architected-review.md, Decision 4; docs/adr/0032-e1-rtr-participant-readiness.md, Decision 12).
- Phase 15 returns when an engagement needs a public showcase, or when 11.2a-b closes (src: docs/adr/0033-phase-17-well-architected-review.md, Decision 4).

## Sources

| Claim | Status | Source |
|---|---|---|
| Runbook targets and their help text | V | Makefile help lines for each target |
| Fraud API steps and the warm and cold targets | V | docs/engagements/e1-rtr/o3-fraud-api-runbook.md |
| Platform proof is mandatory (artifact 5) | V | docs/plans/2026-11-27-fde-engagements.md, section 2 |
| Targets under 50 ms warm; cold and client p99 reported, not targeted | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7 |
| Teardown and policy detach rows | V | docs/adr/0032-e1-rtr-participant-readiness.md, Acceptance evidence |
| `engagement=e1` set in provider default tags | V | terraform/envs/customer-kelvora/provider.tf |
| Cost allocation tag activation is a manual owner step, not retroactive | V | terraform/envs/customer-kelvora/README.md; budget.tf |
| Activation delay | U | not in the repo |
| State metadata in us-east-1 | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 5 and Honest limits |
| Laptop holds the generator output and the truth | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 3 and Honest limits |
| Synthetic data; shared author; n = 30; 3.3 points per miss | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7, Decision 9 and Honest limits |
| Client p99 includes laptop round-trip time | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7 and Honest limits |
| Prices unverified; Ergo price read 2026-12-14 | U (prices); V (Ergo price) | docs/adr/0032-e1-rtr-participant-readiness.md, Honest limits, Decision 11, amendment of 2026-12-07 |
| RTR ISO 20022 usage guidelines not read | U | docs/adr/0032-e1-rtr-participant-readiness.md, Context |
| Lambda log-statistics tool dropped in v0 | V | docs/plans/2026-12-05-18-8-triage-agent-eval.md; agents/triage/triage_report.py |
| Inference Region chosen by AWS, not pinned to Canada | V | docs/adr/0032-e1-rtr-participant-readiness.md, Honest limits |
| Day-1 profile check still open | V | docs/adr/0032-e1-rtr-participant-readiness.md, action 5 |
| Ergo has no Canadian route; prompt tuned on Haiku | V | docs/adr/0032-e1-rtr-participant-readiness.md, amendment of 2026-12-07, Decision 6 |
| Not claimed: RTR scale, bank-network latency, model-grade detection | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 7 |
| No compliance claim | V | docs/adr/0032-e1-rtr-participant-readiness.md; docs/plans/2026-11-27-fde-engagements.md |
| OSFI E-23 is framing only | V (framing); U (effective date) | docs/engagements/e1-rtr/brief.md; docs/plans/2026-11-27-fde-engagements.md, Sources table |
| E1-Plus is a separate decision | V | docs/adr/0032-e1-rtr-participant-readiness.md, Decision 12; docs/engagements/e1-rtr/brief.md |
| Greenlight spike after E1-Core | V | docs/plans/2026-12-07-ergo-second-model-row.md |
| Greenlight spike scope | U | not in the repo |
| E2 second account | V | docs/plans/2026-11-27-fde-engagements.md, section 5 |
| Phase 13 and Phase 15 return triggers | V | docs/adr/0033-phase-17-well-architected-review.md, Decision 4 |
