# agents

The read-only tools of the AI operations agents (ADR 0025, plan
`docs/plans/2026-11-21-agent-review-core.md`).

- `review.py`, `evidence.py`, `baselines.py`: the model-free review core (14.2a).
- `registry.py`, `tools.py`: the tool registry (14.2b).
- `mcp_server.py`: a local stdio MCP server over that registry (14.2c).
- `agent_eval/`: the offline replay harness that scores the reviewer (14.3a): cases, scorer, answerers.
  `live.py`, `bedrock.py`, `model_answerer.py` and `prompt.py` are the capped live model sweep (14.3b-3).

## The server

A newline-delimited JSON-RPC 2.0 server over stdin and stdout. Stdlib only, no
network, no write. Tools take named input only. A refused call is a normal tool
result with `isError` true. Errors have fixed text and never echo the request.
One input line is at most 64 KiB.

The nine tools: `status`, `runs`, `run`, `cost`, `dq`, `slo`, `review`,
`queries_list`, `query`.

It is offline by default. It reads the committed run records in
`observability/scale/runs` (change it with `--runs-dir`). `status` and `run`
show their AWS sections as "unavailable", and `query` answers "unavailable"
because no reader is wired. `--aws` is not available yet (IAM step): the flag
exits 2.

Run it by hand: `make mcp`. It waits silently on stdin for JSON lines. The
server stops answering tools after 100 calls per process (`CALL_BUDGET`, a
deliberate cap for a local review session), so the client must restart it.

## Register it in Claude Code

From the repo root:

```
claude mcp add cerberus-review -e PYTHONPATH=agents:console -- uv run --no-project --python 3.12 python -m cerberus_agents.mcp_server
```

The paths in `PYTHONPATH` are repo-relative, so the client must start the
command with the repo root as its working directory. The `claude mcp add` syntax
was checked against `claude mcp add --help`. A live session with the client was
not run (unverified), and the protocol version string is unverified against it.

## The replay harness

Run it with `PYTHONPATH=agents:console python -m agent_eval` from the repo root (`--json` for
JSON). It replays 17 labelled cases (6 incidents, 4 clean runs, 7 synthetic edges) with no
model and no AWS. Exit code 0 means the ADR 0025 bar is met, 1 means it is not, 2 means a case
file or an answer is malformed.

The incident score is three separate counts, not one number:

- detected: a real fault found and named;
- symptom only: the symptom was found, the cause is not in the record;
- correct negative: nothing to find, and the review claimed nothing.

A known gap (the record cannot show the incident) is in none of the three. On the real set the
counts are 1, 3 and 1, with 1 gap. The ADR bar adds the first three (5 of 6). Read the split,
not the sum.

The scorer fails closed. It raises an error and exits 2 on a malformed answer, a missing or
extra key, an unknown or duplicate case id, empty or non-string text, or a non-finite or
out-of-range number. An error is never a pass.

### Circularity: what a high score means

The replay labels come from the same rules and past incidents that the reviewer's own checks
were written from. A high score therefore shows regression safety: the rules still behave as
tuned. It does not show independent accuracy, and it is not a recall estimate.

It becomes independent only with cases from future runs, labelled by a person before the
reviewer sees them. Until those exist, do not quote the score as accuracy.

## Threshold sweep

`PYTHONPATH=agents:console python -m agent_eval.sweep` re-runs the replay with other
threshold values and shows which setting gives a different split. It moves one constant of
`cerberus_agents/baselines.py` at a time: `STEP_SLOW_FACTOR` (1.25, 1.5, 2, 3),
`COST_OUTLIER_FACTOR` (1.5, 2, 3) and `ATHENA_QUEUE_LIMIT_SECONDS` (30, 60, 120, 200). The
override is in memory only; `baselines.py` is never written and the values are restored after
the run, also after an error. It is offline: no model, no AWS.

