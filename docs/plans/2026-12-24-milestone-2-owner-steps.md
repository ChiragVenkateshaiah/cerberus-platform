# Milestone 2 owner pack

Date: 2026-12-24. Status: preparation only. Nothing here is run yet.

Milestone 2 does not start until the owner accepts Milestone 1. See
[the milestones file](2026-12-23-console-milestones.md). This pack lists the owner steps for the
gates in that file. It does not change any gate status.

Placeholders: `<profile-id>` is the AWS CLI profile name. `<athena-results-bucket>` and
`<out-dir>` are the names you choose or copy from your own shell. Never paste account numbers,
ARNs or real profile names into chat or into a committed file.

## 1. Summary

| # | Gate | What it unlocks | Who | Time | Cost | Command or click | Status |
|---|---|---|---|---|---|---|---|
| G1 | Employment-agreement check recorded | 20.2 and 21.11e | Owner records, agent opens the PR | not timed (U) | $0 | Edit line 11 of `docs/lab/README.md` (step 1) | not done (owner) |
| 2 | Freeze decision for E1 | The sealed run order | Owner | 15 min (U) | $0 | Written answer (step 2) | open: not answered in any file |
| 3 | Bedrock profile id and Regions | Role PR inputs | Owner | 10 min (U) | $0 | Bedrock console, us-east-1 (step 3) | not started |
| 4 | Clear the CI apply of `dev-standing` | Any merge that touches `dev-standing` | Owner | not timed (U) | $0 | `make standing-init`, `make standing-plan`, `make standing-apply` (step 4) | unverified: may be cleared |
| G4 | Dated money OK | Any live spend | Owner | 5 min | $0 | Edit `docs/adr-status.md` (step 5) | not given |
| G3 | Role PR applied | The `cerberus-ops-agent` role | Owner merges and applies | not timed (U) | Role $0; calls count to the $20 budget | `make standing-plan`, `make standing-apply` (step 6) | not started; hold, see risk 5 |
| 7 | Smoke call and dev run | Proof of ca-central-1 and the triage path | Owner | not timed (U) | Small; under the $3 AI ceiling | `make triage-dev-run` (step 7) | blocked by G4 |
| 8 | Prompt freeze | The sealed run | Owner | 10 min (U) | $0 | `make triage-freeze-check`, `make triage-freeze` (step 8) | blocked by 7 |
| G5 | E1 live run and merged report | 18.9 and 18.10 | Owner runs, agents write | not timed (U) | E1 $3 AI ceiling; `MAX_USD` 1.25 per run ([18.8 plan](2026-12-05-18-8-triage-agent-eval.md)) | `make rtr-sealed` and the steps in step 9 | not started |
| G6 | 21.11f investigator eval | 19.2 stage 2 and the public demo | Owner runs | not timed (U) | $1 console line (ADR 0039 D6) | Command not found in the Makefile (step 10) | waiting |

Cost sources: [docs/adr-status.md](../adr-status.md), "December exception" (budget alert $40, E1-Core
stop $20, AI $3). ADR 0039 D6 gives the $1 console line. ADR 0037 gives $20 a month and $0 idle.

## 2. Steps in order

Do the steps in this order. Stop at any step that does not match what this pack says.

### Step 1. Record G1 (employment-agreement check)

