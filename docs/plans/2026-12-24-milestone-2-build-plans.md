# Milestone 2 build plans: 20.2 `cerberus_core`, 21.11e Bedrock adapter, role PR

Date: 2026-12-24. Status: **plans only. No code is written and nothing is applied.**

**Gate, first line of every plan below:** nothing starts before `docs/lab/README.md` says
`Employment-agreement check: done <date>` (ADR 0039 D8 gate 2, kept by ADR 0041 D6). Today it says
"pending, to be recorded by the owner". Only the owner can record it. The owner chose on 2026-12-24 to
prepare these plans and write no `cerberus_core` code until then.

Facts marked (V) were read from a file on `origin/main` (or the named branch) on 2026-12-24. Items marked
(U) are unverified. The three plans were written by read-only Sonnet planners; this file is the
condensed record. Each lane that builds from it must re-read the code first.

Order of work: #469 (model gate test), #470 (eval harness), then 20.2a, 20.2b, a small "prompt v2" PR,
then 21.11e. The role PR is separate and the owner applies it.

## 1. Step 20.2 `cerberus_core` (6 h; stop at 9 h, ADR 0039 D9): 20.2a merged (#473); 20.2b in review

What it unlocks: 21.11e, the role-enable PR and 21.16 developer mode. It does **not** unlock a live
call: that also needs the role applied and a dated money OK (ADR 0039 D8 gate 3). The December OK
lapses 2026-12-31 (V), so a January call needs a new one.

### Design

New package `agents/cerberus_core/`. Stdlib only. No `boto3`, no network, no model client, no import of
`agents/triage/*` or `agent_eval/live.py` (both are frozen; write new code, copy none).

| Module | What it does |
|---|---|
| `killswitch.py` | `off()` is true if env `CERBERUS_AI_OFF` is non-empty or the file `<ai_home>/.ai-off` exists. Read on **every** call, never cached. Any error other than "not found" means off (fail closed). `ai_home` is `CERBERUS_AI_HOME` or `~/.cerberus`. |
| `ledger.py` | File `<ai_home>/console-spend.jsonl`, mode 0600. `reserve()` checks and appends under one short `flock`; `settle()` books actual minus reserved. A failure, timeout or cancel keeps the reserve booked; settle with no usage books the worst case. Caps: session $0.10, day $0.30, month table `{"2026-12": 1.00}` and **every other month 0** (fail closed). A bad line, a missing file or a write error refuses. No text, prompt or ARN in any row. `eval_lock_held()` refuses a turn while an eval sweep holds the `ai-spend.jsonl` lock (open it read-only; never create it). |
| `masking.py` | `mask(text)` is pure and idempotent. Keeps today's `redact` classes and placeholders, and adds: AWS access key ids (`AKIA`, `ASIA`), secret access keys (labelled, or bare 40 characters with upper, lower and a digit; plain hex is **not** masked, to keep git shas), `password`, `secret`, `token`, `api_key`, `authorization` values, bearer tokens, URL credentials, 12-digit and dashed account ids, ARNs, PEM private-key blocks, emails, long session tokens, vendor prefixes (`ghp_`, `sk-`, `xox`). IPs and phone numbers wait for 20.3. |
| `validate.py` | `validate_claims(claims, evidence_ids)` drops a claim with no cite or a cite that is not an evidence id. |
| `freeze.py` | `frozen_files()` reads `agents/triage/FROZEN.json` (never hard-code the count) plus everything under `agents/triage/`. |
| `gate.py` | `gate(adapter, allowlist, fake_type)`. An adapter of **exactly** the fake type (not an `id` a stub can claim) passes unwrapped. Anything else needs an allowlist entry with a price, `eval_status == "pass"` and an eval row file; otherwise `GateRefused`. The wrapper `GatedAdapter.complete()` runs, in order: kill switch, eval lock, worst-case cost reserve, the call, settle in `finally`. Refusals raise `CallRefused` with a reason: `ai_off`, `eval_running`, `cap_session`, `cap_turn`, `cap_day`, `cap_month`, `ledger_error`. |

