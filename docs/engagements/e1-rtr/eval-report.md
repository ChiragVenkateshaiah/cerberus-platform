# E1 triage agent eval report (offline draft)

Customer: Kelvora Digital Bank (fictional). Engagement: E1, RTR participant readiness (src: ADR 0032 Status).

Status: offline draft, written 2026-12-17, before any live run. No live run has happened. This draft states no result. Every number is either a repo fact with its source on the same line, or a placeholder that the live run fills in from the script output.

## 1. The question and the bar

The question is whether the triage agent names the right issuer and the right start time for each injected incident. The agent must also cite every number it states.

The bar was fixed before any live call:

- Issuer and start time, with the start within 5 minutes, both correct in at least 24 of 30 sealed incidents. (src: ADR 0032 Decision 9)
- At most 1 false finding on the 5 clean windows. (src: ADR 0032 Decision 9)
- Every published number is cited, as the validator enforces. (src: ADR 0032 Decision 9)

The set is 30 sealed incidents plus 5 clean windows. That is 35 investigations. (src: ADR 0032 Decision 9)

The first pass is the scored pass. A repeat on a subset of 5 investigations checks determinism at temperature 0. Both passes are published. (src: ADR 0032 Decisions 8 and 9)

Each investigation has a cap of 20,000 tokens in and 1,500 tokens out. (src: ADR 0032 Decision 10)

The agent uses temperature 0 and one attempt. (src: ADR 0032 Decision 8)

These are reported with no bar: root-cause type accuracy, the uncited rate before the validator, detector lag (median and maximum), and the baseline against the agent on the same 35. (src: ADR 0032 Decision 9)

Detector lag is the start error in minutes, over the answers that name the right issuer. (src: docs/plans/2026-12-05-18-8-triage-agent-eval.md, Unverified)

The two baselines are B0 (the detector rule) and B1 (the CUSUM reference). They are scored on the same windows as the agent. (src: agents/triage/triage_report.py)

## 2. Pre-registration and git order

The order below is fixed. Each step comes before the step after it. (src: ADR 0032 Decision 3)

1. The prompt-freeze commit, tagged `e1-prompt-freeze`. Tag: [[LIVE: freeze tag, git tag --list e1-prompt-freeze]] (src: docs/plans/2026-12-05-18-8-triage-agent-eval.md, Live protocol)
   - Freeze hash: [[LIVE: freeze hash, freeze_hash in agents/triage/FROZEN.json after make triage-freeze]] (src: agents/triage/FROZEN.json)
2. The owner chooses the salt in `~/.cerberus/e1-salt`. The salt never goes into the repository or into chat. (src: docs/plans/2026-12-05-18-8-triage-agent-eval.md, Live protocol)
3. The sealed run. The truth stays in `~/.cerberus/e1-truth/<run_id>/` on the laptop and never goes to AWS. (src: ADR 0032 Decision 3)
4. The truth-hash commit. It records the SHA-256 of the truth file before the live eval. (src: ADR 0032 Decision 3)
   - Truth SHA-256: [[LIVE: truth sha256, sha256sum of the truth file in ~/.cerberus/e1-truth/<run_id>/]] (src: ADR 0032 Decision 3)
   - Truth-hash commit: [[LIVE: truth-hash commit, git log for the commit that adds the truth hash]] (src: ADR 0032 Decision 3)
5. The live run, then the repeat, then the score and this report. (src: docs/plans/2026-12-05-18-8-triage-agent-eval.md, Live protocol)

The second model row is pre-registered too. If its profile id is unknown at the freeze, the row is dropped and is never added later. (src: ADR 0032 amendment of 2026-12-07, Decision, item 1)

## 3. Model rows

Two rows. Only the primary row decides the bar. (src: ADR 0032 amendment of 2026-12-07, Decision, item 2)

### Primary: Claude Haiku 4.5 (the E1 agent)

- Model id: [[LIVE: primary model id, agents/triage/FROZEN.json, models row primary, model_id]] (src: agents/triage/FROZEN.json)
- Profile id: [[LIVE: primary profile id, agents/triage/FROZEN.json, models row primary, profile_id]] (src: agents/triage/FROZEN.json)
- Source Region: [[LIVE: primary source Region, agents/triage/FROZEN.json, models row primary, source_region]] (src: agents/triage/FROZEN.json)
- Routed Regions: [[LIVE: primary routed Regions, agents/triage/FROZEN.json, models row primary, routed_regions]] (src: agents/triage/FROZEN.json)
- The profile is a `us.` inference profile. The profile is pinned in the report. (src: ADR 0032 Decision 8)
- The source Region depends on the day-1 profile check, which is still open. (src: ADR 0032 Decision 8 and action 5)
- AWS picks the inference Region from us-east-1, us-east-2, us-west-2 and ca-central-1. It cannot be pinned to Canada. (src: ADR 0032 Decision 8 and Honest limits)
- Inputs are masked aggregates. (src: ADR 0032 Decision 8)

