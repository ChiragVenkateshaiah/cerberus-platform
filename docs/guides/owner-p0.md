# Owner P0 checklist (written 2026-12-26)

Docs only. Nothing on this page has run. The owner runs every step at his workstation.
Agents never run a PAID step, a `terraform apply` or a `make standing-*` step.
The runbook is [first live call](first-live-call.md). The scripts are in `tools/ops/`.

Do not paste a profile id, a price, an ARN, a token or an account id into chat.
Use the scripts. Paste only the PR number, the date and the counts (section g).

## Where things stand (updated 2026-12-30)

The first live eval could not start by 2026-12-30: items a to d are not done, so no live call was possible.
That is safe. The console stays on the fake model and costs nothing.

- **December exception.** The December month tables end with 2026-12 (`ledger.py`: `MONTH_CAPS`, `EVAL_MONTH_CAPS`). From 2027-01-01 a month not in the table has **no room**.
- **What a January eval needs** (the agent prepares it when you give the window and the budget): a dated money OK for the new window (`tools/ops/money_ok.py`), a month-table entry for 2027-01 in `agents/cerberus_core/ledger.py` with a Sonnet security review, and an amendment of ADR 0048 (through `/decision`). The $20 a month budget (ADR 0037) still applies.
- **Order.** Do items d, a, b, c, e in this order. Item c needs the facts from item a.

## Items