### How the investigator uses it (line numbers are origin/main, 2026-12-24)

- `console/cerberus_investigator/app.py` line 405, inside `Investigator.__init__`: `self.adapter = gate(adapter or FakeAdapter(), load_allowlist(ALLOWLIST), fake_type=FakeAdapter)`. One write site, so `test_adapter_is_assigned_only_in_investigator_init` stays true. `build()` keeps no adapter argument.
- `loop.py` near line 165 (`answer = adapter.complete(...)`): add `except CallRefused as exc` returning the fixed failure for the reason, and the seven reasons in `FAILURES`. The money check lives in the wrapper, so the loop gets no ledger code.
- `adapter.py`: `ModelTurn` gains `usage` (input and output tokens), so settle uses the returned usage, never an estimate. The fake keeps `None`.
- `context.py` line about 34: `mask()` returns `cerberus_core.masking.mask(text)`; threat-model row 28 changes. `cerberus_live_check.redact` stays for the live-check tool.
- New data file `console/cerberus_investigator/allowlist.json`: `{"models": []}` today.

### Tasks and tests

- **20.2a, core only (3.5 h):** the package, tests `agents/tests/test_core_*.py` (kill switch, ledger, masking, validate, freeze, gate, closure, parity), a `core-test` make target in `make verify`.
- **20.2b, wiring (2.5 h, after 20.2a):** the four edits above, `allowlist.json`, and the replacement of two placeholder tests in `console/tests/test_model_gate.py` (PR #469): `test_kill_switch_state` becomes real kill-switch tests (env blocks; file blocks; a file created between two calls blocks the second; unreadable path fails closed; the fake is not wrapped); `test_allowlist_needs_a_passing_eval_row` becomes real allowlist tests (zero entries today; an entry without a row raises; an adapter claiming id `fake` but not the fake type raises). `Investigator(token, store, OtherModel())` must raise `GateRefused`.
- **"prompt v2" (small, before the first eval run, after #470):** `prompt.py` names the delimiters exactly; a new `PROMPT_SHA256`; re-pin the three test pins; add canary classes (AKIA key, secret key, `password=`, bearer) to `console/eval_inv/scripts/injection.json`. The eval rules hash is unaffected (it hashes `rules.json` only).
- **Parity and closure tests:** the closure of core plus the investigator holds no network, no model client, no frozen file; `mask(s) == redact(s)` where `s` holds none of the new classes, and `mask` is idempotent; near-miss tests per class (a git sha, a 64-hex sha256, a run id, an evidence id); a 12-digit number inside a longer number; the ledger caps equal the ADR 0035 D3 values; 8 parallel reserves never pass the day cap; the validator agrees with the frozen path on the E1 golden fixtures.
- **Mutations the tester must see fail (17):** cache the kill switch; compare the adapter `id` instead of its type; skip the eval lock; reserve after the call; do not settle on exception or cancel; settle from an estimate; a default month cap for unknown months; remove the `flock`; weaken the account-id regex; remove one masking class at a time; a non-idempotent mask; import `agent_eval.live` or `agents.triage` from core; assign `self.adapter` outside `__init__`; drop the `eval_status == "pass"` check; map `CallRefused` to `model_unavailable`; log the prompt or the cost text; treat an empty env value as set. Fuzz `mask` with random Unicode, a 1 MB text and 1,000 near-miss strings: no exception, no hang.

### Review and risks

- A Sonnet security review is required on both PRs. An Opus pass is the owner's choice (docs/adr-status.md, since 2026-12-13). Recommendation: Sonnet on both, and spend the one Opus pass on 21.11e, where credentials and money meet. If the owner wants Opus here, scope it to the masking class list and `gate.py`.
- Threat model: update rows 24, 28 and 43; add rows for spend caps and the ledger, the kill switch and eval lock, and masking coverage (next free numbers at build time: #469 and #470 add 43 and 44).
- Risks: a new prompt hash changes the eval record (change the prompt **before** any live run); masking false positives can hide evidence ids (the near-miss tests are the control); new failure reasons touch `openapi.json` and the client types (U).

### Owner questions for 20.2 (recommended answer first)

1. Kill switch file: share `<ai_home>/.ai-off` with the existing eval, or a separate file? Recommend shared (ADR 0039 D6 says shared).
2. Month table `{"2026-12": 1.00}` and every other month 0, so January is closed until a new dated OK edits the table? Recommend yes.
3. A per-turn money cap (ADR 0035 D3 states none)? Recommend $0.06 (three worst-case calls, U).
4. Validator in core (recommend) or in the adapter?
5. Is the fake adapter exempt from the kill switch? Recommend yes (it costs $0).
6. A bare 40-character secret: mask only mixed-case with a digit, or labelled (recommend); not every 40-character token.
7. IPs and phone numbers: defer to 20.3 (recommend); emails go in now.
8. The allowlist file lives in `console/cerberus_investigator/` and core parses it (recommend).
9. Opus: Sonnet only now and one Opus pass at 21.11e (recommend), or Opus here too?

## 2. Step 21.11e Bedrock adapter (7 h; stop at 10.5 h): 21.11e built offline (PR in review)

Starts only after 20.2 is merged and the employment-agreement check is recorded. Offline at $0: the adapter against a **stubbed** client, the allowlist, ledger and kill-switch calls through the core interface, cap trips, the Region choice with its recorded reason, fixed error texts, the models route and the eval-harness plug-in. **Not in this PR:** the real call, the role PR, the smoke call, the price page, and the live 20-session eval (owner steps after the gates).

### Design

- **One new module** `console/cerberus_investigator/bedrock_adapter.py` is the only file that names Bedrock, `converse(` or `bedrock-runtime`, and no file of this step imports `boto3`: the real client goes in a separate package, not in `cerberus_investigator` (item 4 of "Opus pass 2026-12-25" below). A second helper `model_allowlist.py` has no boto3. Data: `model_allowlist.json` (price fields null, `offered: false`) and `model_eval_rows.json` (empty). No profile id in the repo.
- **Owner config outside the repo:** `~/.cerberus/console-models.json`, mode 0600: per model the profile id, source Region, Region reason, prices, premium, max USD and `canada_confirmed`. The loader refuses an id that is not `us.`-prefixed (`global.` refused), holds an ARN or holds 12 digits.
- **Converse call:** `system=[{"text": PROMPT}]`; messages translated from the internal history (user text, assistant text plus `toolUse`, tool results merged into one user message of `toolResult` blocks, already wrapped by `context.wrap`); tool specs from the registry; `maxTokens` at most 1024, temperature 0. `end_turn` and `tool_use` are accepted. `max_tokens` with a `toolUse`, a malformed block, an unknown tool or a guardrail stop raises a fixed `bad_reply`. Botocore: one attempt, 5 s connect, 30 s read. Fixed session name; assume `cerberus-ops-agent` only; re-assume with under 5 minutes left.
- **Per-session adapter** `BedrockAdapterFactory.for_session(session_id)` (the session cap needs a session id). `app.py` gains `adapters` and `adapter_for(model_id, session_id)`; `_model` accepts any offered id; the one `self.adapter =` write stays in `__init__`. `serial = True`.
- **Allowlist and the models route:** a model is offered only if its allowlist entry is `offered: true`, the owner config is valid, a row in `model_eval_rows.json` matches the model, the **current** `PROMPT_SHA256` and the committed rules hash with 20 of 20 sessions and the injection suite passed, prices are set and the gates pass. `eval_status` reads like `pass 20/20 <date>`. No web change (0.19 KB of room); no OpenAPI change.
- **Region rule** (ADR 0032 amendment of 2026-12-19): default `us-east-1` with reason `canada_not_confirmed` until `canada_confirmed`; `ca-central-1` only when confirmed and not refused. "Operation not allowed" or an account-level access denial from `ca-central-1` fails that turn with `model_region_unavailable` and the **next** call uses `us-east-1` with reason `canada_refused`. No retry inside a turn (no double bill). Every ledger row records the Region and the reason. Nothing ever says "Canadian-only inference". Ergo has no `ca-central-1` source, so it is `us-east-1` only.
- **Order in `complete()`:** gate present (else `GateRefused`: no core, no ledger, role absent or price unset), kill switch, eval lock, input check against `INPUT_TOKENS`, reserve the worst case `(12,000 x price_in + 1,024 x price_out) x (1 + premium) / 1e6`, call, settle from the returned usage. The adapter also keeps its own 12-call counter and a hard input check (defence in depth). The 3-tool-calls-a-turn cap stays in `loop.py`.
- **Prices:** null in the repo, set by the owner after reading the price page. Unset or non-finite means refusal `price_unset` before any call. The Haiku price is unverified. Ergo: base 1.00 in and 3.00 out, premium 0.10, **never** 1.10 and 3.30 (the premium applies once).
- **Errors and logs:** fixed codes only; no provider text, ARN or exception message is stored or shown. The log line holds model key, Region, call number, token counts, micro-dollars, stop reason, an error type name and a code, never text.
- **`eval_inv` plug-in (#470):** the runner stays unchanged. `eval_inv/__main__.py` gains `--model <key> --live` (an owner command) that refuses without the gates and `CERBERUS_MONEY_OK=<date>`. `make eval-inv` stays fake.

### Tasks, tests and mutations

- **One PR, Haiku card:** the adapter module and factory, the allowlist helper and data, the `app.py` changes, the prompt change if 20.2 has not made it, the `--live` path in `eval_inv`, a fake runtime `console/tests/fake_bedrock.py`, `console/tests/test_bedrock_adapter.py`. Update `console/tests/test_model_gate.py`: add the new file to `AWS_SDK_FILES` and `BEDROCK_ALLOWED`, an AST test that `boto3` is imported only inside `make_runtime`, replace `test_only_the_fake_adapter_is_offered` with "fake only unless all gates pass", and keep the closure test so `bedrock_adapter.py` is the only exempt file and `agent_eval` is never imported.
- **Stub tests:** request shape (token cap, temperature, delimiters, tool names equal the registry); throttling, access denied, "Operation not allowed" (flips to `us-east-1`, one call per turn), a timeout keeps the reserve; malformed `toolUse` (no id, bad input, unknown tool, four blocks); an over-long answer; an injection string in the answer (never cited, never run); a **leak test**: a provider message holding an ARN, a 12-digit number and a canary never appears in events, session files, logs or exceptions; gate tests (core absent, price unset, role absent, a `global.` or ARN profile, an offered model without a passing row, a row with a stale prompt hash); the `eval_inv` plug-in on the fake runtime with zero real calls.
- **Mutations that must turn a test red:** remove the cap check or the reserve; remove the kill-switch check; a wrong Region fallback; leak the provider message into an error or log; settle on the estimate; skip the allowlist row check; book $0 on a timeout.

### Review and open questions

- Sonnet security review is required. **Opus is recommended for this one PR:** it is the first code that holds credentials and can spend, and Phases.md asks for it. The owner decides.
- Threat model: update rows 24 and 28; add credentials and the role session, provider error text, Region and residency claim, the allowlist and eval-row gate, a ledger bypass (a second process, a cancel).
- Risks (U): the `cerberus_core` API (code to a small protocol here and adapt); the Haiku price; the Ergo routed Regions and data terms; the pre-inference error list that settles at $0; whether a stored session binds its model; the estimate is characters over 2.5, so billed input may exceed 12,000 (settle uses real usage); 20 sessions near $0.07 to $0.10 take the whole $1 line for two months (ADR 0039 D7).
- Owner questions: (1) model row names, recommend `claude-haiku-4-5` and `amazon-ergo-1`; (2) pre-register Ergo as the second row now with `offered: false` (recommend; it needs a second role PR); (3) `us.` profiles only (recommend); (4) Opus on this PR (recommend yes); (5) no retry inside a turn (recommend).

### Opus pass 2026-12-25: requirements for the real-runtime PR

No code in this PR. These items bind the real-runtime PR (the first real call). Each has an owner or a test.

1. The first live eval needs a route that does not require an eval row: `eval_routes()` (a committed entry, the owner file, a money OK, the core gate, and no row). `--live` must write the row and a run record `observability/runs/inv-eval-<date>.json` (case ids, verdicts, hashes, ledger total), with `record_sha256` checked by `_passing`. The eval has its own lock, distinct from the `ai-spend.jsonl` lock that the gate checks. **Groundwork done in this PR (2026-12-26):** `eval_routes()` (no row, money OK, AI home guard, committed prices and profile id, owner entry), the run record `observability/runs/inv-eval-<date>.json` with its proposed row (`console/eval_inv/record.py`), `record_sha256` checked by `_passing`, and `inv-eval.lock` (`console/cerberus_investigator/live_guard.py`). The eval route does not call `cerberus_core.gate()`, because that call needs a passing row: it builds the core `GatedAdapter` directly after the price check. **Remains for the real-runtime PR:** the real client and the first live run.
2. Botocore retries are not controlled by the adapter. The adapter refuses (`no_runtime`) unless `runtime.config` gives `max_attempts` 1, `connect_timeout` 5 and `read_timeout` 30 (whole numbers; the protocol of `bedrock_adapter.py::_runtime_ok`). The client is built with `Config(retries={"total_max_attempts": 1, "mode": "standard"}, connect_timeout=5, read_timeout=30)`. A test reads the values back and checks that `AWS_MAX_ATTEMPTS` and `~/.aws/config` do not change them. **Groundwork done in this PR (2026-12-26), adapter side:** `bedrock_adapter.py::_runtime_ok` refuses (`no_runtime`) any runtime that does not report `config` with one attempt, a 5 second connect timeout and a 30 second read timeout (whole numbers). **Remains:** the real client built with `Config(retries={"total_max_attempts": 1, "mode": "standard"}, connect_timeout=5, read_timeout=30)`, and a Stubber test that reads the values back. The runtime protocol (`config.max_attempts`, `connect_timeout`, `read_timeout`) is only a seam. A wrapper could report the right numbers without configuring botocore. The real-runtime PR must prove it with a botocore Stubber test that reads `client.meta.config.retries["total_max_attempts"]`, `connect_timeout` and `read_timeout` from the REAL client, shows that `AWS_MAX_ATTEMPTS` and `~/.aws/config` do not change them, and that the wrapper `.config` is derived from the real client, not typed in. The older text of this item named `runtime.meta.config.retries`; that name is replaced by the protocol above.
3. `CERBERUS_AI_HOME` moves every safety file. On the live path the adapter refuses unless the AI home resolves to `~/.cerberus`, and it always checks the default `.ai-off`. A renamed ledger keeps the month closed until the owner writes a dated reset line (a core change: owner decision). **Groundwork done in this PR (2026-12-26):** the live path refuses unless the AI home resolves to `~/.cerberus` (`live_guard.py::check_home`), and `BedrockAdapterFactory.check_live` runs before each live turn. The default `.ai-off` is read by the core on every call of that home. **Not done, and reported:** a direct check of the default `.ai-off` in console code, because the closure test bans the switch names in server code. Remains: a core helper or an owner decision on it. Remains: the month-close / dated reset line for a renamed or deleted ledger (owner decision; needs a core change); until then the month cap can be reset by deleting the file, so the AWS Budgets alert of ADR 0037 is the independent check.
4. The real boto3 client lives in one new package outside `cerberus_investigator`, for example `console/cerberus_bedrock_runtime/runtime.py`, with its own closure test. It imports only boto3, botocore and one small interface. Only `cerberus_app/server.py` and `eval_inv/__main__.py` import it. No other console file imports boto3.
5. STS assume only for `cerberus-ops-agent`, with a fixed session name and `DurationSeconds` 3600. Re-assume with under 5 minutes left. Keys stay in memory, are never logged or shown by `repr`, and a test checks this. Clients never get the keys.
6. Endpoint `bedrock-runtime.<region>.amazonaws.com`, for the two allowed Regions only. Never read from the environment or from user values.
7. The runtime's only public method is `converse`. No `converse_stream` and no `invoke_model`.
8. A botocore Stubber test for throttling, access denied, "Operation not allowed" from `ca-central-1`, a read timeout and a connection error. Each makes one HTTP attempt and gives one fixed code.
9. `offered_factories` is wired in `server.py`, with the prompt hash and the rules hash computed at start. A changed prompt leaves no model offered.
10. Ledger rows and logs hold the source Region only. A leak test uses a real `ClientError`.
11. `make verify` and CI never build a real client.
12. The Region flip after a refusal is in memory only. After a restart, one more call goes to `ca-central-1` and fails, with its reserve booked. Either record the flip in the ledger, or the owner sets `us-east-1`.
13. A settle can book up to 2 times the worst case, so each cap can be passed by about one call (about $0.02 at the assumed prices). Note only.
14. **Owner decided 2026-12-25: option (a).** Prices (with the price-page date) and the profile id are committed, as ADR 0039 D5 says; the owner file may only lower limits (`max_usd`, `canada_confirmed`); eval rows gain `profile_id` and `corpus_sha256`. The real-runtime PR changes the loader so an owner value never replaces a committed price or profile id. Earlier text, kept for the record: OWNER DECISION PENDING (ADR 0039 D5). Today the prices and the profile id are read from the owner file, and the owner value wins over the committed row. That can under-price every reserve and cap. D5 says a committed allowlist holds the profile id, the prices and the eval status. Until the owner decides, no real-runtime PR starts. Options: (a) commit the prices with the price-page date and the profile id; the owner file only lowers limits (`max_usd`, `canada_confirmed`); the row keys gain `profile_id` and `corpus_sha256` (recommended). (b) Amend D5 for owner-held prices, with committed minimum prices. **Groundwork done in this PR (2026-12-26):** the committed catalog holds `profile_id`, the prices and `price_page_date` (null today); the owner file holds only `source_region`, `region_reason`, `canada_confirmed` and `max_usd` and refuses any other key by name; eval rows hold `profile_id`, `corpus_sha256` and `record_sha256`. **Remains:** the real values, set by the owner by PR with the price-page date.
15. The ledger row field is still `region` (agents/cerberus_core/ledger.py); rename it to `source_region` in a core change in the real-runtime PR (the adapter log and the reason labels already use the new names). **Done in this PR (2026-12-26), core change (Sonnet security review needed):** the ledger field is `source_region` and the header is schema 3. A schema 2 file refuses as a whole (`ledger_error`), so a mixed file never sums. The adapter log already used the new name.

## 3. The role PR: enable `cerberus-ops-agent` in `dev-standing`

**Draft only. This PR does not merge before the gates below.** It is the one change that lets a real model be called, so the owner reads the plan and applies it.

### What it changes

In `terraform/envs/dev-standing/main.tf`, module `ops_agent_role` (lines 201 to 215): `enabled = true`, `inference_profile_id = "<profile-id>"`, `routed_regions = ["us-east-1", <routed-regions>]`, and the comment above it (it says "Off until the owner sets..."). The profile id is a public model id with no account number; ADR 0041 D4 and the module README put it in `main.tf`. Recommendation: commit the values (option A).

- **Test change that must ship with it:** `console/tests/test_ops_agent_role.py::test_dev_standing_keeps_the_module_disabled_with_no_profile` asserts the disabled state, so `make verify` fails after the flip. Replace it with a test that checks `enabled = true`, a profile id starting with `us.`, a non-empty list that includes `us-east-1`, no `*` and no 12-digit number. Add one test: if `enabled = true`, `docs/lab/README.md` must not say "pending" on the employment line and the profile id must start with `us.anthropic.`. Keep every other test (they pin the policy shape).
- **Expected plan:** exactly **two** additions, `aws_iam_role.ops_agent[0]` and `aws_iam_role_policy.ops_agent[0]`. A `lifecycle.precondition` fails the plan if the id does not start with `us.` or the Region list is empty.
- **Policy (read in full):** two statements, one action, `bedrock:InvokeModel`: on one `inference-profile/<profile-id>` ARN, and on the foundation-model ARNs in each routed Region, conditioned on `bedrock:InferenceProfileArn` equal to that profile. No `bedrock:*`, no streaming, no Marketplace, no wildcard, no read grant. Least privilege. (U) The AWS documentation says Converse needs `bedrock:InvokeModel`; only the owner's README step 5 proves it.
- **Trust:** only the `cerberus-admin` IAM user can assume the role, for 3,600 seconds, with no MFA condition (same as the console roles). In plain words: **your own AWS user can ask for one-hour keys for this role; nobody else can**, not CI, not a service, not the clients. The terminal and web clients never hold AWS or Bedrock credentials (ADR 0041 D2): the local server, started with your login, assumes the role.
- **Cost and blast radius:** the role costs $0; calls count against the $20 budget and the December lines. One model, a few cents per call, one-hour keys, no data access. A leaked session costs money only; the ledger caps are server side.
- **Rollback:** set `enabled = false` and apply: this destroys exactly the two resources.

### Gates and order

(a) The employment-agreement check is recorded (owner; an agent opens the one-line PR). (b) 20.2 and 21.11b are merged before any real model call. (c) **The E1 live report:** ADR 0039 D8 gate 1 says the role-enable PR waits for it, but ADR 0041 D6 option B (owner, 2026-12-13) says gate 1 "is lifted for ... the role PR and developer mode" and that it "does not need the E1 report", and Phases.md agrees. The owner pack #468 originally followed only the older ADR 0039 text. **The owner confirms option B still holds.** (d) The owner reads the profile id and routed Regions in the Bedrock console and checks the quota. (e) **Clear the CI apply of `dev-standing` first:** any merge touching `terraform/modules/**` or `envs/dev-standing/**` triggers it, and it has been failing at `module.orchestration_runner.null_resource.build_and_push`. Run the local apply first, so the merge does nothing on CI. (f) The dated money OK is needed for the first live **call**, not for this PR.

The owner's commands, in order (agents never run them): `export AWS_PROFILE=<profile-id>`; `make standing-init`; `make standing-plan`; read the plan against the checklist; merge on his word; `make standing-apply` (type yes); then README step 5: assume the role, make one allowed call and one direct-model call that must be denied. Both cost a fraction of a cent.

**Owner checklist:** the plan shows exactly 2 additions, 0 changes, 0 destroys; the principal is `user/cerberus-admin` and the duration is 3600; both statements show one action and no `*`; the foundation-model ARNs list `us-east-1` and every Region the console shows; no account number or real profile id appears in the diff; the local apply is done and the plan is clean.

**Offline checks an agent can run now:** `make verify` (runs `terraform fmt -check -recursive terraform` and `console/tests/test_ops_agent_role.py`; a skipped fmt is not a pass). `make verify` does **not** run `terraform validate` for `dev-standing`; CI's plan workflow does. No `tfsec` or policy lint exists; the Python test is the policy lint.

**Owner questions:** (1) does ADR 0041 D6 option B still hold (recommend yes, and say so in the PR); (2) one role with one policy now; a second profile (Ergo) is a separate PR (recommend); (3) keep the session at 3,600 seconds (recommend); (4) no MFA condition on the trust (recommend; revisit with the security pass); (5) Sonnet for the security pass (ADR 0041 D4; recommend); (6) commit the profile id and Regions in `main.tf` (recommend A).

## 4. What each plan needs from the owner, in one list

1. Record the employment-agreement check (opens 20.2, 21.11e and the role PR).
2. Answer the nine 20.2 questions, the five 21.11e questions and the six role PR questions (recommended answers are marked).
3. Confirm ADR 0041 D6 option B (the role PR before the E1 report), or say it waits.
4. Choose where to spend the one Opus pass (recommended: 21.11e).
5. Read the Bedrock profile id, the routed Regions and the price page; run the local plan and apply; write the dated money OK. The December exception lapses **2026-12-31**.