### Secondary: Amazon Ergo (not the E1 result)

- Ergo is a second row, not a replacement for Haiku. It was pre-registered on 2026-12-07. (src: ADR 0032 amendment of 2026-12-07, Context, owner answer a)
- Model id: [[LIVE: secondary model id, agents/triage/FROZEN.json, models row secondary, model_id]] (src: agents/triage/FROZEN.json)
- Profile id: [[LIVE: secondary profile id, agents/triage/FROZEN.json, models row secondary, profile_id]] (src: agents/triage/FROZEN.json)
- Source Region: [[LIVE: secondary source Region, agents/triage/FROZEN.json, models row secondary, source_region]] (src: agents/triage/FROZEN.json)
- Routed Regions: [[LIVE: secondary routed Regions, agents/triage/FROZEN.json, models row secondary, routed_regions]] (src: agents/triage/FROZEN.json)
- Ergo has no Canadian route. ca-central-1 is not a valid source Region for Ergo. Its valid source Regions are us-east-1, us-east-2, us-west-1 and us-west-2. (src: ADR 0032 amendment of 2026-12-07, Context)
- Ergo masked aggregate tool output goes to us-east-1 and the other US Regions on its route. The routed Regions are a snapshot, to be confirmed by the smoke run. (src: ADR 0032 amendment of 2026-12-07, Decision, item 6)
- Ergo runs the first pass only, with no repeat. (src: ADR 0032 amendment of 2026-12-07, Context, owner answer e)
- Both rows use prompt v1, the same tool specs, scorer, token caps, temperature 0, one attempt and the same 35 windows. (src: ADR 0032 amendment of 2026-12-07, Decision, item 1)
- Prompt v1 was tuned on the Haiku dev run. That is a known bias against Ergo. (src: ADR 0032 amendment of 2026-12-07, Decision, item 6)
- AWS benchmark claims about a model are self-reported. They are not evidence in this report. (src: ADR 0032 amendment of 2026-12-07, Decision, item 6)

## 4. Results

The results block below is pasted from the script output. No one types a number into it by hand. (src: agents/triage/triage_report.py)

How the results are published:

- Every miss, every false finding and every stop is published. (src: ADR 0032 Decision 9)
- A stopped or incomplete investigation is a miss. It is not run again. (src: ADR 0032 Decision 9)
- A window that a stopped row never ran counts as a miss. (src: agents/triage/triage_report.py)
- There is no best-of-N. A resume runs only the incidents that have not run yet. (src: ADR 0032 Decision 9)
- If the Ergo row is dropped or stopped, this report says so and gives the reason. (src: ADR 0032 amendment of 2026-12-07, Decision, items 4 and 6)

<!-- BEGIN GENERATED -->
[[LIVE: generated report, make triage-report RUN_ID= TRUTH= BASELINES= OUT=]]
<!-- END GENERATED -->

## 5. Cost

- Ledger total: [[LIVE: ledger total, sum of the cost entries in ~/.cerberus/ai-spend.jsonl]] (src: agents/agent_eval/live.py)
- Investigations run: [[LIVE: investigations run, count of the answer records under ~/.cerberus/e1-answers/<run_id>/]] (src: agents/triage/triage_report.py)
- Cost per investigation: [[LIVE: cost per investigation, ledger total divided by investigations run]] (src: ADR 0032 Decision 10)

The caps that apply:

- Haiku live sweep cap: $1.25. (src: ADR 0032 Decision 10)
- Haiku dev budget: $0.50. (src: ADR 0032 Decision 10)
- Ergo first pass cap: $1.00. (src: ADR 0032 amendment of 2026-12-07, Decision, item 4)
- The E1 AI ceiling for 2026-12 is $3 (the console developer mode has its own separate December cap in the console ledger: docs/adr-status.md). (src: ADR 0032 amendment of 2026-12-07, Decision, item 4; docs/adr-status.md, row 0041)
- The Haiku price behind these caps is unverified (U). The Ergo price and premium are verified (V), read from the AWS model card on 2026-12-14. (src: ADR 0032 Decision 10; ADR 0032 amendment of 2026-12-07, Context)

## 6. Limits and honesty

