# Plan: Bedrock source Region, Canada first with a US fallback (ADR 0032 amendment)

Date: 2026-12-19. Planned by the decision agent (Opus). Status: the amendment is Accepted by the
owner's answer of 2026-12-19.

## Owner answers

- 2026-12-19, verbatim: "We will fall to USA only if we do not have access to Canada region. We
  should not stop building console with regions. Let's continue development in us region. Change
  in ADRs and I approve that by default and start the development."
- Open question 1 (run the E1 Haiku row from us-east-1 now, or wait for the root-console quota
  check): run from us-east-1 now. This follows from the owner's words.
- Open question 2 (repeat a frozen run if Canada access is confirmed after the freeze): no. The
  report names the Region it used. Canada applies from the next engagement and the console. This
  is the plan's default; the owner can change it.

## Facts (sources in the ADR files)

- ADR 0032 Decision 8 already has a fallback: the agent calls from `ca-central-1` if the day-1
  `GetInferenceProfile` check passes, otherwise from `us-east-1`. Its only trigger is that check.
  A Converse refusal is not a named trigger. This gap is the reason for the amendment.
- The existing text already says Haiku inference cannot be pinned to Canada: AWS picks from
  us-east-1, us-east-2, us-west-2 and ca-central-1. E1 never claimed Canadian-only inference.
- The first live dev run (2026-12-19): Converse from `ca-central-1` returned `ValidationException`
  "Operation not allowed" with 0 calls and a settled cost of $0. The cause is not confirmed
  (probably an account-level quota or entitlement). The account made one `us.` call from us-east-1
  on 2026-11-28.
- Ergo is US-only already (ADR 0032 amendment of 2026-12-07).
- `agents/triage/freeze.py` already accepts a `source_region` of `ca-central-1` or `us-east-1`
  and routed Regions that match `^(us|ca)-`. `terraform/envs/customer-kelvora/variables.tf`
  accepts any Region name for `bedrock_source_region` and `routed_regions`.
- The offline `.tf` test refuses `us-east-1` in a `.tf` file, so the US value comes from
  `TF_VAR_` only. `customer_plan_check.py` already exempts Bedrock ARNs in the agent policy.
- `transform/rtr/residency_check.py` checks data resources only.
- ADR 0039 already says model inference is in US Regions and does not claim otherwise. ADR 0025
  and ADR 0031 set no Region.

## Options

- A (chosen). One amendment in ADR 0032, a one-line pointer in the ADR 0039 Status, and a note
  in `docs/adr-status.md`.
- B. A new ADR "Bedrock Region policy". Rejected: a third document for one rule.
- C. Wait for the root-console quota check. Rejected by the owner.

## Amendment outline (ADR 0032, appended; accepted text is not rewritten)

Heading: `## Amendment (2026-12-19, Accepted): Bedrock source Region, Canada first, US fallback`.
One line added to the Status: "Amended 2026-12-19 (Accepted, owner answer 2026-12-19): Bedrock
source Region, Canada first with a US fallback per engagement."

Decision sentences:

1. The Bedrock source Region is `ca-central-1` when the account can call the model there. A US
   source Region is used only when `ca-central-1` is not available to the account. Not available
   means the `GetInferenceProfile` check fails, or Converse refuses the call with an
   account-level error (for example `ValidationException: Operation not allowed`).
2. The fallback is `us-east-1` with the `us.` profile. Its routed Regions are the US Regions that
   the Haiku model card lists for a us-east-1 source (us-east-1, us-east-2, us-west-2; us-west-1 is in
   the Ergo card only; unverified until the smoke
   run). A `global.` profile stays refused.
3. The choice is made per engagement. The engagement report and `FROZEN.json` name the source
   Region, the routed Regions and the reason.
4. Data at rest, Athena, Glue, Lambda and the API stay in `ca-central-1`. Only the prompt, the
   tool results and the model reply cross to the US. The tools return aggregates only: no labels,
   no account or payer fields, and issuer names p01 to p08 only (Decision 8;
   `agents/triage/rtr_tools.py`).
5. Reports claim that data at rest and processing are in `ca-central-1` and name the inference
   Region. Reports do not claim Canadian-only inference. A real Canadian bank would need its own
   approval for US inference.
6. Terraform: `bedrock_source_region` accepts only `ca-central-1` or a US Region (`us-east-1` is the one used);
   `routed_regions` accepts only `us-` or `ca-` Regions. The grants stay two statements. The
   values are set with `TF_VAR_` only. The owner runs `make customer-plan`, reads the plan, then
   runs `make customer-apply`.
7. The console investigator Bedrock adapter (ADR 0039, step 21.11e) reads its Region from
   config. The default is `us-east-1` until Canada access is confirmed. The same Canada-first
   rule applies.
8. `residency_check.py` adds a line `inference_region_declared`. It reads the `source_region`
   values of the primary and secondary rows from `agents/triage/FROZEN.json`, prints them, and
   passes for `ca-central-1`, or for `us-east-1` with a reason recorded in the report. It does
   not count toward data residency.
9. Revert: when the owner confirms Canada access (a root-console quota check or one successful
   Converse call from `ca-central-1`), the next engagement and the next console config go back to
   `ca-central-1`. A dated note under the amendment records the switch. A frozen E1 run is not
   relabelled.

Consequences: the build continues on a path the account has used before; no new resource, idle
cost $0. E1 Haiku inference likely has no Canadian route from us-east-1 (unverified). The cause
of the refusal may be account-wide, so one smoke call comes first (booked worst case about
$0.03). Amends by name: ADR 0032 Decision 8 (the model bullet), action 5 and action 7. Pointer
only: ADR 0039 Status.

## Files

This PR (docs): `docs/adr/0032-e1-rtr-participant-readiness.md`, `docs/adr/0039-console-investigator.md`
(one Status line), `docs/adr-status.md`, this plan.

Next PRs (not in this one): Terraform validations and README in `terraform/envs/customer-kelvora`;
the `inference_region_declared` line in `transform/rtr/residency_check.py` with tests; the adapter
config in 21.11e. After the owner confirms which Region ran, adjust the E1 drafts
(`docs/engagements/e1-rtr/` engagement-report, eval-report, brief and demo-script lines that list
the routed Regions).

## Risks

- The us-east-1 call may also fail (cause unverified): one smoke call, then stop.
- The routed-Region list may be wrong (AccessDenied on one destination): the smoke run confirms
  it; the owner adds the missing Region and re-plans.
