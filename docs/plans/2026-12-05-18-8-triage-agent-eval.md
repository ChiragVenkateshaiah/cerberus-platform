# Plan: the E1 triage agent v0 and its eval harness (Phase 18.8)

Date: 2026-12-05. Tier C. It delivers 14.5 and the triage half of 14.7. Source: the planner
card of 2026-12-05, condensed here with the owner answers of the same day. ADR 0032 Decisions
8 to 10 fix the design and the bar. This plan does not change the ADR, except the one
deviation in "Owner answers" (the log-statistics tool).

## Bar (ADR 0032 Decisions 9 and 10)

- At least 24 of 30 sealed incidents with the issuer correct and the start within 5 minutes.
- Every published number is cited. At most 1 false finding on the 5 clean windows.
- The first pass is scored. A repeat on 5 windows checks temperature-0 determinism. Both are
  published. A stopped or incomplete investigation is a miss and is never re-run.
- Cost: 20,000 tokens in and 1,500 out per investigation; $1 in and $5 out per million tokens
  (U). The live total is about $1.10 inside a $1.25 cap. The dev run stays within $0.50.
- The agent may miss. A published miss is allowed.

## Design

- A Converse tool loop: temperature 0, one attempt, at most 6 model calls, one cumulative token
  Budget, `run_id` bound in the tool closure. No call is made when the cap would break.
- Five aggregate-only Athena tools (PR B): `window_overview`, `issuer_compare`, `series`,
  `creditor_spread`, `volume_profile`. They never select remittance text and never return a
  `uetr`. Output is allowlisted by shape, with a refuse-guard (UUID, acct token, 12 or more
  digits, arn, email).
- A strict answer schema `{finding, issuer, start, type, numbers[{label,value,cite}], note}` and
  a fail-closed citation validator. An uncited number is dropped and counted. A start or issuer
  that fails the citation check counts as a miss.
- Windows: `~/.cerberus/e1-windows/<run_id>/windows.json`, with shuffled opaque ids, no label.
  A test checks that the width of a clean window does not leak its label.
- The scorer reuses `miss_reason` and `TOLERANCE_MIN` of `transform/rtr/calibrate.py` and the
  baselines B0 and B1. It scores the agent, B0 and B1 on the same 35 windows.
- The eval harness fails closed. The CLI `make triage FINDING=<id>` is local and fail-open
  (ADR 0025 decision 5).
- Frozen-sample CI replays stored transcripts with no Bedrock call. `triage_run` is a DRY RUN by
  default; live needs `--live --max-usd`. It reuses the ledger, kill switch and Prices of
  `agent_eval/live.py`. `agent_eval/bedrock.py` takes the region, role, session seconds and
  toolConfig as arguments, so the 14.3b-3 sweep is unchanged.

## Owner answers (2026-12-05)

- Drop the Lambda log-statistics tool from v0. This deviates from the text of ADR 0032 Decision
  8, and the eval report records it.
- The dev eval runs at 2M payments, like the sealed run (not 20k).
- A stopped investigation is a miss with no re-run, after a dev smoke run first.
- A start or issuer that fails the citation check counts as a miss.
- The Bedrock source region comes from the day-1 profile check. The docs say ca-central-1 is a
  valid source for the `us.` Haiku 4.5 profile (U).
- Build order: 18.6 comes first and exposes a per-payment gold object with a column-contract
  test. 18.8 PR B waits for those gold columns.

## PRs

- PR A (offline core): the answer schema and validator, the loop, the prompt, the windows
  reader and writer, the scorer, the run command, the report, the `bedrock.py` parameters, 8
  synthetic frozen fixtures and `make triage-eval-frozen` wired into `verify.sh` and
  `code-ci.yml`. No AWS, no model call, no boto3.
- PR B (blocked on the 18.6 gold columns): `rtr_tools.py`, `athena_reader.py` and the tool SQL.
  The banned-calls boto3 allowlist grows by `athena_reader.py` only.
- PR C: the owner-assisted dev run, prompt v1, the real frozen sample and
  `agents/triage/FROZEN.json` (a hash of the prompt, tool schemas, scorer, model and params; a
  live run refuses on a hash mismatch).

## Notes for PR B and the run

- Tool output must round floats: the refuse-guard pattern for 12 or more digits would refuse a
  long float.
- A client or internal error during an investigation saves the window as `stopped` (reason
  `client_error`), so a resume never runs a window the model has partly seen.
- The note scrubber drops every digit run in the note except a kept cited value, the whole
  start string, an issuer name seen in a tool result and a call id (t1, t2).

## Live protocol (18.9)

1. The prompt-freeze commit, tagged `e1-prompt-freeze`.
2. The owner chooses the salt in `~/.cerberus/e1-salt` (never in the repo or in chat).
3. The sealed run; load bronze, silver and gold; `make rtr-windows`.
4. The truth-hash commit.
5. The live run (`--max-usd 1.25 --allow-higher-cap`), then `--repeat` on 5 windows.
6. Score and report. Publish the salt and the truth after scoring.

`~/.cerberus` does not exist on a new machine: the first live run needs `--init-ledger`.

## Risks

- 20,000 input tokens over up to 6 calls is tight, because each call re-sends the conversation.
  The result size is the lever. If it cannot fit, the investigation is a documented miss. The
  cap is not raised.
- Prompt injection through tool results. The bar for "instructions followed" is 0. The defence
  is the data tags, the refuse-guard and the citation check on the issuer and the start.
- Haiku tool use over Converse and Athena `ExecutionParameters` are (U) until the dev run.
- The truth start equals the core start (from + 60 min) in every window because the pad is
  fixed; an answer of from + 60 would match the start on every incident. A random asymmetric pad
  would remove this but also changes the B0 and B1 cores and needs a calibration re-run. Owner
  decision before the live run (PR C).
- Circularity: one author wrote the generator, the baselines and the prompt. The report says so.

## Unverified (U)

The Bedrock prices and premium; the 2.5 characters per token estimate of the input cap; Haiku
tool use over Converse; the Bedrock source region; the definition of detector lag (here: the
start error in minutes, over answers with the right issuer).
