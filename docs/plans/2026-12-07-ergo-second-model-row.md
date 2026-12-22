# Plan: a pre-registered second model row (Amazon Ergo) in the 18.8 / 18.9 triage eval

Date: 2026-12-07. Status: Proposed (amendment to ADR 0032, Proposed 2026-12-07).
Mode: plan by the Opus decision agent, owner answers applied, saved by the executor.

## 1. Question

Should the 18.8 / 18.9 triage eval add Amazon Ergo on Bedrock as a pre-registered
second row, with Claude Haiku 4.5 still the primary model? It must be settled now.
18.8 PR C freezes `FROZEN.json`, and a row added after the freeze is not
pre-registered.

## 2. Owner answers 2026-12-07

- (a) A second row, not a replacement.
- (b) A `us.` profile whose routing may include US Regions is acceptable for Ergo,
  as it is for Haiku, because tool output is aggregate-only (issuer names p01 to
  p08 and times). `global.` profiles stay refused.
- (c) Greenlight is out of scope. A read-only spike is queued after E1-Core.
- (d) Q1 YES: raise the AI spend ceiling from $2 to $3 for 2026-12 only. It goes
  back to $2 from 2027-01. This amends by name ADR 0025 decision 7, ADR 0025
  "User decisions (2026-11-08)" item 2, ADR 0031 Decision 5 ("E1-Core has $20,
  with the $2 AI cap inside it") and ADR 0032 Decisions 10 and 11.
- (e) Q2 YES: Ergo runs the first pass only (35 windows), with no 5-window
  repeat.

Accepted 2026-12-07: the owner answered "Accept it now" and the amendment to ADR 0032
is Accepted as a design decision. The freeze is held until the amendment is decided,
and it is now decided. Build steps in section 8 follow. The record is in
[adr-status.md](../adr-status.md).

## 3. Facts

Marks: (V) verified from a file in the repository; (U) unverified.

1. (V) The model is Claude Haiku 4.5 through a `us.` profile, pinned in the report
   (ADR 0032 Decision 8).
2. (V) The bar is at least 24 of 30 plus at most 1 false finding on the 5 clean
   windows. The first pass is scored. Repeats are on 5 windows only. There is no
   best-of-N (Decision 9).
3. (V) The cap is 20k tokens in and 1.5k out per investigation. The ADR budget is
   $1.10 live plus $0.50 dev, $1.60 a month (Decision 10).
4. (V) `agents/agent_eval/live.py` sets `MONTHLY_CEILING_USD = 2.0` (line 95,
   "ADR 0025 decision 7") and `DEFAULT_PREMIUM = 0.10` (line 102, marked
   UNVERIFIED in the code). The premium is (U) and sits outside Decision 10's
   arithmetic.
5. (V) `triage_run` takes `--profile-id` and `--region` with no defaults. The run
   code is model-agnostic.
6. (V) `FROZEN.json` (plan 2026-12-05, PR C, not built yet) will hash the prompt,
   the tool schemas, the scorer, the model and the params. The model field can
   still become a list.
7. (V) `terraform/envs/customer-kelvora/agent.tf` grants one profile: statement
   `InvokeProfile` (line 130) on the profile ARN, and
   `InvokeFoundationModelViaProfile` (line 139) on the foundation-model ARNs in
   `var.routed_regions`, with condition `bedrock:InferenceProfileArn`.
   `variables.tf` checks the `us.` prefix (line 23). `routed_regions` (lines 38 to
   44) is checked only as a Region-name pattern. It is not limited to US and CA.
8. (Secondary sources, 2026-12-07. The AWS primary page was read 2026-12-14:
   https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html
   (V). It confirms the `us.` profile, the valid source Regions (not ca-central-1),
   Converse and tool use, and the price. The routed Regions are a snapshot.) Ergo is an
   open-weight mixture-of-experts model with 1.1T parameters and 55B active. The
   price is $1 in and $3 out per million tokens. It offers US and Global
   cross-Region inference. It was announced 2026-12-01. (U) Unknown: the routed
   Regions (snapshot), determinism at temperature 0, and the Bedrock data terms.
9. (U) The Haiku price of $1 in and $5 out is also unverified.

### (U) Cost arithmetic (worst case, with the 10% premium; unverified prices)

- Ergo per investigation: (20,000 x $1 + 1,500 x $3) / 1,000,000 = $0.0245.
  With the premium: $0.027.
- 35 windows: $0.94. A 2-window smoke adds about $0.05.
- Haiku live: 40 x $0.03025 = $1.21.
- Haiku live plus Ergo: $2.20 before dev spend. That breaks the $2 month, hence
  Q1.

## 4. Options considered

- A. Same session, December ceiling $3, Ergo first pass only, run cap $1.00.
  CHOSEN.
- B. Same session, ceiling kept at $2, Haiku dev cut to $0.20. Rejected: the worst
  case ($1.21 + $0.20 + $0.94 + $0.05 = $2.40) still breaks the month by about
  $0.40, and the ledger could stop Ergo part way, which makes the row unfair.
- C. Ergo in January. Rejected: it needs gold and the windows kept alive after the
  18.9 teardown, which breaks the $0-idle rule and delays publishing the truth
  and the salt.
- D. No Ergo row. Rejected at the owner's request.

## 5. Decision

1. **Pre-registration.** Before the `e1-prompt-freeze` tag, `FROZEN.json` holds
   `models: [{row: primary, profile_id, model_id, source_region, routed_regions,
   price_in, price_out, max_usd}, {row: secondary, ...}]`. The hash covers the
   list. Both rows use the same prompt v1, tool specs, scorer, token caps,
   temperature 0, one attempt, the same 35 windows and the same bar. There is no
   re-calibration and no per-model prompt. After the `e1-prompt-freeze` tag,
   `triage_run` refuses a profile id that is not in `FROZEN.json` (dev and smoke
   runs before the freeze are allowed). If the Ergo profile id is unknown at the freeze, the
   row is dropped and never added later.
2. **Primary.** Haiku is the E1 agent. Only its row decides pass or miss against
   the bar. The Ergo row is scored against the same bar and labelled "secondary,
   not the E1 result". If Ergo scores higher, the report says so and Haiku stays
   primary for E1. A model switch needs a new decision and a new sealed set,
   because this set is spent. Both rows run before either is scored. No model
   choice is made after scores are seen.
3. **Profile check** (read-only, before the freeze). Use
   `aws bedrock list-inference-profiles` and `get-inference-profile` from
   `ca-central-1`, with `us-east-1` as the fallback. Record the Ergo `us.`
   profile id, the source Region and each destination model ARN (the routed
   Regions). Refuse the row if no `us.` profile exists, if only `global.` exists,
   or if any route is outside `us-*` or `ca-*`.
4. **Cost.** The Ergo price is read from the Bedrock price list before the freeze
   and recorded in `FROZEN.json`. The Ergo run is the first pass only (35
   windows), with `--max-usd 1.00`. The dev smoke is at most 2 dev windows and
   $0.06. The AI ceiling is $3 for 2026-12 and $2 from 2027-01. This amends by
   name ADR 0025 decision 7, ADR 0025 "User decisions (2026-11-08)" item 2, ADR
   0031 Decision 5 and ADR 0032 Decisions 10 and 11. If the verified worst case
   times 35 is above $1.00, the row drops. The Decision 10 abort rules apply to
   both rows. A stopped Ergo row (ledger, `.ai-off` or a client error) is
   published as stopped, with each remaining window a miss (the Decision 9 rule).

   New numbers, (U) at unverified prices and with the 10% premium. Decision 10
   worst case for the month: Haiku live $1.21 + Haiku dev $0.50 + Ergo smoke
   $0.06 + Ergo run $1.00 = $2.77, under $3. The Ergo smoke sits outside the
   $0.50 Haiku dev budget, as its own line. The $1.25 live-sweep cap stays for
   Haiku only. Decision 11: Bedrock up to $3, so the E1 total is about $4
   against the $20 stop. The dated December owner OK, recorded in `adr-status.md`
   at acceptance and before the first E1 apply, reads "AI $3 inside it" in place
   of "AI $2 inside it".
5. **Smoke.** It runs during the PR C dev run, before the freeze. Its only
   outcomes are keep or drop. It cannot change the prompt or the tools.
6. **Disclosure in the E1 report.**
   - Two rows, with Haiku named primary.
   - Pinned model ids, profile ids, source Region and routed Regions for each.
   - Prompt v1 was tuned on the Haiku dev run, a known bias against Ergo.
   - AWS benchmark claims are self-reported and are not evidence.
   - Both rows are published in full, with misses and stops, and no
     cherry-picking.
   - The salt and the truth are published only after both rows are scored.
   - A dropped row is reported with its reason.

## 6. Consequences

- About $1 more one-time AI spend, and one more IAM grant inside a destroyable
  root.
- A second, pre-registered comparison, with the prompt-bias limit stated.
- Reversal triggers drop the row, not the eval: no US/CA-only `us.` profile; a
  Converse tool-use failure in the smoke run; a verified price above the cap; the
  Bedrock data terms allow use of prompts outside the request, or storage outside
  US/CA.

Well-Architected (brief):

- Cost drives Q1.
- Security: a second scoped grant, and US/CA routing enforced in variable
  validation.
- Reliability of the evidence: pre-registration, no row cut by the budget, both
  rows run before scoring.
- Operational Excellence: one CLI with `--row`.
- Performance and Sustainability: nothing decisive.
- Tension: Cost (the $2 month) against reliability of the evidence (no row cut by
  the budget).

## 7. IAM change (stated only, not made by this plan)

A separate Terraform PR in `agent.tf` and `variables.tf`, with an Opus security
pass:

- Variables: `secondary_inference_profile_id` (regex `^us\.`),
  `secondary_bedrock_source_region` (must be `ca-central-1` or `us-east-1`, as
  Decision 8), and `secondary_routed_regions` (each Region
  must match `^(us|ca)-[a-z]+-[0-9]$`).
- Statement `InvokeSecondaryProfile`: `bedrock:InvokeModel` on the Ergo
  inference-profile ARN in the source Region.
- Statement `InvokeSecondaryModelViaProfile`: `bedrock:InvokeModel` on
  `arn:...:bedrock:<r>::foundation-model/<ergo model id>` for each routed Region,
  with `StringEquals bedrock:InferenceProfileArn` set to the Ergo profile ARN.
- Do not derive the model id with `trimprefix("us.")`. Verify it from the
  profile's model ARNs.
- No change to the Haiku statements. No wildcard. No admin grant.
- Also check what the E1 admin policy and the `cerberus-ops-agent` role need
  (state only, do not change).

## 8. Build steps after acceptance

1. Docs PR (this branch).
2. Read-only profile and price check (owner or agent). Record the results in this
   plan, with the account id masked.
3. Terraform PR for the IAM above, with an Opus security pass. `terraform plan`
   shows only 2 statements and 3 variables. Validation rejects a `global.` id and
   an `eu-` Region.
4. 18.8 PR C additions: the `FROZEN.json` models list, a `--row` refusal, a
   records directory per row, a two-row report, a dated December ceiling in
   `live.py` with a test, and the Ergo smoke run. The Haiku frozen replay must
   stay byte-identical. A test shows an unlisted profile is refused.
5. 18.9: the Haiku pass and repeat, then the Ergo pass, then score both, then
   publish. The ledger total is at most $3. The report has both rows.

## 9. Unknowns (U)

- The Ergo `us.` profile, its routes and its source Region.
- Ergo Converse tool use.
- The Ergo and Haiku prices, and the 10% premium.
- Ergo determinism at temperature 0.
- The Bedrock data terms for an Amazon first-party model.

## 10. Open items

- `Phases.md` 18.8 and 18.9 sub-bullets and `checkpoint.md` are updated by
  `/end-day`, not by this change.
