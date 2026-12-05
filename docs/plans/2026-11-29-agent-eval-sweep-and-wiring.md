# Plan: 14.3b (sweep) and 14.3c (wiring) for the agent evaluation (2026-11-29)

Source: Sonnet planner report, 2026-11-29. Read with
[2026-11-21-agent-eval-harness.md](2026-11-21-agent-eval-harness.md) and
ADR 0025. Items marked UNVERIFIED were not checked against AWS or a price page.

## 1. What this is

The original plan defines 14.3b as an OFFLINE threshold sweep: it overrides the
`baselines.py` constants in-process (STEP_SLOW 1.25/1.5/2/3, COST 1.5/2/3,
queue 30/60/120/200 s) and writes `docs/eval/sweep-report.{md,json}`. It defers
all model answers, the 3-repeat spread on model text and the AI cost to
14.4/14.7.

The owner asked for a model sweep as well. That pulls part of 14.4 forward. It
stays small: a single-shot answerer on the existing interface
`answer(review_obj, case) -> {claims}`.

14.3c is the wiring: a make target, scoring in `make verify` and CI (offline),
and the `docs/eval/` folder with a report. The owner already answered earlier
that verify fails on the ADR bar and on cited validity below 100%; sweep drift
only warns.

What the model sweep measures: the rules already detect, so the model only
restates findings as cited claims. The sweep tests faithfulness: does it cite
real ids, does it invent a finding on a clean run, does it drop a finding. It
does not test detection. The report must say so, and the circularity note in
`agents/README.md` still applies.

Leave out: tools, a tool loop, log text, record text (14.4, 14.5).

## 2. Model call or offline

- Model call (owner laptop only): the live sweep command, 17 cases x 3 repeats
  = 51 calls.
- Offline, $0 (CI and `make verify`): the threshold sweep, the loader, the
  scorer, the fake-client tests and scoring of committed stored answers.
- CI never gets AWS credentials and never imports boto3. boto3 is imported
  lazily inside the live function only.

## 3. Bedrock

- Model: Claude Haiku 4.5 (the Marketplace agreement is Active per the
  2026-11-28 checkpoint). Profile: the `us.` inference profile, region
  us-east-1, not `global.`. Use the exact profile ID from the console; the
  version suffix is UNVERIFIED.
- API: Converse, temperature 0, `maxTokens` 600, botocore
  `total_max_attempts=1` (one try in all; no hidden retries that bill).
- Estimate (to be measured): about 1k tokens in and 150 out per case; one sweep
  about 51k in and 8k out. At an assumed $1 per M input and $5 per M output plus
  a 10% Bedrock premium, one sweep is about $0.10. All prices are UNVERIFIED:
  the owner checks the Bedrock price page.
- Caps: a hard $0.25 per sweep and the monthly $2 ceiling of ADR 0025 decision
  7, both enforced in code from the `usage` fields. A git-ignored local ledger
  (`~/.cerberus/ai-spend.jsonl`, one place for all worktrees; changed 2026-11-30) holds the month total. The
  cap is checked before each call, and the run stops at the first breach.
  Default is a dry run that prints the planned calls and the token estimate and
  calls nothing. Live needs `--live --max-usd 0.25`.
- Kill switch: before every call, check for a local `.ai-off` file or the
  environment variable `CERBERUS_AI_OFF`. Ctrl-C stops the run. A partial sweep
  is saved and marked incomplete, and the scorer fails closed on an incomplete
  one.
- Data to the model: only the review object (findings and evidence), never the
  record. The review core allowlists every field (execution name regex with no
  run of 12 or more digits, check names from KNOWN_CHECKS, fixed step and status
  lists, rounded floats; no free text). A test checks, for all 17 cases, that
  the prompt text has no `\d{12}`, no `arn:` and no `@`. The system prompt
  frames the object as data.
- Output safety: parse the reply as JSON claims only; `check_answer` rejects
  extra keys; also require `rule` in RULES and ids matching `e\d+`. Store parsed
  claims only.

## 4. IAM

- The sweep cannot use `cerberus-admin`: ADR 0025 decision 6 says it has no
  Bedrock grant, and earlier console calls used Root, which must not be used
  again. Adding Bedrock to `cerberus-admin` would contradict the ADR (a decision).
- Create `cerberus-ops-agent` now with only the Bedrock grant; read grants
  (Step Functions, AMP, logs) come in 14.4 and 14.5.
- Exact actions: `bedrock:InvokeModel` (Converse needs it; add
  `InvokeModelWithResponseStream` only if a later step streams). Resource 1: the
  inference-profile ARN in us-east-1 (account ID from a variable, never
  committed). Resource 2: the Haiku 4.5 foundation-model ARNs in the regions the
  profile routes to (UNVERIFIED: one call was served from us-east-2; read the
  list from the profile in the console), with the condition
  `bedrock:InferenceProfileArn` equal to the profile ARN. Nothing else: no
  `bedrock:*`, no Marketplace actions.
- Assumed by `cerberus-admin` through `sts:AssumeRole`, trust policy naming that
  one principal. The sweep command assumes it; CI never does.
