# Owner P0 checklist (written 2026-12-26)

Docs only. Nothing on this page has run. The owner runs every step at his workstation.
Agents never run a PAID step, a `terraform apply` or a `make standing-*` step.
The runbook is [first live call](first-live-call.md). The scripts are in `tools/ops/`.

Do not paste a profile id, a price, an ARN, a token or an account id into chat.
Use the scripts. Paste only the PR number, the date and the counts (section g).

## Timeline (counted back from 2026-12-30)

```
T-4  2026-12-26  Today. Start items d, a and b.
T-3  2026-12-27  Finish item d. Merge the facts PR (a). Write the money OK (b).
T-2  2026-12-28  Merge the role PR (c). Apply it. Run the smoke checks.
T-1  2026-12-29  Run make eval-inv (free). Read the last line.
T-0  2026-12-30  DEADLINE. The first live eval must start on this UTC day or earlier.
+1   2026-12-31  The December exception ends. After this, a new dated money OK and a
                 month table entry are needed.
```

Run the items in this order: d, a, b, c, e. Item c needs the facts from item a.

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
| Milestone 1 | Milestone 2 waits until the owner accepts Milestone 1. The acceptance itself is not in the repo (unverified). | `docs/plans/2026-12-24-milestone-2-owner-steps.md` lines 5 and 359 (the rule) |
| The api.ts edit | A one-line edit of the web client API types. | Lane brief only. No repo source found on 2026-12-26. Unverified. |
| The one-day eval cap | The eval route has a day cap of $0.60 and a December month cap of $2.00. | ADR 0048; `agents/cerberus_core/ledger.py` (`EVAL_DAY_CAP`, `EVAL_MONTH_CAPS`). PR #497 is on `main`. |
| Option A seal | The ledger seal and the owner reset (month close for a renamed or deleted ledger). | `docs/plans/2026-12-24-milestone-2-build-plans.md` section 2, item 3 |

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