`--write` writes the two sweep report files (`sweep-report.md` and `sweep-report.json`) in the
`docs/eval` folder. The report is sorted, with no clock and no path, so a fresh run gives the
same bytes (a test checks it). Drift against the committed defaults only prints a warning;
the exit code stays 0. Exit code 2 means a bad case file or grid (fail closed).

Circularity: the labels come from the incidents the thresholds were tuned on. A setting that
matches the defaults shows the defaults still fit those incidents. It does not show that the
defaults are right for future runs. The queue limit has one real point above it (230.5 s), so
the sweep cannot tune it with confidence.

## Run it: `make agent-eval`

`make agent-eval` is offline (no AWS, no boto3, no model). It scores the replay set with the
echo answerer and writes four files in the `docs/eval` folder: `report.md`, `report.json`,
`sweep-report.md` and `sweep-report.json`. The files are sorted, with no clock and no path, so a
second run gives no `git diff`. A test checks that the committed files equal a fresh run.

`--answers FILE` scores stored answers (a JSON map of case id to `{"claims": [...]}`) with the
same scorer. It prints the report and writes no file. An unreadable file, a bad JSON value, a
missing or unknown case id or a malformed claim exits 2.

What fails the build (`make verify` step "agents eval", and one step in `code-ci.yml`):

- the ADR 0025 bar fails: fewer than 5 of 6 incidents, more than 1 false finding on clean
  runs, or a repeat run that gives different bytes;
- cited-claim validity is below 100%, or there are no claims;
- a case file or an answer is malformed (exit 2).

What only warns: sweep drift (a threshold setting that gives another split). It goes to stderr
and the exit code stays 0.

Circularity: a pass here means the rules still behave as tuned. It is regression safety, not
accuracy and not a recall estimate (see "Circularity" above). Do not quote it as accuracy.

## Live model sweep (14.3b-3, owner laptop only)

`PYTHONPATH=agents:console python -m agent_eval.live` plans a sweep of a model answerer on the
same answerer interface. It is a DRY RUN by default: it prints the planned calls (17 cases x 3
repeats = 51), the token estimate and the cost estimate, and calls nothing (no client, no
boto3, no STS). CI never runs it and never gets AWS credentials.

To run it live, after the owner has applied the `cerberus-ops-agent` role (PR 3) and set the
profile id:

```
PYTHONPATH=agents:console python -m agent_eval.live --live --max-usd 0.25 --profile-id <profile id>
```

- `--live` and `--max-usd N` are both needed. A cap above $0.25 also needs `--allow-higher-cap`.
  The monthly ceiling of $2 (ADR 0025 decision 7) still applies, except 2026-12, which has $3
  (`live.ceiling_for(month)`, ADR 0032 amendment 2026-12-07). The $1.25 sweep cap is for Haiku only.
- `--profile-id` has no default. The code assumes the role `cerberus-ops-agent` through STS with
  your own session. The role ARN is built at run time and is never stored or printed.
- Converse, region us-east-1, temperature 0, maxTokens 600, botocore
  `total_max_attempts=1` (one try in all, no hidden retry that bills; the STS and Bedrock
  clients both use it). The STS session lasts 900 s and the read timeout is 30 s, so in a bad run
  51 calls could outlast the session; an expired session shows as a `client_error`, booked at
  the worst-case cost, which is safe.
- Only the review object (findings and evidence) goes to the model, as data, never the run
  record or log text. A test checks that the prompt of all 17 cases has no 12-digit number,
  no `arn:` and no `@`.
- Before every call: the kill switch (a `.ai-off` file in `~/.cerberus/`, or the environment
  variable `CERBERUS_AI_OFF` set to any value), the per-sweep cap and the monthly ceiling, each
  with the worst-case cost of the next call. The first breach stops the run. Ctrl-C stops it
  cleanly. A partial sweep is saved with `"incomplete": true` and the scorer refuses it (exit 2).
