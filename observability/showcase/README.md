# Showcase snapshot

The sanitised numbers that the public page and the Databricks Free Edition
tables read (ADR 0027 Decisions 3 and 4, ADR 0028). Built by step 11.2a.

Every value here is public data that is already in git: the run records in
`observability/scale/runs/`, the named query set, and `docs/slo.md`. Nothing is
read from AWS, and the builder has no credentials.

The site build does **not** publish these files yet. `console-site.yml` only
lists `observability/showcase/**` in its paths filter, so a change here starts
the site build. Publishing to the standing edge happens in step 15.2.

## Files

Each file has `schema_version` (1), `generated_from` (repo-relative paths and
git blob SHAs, computed as `git hash-object` does) and `generated_at`. There is
no clock in the build: `generated_at` is the newest run `end` (UTC), so two
builds of the same inputs give the same bytes.

| File | What it holds |
|---|---|
| `runs.json` | One entry per run record, newest first, and a `dropped` count with fixed reasons. |
| `status.json` | The values of the 17 entries of `observability/queries/status.json` for the newest run, with each entry's `label`. |
| `slo.json` | Objective 1 of `docs/slo.md` (pipeline success) over the newest 20 terminal runs: share succeeded and `error_budget_used`. |
| `comparison.json` | Only when `comparison-input.json` exists (see below). |
| `explorer.json` | The run explorer and E1 replay data (19.1a): scale and launch runs with their facts and checks, the frozen synthetic triage replay, the calibration results. Written by `console/cerberus_landing/explorer.py`, not by the showcase builder. See the next section. |
| `history.json` | How the platform was built: each subtask linked to its ADR, plan, PR and run record. Written by `tools/traceability/generate.py` (Phase 16, ADR 0029), not by the showcase builder; its `generated_at` is also an ISO-8601 UTC timestamp. |
| `traceability-baseline.json` | The subtasks and ADRs that were already done when traceability began (write-once, hash-pinned in the generator). Not part of the public contract. |

`runs.json` fields: `execution`, `kind` (`exercise`, `demo` or `rehearsal`),
`status`, `start`, `end`, `run_seconds`, `events_processed`, `events_per_second`,
`dq_passed`, `dq_errors`, `dq_warnings`, `cost_usd`, `cost_usd_per_million_events`,
`cost_estimated`, and `steps` (`state` and `seconds` for the four fixed states of
`console/cerberus_landing/runs.py`). A value that is unknown is `null`. A cost is
`null` when the record says the cost is not final.

A record is dropped, and counted, when its execution name does not match the
console grammar token, holds a 12-digit run, has an unknown kind, status or
timestamp, repeats an execution, has a field of the wrong type, or lies past the
file cap of `console/cerberus_console/config.py` (`over_file_cap`). The file name
and the text of a dropped record are never written.

`status.json` is made by `observability/status/series.py`, the same code that
`publish.py` uses to write the status series. The 30-day window ends
at the newest run end, not at the clock. `observability/status/test_e2e.py`
checks that these values equal the query results from a local Prometheus
(`make status-e2e`, offline).

`error_budget_used` is a multiple of the budget (1.0 = exactly used, above 1.0 =
overspent); the page must show the window and the context, not only the number.

The 30-day window ends at the newest run's end, so "30 days" means
"30 days up to `generated_at`". A live AMP query moves with the clock and
diverges from this file as time passes. A page or a dashboard that shows these
values must label the window, for example "30 days to 8 Nov 2026".

A run record exists only after a run has ended. While a run is in progress, AMP
already shows it (its start series is written at the start) and this snapshot
does not. That is a real difference, not a fault.

## Redaction gate (fail-closed)

Before any file is written, every output string must match its field allowlist
(an enum or a token pattern). No string may hold `arn:`, `s3://`,
`amazonaws.com`, `cloudfront.net`, `@`, or a run of 12 digits. Numbers are JSON
numbers, so byte counts do not trip the 12-digit rule. The one exception is the
`generated_from[n].sha` field, which must be exactly 40 hex characters. A failure names the file,
the rule and the path (never the value), exits 1, and leaves the previous files
as they were. The files are written to a temporary name and renamed.

`scan_text(text, account_id=None)` in `console/cerberus_landing/showcase.py`
reports the forbidden fragments and, when an account ID is given, an exact match
of it. CI or the publish script can call it. No AWS call is made here.

## Optional comparison input