- Built in Terraform in `dev-standing`. The owner runs the first local apply,
  because the CI role manages only the console role names (ADR decision 6).
  Extend the `github_oidc` ManageIamRoles Sid to the new role name. Add a
  code-ci check that the role has no wildcard.

## 5. Decision or ordinary work

- Ordinary work, no Opus: the threshold sweep, stored-answer scoring and wiring,
  the model client with caps and fake-client tests, docs.
- Needs the owner's yes but no new ADR (ADR 0025 decisions 3, 6 and 7 cover it):
  the `cerberus-ops-agent` Terraform PR. It is a permission change, so the
  reviewer runs a security check with `escalate: opus-security`.
- Would need an Opus decision if the plan changes to any of: a Bedrock grant on
  `cerberus-admin` or Root; raw record or log text sent to the model; a model
  outside the Haiku family; a monthly cap above $2; CI calling Bedrock.

## 6. Tests, files, storage

- Offline tests with a fake Converse client returning canned JSON: a perfect
  reply scores like `echo`; an invented id fails cited validity; a malformed
  reply raises the scorer's error and does not pass; a cap breach stops the run;
  the kill file stops the run; dry-run makes zero client calls; the prompt has no
  account number; `boto3` is not imported unless live.
- Extend `test_banned_calls.py` to `agents/agent_eval`. Allow boto3 in exactly
  one file, `agent_eval/bedrock.py`, as a lazy import.
- Files: `agents/agent_eval/sweep.py`, `bedrock.py`, `model_answerer.py`,
  `prompt.py`; a `--answers FILE` option on `__main__` (uses `score.run_answers`);
  `docs/eval/report.{md,json}`, `docs/eval/sweep-report.{md,json}`,
  `docs/eval/answers/<sweep-id>.json`.
- Answers go in git as parsed claims only (model id, date, repeat, token usage,
  cost; no raw text, no account IDs). CI scores them offline. The ledger and raw
  replies are git-ignored.
- For several repeats, score each repeat separately with
  `run_answers(repeats=1)` and report min, max and mean; do not average the
  three-way outcome counts.

## 7. PRs, in order

1. 14.3b-1, the offline threshold sweep. Accept: the committed report equals a
   fresh run, `baselines.py` is unchanged, drift only warns.
2. 14.3c, the wiring: `make agent-eval`, a `check "agents eval"` step in
   `orchestration/verify.sh`, one `code-ci.yml` step, `docs/eval/report.{md,json}`,
   `--answers`, `agents/README.md`. Accept: `make verify` is green and fails if
   the bar fails; a second run gives no `git diff` in `docs/eval`; CI uses no AWS.
3. 14.3b-2, Terraform role `cerberus-ops-agent` (Bedrock only) plus the
   `github_oidc` extension. Accept: `terraform fmt` and `validate` pass, the plan
   shows one role and one policy, the security reviewer signs off. The owner
   applies it.
4. 14.3b-3, the Bedrock client, model answerer and capped live sweep command.
   Accept: the fake-client tests pass; dry-run prints a plan and calls nothing.
   It cannot run live without PR 3 applied.
5. The owner's live sweep, then a PR with `docs/eval/answers/<id>.json` and the
   updated report. Accept: CI scores it offline; the cost is recorded.

Deferred from PR 1: the scale-class bound sweep (it depends on the record set), and
a per-value "margin" column (the report gives the split, false findings and failed
case ids instead).

## 8. Owner hands-on vs agent work

- Agent: all code, tests and docs in PRs 1, 2, 3 (Terraform text), 4, and the
  commit of PR 5.
- Owner: check the Bedrock Haiku 4.5 price, the exact `us.` profile ID and the
  routed regions in the console; review and approve PR 3; run the first local
  `terraform apply` for `cerberus-ops-agent`; confirm with the AWS CLI that the
  role can `Converse` on that profile and nothing else; run the live dry-run,
  then `--live --max-usd 0.25` once, assuming the role; check the Bedrock cost in
  Billing (credit coverage is UNVERIFIED and it counts against the $20 gross
  budget).

## 9. Risks

- The model run is circular and tests restating only; the report must say so and
  must not be quoted as accuracy.
- n is 17 cases, so the spread is noisy.
- The Spot case stays a known gap and the Glue-retry case stays symptom-only.
  Do not fake a pass.
- The profile may route outside us-east-1: IAM must list those regions.
- The Bedrock price, the profile suffix and credit coverage are UNVERIFIED.
- Haiku 4.5 is the only model with a Marketplace agreement; a different model
  starts a new subscription (an owner step).

## Owner answers (2026-11-29)

1. Run a small capped live sweep now (51 calls, about $0.10): yes.
2. Create `cerberus-ops-agent` now with only the Bedrock grant: yes (Terraform
   PR, security review, the owner applies it).
3. Name of the make target: `make agent-eval`.
4. Store raw model replies in git: no. Parsed claims only in git; raw replies
   stay in a git-ignored local file. (2026-11-30 note: the code stores no raw replies at all,
   stricter than this answer.)
5. Per-sweep cap $0.25 with the $2 monthly ledger: yes (the planner's default,
   not changed by the owner).