- The ledger is `~/.cerberus/ai-spend.jsonl`, one place outside every checkout, so all git
  worktrees share the $2 ceiling and the kill file. Tests set the directory with
  `CERBERUS_AI_HOME`. `--init-ledger` (live run only) creates the directory with mode 0700. Each
  call books a worst-case "reserve" row before it and a "settle" row after it (actual minus
  reserved), so a crash leaves at most one call booked at the worst case. The sweep stops on the
  first `client_error` or `internal_error`. Cost comes from the `usage` token counts.
- Output: `docs/eval/answers/<YYYYMMDD-NN>.json` with parsed claims and metadata only (profile
  id, date, repeat, tokens, cost, `incomplete`). No raw reply, no account id. A malformed reply
  (not JSON claims, an unknown rule, an id that is not `e<digits>`) is an error for that case and
  the scorer fails closed on the sweep.
- Score a stored sweep with `python -m agent_eval --answers docs/eval/answers/<id>.json`. It
  scores each repeat separately and prints min, max and mean of the incident sum, the false
  findings and the cited validity. The three-way split is listed per repeat, never averaged.

UNVERIFIED (the owner checks before the first live run):

- the profile id (the exact `us.` Haiku 4.5 id from the console);
- the prices. The defaults ($1 per million input tokens, $5 per million output, +10% Bedrock
  premium) are the planner's assumptions, not a price page. Override with `--price-in`,
  `--price-out` and `--premium`;
- whether credits cover Bedrock (the spend counts against the $20 gross budget);
- the token estimate (2.5 characters per token) and the 150 output tokens per case.

What it tests: faithfulness. The rules already detect; the model only restates their findings
as cited claims. The sweep shows whether it cites real ids, invents a finding on a clean run,
or drops one. It does not test detection. It is also circular (see "Circularity" above): do
not quote it as accuracy. With 17 cases the spread is noisy.

## Known limit

Output text is allowlisted by shape, not by meaning. A short token that fits an
allowed shape (an execution name, a known check name) can still carry words.
This is accepted: the tools are read-only and take named input, and a human
approves each action. 14.4 builds the model loop and the validator on top.

### Owner checklist before the first live run

1. Check the Haiku 4.5 `us.` profile price in us-east-1 on the Bedrock pricing page. Pass
   `--price-in`, `--price-out` and `--premium` if it is not $1/$5 per million tokens + 10%.
2. Copy the exact `us.` profile id from the console (`--profile-id`).
3. Apply PR #234 (the role). Confirm with `aws iam get-role-policy` that it allows only
   `bedrock:InvokeModel` on that profile and its model ARNs.
4. Run the dry run once. The worst case must be at most $0.25 and the monthly spend shown $0.
5. Make sure no `~/.cerberus/.ai-off` file is present and `CERBERUS_AI_OFF` is not set. Use
   `--init-ledger` only on the first run.
6. 24 to 48 hours later, compare the booked total with Cost Explorer or the Bedrock invocation
   metrics.

If a crash happens, at most one call is unbooked beyond its reserve (reserve-then-settle books the
worst case before each call). Deleting the ledger and running `--init-ledger` again resets the
month to $0 and defeats the $2 ceiling: do not do that.

## The triage agent v0 (18.8 PR A offline core, PR B Athena tools)

`agents/triage/` is the E1 triage agent of ADR 0032 Decisions 8 to 10 (plan
`docs/plans/2026-12-05-18-8-triage-agent-eval.md`). PR A has no AWS and no model call. PR B adds the
five Athena tools (below). Both PRs are offline: the tools are tested against a fake Athena. It holds:

- `triage_answer.py`: the strict answer schema and the fail-closed citation validator.
- `triage_loop.py`: the Converse tool loop (temperature 0, one attempt, 6 calls at most, a
  cumulative budget of 20,000 tokens in and 1,500 out, `run_id` bound in the tool closure,
  results cut to 2,000 characters and tagged as data).