**Done 2026-12-25.** The owner stated "Employment-agreement check: done 2026-12-25" and an agent recorded it (PR #472). The text below is kept for the record.


1. Open `docs/lab/README.md`.
2. Go to line 11. The current text is:

   ```
   Employment-agreement check: pending, to be recorded by the owner.
   ```

3. Replace the line with this text. Use the real date in place of `<YYYY-MM-DD>`:

   ```
   Employment-agreement check: done <YYYY-MM-DD>.
   ```

4. Line 80 also says the check "is still pending". Decide now. Either tell the agent to change
   that line in the same PR, or leave it. The owner choice is recorded here: none yet (owner).
5. Open a one-line PR with this change. You can ask `cerberus-git` to open it. Do not change
   other text in the file.
6. Merge the PR only when you give the word.

### Step 2. Decide the E1 freeze order

ADR 0032 Decision 3 and the 18.9 protocol set the order: freeze first, then the sealed run. The
sealed data `e1-sealed-001` was made before the freeze. An Opus review on 2026-12-20 blocked the
freeze. The owner has not answered it in any file.

Choose one option and write the answer in the PR or in an ADR note:

1. **Option A (recommended in the survey):** freeze with a new salt, then make a new sealed run
   `e1-sealed-002`.
2. **Option B:** amend ADR 0032 Decision 3 and disclose the order. This needs an ADR text change
   by the agent. ADR status stays with the owner.

For option A, choose the new salt yourself. Write it into `~/.cerberus/e1-salt` with an editor.
Do not put the salt in the repo or in chat. Then limit the file to your user only:

```
chmod 600 ~/.cerberus/e1-salt
```

### Step 3. Read the Bedrock profile id and Regions

1. Open the Bedrock console in region `us-east-1`. The module runbook uses this region.
2. Open **Cross-region inference**. Find the `us.` Claude Haiku 4.5 profile.
3. Copy the profile id. It starts with `us.anthropic.claude-haiku-4-5`.
4. Copy the list of Regions the profile routes to. Do not guess this list (the runbook marks it
   unverified).
5. Keep the values in the shell only, for this session. Do not write them to a file yet:

   ```
   read -r OPS_PROFILE_ID
   ```

   Paste the profile id and press Enter. Repeat for the Region list with `read -r OPS_REGIONS`.

**Conflict, owner decides before step 6.** The module runbook
([terraform/modules/ops_agent_role/README.md](../../terraform/modules/ops_agent_role/README.md))
puts both values in `terraform/envs/dev-standing/main.tf`. That file is committed. The card asked
to keep them out of git. The profile id is a public model id. It holds no account number. Pick one:

- A. Follow the runbook. The values go into `main.tf` in the role PR. Check that they hold no
  account number or ARN before the PR opens.
- B. Keep them out of git. Then the role PR needs a different input method. This needs a
  decision first.

### Step 4. Clear the CI apply of `dev-standing`

A CI apply of `dev-standing` failed on 2026-12-05, after PR #234. A note from that day says the
owner must run a local apply first. Whether this is already done is unverified. Check first.

1. Run these commands from the `main` checkout with the owner profile:

   ```
   export AWS_PROFILE=<profile-id>
   make standing-init
   make standing-plan
   ```

2. Read the plan. The note from 2026-12-05 expects an in-place change to the console policy for
   CI apply. Any other change is a surprise. Stop and report it.
3. If the plan shows changes, apply them. Type `yes` when Terraform asks:

   ```
   make standing-apply
   ```

4. If the plan shows no change, skip the apply. Record that in the PR text.

### Step 5. Write the dated money OK

1. Open `docs/adr-status.md`. Go to the "December exception" heading (near line 174).
2. Add one line under it. Use this text as the suggestion. The owner sets the date and the
   amounts:

   ```
   Money OK, <YYYY-MM-DD> (owner): December 2026 only. E1 live eval inside the $3 AI ceiling, plus the console investigator evals inside the $1 console line (ADR 0039 D6). No spend in January without a new dated OK. Ends 2026-12-31.
   ```

3. Check the numbers before you write the line. The file and ADR text match the suggestion:
   - $3 AI ceiling: "December exception" in `docs/adr-status.md`.
   - $1 console line: ADR 0039 D6 and the ADR 0041 row (owner OK of 2026-12-13).
   - Budget alert $40 and E1-Core stop $20: "December exception" in `docs/adr-status.md`.
4. Owner decision: the 2026-12-13 OK already gives $1 for developer mode in December (ADR 0041).
   Say in the line whether the new $1 adds to it or covers it.
5. Do not start any spend before this line is on `main`.

### Step 6. Role PR (G3), then plan, merge and apply

Do this after steps 1, 3 and 4. Also read risk 5 first. Under ADR 0041 D6 option B the role PR does not wait for
the E1 report (risk 2). An agent builds 20.2 after step 1; 20.2 and 21.11b must be merged before any real call.

1. Tell the agent this brief, in one message:

   ```
   Open the ops role PR (ADR 0039 D5). In terraform/envs/dev-standing/main.tf, module
   ops_agent_role: set enabled = true, inference_profile_id to <value from owner>, and
   routed_regions to <list from owner>. Follow terraform/modules/ops_agent_role/README.md.
   Do not merge.
   ```

2. Run the plan. It must show exactly two additions: `aws_iam_role.ops_agent[0]` and
   `aws_iam_role_policy.ops_agent[0]`:

   ```
   export AWS_PROFILE=<profile-id>
   make standing-plan
   ```

3. Read the trust principal and the two policy statements. Stop if anything else changes.
4. Merge the PR yourself. Merge only when you give the word.
5. Apply locally. Type `yes` when Terraform asks. Do this after the merge and after step 4:

   ```
   make standing-apply
   ```

6. Run the runbook check in step 5 of the module README. It makes two short calls. Each call
   costs a fraction of a cent. Do not skip the denied call.

### Step 7. Smoke call and dev run

1. In the root account console, open Service Quotas. Check the Haiku 4.5 quota in `ca-central-1`.
   The check is pending (checkpoint.md, 2026-12-20). The console menu path is unverified.
2. Run one smoke call in `ca-central-1`. The model id to use is unverified:

   ```
   aws bedrock-runtime converse --region ca-central-1 --model-id <model-id> --messages '[{"role":"user","content":[{"text":"Say ok."}]}]' --inference-config '{"maxTokens":20,"temperature":0}'
   ```

3. If the call returns `ValidationException: Operation not allowed` again, stop. Do not try
   `us-east-1` without a recorded reason (ADR 0032 amendment of 2026-12-19). Report it.
4. Fill the model row in `agents/triage/FROZEN.json`. The row is `UNSET` today. Fill
   `profile_id`, `model_id`, `source_region`, `routed_regions`, `price_in`, `price_out` (base
   prices, USD per million tokens), `premium` (a fraction, 0.1 is 10%) and `max_usd`. Add
   `region_reason` only when `source_region` is `us-east-1`. Prices are unverified. Read the
   Bedrock price page yourself.
5. Rewrite the hashes. This is a draft step only:

   ```
   make triage-freeze-regen
   ```

6. Run the dev dry run. It makes no AWS call. Leave out `INIT_LEDGER` on this run:

   ```
   make triage-dev-run RUN_ID=e1-dev-1 LIMIT=1 MAX_USD=0.25 TRIAGE_PROFILE_ID=<profile-id> TRIAGE_REGION=ca-central-1 KELVORA_ATHENA_RESULTS_BUCKET=<athena-results-bucket>
   ```

   `LIMIT` and `MAX_USD` are owner choices. `LIMIT` must be 1 to 8. `MAX_USD` must be at most
   0.50 (Makefile help text). Above 0.25 needs `--allow-higher-cap` in the target.
7. Run the live dev run only after step 5 is on `main`. The first live run on a new laptop needs
   `INIT_LEDGER=1`. Add `LIVE=1` to the same command:

   ```
   make triage-dev-run RUN_ID=e1-dev-1 LIVE=1 INIT_LEDGER=1 LIMIT=1 MAX_USD=0.25 TRIAGE_PROFILE_ID=<profile-id> TRIAGE_REGION=ca-central-1 KELVORA_ATHENA_RESULTS_BUCKET=<athena-results-bucket>
   ```

### Step 8. Prompt freeze

The freeze needs a clean git tree. Merge the `FROZEN.json` PR first, then update `main`.

1. Run the check. It must exit 0:

   ```
   make triage-freeze-check
   ```

2. Run the freeze. It writes the file and prints the tag commands. It writes nothing to git:

   ```
   make triage-freeze
   ```

3. Read the printed tag commands. The tag name should be `e1-prompt-freeze` (18.8 plan, live
   protocol). Run the tag and push commands yourself. Agents never push tags.
4. The CI tag check starts to bind after the tag exists.

Owner note: a model row cannot be added after the freeze (`agents/triage/freeze.py`, lines 74 to
77). Decide now whether the second Ergo row is in. See risk 8.

### Step 9. E1 live run and teardown

1. Make the sealed run with the new run id. It needs `E1_SALT` or `~/.cerberus/e1-salt`:

   ```
   make rtr-sealed RUN_ID=e1-sealed-002 OUT=<out-dir>
   ```

2. Record the truth hash. The file is in the sealed-run folder, not the repo. Use the
   `e1-sealed-002` path:

   ```
   cat ~/.cerberus/e1-truth/e1-sealed-002/truth.sha256
   ```

   Note: the survey quoted the path for `e1-sealed-001`. That is the old run. Do not use it for
   this run. The truth hash goes into `docs/engagements/e1-rtr/eval-report.md` (the placeholder
   on line 40). Commit it as the truth-hash commit (18.9 protocol, step 4).
3. Load the data and run the checks, in this order. Each target names its own inputs in the
   Makefile:

   ```
   make rtr-upload RUN_ID=e1-sealed-002 OUT=<out-dir>
   make rtr-load RUN_ID=e1-sealed-002
   make rtr-silver
   make rtr-gold
   make rtr-dq RUN_ID=e1-sealed-002
   make rtr-reconcile RUN_ID=e1-sealed-002
   make rtr-windows RUN_ID=e1-sealed-002
   ```

4. Run the live triage. The cap is from the 18.8 plan. Set `TRIAGE_PROFILE_ID`, `TRIAGE_REGION`
   and `KELVORA_ATHENA_RESULTS_BUCKET` first. The repeat run on 5 windows (18.8 protocol,
   step 5) uses a flag that is unverified in the Makefile:

   ```
   make triage-run RUN_ID=e1-sealed-002 ARGS="--live --max-usd 1.25 --allow-higher-cap --profile-id <profile-id> --region ca-central-1"
   ```

5. Score the run against the truth file:

   ```
   make triage-report RUN_ID=e1-sealed-002 TRUTH=~/.cerberus/e1-truth/e1-sealed-002/truth.json
   ```

6. Run the O3 k6 test. Follow `docs/engagements/e1-rtr/o3-fraud-api-runbook.md`, steps a to i.
7. Tear down the E1 root. It destroys the customer root, not `dev-compute`:

   ```
   make customer-destroy
   make customer-check
   ```

   `customer-check` must report 0 leftover resources.
8. `CLAUDE.md` says `dev-compute` goes to zero after each session. Run this only if you applied
   `dev-compute` in this session. Whether it is up is unverified:

   ```
   make compute-destroy
   ```

9. The agents then fill the `[[LIVE: ...]]` markers in the E1 report and open the report PR. Run
   `make e1-drafts-check` first. It is offline.

### Step 10. Investigator eval (G6, 21.11f)

1. Check the gates first: G1 to G5 closed, and the money OK (G4) on `main`.
2. Read ADR 0039 D7 for the eval bar: 20 sessions and the injection suite.
3. The command is not in the Makefile. The eval target is unverified. The agent adds it in the
   21.11f PR. Ask the agent for the command before you run anything.
4. The run uses the $1 console line. Stop at the cap in ADR 0039 D7.
5. After G6 passes, the next items are 19.2 stage 2 and the public demo.

## 3. What agents do in parallel

Keep to 2 or 3 lanes at once (lane-working-lessons memory). Each lane ends with one report.

- Gate test lane: tests for the gate checks (G1 to G5) and the freeze checks. No AWS calls.
- Offline eval harness lane: the offline parts of 21.11f. Stubbed client only. No money.
- 20.2 `cerberus_core`: starts after G1 is on `main`. Sonnet security review after the build.
- Bedrock adapter: starts after G2 (20.2) is merged.

## 4. What agents will never do

- Run `terraform apply`, `make standing-apply`, `make customer-apply` or `make compute-apply`.
- Spend money: no live Bedrock call, no `LIVE=1`, no `make rtr-sealed`, no `make triage-run` with
  live args.
- Push tags or run `git tag`. Run `make triage-freeze` only with your word.
- Record an owner check: G1 date, the money OK, the quota check, the price check, the Opus choice.
- Merge a PR. Merge only with your word.
- Put a salt, a profile id, an account number or an ARN into a file or into chat.

## 5. Risks

1. **The clock.** The December exception and the December console OK end 2026-12-31. The budget
   alert returns to $20 after the read that closes December. E1 live (18.9) must finish before
   then. Otherwise you need a new dated OK for January (docs/adr-status.md).
2. **The role PR order (corrected 2026-12-24).** ADR 0039 D8 gate 1 originally said the role-enable
   PR waits for the E1 live report on `main`. **ADR 0041 D6 option B, chosen by you on 2026-12-13,
   lifts gate 1 for the investigator server, `cerberus_core`, the role PR and developer mode.** The
   role PR and developer mode need: the employment-agreement check recorded, 20.2 and 21.11b merged,
   the role PR merged and applied, and the dated money OK. They do **not** need the E1 report. Gate 3
   still holds for 21.11f (the eval and any demo). Confirm that option B still holds. If you prefer
   the older order, wait for G5 before step 6. The build plan is in
   [the build plans](2026-12-24-milestone-2-build-plans.md).
3. **The ca-central-1 refusal.** The first dev run failed with `ValidationException: Operation not
   allowed` (checkpoint.md, 2026-12-20). The cause is not confirmed. The quota check is pending. Do
   not use `us-east-1` without a recorded reason (ADR 0032 amendment, 2026-12-19). The role
   profile is a `us.` profile, so it needs the same reason.
4. **Unverified prices.** The Haiku 4.5 and Ergo prices are unverified. The `FROZEN.json` row
   stays `UNSET` until you read the Bedrock price page.
5. **The stale CI apply.** The `dev-standing` CI apply failed on 2026-12-05. Any merge that touches
   `terraform/modules` or `terraform/envs/dev-standing` fails until a local apply clears it
   (memory note, 2026-12-05). Whether it is cleared is unverified. Step 4 checks it.
6. **The profile id in git.** See the conflict in step 3.
7. **The freeze order.** The Opus pass of 2026-12-20 blocked the freeze until you choose option A
   or B in step 2. No file records your answer.
8. **The second model row.** The Ergo row must be decided before the freeze. No row can be added
   after it (`agents/triage/freeze.py`, lines 74 to 77).
9. **The E1 report line.** `docs/lab/README.md` line 80 also says "pending". Decide in step 1.
10. **Milestone 1 first.** Milestone 2 does not start until you accept Milestone 1 (the rehearsal,
    the recording and the acceptance).

## 6. Rollback and teardown

- **Remove the role.** Set `enabled = false` in `terraform/envs/dev-standing/main.tf`, module
  `ops_agent_role`. Run `make standing-plan`. It must show only the two resources of step 6 to be
  removed. Read it, merge the PR with your word, then run `make standing-apply`. Whether the empty
  inputs pass when `enabled = false` is unverified.
- **Stop the money.** A money OK cannot be undone in the file. Add a line below it with the date
  and the word "withdrawn". This is the owner's choice.
- **Freeze and tags.** Do not delete the `e1-prompt-freeze` tag without your decision. A new salt
  and a new run id start a new sealed run.
- **E1 teardown.** `make customer-destroy`, then `make customer-check`. Never delete bucket data
  (CLAUDE.md).
- **dev-compute.** `make compute-destroy` only if you applied it in this session.
- **Budget.** Return the AWS Budgets limit to $20 after the December read (docs/adr-status.md,
  December exception). This is a manual change in the console.