- The data is synthetic. One author wrote the generator, the baselines and the prompt. The scores show that the agent reads the planted effects. They do not show accuracy on real payment traffic. Do not quote them as accuracy. (src: agents/triage/triage_report.py, CIRCULARITY)
- n = 30. One miss moves the score by 3.3 points. (src: ADR 0032 Honest limits)
- The inference Region cannot be pinned to Canada. Terraform state metadata for the customer root is in us-east-1. (src: ADR 0032 Honest limits)
- The laptop holds the generator output and the truth. (src: ADR 0032 Honest limits)
- The Lambda log-statistics tool is not in v0. The agent has the Athena tools only. This deviates from ADR 0032 Decision 8. (src: agents/triage/triage_report.py, DEVIATION; docs/plans/2026-12-05-18-8-triage-agent-eval.md, Owner answers)
- Prompt v1 was tuned on the Haiku dev run. That is a known bias against Ergo. (src: ADR 0032 amendment of 2026-12-07, Decision, item 6)
- The pre-registered calibration ranges were not met after four passes. The owner kept the ADR 0032 bar. (src: Phases.md, 18.4; docs/engagements/e1-rtr/calibration.json, preregistered_met)
- The December 2026 budget alert is $40, from 2026-12-07 to 2026-12-31. (src: ADR 0032 Decision 11; docs/adr-status.md, December exception)
- The E1 stop is $20, through the 17.6 ledger. The AI line is $3 inside that stop. (src: ADR 0032 Decision 11 and amendment of 2026-12-07, item 4)
- The alert returns to $20 after the December read. Nothing carries over to January. (src: docs/adr-status.md, December exception)
- The residency check reads AWS only. It proves nothing about a Region it did not sweep. (src: transform/rtr/residency_check.py, docstring)
- The residency check skips a Region that the account never enabled, and it names that Region in its output. ca-west-1 is in the sweep list. (src: transform/rtr/residency_check.py, SWEEP_REGIONS)
- Residency result: [[LIVE: residency_result, make rtr-residency]]
- Unverified (U): the Bedrock prices and the premium on them; the characters-per-token estimate for the input cap; Haiku tool use over Converse; Athena ExecutionParameters. (src: agents/triage/triage_report.py, UNVERIFIED)
- Unverified (U): the Ergo routed Regions, Ergo determinism at temperature 0, and the Bedrock data terms for Ergo. (src: ADR 0032 amendment of 2026-12-07, Context)

## 7. Release of the salt and the truth

The salt and the truth are published only after both rows are scored. (src: ADR 0032 Decision 3; ADR 0032 amendment of 2026-12-07, Decision, item 6)

A model switch needs a new decision and a new sealed set, because this set is spent. If the secondary row scores higher, Haiku stays primary for E1. (src: ADR 0032 amendment of 2026-12-07, Decision, item 2)

## Sources

| Claim | Status | Source |
| --- | --- | --- |
| Bar: issuer and start within 5 minutes, 24 of 30; at most 1 false finding on 5 clean windows; 35 investigations | V | ADR 0032 Decision 9 |
| Repeat on 5 investigations at temperature 0; first pass scored | V | ADR 0032 Decisions 8 and 9 |
| Cap of 20,000 tokens in and 1,500 out per investigation | V | ADR 0032 Decision 10 |
| One attempt, temperature 0, `us.` profile, masked aggregates | V | ADR 0032 Decision 8 |
| Git order: freeze commit, salt, sealed run, hash commit, report | V | ADR 0032 Decision 3 |
| Haiku is primary; only its row decides the bar | V | ADR 0032 amendment of 2026-12-07, Decision, item 2 |
| Ergo is a second row, pre-registered; not the E1 result | V | ADR 0032 amendment of 2026-12-07 |
| Ergo source Regions do not include ca-central-1 | V | ADR 0032 amendment of 2026-12-07, Context |
| Haiku inference Region is picked by AWS from four Regions, including ca-central-1 | V | ADR 0032 Decision 8 and Honest limits |
| Day-1 profile check is open | V | ADR 0032 Decision 8, action 5 |
| Budget alert $40 from 2026-12-07 to 2026-12-31; E1 stop $20; AI $3 | V | ADR 0032 Decision 11 and amendment of 2026-12-07; docs/adr-status.md |
| Pre-registered calibration ranges not met; ADR bar kept | V | Phases.md, 18.4; docs/engagements/e1-rtr/calibration.json |
| Residency check skips a Region the account never enabled, and names it | V | transform/rtr/residency_check.py |
| n = 30; one miss moves the score by 3.3 points | V | ADR 0032 Honest limits |
| Synthetic data; circularity; no accuracy claim on real traffic | V | agents/triage/triage_report.py |
| Lambda log-statistics tool not in v0 | V | agents/triage/triage_report.py; docs/plans/2026-12-05-18-8-triage-agent-eval.md |
| Bedrock prices, token estimate, Haiku tool use, Athena ExecutionParameters | U | ADR 0032 Decision 10; agents/triage/triage_report.py |
| Ergo routed Regions, determinism and data terms | U | ADR 0032 amendment of 2026-12-07, Context |
| Every number in the results block and the placeholders in this file | U until the live run | make triage-report output; the files named in each placeholder |
</content>