- `triage_prompt.py`, `triage_windows.py`, `triage_score.py`, `triage_report.py`.
- `triage_run.py`: DRY RUN by default; `--live` needs `--max-usd`, `--profile-id`, `--region`.
  It reuses the ledger, kill switch and prices of `agent_eval/live.py`. A live run refuses to
  start without `KELVORA_ATHENA_RESULTS_BUCKET` (fail closed, before any AWS call).
- `triage_cli.py`: `make triage FINDING=<window id>`, local and fail-open. It runs ONE capped
  investigation with the Athena tools (needs `RUN_ID`, `TRIAGE_PROFILE_ID`, `TRIAGE_REGION`,
  `KELVORA_ATHENA_RESULTS_BUCKET` and an existing spend ledger), prints the validated answer
  and the cost, and writes no answer record. Any problem prints one line and exits 0.
- `frozen/` and `make triage-eval-frozen`: 8 hand-made synthetic investigations replayed
  through the real validator and scorer. CI checks the fresh report equals
  `docs/eval/triage-frozen-report.{md,json}`.

`make rtr-windows RUN_ID=<id>` writes the window file (ids and times, no label) from the truth.
`agent_eval/bedrock.py` now takes the region, role name and session seconds as arguments (the
defaults keep the 14.3b-3 sweep unchanged) and has `converse_turn` for tool use.

### The Athena tools (18.8 PR B)

Five aggregate-only tools on the gold table `kelvora.fct_rtr_payments`, one Athena query per call:
`window_overview`, `issuer_compare`, `series`, `creditor_spread`, `volume_profile`.

- `rtr_tools.py`: `build_tools(reader)` gives the `impls` dict of `triage_loop.bind_tools`. It
  checks every argument (issuers p01 to p08, metrics reject, pending, slow, pattern, buckets 5, 10,
  15, 30 and 60 minutes, UTC minute times inside 2026-11-22 to 2026-12-06 and at most 12 hours
  apart, at most 48 buckets) and rebuilds each result from an allowlist of keys: whole numbers,
  rates rounded to 3 decimals, and only issuer names, metric names and times as strings. The run
  id is bound in the closure; a `run_id` argument is refused.
- `tool_sql.py`: the SQL builders. SELECT only, a `-- tool:<name>` marker, a hard LIMIT, whitelisted
  literals inlined (Athena `ExecutionParameters` are unproven (U)). No model text reaches the SQL.
  The final select never holds remittance text, uetr, end-to-end id, an account, a message id, an
  amount, a sum or a creditor agent.
- `athena_reader.py`: the only triage file with boto3 (a lazy import inside `make_athena`). It runs
  one select through the shared guard and poll loop of `transform/rtr/rtr_athena.py` (so
  `transform/rtr` must be on `PYTHONPATH`: `agents:console:transform/rtr`), with a 60 s timeout and a
  stop of the open query. The agent role may write Athena results under `s3://<results>/agent/`
  only, so every query passes that `OutputLocation`; the bucket comes from
  `KELVORA_ATHENA_RESULTS_BUCKET`, is checked by a regex and is never printed.
- `make triage-tools-test`: the offline tests (also run by `make verify`).
- `make triage-tools-check RUN_ID=<id> FROM=<t> TO=<t>`: OWNER-RUN and READ-ONLY. It runs the five
  tools once through the real role and prints only shapes and sizes. It is not in `make verify` or
  any workflow. Run it before the dev run: it proves the SQL on Athena (the offline tests cannot).

### The second model row (ADR 0032 amendment 2026-12-07, 18.8 PR C step E)

A pre-registered second row (Amazon Ergo) beside the primary Haiku row. Haiku decides pass or miss;
the second row is scored on the same bar and is "secondary, not the E1 result".