| Item | What you do | Command (placeholders) | What the agent does next |
|---|---|---|---|
| **d. Clear the failing CI apply** (first) | Apply the stale state locally. Stop if the plan shows anything you did not expect. | `export AWS_PROFILE=<aws-cli-profile>`, `make standing-init`, `make standing-plan`. If the plan shows only the expected in-place console policy change (note of 2026-12-05), run `make standing-apply` and type `yes`. | Nothing. Tell the agent the plan counts (section g). |
| **a. Bedrock facts** | Read the profile id and the routed Regions in the Bedrock console (region `us-east-1`, Cross-region inference). Read the input and output prices and the premium on the Bedrock price page. Note the date you read the page. Then run the script on your branch. | Check first: `python3 tools/ops/model_facts.py --model claude-haiku-4-5 --profile-id us.<PROFILE_ID> --regions us-east-1,<OTHER_REGION> --price-in <PRICE_IN> --price-out <PRICE_OUT> --premium <PREMIUM> --price-page-date <YYYY-MM-DD> --check`. Then the same line with `--write` in place of `--check`. | Runs the checks, opens the PR, asks `cerberus-reviewer` for a Sonnet review. Keeps `offered` false. Merge only on your word. |
| **b. Dated money OK** | Choose the window and the budget. A December budget may not pass $2.00 (ADR 0048). Check first. | `python3 tools/ops/money_ok.py --start <YYYY-MM-DD> --end <YYYY-MM-DD> --budget-usd <AMOUNT> --note "<one line>" --check`. When you agree, add `--write-adr-status` (it edits `docs/adr-status.md` only). | Opens the PR with the line in `docs/adr-status.md`. The `MONEY_OK_WINDOWS` edit in `model_catalog.py` is a separate code PR, made after F-GATE merges. You give the dates. |
| **c. Role PR** | Run the script with the profile id and the Regions from item a. The Regions must include `us-east-1`. | `python3 tools/ops/role_pr.py --profile-id us.anthropic.<PROFILE_ID> --regions us-east-1,<OTHER_REGION> --check`, then `--write`. Then, in this order: `export AWS_PROFILE=<aws-cli-profile>`, `make standing-init`, `make standing-plan`. Expect exactly 2 additions (`aws_iam_role.ops_agent[0]`, `aws_iam_role_policy.ops_agent[0]`), 0 changes, 0 destroys. Merge on your word. Then `make standing-apply` (type `yes`). Then README step 5 of `terraform/modules/ops_agent_role/README.md`: one allowed call and one denied call. | Runs `make verify`, opens the PR, asks for the Sonnet review. Never runs the terraform or the AWS steps. |
| **e. The first live eval** | Follow runbook section 6 (Step E). Start by 2026-12-30 (UTC). Run `make eval-inv` first. | See [first live call, Step E](first-live-call.md#6-step-e-first-live-eval-paid). | Reads the run record line and checks the record rules (Step E3). Drafts the row PR on your word. |

## Already decided on 2026-12-26 (for the record)

| Decision | What it is | Source |
|---|---|---|
| ADR 0046 | House rules file for the console (off by default). | `console/README.md` "House rules (ADR 0046)"; `docs/console-api.md` |
| ADR 0047 | A longer draft is written in a file under `~/.cerberus/drafts` (terminal client). | `console/tui/README.md` "Long drafts (ADR 0047)" |
| Milestone 1 | Accepted by the owner on 2026-12-26. | `docs/plans/2026-12-23-console-milestones.md` (the acceptance line, #505) |
| The api.ts edit | `getRules` in client-core, approved by the owner on 2026-12-26. | `console/client-core/src/api.ts`; PR #504 |
| The one-day eval cap | The eval route has a day cap of $2.00 (one UTC day) and a December month cap of $2.00. | ADR 0048; `agents/cerberus_core/ledger.py` (`EVAL_DAY_CAP`, `EVAL_MONTH_CAPS`). PRs #497 and #501. |
| Option A seal | The ledger seal and the owner reset (month close for a renamed or deleted ledger). | `docs/plans/2026-12-24-milestone-2-build-plans.md` section 2, item 3 |

## Item a, step by step: check the Bedrock facts (read-only)

You read four facts. They are public facts, not secrets, but the repo rule is: do not paste an ARN, a token or an account id into chat or a PR. The commands below print only what you need.
Every command is read-only. The agent never runs them. Use your own AWS login (`export AWS_PROFILE=<aws-cli-profile>`).

1. **Find the Haiku 4.5 inference profile id (Region `us-east-1`).**
   `aws bedrock list-inference-profiles --region us-east-1 --query "inferenceProfileSummaries[?contains(inferenceProfileId, 'haiku-4-5')].[inferenceProfileId,status]" --output text`
   Pick the id that starts with `us.` (a United States cross-region profile). Not `global.`, not an ARN. The script refuses anything else. If the list is empty, open the Bedrock console in `us-east-1`, then **Cross-region inference**, and check that the Region and the model exist for your account.
2. **Find the Regions the profile routes to.**
   `aws bedrock get-inference-profile --inference-profile-identifier <PROFILE_ID> --region us-east-1 --query "models[].modelArn" --output text | tr '\t' '\n' | cut -d: -f4 | sort -u`
   This prints only Region names. The list must include `us-east-1`. Mark it unverified in the PR until you confirm it in the console.
3. **Check access and limits (unverified commands: the console is the source).** In the Bedrock console, open **Model access** and confirm Claude Haiku 4.5 is available to your account. In **Service Quotas** (Amazon Bedrock, `us-east-1`) look for the Haiku 4.5 requests-per-minute and tokens-per-minute values. Note them. They are not committed.
4. **Read the prices.** Open the AWS Bedrock pricing page (`https://aws.amazon.com/bedrock/pricing/`), find Anthropic, Claude Haiku 4.5, on-demand. Copy the **input** price and the **output** price in USD **per million tokens** exactly as printed. If a cross-region (US) profile has a price premium, write it as a fraction (0.1 means 10 percent); if the page shows none, write 0. **Write down today's date.** The script refuses a missing or stale date (more than 90 days) or a future date.
5. **Check the values with the script (nothing is written).**
   `python3 tools/ops/model_facts.py --model claude-haiku-4-5 --profile-id us.<PROFILE_ID> --regions us-east-1,<OTHER_REGION> --price-in <PRICE_IN> --price-out <PRICE_OUT> --premium <PREMIUM> --price-page-date <YYYY-MM-DD> --check`
   It prints the exact change to `console/cerberus_investigator/model_catalog.json` and every rule that passed. A refusal names the rule (for example a 12-digit chain in the id, a price of 0, a date in the future).
6. **Write them on a branch and open the PR.** Run the same line with `--write` in place of `--check`, then `make eval-inv`, then open a pull request. Keep `offered` false. Tell the agent only the PR number and the price-page date (never the id itself). The agent runs the checks and a Sonnet review. Merge only on your word.
7. **Sanity check before you move on.** A fact is **unverified** if you did not read it yourself today. Do not guess a price. If a value is missing, stop: the console stays on the fake model, which is safe.

Next items: b (dated money OK), c (the role PR), e (the first live eval). A January start also needs the month-table entry described above.

## Ergo integration smoke (read-only first)

Added 2026-12-30. Claude Haiku 4.5 returns a service-side ValidationException for now. The owner chose Amazon Ergo (ADR 0032 amendment 2026-12-07) for the Bedrock integration smoke. Nothing here has run.

1. **Read in the Bedrock console (region `us-east-1`).** Open Cross-region inference. Find the `us.` Ergo profile (expected `us.amazon.ergo-1.0`, unverified). Copy its id and its destination Regions. Do not use a `global.` profile: the module refuses it.
2. **Read the price on the public pricing page.** ADR 0032 records US cross-region at $1.10 per million input tokens and $3.30 per million output tokens. Re-read both yourself today. Do not guess.
3. **Playground test first.** In the Bedrock console playground pick the Ergo `us.` profile and send one short message. Stop if it fails. This costs a fraction of a cent.
4. **Add the profile to the role.** Put the id and the Regions in `additional_profiles` in `terraform/envs/dev-standing/main.tf` (see `terraform/modules/ops_agent_role/README.md`, "Add a profile"). The Regions must include `us-east-1`. Run `make standing-plan` and read it: only the one inline policy changes. You run the apply.
5. **Role test with the Ergo profile id.** Assume the role (README step 5) and run one `converse` call with the Ergo profile id. Then run the direct-model call that must return `AccessDeniedException`. The first call confirms the routed Regions: if it is denied, read the Region in the error and add it.

## What to send back after each step

Never send keys, tokens, ARNs or account ids. Mask every 12-digit number.

- **a:** the PR number and the price-page date.
- **b:** the PR number, the window and the budget you chose.
- **c:** the plan counts (additions, changes, destroys), the PR number, and "allowed call returned text: yes or no" with the denied call's error name.
- **d:** the plan counts from `make standing-plan`.
- **e:** the last line of `make eval-inv`, and the `run record ... sha256` line of the live run.

The full table is runbook section 9.

## If something is wrong

Stop at the first error that does not match the runbook. Run `touch ~/.cerberus/.ai-off` to stop AI calls at once (runbook section 8).
