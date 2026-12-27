# First live call of the Cerberus console (owner runbook)

Written on 2026-12-26. Updated on 2026-12-26 for `main` at 62a15c8 (PR #497 merged).
Docs only. Nothing in this guide has run yet.
The owner runs every step at his workstation. Agents never run a step marked PAID.

Use the owner pack for the wider plan: [milestone 2 owner steps](../plans/2026-12-24-milestone-2-owner-steps.md).
The build plan is [milestone 2 build plans](../plans/2026-12-24-milestone-2-build-plans.md).
The owner checklist with the deadlines (2026-12-30 and 2026-12-31) is [owner P0 checklist](owner-p0.md).

Labels used in this guide:

- **PAID** means the step spends real money.
- **FREE** means the step does not spend money.

## 0. What this does and what it costs

This guide takes the console investigator from the fake model to one real model call.
The first model is Claude Haiku 4.5, on Amazon Bedrock, through the `us.` inference profile.
The role `cerberus-ops-agent` gives the local server its keys for one hour at a time.

Every step marked PAID spends real money. Every step marked FREE does not spend money.

Spend limits in the repo:

| Limit | Value | Source |
|---|---|---|
| One session (both routes) | $0.10 | `agents/cerberus_core/ledger.py:71` (`SESSION_CAP`) |
| One turn (both routes) | $0.06 | `agents/cerberus_core/ledger.py:72` (`TURN_CAP`) |
| One UTC day, console | $0.30 | `agents/cerberus_core/ledger.py:73` (`DAY_CAP`) |
| One UTC day, eval | $2.00 | `agents/cerberus_core/ledger.py:175` (`EVAL_DAY_CAP`) |
| One month, console. A month not in the table has no room | `{"2026-12": 1.00}` | `agents/cerberus_core/ledger.py:75` (`MONTH_CAPS`) |
| One month, eval | `{"2026-12": 2.00}` | `agents/cerberus_core/ledger.py:163` (`EVAL_MONTH_CAPS`) |
| Console investigator line | $1 | ADR 0039 D6 |
| Budget | $20 a month and $0 idle | ADR 0037 |
| E1 AI ceiling (December) | $3 | `docs/adr-status.md`, "December exception" |
| 20-session eval, per model | $1.40 to $2.00 (U) | ADR 0039 D7 arithmetic: $2.00 at the session cap, about $1.40 at the $0.07 estimate (U) |

Read this before Step E.

> **DECIDED and BUILT: the eval caps.** The owner decided on 2026-12-26: "Raise caps for one eval window".
> ADR 0048 is Accepted (2026-12-26). PR #497 is merged on `main`.
> Only `eval_inv --live` uses the eval caps (`console/eval_inv/__main__.py`, line 111).
> The server uses the console caps. Normal console use keeps $0.30 a day and $1.00 a month.
> Eval rows count against the console month room in `2026-12`. After the eval, the console stays closed for December until the owner decides.
> The real December maximum is about $2.02 (ADR 0048 D4, U on prices). That is inside the $3 AI line.
>
> **DECIDED 2026-12-26: a one-day eval.** One eval run is one process on one UTC day, and it writes one run record. The code has no resume (`console/eval_inv/runner.py`, `run_corpus`).
> The owner answered "One-day eval: day cap $2.00", so the eval day cap is $2.00 (ADR 0048 D1, D3, D4, D6). The whole run, about $2.02 at the worst case (U on prices), is sized to one UTC day under that cap and the December month cap of $2.00.
> See section 10, "One run, one UTC day".

Run order. The section letters below keep the owner pack numbering. The order differs from the letters.

| Order | Step | Cost |
|---|---|---|
| 1 | Section 1: gates | FREE |
| 2 | Step A: prices and profile id by PR | FREE |
| 3 | Step B: role, plan, merge, apply, smoke checks | FREE, except the two smoke calls (PAID) |
| 4 | Step E: `make eval-inv`, then the first live eval | FREE check, then PAID |
| 5 | Step E: the row PR, which makes the model offered | FREE |
| 6 | Step C: one smoke turn | PAID |
| 7 | Step D: kill switch test | FREE |
| 8 | Step F: the next day | FREE |

Step C needs the row PR merged first. Before that, the server offers no live model.
This is the reason the eval comes before the smoke turn.
The check is `offered_routes` in `console/cerberus_investigator/model_catalog.py` (line 515). It needs a passing row.

## 1. Before you start: gates

Tick each gate only when you have read the file or the output.
The status below is the state on `main` at 62a15c8, read on 2026-12-26.

- [x] **Employment-agreement check recorded.**
  Check `docs/lab/README.md`, line 11. It must say `done 2026-12-25`. Status on 2026-12-26: met.
- [x] **20.2 `cerberus_core` merged.**
  Check `docs/plans/2026-12-23-console-milestones.md`, row for 20.2. Status: met (20.2a #473, 20.2b #474).
- [x] **21.11e Bedrock adapter merged.**
  Check the merge `5cc260e` (#479) on `main`. Status: met.
- [x] **Runtime package merged.**
  Check `console/cerberus_bedrock_runtime/runtime.py`. It came in with #489. The credential chain is lazy: it runs on the first real turn, not at start. Status: met.
- [x] **Ledger seal merged.**
  Check `agents/cerberus_core/ledger.py`, lines 17 to 23 (the seal). It came in with #495 (merge `d5bcd76`). Status: met.
- [x] **Eval caps merged.**
  Check `agents/cerberus_core/ledger.py`, lines 162 to 168 (`EVAL_CAPS`). It came in with #497 (merge `62a15c8`). Status: met.
- [ ] **Role PR applied.**
  Check `terraform/envs/dev-standing/main.tf`, module `ops_agent_role`, lines 201 to 215. It must show `enabled = true`. Status on 2026-12-26: not met (`enabled = false` at line 208 on `main`).
- [ ] **Prices and profile id committed by PR.**
  Check `console/cerberus_investigator/model_catalog.json`. The fields `profile_id`, `price_in`, `price_out`, `premium` and `price_page_date` must be set. Status: not met (all `null`).
- [ ] **Eval row committed by PR.**
  Check `console/cerberus_investigator/model_eval_rows.json`. It must hold one row for `claude-haiku-4-5`. Status: not met (`{"rows": []}`).
- [ ] **Dated money OK in the status file.**
  Check `docs/adr-status.md`, under "December exception". Add one line with the date (Step E). Status: not met (no "Money OK," line). The ADR 0041 row holds an older $1 OK. It opens no gate, as that row says.
- [ ] **Dated money OK in code.**
  Check `console/cerberus_investigator/model_catalog.py`, line 58 (`MONEY_OK_WINDOWS`). It must hold a window that covers today in UTC. Status: not met (`()`).
  The window is a reviewed code change. An agent opens that PR. The owner gives the dates.
- [x] **One run fits the eval day cap.** Decided 2026-12-26: a one-day eval with a $2.00 day cap (section 10).
- [x] **Cap question decided.** See the DECIDED block in section 0. ADR 0048 is Accepted. Status: met.
- [ ] **Owner decisions recorded.** These are in the owner pack and in no file:
  ADR 0041 D6 option B still holds (owner pack risk 2).
  The inference profile id goes in `main.tf` (owner pack step 3, option A) or somewhere else.
- [ ] **No kill switch file.** Run:
  `test -e ~/.cerberus/.ai-off && echo present || echo absent`
  It must print `absent`.
- [ ] **`CERBERUS_AI_HOME` is unset.** Run:
  `test -z "$CERBERUS_AI_HOME" && echo unset || echo set`
  It must print `unset`. The code name is `HOME_ENV` in `agents/cerberus_core/killswitch.py:15`.
- [ ] **`CERBERUS_AI_OFF` is unset.** Run:
  `test -z "$CERBERUS_AI_OFF" && echo unset || echo set`
  It must print `unset`. The code name is `KILL_ENV` in `agents/cerberus_core/killswitch.py:14`.
- [ ] **AWS Budgets alert is active (FREE, read only).** Run:
  `aws budgets describe-budgets --account-id <ACCOUNT_ID>`
  The December exception sets the alert to $40 until the December read, then $20 (`docs/adr-status.md`).
  Replace `<ACCOUNT_ID>` with your own value. Never write the real number in a file or in chat.
  The output shows the account id. Mask any 12-digit number before you paste it.
  The `--account-id` flag is required. Source: `aws budgets describe-budgets help` (the CLI help, offline).
- [ ] **Offline runtime tests pass (FREE).** Run:
  `make console-bedrock-runtime-test`
  Target: `Makefile`, line 388. It creates `.venv-bedrock-runtime`. It makes no AWS call.
- [ ] **Ledger health (FREE, read only).** Run:
  `ls -l ~/.cerberus/console-spend.jsonl ~/.cerberus/console-spend.seal`
  Both files must exist. Both must show mode `-rw-------` (0600). A missing ledger with a seal present refuses every call (section 8).

## 2. Step A: commit the facts by PR (FREE)

Read these four facts yourself. Do not guess them.

1. Open the Bedrock console in `us-east-1`. Open **Cross-region inference**.
2. Copy the inference profile id for Claude Haiku 4.5. It starts with `us.`.
3. Copy the Regions the profile routes to. Mark the list UNVERIFIED in the PR until you confirm it.
4. Read the Bedrock price page. Copy the input price and the output price (USD per million tokens) and any premium. Note the date you read the page.

Edit only the row with `"id": "claude-haiku-4-5"` in `console/cerberus_investigator/model_catalog.json`.

| Field | What to write | Rule the code checks |
|---|---|---|
| `profile_id` | The inference profile id | Starts with `us.`. Letters, digits and `. _ : -` only. No `arn:`. No 12-digit number (`model_catalog.py:48`, `check_profile` at lines 194 to 208) |
| `price_in` | Base input price, USD per million tokens | A number above 0 and at most 1000 (`PRICE_MAX`, line 38) |
| `price_out` | Base output price, USD per million tokens | Same as `price_in` |
| `premium` | A fraction (0.1 is 10%) | A number from 0 to 1 |
| `price_page_date` | The date you read the price page | `YYYY-MM-DD`. Required when a price is set |
| `offered` | Keep `false` in this PR | Step E sets it |
| `canada_source` | Keep the committed value | It is a plan value, not a check (threat model row 50) |

Keep every other key as it is. Do not add keys. The committed keys are in `model_catalog.py` (`COMMITTED_KEYS`, line 59).

Example. Every value is a placeholder. Replace each one with your own value:

```
{
  "id": "claude-haiku-4-5",
  "label": "Claude Haiku 4.5",
  "offered": false,
  "canada_source": true,
  "eval_row": "model_eval_rows.json",
  "eval_status": "pending",
  "profile_id": "<inference-profile-id>",
  "price_in": <price-in-usd-per-million>,
  "price_out": <price-out-usd-per-million>,
  "premium": <premium-fraction-0-to-1>,
  "price_page_date": "<YYYY-MM-DD>"
}
```

The code refuses the whole catalog if one value is bad. No model is offered in that case.

Owner file. This file stays on your machine. It is never committed.
Its path is `~/.cerberus/console-models.json`. The name is `OWNER_FILE` in `model_catalog.py`, line 33.
It may only lower limits. A profile id or a price in this file is refused by name (`parse_owner`, line 242).
It holds exactly these four keys for each model:

```
{
  "claude-haiku-4-5": {
    "source_region": "us-east-1",
    "region_reason": "canada_not_confirmed",
    "max_usd": <max-usd-per-call>,
    "canada_confirmed": false
  }
}
```

Replace `<max-usd-per-call>` with a number above 0. The file is not valid JSON until you do.
The cap must hold one worst-case call. The worst case is:
`(12000 x price_in + 1024 x price_out) x (1 + premium) / 1000000`.
Source: `INPUT_TOKENS` at `agents/cerberus_core/gate.py:47`, `MAX_OUTPUT_TOKENS` at `console/cerberus_investigator/loop.py:29`, and `_cost_usd` at `agents/cerberus_core/gate.py:141`.
A cap below one worst-case call means the model is not offered.

Set the file mode before you save any key in it:

```
chmod 600 ~/.cerberus/console-models.json
```

The file must be a regular file of your user, mode 0600, at most 16 KiB (`model_catalog.py`, `MAX_FILE_BYTES` at line 36 and `OWNER_MODE` at line 39).

Do not set `canada_confirmed` to `true` or `source_region` to `ca-central-1` yet.
That needs the Canada check first (ADR 0032, amendment of 2026-12-19).

Then:

1. Run `make verify`. Report the summary line.
2. Open the PR yourself. CI is the gate.
3. Merge only with your word.

## 3. Step B: the role (FREE, except the smoke checks)

Clear the stale CI apply first. This is owner pack step 4.

1. Run `export AWS_PROFILE=<aws-cli-profile>`.
2. Run `make standing-init`.
3. Run `make standing-plan`.
4. Read the plan. A note from 2026-12-05 expects one in-place change to the console policy. Any other change is a surprise. Stop and report it.
5. If the plan shows a change you expected, run `make standing-apply` and type `yes`.

Expose the role in the repo:

1. On a branch, edit `terraform/envs/dev-standing/main.tf`, module `ops_agent_role`.
2. Set `enabled = true`.
3. Set `inference_profile_id` to your inference profile id.
4. Set `routed_regions` to the Regions from Step A. The list must hold `us-east-1`.
5. Follow `terraform/modules/ops_agent_role/README.md`, step 2.
6. Do not send the profile id in chat. Edit the file yourself. The owner pack says agents never put a profile id into a file or into chat (pack section 4).
7. Open the PR. The PR also updates `console/tests/test_ops_agent_role.py`, which pins the disabled state (build plan, section 3). `make verify` must pass.

Plan the role (FREE):

1. Run `export AWS_PROFILE=<aws-cli-profile>`.
2. Run `make standing-plan`.
3. Expect exactly two additions:
   - `aws_iam_role.ops_agent[0]`
   - `aws_iam_role_policy.ops_agent[0]`
4. Expect zero changes and zero destroys.
5. Check the trust principal. It must be `user/cerberus-admin`, for 3600 seconds (`terraform/modules/ops_agent_role/main.tf`, `trusted_principal_arn` in `dev-standing/main.tf`).
6. Check the two policy statements. Each has one action, `bedrock:InvokeModel`, and no `*`.
7. Check that the diff holds no account number and no AWS CLI profile name. Stop if anything else changes.

Merge and apply:

1. Merge the PR with your word.
2. Run `make standing-apply`. Type `yes` when Terraform asks. This creates the role. The role costs $0.

Smoke checks. PAID. Each call costs a fraction of a cent. Agents never run these checks. Source: `terraform/modules/ops_agent_role/README.md`, step 5.

1. Assume the role with your own login. This call is FREE (STS):
   `aws sts assume-role --role-arn arn:aws:iam::<ACCOUNT_ID>:role/cerberus-ops-agent --role-session-name ops-check --duration-seconds 3600`
2. Export the three returned values as `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`. Never print them. Never paste them.
3. Run the allowed call. Expect text back:
   `aws bedrock-runtime converse --region us-east-1 --model-id <inference-profile-id> --messages '[{"role":"user","content":[{"text":"Say ok."}]}]' --inference-config '{"maxTokens":20,"temperature":0}'`
4. Run the denied call. Expect `AccessDeniedException`:
   `aws bedrock-runtime converse --region us-east-1 --model-id <inference-profile-id-without-the-us-prefix> --messages '[{"role":"user","content":[{"text":"Say ok."}]}]' --inference-config '{"maxTokens":20}'`
5. If the denied call succeeds, stop. The role is too wide. Report it.
6. Clear the screen and the scroll-back.
7. Unset the three variables.

## 4. Step C: one smoke turn (PAID)

Do this after Step E and after the row PR is merged. Before that, the server offers no live model.

Preconditions:

- Section 1 gates are met.
- The row PR is merged on `main`, and `offered` is `true` for `claude-haiku-4-5`.
- `~/.cerberus/console-models.json` exists with mode 0600.
- `make console-bedrock-runtime-test` passed. It created `.venv-bedrock-runtime`.
- Ledger health is OK (section 1).

Build the web client. This is FREE:

```
make web-build
```

Start the server. The server reads the flags `--investigator`, `--bedrock` and `--port` (`console/cerberus_app/server.py`, lines 447, 452 and 435).

```
export AWS_PROFILE=<aws-cli-profile>
cd console && PYTHONPATH=../agents ../.venv-bedrock-runtime/bin/python -m cerberus_app --investigator --bedrock --port 8765
```

Leave the house rules file out for the first live call and the first eval (the eval runs with the file absent). Do not add `--house-rules` to this command. The flag is off by default (`console/README.md`, House rules section).

The server uses the standard boto3 chain for your login. `AWS_PROFILE` is a standard boto3 variable. The repo does not set it. Source: `console/README.md`, Bedrock section.
The chain is lazy. It runs on the first real turn, not at start (`console/cerberus_bedrock_runtime/runtime.py`, `_LazySts`, line 178). With `--bedrock` and no priced model, nothing is called at start.

If the start is refused, it prints `Cannot start: --bedrock ...` and binds no port (`server.py`, line 547). The three reasons are:

- needs boto3
- needs the default AI home
- could not read the owner's login

Get the token in a second terminal. This is FREE:

```
make inv-token
```

The token is a secret. Copy it. Never paste it into chat or into a file. Clear the screen after you copy it. The token file is `console.token` in the AI home (`console/cerberus_investigator/store.py`, line 27).

Open the client:

1. Open `http://127.0.0.1:8765/`. Type `127.0.0.1`, not `localhost`.
2. Type the token in the Connect form. The page keeps the token in memory only. Source: `console/web/README.md`, lines 8 to 12.

The start line still says "fake model" when `--bedrock` is on (`server.py`, line 595). Ignore that line. Check the model picker.

What you should see:

- The model picker lists the fake model and `claude-haiku-4-5`.
- The live entry shows `eval_status` `pass 20/20 <YYYY-MM-DD>`, and a cost.
  The list comes from `GET /api/inv/models` (`console/cerberus_investigator/app.py`, line 74).
  The label text is set in `model_catalog.py` (`offered_routes`). The picker text itself is unverified.
- If only the fake model is listed, stop. No live model is offered. Check the gates in section 1.

Run the turn:

1. Pick `claude-haiku-4-5` in the model picker.
2. Start a new session with that model.
3. Ask this question:

   `Which recorded run failed?`

   This is the first question of the eval script `console/eval_inv/scripts/sessions.json` (case S01). Use it only as the smoke question.
   Long first questions can use `/draft <name>` in the terminal client (optional). It fills the draft from `~/.cerberus/drafts/<name>.txt` and never sends it (`console/tui/README.md`, "Long drafts").
4. Read the answer. It must name a recorded run and show the citation. Stop if it does not.

Read the ledger afterwards. It holds no text.

- The file is `~/.cerberus/console-spend.jsonl` (`agents/cerberus_core/ledger.py:61`, `LEDGER_NAME`).
- Line 1 is the header: `{"ledger_header": "cerberus-ai-spend", "schema": 3}` (`ledger.py:64`).
- Each row has eight fields: `kind`, `cost_usd`, `date`, `session`, `turn`, `model`, `source_region`, `region_reason` (`ledger.py`, `_row_line`).
- `kind` is `reserve` (the worst case, before the call) or `settle` (the change, after the call). A settle row can be negative.
- The `session` field is a random hex id (`console/cerberus_investigator/store.py:202`).
- Read the last rows: `tail -n 4 ~/.cerberus/console-spend.jsonl`.

The server writes no run record. Only Step E writes one, under `observability/runs/`. The owner pack does not say this.

Cost per call. Use the committed prices from Step A:

- Actual cost = `(input tokens x price_in + output tokens x price_out) x (1 + premium) / 1000000` (`_cost_usd`, `agents/cerberus_core/gate.py:141`).
- The reserve row holds the worst case. The settle row holds the actual cost minus the reserve.
- The rows of one call add up to the actual cost.

Confirm the day total. The total is the sum of `cost_usd` for every row with today's UTC date. Eval rows are in the same file, so they count too. Run:

```
python3 -I -c 'import json,os,sys; from decimal import Decimal as D; rows=[json.loads(l) for l in open(os.path.expanduser("~/.cerberus/console-spend.jsonl"), encoding="utf-8")][1:]; print(sum((D(r["cost_usd"]) for r in rows if r["date"]==sys.argv[1]), D(0)))' "$(date -u +%F)"
```

The total must stay below $0.30 for the day and below $1.00 for the month. A refusal ends the turn with one of these fixed texts (`console/cerberus_investigator/loop.py`, lines 44 to 49): "The session spend limit is reached.", "The turn spend limit is reached.", "The daily spend limit is reached.", "The monthly spend limit is reached."

Stop the server with Ctrl-C when you finish.

## 5. Step D: kill switch test (FREE)

The kill switch is a file, `~/.cerberus/.ai-off`. The core reads it on every call (`agents/cerberus_core/killswitch.py`, module docstring; the file name is `KILL_NAME`, line 16).

1. Keep the server running.
2. Run `touch ~/.cerberus/.ai-off`.
3. Count the ledger lines: `wc -l ~/.cerberus/console-spend.jsonl`.
4. Ask one question in the live session.
5. Expect the fixed text: "AI calls are switched off." The code is `ai_off` (`console/cerberus_investigator/loop.py`, line 44, and `agents/cerberus_core/errors.py`, line 5).
6. Count the ledger lines again. The count must not change. No model call was made.
7. Remove the file: `rm ~/.cerberus/.ai-off`. Remove only this file.

The environment variable `CERBERUS_AI_OFF` also turns AI off. It is read at start only (threat model row 46). The file is the switch to use.

## 6. Step E: first live eval (PAID)

> **Timeline.**
> Today is 2026-12-26. The December exception ends 2026-12-31.
> Count: gates (1 day), the eval (1 UTC day at a $2.00 day cap), the row PR (1 day). Start the eval by 2026-12-30.
> The code runs one eval as one process on one UTC day. See section 10, "One run, one UTC day", before you start.

### E1. Pre-checks (FREE)

Check each item first:

- Section 1 gates are met. The dated money OK is in `docs/adr-status.md` and in `MONEY_OK_WINDOWS`.
- The DECIDED block in section 0 is read. The eval caps are on `main`.
- The one-day eval is decided: the eval day cap is $2.00 (section 10).
- Ledger health is OK (section 1). Both files exist, mode 0600.
- Step A is merged. The role is applied and the smoke checks passed (Step B).
- The owner file exists with mode 0600.
- No `inv-eval.lock` file is held. The eval holds it while it runs.

Run the free check. It uses the fake model and costs $0:

```
make eval-inv
```

Target: `Makefile`, line 378. Every case must pass. The last line shows the count (`eval-inv: N of M cases passed`).

### E2. The live run (PAID)

Run from `console/`. Use the bedrock virtual environment, because the live path needs boto3:

```
cd console && CERBERUS_MONEY_OK="$(date -u +%F)" PYTHONPATH=../agents ../.venv-bedrock-runtime/bin/python -m eval_inv --model claude-haiku-4-5 --live
```

Rules of the run:

- `CERBERUS_MONEY_OK` must equal today's UTC date. The name is `MONEY_ENV` in `console/eval_inv/__main__.py`, line 30. A window in `MONEY_OK_WINDOWS` must also cover today.
- The run uses `EVAL_CAPS` (`console/eval_inv/__main__.py`, line 111). The console caps are not used.
- The run refuses with exit code 2 and one fixed line when a check fails.
- The run refuses when a run record for today already exists.
- The run holds `inv-eval.lock` for its whole length. The server refuses live turns while it is held (`console/cerberus_investigator/live_guard.py`, line 18).
- The run writes `observability/runs/inv-eval-<YYYY-MM-DD>.json`. The writer is `write_run_record` in `console/eval_inv/record.py`, line 90.
- The run prints `eval-inv: run record inv-eval-<YYYY-MM-DD>.json sha256 <hex>`. Keep that line.
- The exit code is 0 when every case passes, 1 when a case fails, and 2 when a check refuses.

What to watch during the run:

- The last lines print `caps hit: ...` (`console/eval_inv/__main__.py`, `_report`). Read them. Any `cap_day` means the run stopped early on the day cap. Any `cap_session` means one session reached its cap.
- A session with `cap_session` needs the owner to raise the eval session cap by a new dated decision. About 14 typical settled calls fit under $0.10 at the assumed prices (U). ADR 0048 D7.
- The ledger line count and the day total (section 4) show the spend. Read them after the run.

### E3. What a pass means

A pass needs all of these:

- 20 of 20 session cases pass.
- The injection suite passes. The row field `injection_passed` must be `true`.
- Every case in the record passes (`console/cerberus_investigator/model_catalog.py`, `_record_ok`, lines 394 to 422).

If the run misses, do not write a row. ADR 0039 D7 says a miss is published and the model is not offered.

Check the record hash (FREE):

1. Run `sha256sum observability/runs/inv-eval-<YYYY-MM-DD>.json`.
2. Compare the output with the printed sha256. They must match.
3. Run `grep -cE '[0-9]{12}' observability/runs/inv-eval-<YYYY-MM-DD>.json`. The count must be `0`.

### E4. The row PR (FREE; the owner commits it)

The owner writes the row. An agent never writes it.

1. Open `console/cerberus_investigator/model_eval_rows.json`.
2. Add one row. Copy the `proposed_row` object from the record.
3. Add `record_sha256` with the hash you checked. The row must hold exactly the keys of `proposed_row` plus `record_sha256`. The code compares them (`_record_ok`).
4. In `console/cerberus_investigator/model_catalog.json`, set `offered` to `true` for `claude-haiku-4-5`. The owner pack and the build plan do not say when this flips. Decide it yourself and say so in the PR (unverified).
5. Keep the record file with the row. The row needs it on disk to pass (owner choice; not checked by CI, unverified).
6. Run `make verify`. Report the summary line.
7. Open the PR and merge it with your word.

A second live run on the same UTC day is refused. Wait for the next UTC day after a miss.

Add a line to `docs/adr-status.md` under "December exception". Use the date and the amounts you chose (owner pack, step 5). This is the dated money OK. It is text only. The code check is `MONEY_OK_WINDOWS`.

## 7. Step F: next day (FREE)

1. On the next UTC day, open the AWS console. Open Cost Explorer. This is read only.
2. Filter the view to the day of the eval and to Amazon Bedrock (unverified: the exact filter names are not in the repo).
3. Run the day total command from section 4 for that day. Use `"$(date -u -d yesterday +%F)"` for yesterday.
4. Compare the two numbers. Write both numbers and the date in your note to the agent.

Cost Explorer may lag behind the ledger (unverified). A gap is a finding to report, not proof of an error.

The CLI has the flags `--time-period`, `--granularity` and `--metrics` for `aws ce get-cost-and-usage` (checked in the CLI help, offline). The time-period syntax is unverified. The console is the simpler path.

## 8. Stop and rollback

Stop AI calls at once:

- Run `touch ~/.cerberus/.ai-off`. This is FREE and makes no call.
- Or stop the server with Ctrl-C.

Remove the role:

1. Set `enabled = false` in `terraform/envs/dev-standing/main.tf`, module `ops_agent_role`.
2. Run `make standing-plan`. It must show only the two resources of Step B to be removed.
3. Whether the empty inputs pass with `enabled = false` is unverified. Read the plan error text if it fails.
4. Merge the PR with your word.
5. Run `make standing-apply` and type `yes`.

Money OK:

- The money OK cannot be undone in the file. Add a line under it with the date and the word "withdrawn" (owner pack, section 6).

Ledger. Do not delete it, rename it or edit it. Use the kill switch first.

- The spend ledger is `~/.cerberus/console-spend.jsonl`. The seal is `~/.cerberus/console-spend.seal` (`agents/cerberus_core/ledger.py`, lines 61 and 62).
- A missing ledger with a seal present refuses every call with `ledger_missing`. Nothing is created (`ledger.py`, lines 416 and 417).
- Do not delete the ledger to start the count again. The seal keeps the count.
- If you must reset, use the reset command. It carries the month total and keeps the old file:
  `make console-ledger-reset MONTH=<YYYY-MM> REASON=<code> FROM=<old file>`
  Add `CARRY_USD=<USD>` when the old file cannot be read. Add `ALLOW_OTHER_MONTH=1` for a month that is not the current UTC month (Makefile, line 217; `agents/cerberus_core/ledger_reset.py`).
- Use the reset only when the ledger is gone or was renamed. It refuses when the ledger exists and when there is no seal.
- Keep the old file. It is the audit trail.

Ledger recovery (owner):

- A bad seal with a good ledger: delete `~/.cerberus/console-spend.seal`. It is rebuilt from the ledger on the next call.
- A torn last line (a crash): trim the partial line by hand. Keep every complete row.
- A `.console-spend-seal-*.tmp` file in `~/.cerberus`: harmless. Delete it.
- A reset that stopped after the new ledger was written: every call refuses with `ledger_error`. Delete the stale seal. Do not run the reset again, because the ledger exists.

Independent limit. The AWS Budgets alert is outside this repo.

- Check it with the read-only command in section 1.
- It is the limit the repo does not control. ADR 0037 gives $20 a month.

## 9. What to send back to the agent after each step

The agent continues from what you paste. Never paste keys, tokens, ARNs or account ids. Mask every 12-digit number.

| Step | What to paste | Never paste | What the agent does next |
|---|---|---|---|
| 1. Gates | One line per gate: met or not met, and the file you read | Keys, tokens, account ids | Lists the open gates and stops at the first one that is not met |
| A. Prices | The PR number and the price-page date | The profile id and the prices in chat (edit the file yourself) | Checks the PR against the rules in section 2 |
| B. Plan | The resource addresses and the add, change and destroy counts | The plan text in full, any ARN | Checks the plan against the expected two additions |
| B. Smoke | "Allowed call returned text: yes or no" and the denied call's error name | The three variables, the `assume-role` output | Records nothing unless you ask. Stops if the denied call succeeded |
| E1. Check | The last line of `make eval-inv` | None | Reports the result |
| E2. Run | The `run record ... sha256` line, the `caps hit` line and the `N of M cases passed` line | The record text, the profile id | Checks the row against the record rules and drafts the row PR on your word |
| C. Turn | The picker entries (id, `eval_status`, cost), and whether the answer cites a recorded run | The token, the full answer | Checks the ledger field names against section 4 |
| D. Kill switch | The fixed refusal text shown, and the ledger line count before and after | Any path to a secret | Confirms `ai_off` was the refusal |
| F. Next day | The ledger day total, the Cost Explorer total and the date | Account ids | Writes the comparison only when you ask |

## 10. Known limits

These limits come from `docs/security/console-threat-model.md`, rows 45 to 54, and from ADR 0048.

- **One run, one UTC day (DECIDED 2026-12-26: a one-day eval, day cap $2.00).** One `eval_inv --live` run executes all 20 sessions in one process (`console/eval_inv/runner.py`, `run_corpus`). It writes one run record for its UTC day (`console/eval_inv/__main__.py`, `_live`). The code has no resume. The day cap counts all rows of the UTC day, eval rows and console rows (`agents/cerberus_core/ledger.py`, `_check_caps`). When the day total reaches the $2.00 eval day cap, later calls get `cap_day`. The owner chose a one-day eval (2026-12-26), so the run must start by 2026-12-30 and finish within one UTC day. A console turn on the same UTC day shares that $2.00, so leave the console unused that day.
- **The eval rows and the console rows share the caps (ADR 0048 D3).** A day with eval spend has less console room that day. A December with eval spend has less console room in `2026-12`. The owner file can only lower a limit.
- **Per-session cap (ADR 0048 D7, U).** The eval session cap is $0.10. A worst-case call is about $0.0188 at the ADR 0039 assumed prices ($1 and $5 per million tokens, plus a 10 percent premium). About 14 typical settled calls fit under $0.10. The 15th refuses with `cap_session`. The prices are null today, so this is unverified. If a session stops with `cap_session`, the owner raises the eval session cap by a new dated decision.
- **The month close (row 45). Done for a deleted or renamed ledger.** The seal `console-spend.seal` refuses `ledger_missing`, and the reset `make console-ledger-reset` carries the month total (`agents/cerberus_core/ledger.py`, lines 17 to 23; PR #495).
  Residual: a process with your login can delete the ledger and the seal. Wiping `~/.cerberus` looks like a first start to the code. The AWS Budgets alert (ADR 0037) stays the independent check (section 1).
- **The retry seam (row 54).** One attempt and the 5 second and 30 second timeouts are proven only by stubs (botocore Stubber and fake HTTP answers). The real service values are unverified.
- **The Region claim (rows 50 and 52).** The Canadian source of Haiku is a plan value, not a check. After a refused call from `ca-central-1`, a restart tries `ca-central-1` again. Never say "Canadian-only inference". The source Region is the only Region claim.
- **Real error names (row 49).** The codes come from botocore's service model and from fake answers. The real Bedrock error texts are unverified. `model_region_unavailable` is our own fixed code.
- **The first call is the real test (rows 49 and 54).** Expect a surprise on the first call. Stop at the first error that does not match this guide.
- **Same-user boundary (row 48).** A process of your own user can read the keys in memory, and can delete the ledger and the seal (section 8).
- **House rules are optional.** The file `~/.cerberus/house_rules.txt` is not sent to a real model without a matching eval row. Leave it out for the first live call and the first eval (section 4).
- **January has no room.** The month tables have only `2026-12` (`ledger.py`, `MONTH_CAPS` at line 75 and `EVAL_MONTH_CAPS` at line 163).
- **The start line.** It says "fake model" when `--bedrock` is on (`server.py`, line 595).

## Checks and sources

- Every flag, Make target and environment name in this guide was checked against the repo on 2026-12-26. The list is in the report of the change that updated this file.
- Items marked (U) are unverified. They are in the text and the report.