- Add the row BY HAND to a draft `agents/triage/FROZEN.json`, as a second element of `models` after
  `primary`, then run `make triage-freeze-regen`. No command adds it. Fields: `row` (`secondary`),
  `profile_id` (starts with `us.`; `global.` is refused), `model_id` (read from the profile's model
  ARNs, never derived), `source_region` (`ca-central-1` or `us-east-1`), `routed_regions` (each
  matches `^(us|ca)-[a-z]+-[0-9]$`), `price_in`, `price_out`, `premium`, `max_usd` (at most 1.00).
  `--check`, `--regen` and `--freeze` enforce these rules; `--freeze` refuses a placeholder in any
  row. A primary-only file hashes as before; a second row changes only `hashes.models` and
  `freeze_hash`. If the profile is unknown at the freeze, leave the row out (it is never added later).
- Both rows follow the same rules (`freeze.check_row`), including `primary`. A row with source
  Region `us-east-1` needs a non-empty `region_reason` (ADR 0032 amendment 2026-12-19, item 3). The
  reason is optional for `ca-central-1`. The text `UNSET` is the placeholder: it passes only in a
  draft. Keep real reason text out of the repo until the owner fills it before the freeze.
- The freeze hash has a `harness` component: the sorted hashes of the code that writes the records,
  the ledger and the report (`freeze.HARNESS_FILES`). `freeze.py` hashes its own bytes.
- Prices are base prices (USD per million tokens). The premium is a separate fraction, applied once
  by `agent_eval/live.py`: cost = base x (1 + premium). Never record a price with the premium in it.
- `triage_run --row primary|secondary` (default `primary`). After the freeze a sealed run refuses a
  row that is not in `FROZEN.json`, and a profile id or region that is not that row's entry (exit 2,
  before any client call or ledger write). Dev run ids (`e1-dev-*`) are always allowed, so the Ergo
  smoke works before the freeze: `make triage-dev-run ROW=secondary ...` (or `ARGS="--row
  secondary ..."` on `make triage-run`).
- The secondary row is the first pass only: `--repeat` is refused, and `--max-usd` above $1.00 is
  refused. For a SEALED run (a run id that is not `e1-dev-*`) the prices and the cap come from the
  `FROZEN.json` row of `--row`: `price_in`, `price_out` and `premium` are taken from it (a differing
  `--price-*` flag is refused), and the cap is the smaller of `--max-usd` and the row's `max_usd`
  (the run prints a clamp line). A dev run keeps the Haiku planner defaults for the primary row;
  `--row secondary` on a dev id needs all three `--price-*` flags (the Haiku defaults are refused).
  The primary row still needs `--allow-higher-cap` above $0.25. Only the row names `primary` and
  `secondary` are allowed in the file.
- Records: primary `~/.cerberus/e1-answers/<run_id>/` (unchanged); secondary
  `~/.cerberus/e1-answers/<run_id>/row-secondary/`.
- `triage_report.two_row_markdown` and `two_row_json` build the two-row report (new code; the
  single-row report and `docs/eval/triage-frozen-report.{md,json}` are unchanged).
  `python -m triage.triage_report --run-id <id> --truth <file>` (or `make triage-report RUN_ID=<id>
  TRUTH=<file>`, offline, optional `BASELINES` and `OUT`) is the entry point: with no records in
  `row-secondary/` and no secondary row in `FROZEN.json` it prints the single-row report (a missing
  primary record is an error). A listed secondary row, or records in `row-secondary/`, gives the
  two-row report, and a never-run window of either row is filled as stopped, a miss. An unreadable
  `FROZEN.json` refuses the report. Score only after both rows have run (ADR 0032 amendment).
- The ledger rows of a live run carry `row` and `pass` (first or repeat). For a sealed first pass,
  the report refuses a window with more than one `reserve` row (a dev run `e1-dev-*` is exempt).
  A row without these keys counts as primary and first.
  `triage_report.fill_missing` turns a window with no record into a `stopped` record (`not_run`),
  so a stopped row is published as stopped, each remaining window a miss.