`comparison.json` needs a measured record from step 11.5, so the builder omits it
until `observability/showcase/comparison-input.json` exists (or
`--comparison-input FILE` is given). No file is committed now, and nothing is
invented. The input is one JSON object with exactly these fields, and the output
copies them:

- `step`: one of the Task state names in the state machine.
- `input`: `run_id` (a grammar token) and `events` (a whole number).
- `measured_on`: a date, `YYYY-MM-DD`.
- `trial`: `true`.
- `engines`: `cerberus` and `databricks`, each with `run_seconds`, `usd`,
  `usd_per_million_events` (numbers), `cost_source` (`run_record` or
  `databricks_billing`) and `estimated` (true or false).
- `caveats`: a list of fixed IDs, lower case with underscores, for the page text.

The engine layout is this step's reading of ADR 0027 Decision 7. Step 11.5 may
amend it. If the input is removed, the next build removes `comparison.json`.

## explorer.json (19.1a)

The data for the run explorer and the E1 replay (ADR 0035 Decisions 6 and 9). It is
**not published as a page until 19.1b**: no page or script reads it yet.
`schema_version` 1. `generated_from` lists every input file (`path`, git blob `sha`),
and `generated_at` is the newest run end, so there is no clock.

- `labels`: `run`, `replay` (`synthetic`) and `persona` (`(fictional)`).
- `runs`: newest first, ties by `id`. Each has `id`, `family` (`scale` or `launch`), `kind`,
  `status`, `start`, `end`, `size_events`, `run_seconds`, `events_per_second`, `cost_usd`,
  `cost_estimated`, `dq`, `steps` and `detail_ref`. A value that is unknown is `null`.
- `detail`: per run id, `facts` (label, value, unit) and `checks` (name, status).
- `replay`: the 8 frozen windows (truth, status, steps, the model answer with its numbers),
  a `report` of numbers (`counts`, `agent`, `b0`, `b1`, `misses`) and the E1 `calibration`
  results. Every window, miss and calibration item carries `synthetic` and `fictional`
  set to `true`. The calibration hashes are not copied.
- `e1_live`: `{"published": false}`. The published E1 live report does not exist yet; the
  same file takes it later.
- `dropped`: fixed reason words and counts, for records or fields that were not kept.

Launch status words: a `dl-*` run is `FAILED` when its stage is `failed`, and `RECORDED` for
the other stages the generator writes (`done`, `silver_done`; orchestration/launch_exercise.sh).
`RECORDED` is neutral: it does not claim success. Any other stage word drops the run
(`unknown_status`). An `s*` run is `COMPLETE` or `INCOMPLETE` from `k6_complete`.
`explorer.py` writes with `prune_comparison=False`, so `explorer.json` never removes `comparison.json`.

Launch runs (`dl-*` and `s*`, failed and held runs included) are read through a closed
list of fields per record shape. Raw logs, `results/*.json`, `probe-p.json`, `curl.txt` and
`*.txt` files are never read. The replay keeps at most 10 rows per tool result, from a
per-tool field list. The model note and number labels pass one filter and are dropped,
never repaired, on any rule hit.

The redaction gate is fail-closed and runs in this order: the field allowlist, the
`showcase._scan_doc` scan (same rules as above), then extra rules: UUID, local paths,
token shapes (AWS key IDs, `ghp_`, `xox`, `Bearer `, JWT, a 32+ character token-like run),
`.amazonaws`, `://` hosts and IPv4. A failure names the rule and the path, never the value.
The optional `CERBERUS_ACCOUNT_ID` environment variable adds an exact-ID check and is never
printed. Caps: 192 KiB, 100 runs, 8 windows, 40 steps a window, 200 checks a run.

```
make explorer-snapshot   # write observability/showcase/explorer.json
make explorer-check      # fail if the committed file is stale or hand-edited
```

## Regenerate

```
make showcase-snapshot   # write the files
make showcase-check      # fail if the committed files are stale
```

Run `make showcase-snapshot` after a new run record is merged, and commit the
result.

## Security snapshot (`security.json`)

Step 21.9f (ADR 0037 amendment). Evidence of controls on a public repository, so the file holds
counts and fixed wording keys, not scanner text. Written by `make security-snapshot`
(`console/cerberus_landing/security.py`) from tool result files, and committed by hand. CI never
commits it.

Fields: `schema_version`, `generated_at`, `commit_sha` (40 hex), `tools[]` (`name`: `codeql`,
`pip-audit`, `bun-audit` or `playwright-csp`; `version`; `ran`; `exit_code`; `reason`, a fixed word
when `ran` is false), `findings[]` (`id`
= HMAC-SHA256 of tool, rule and location under an owner-local key, opaque; `tool`; `rule_id`;
`severity`; `state`; `advisory_id`, GHSA or CVE only; `package`; `location`; `fixed_in_pr`;
`accepted_reason`), `counts`, and `summary[]`
(`text_key` and `finding_ids`). `security-states.json` is hand-written: it marks a finding fixed
(with a PR number) or accepted (with a reason from a fixed list).

Rules, enforced by `security.gate()`. It fails closed in the generator, in `make verify` (through
`make security-check`) and when the local app starts:

- `location` (a repo-relative path and a line), `package` and `advisory_id` exist only when the
  finding is fixed or accepted. An open finding has all three as `null` (owner rule: the
  repository is public). It keeps its tool, rule, severity and the counts.
- A summary line is honest: `tool_reported` only for a tool that ran, `tool_not_run` only for one
  that did not, and each list of ids equals that tool's or that state's findings. A tool that ran
  has an integer `exit_code` (`--tool-exit NAME=N` is required for it).
- No absolute path, no URL, no 12-digit run, no scanner text. At most 500 findings, a package of
  at most 100 characters, a version of at most 32.
- A tool that did not run is `ran: false` with `exit_code: null` and a `reason`: `not_collected`
  (no file given), or `missing`, `failed`, `timeout` or `bad_output` (the bun-audit collector). A
  tool that ran has no `reason`. A result is never invented.
- Zero findings mean "the tool reported 0". Screenshots come only from a snapshot with 0 open
  findings at severity `high` or above (and 0 `unknown`). Step 21.9g must treat an open `unknown`
  as `high`; `counts.open_unknown` is already in the snapshot for it.
- The finding `id` is opaque. The generator needs an owner-local key, never committed, at
  `~/.config/cerberus/security-id.key` (or `--id-key-file`): mode 0600, at least 32 bytes. Create it
  once: `mkdir -p ~/.config/cerberus && head -c 32 /dev/urandom | base64 > ~/.config/cerberus/security-id.key && chmod 600 ~/.config/cerberus/security-id.key`.
  Back it up: if the key is lost, the ids change and `security-states.json` no longer matches.
  `make security-check` and `make verify` do not need the key; they gate the committed file only.

Make the inputs by hand, then run the generator. Nothing is committed for you.

```sh
uvx pip-audit -r console/requirements-app.txt --require-hashes --no-deps --disable-pip -f json -o /tmp/pip-app.json
gh api repos/<owner>/<repo>/code-scanning/alerts --paginate > /tmp/codeql.json   # optional
echo '{"version": "1.66.0", "exit_code": 0}' > /tmp/playwright.json              # optional
make security-snapshot SEC_ARGS="--pip-audit /tmp/pip-app.json \
  --tool-version pip-audit=2.10.1 --tool-exit pip-audit=0"
```

`--pip-audit` may repeat.

The `bun-audit` row is counts only. Run the live collector (owner, or CI job `bun-audit` in
`security.yml`), then pass its file to the generator:

```sh
make security-collect-bun                          # writes /tmp/cerberus-bun-audit.json, counts only
make security-snapshot SEC_ARGS="--bun-audit /tmp/cerberus-bun-audit.json ..."
```

`bun audit --json` exit 0 means no findings; exit 1 means findings. Any other exit, a missing bun
or a bad output writes `ran: false` with a reason. The collector file holds the version, the UTC
date, the exit code and the count per severity only. A bun-audit row never takes a `security-states.json`
entry: a count has no identity to mark. The `npm-audit` row was removed when the React app left (2026-12-17). An empty code-scanning list is not proof that CodeQL ran: pass
`--codeql` only when the workflow ran. A GitHub alert with state `fixed` stays `open` until
`security-states.json` names the fixing PR, for example `{"states": [{"id": "<sha256>", "state":
"fixed", "fixed_in_pr": 310}]}` or `"state": "accepted", "accepted_reason": "dev_only"`. The ids
are in the snapshot (HMAC: they match only while the key is the same). The first snapshot (2026-12-11) ran pip-audit on the three hash-pinned app
requirement files and npm audit on the React app that 21.19 PR C removed. CodeQL and the Playwright CSP check did not
run, so they read `ran: false`.
