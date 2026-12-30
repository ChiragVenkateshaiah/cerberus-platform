# Console command set (ADR 0024)

The read-only commands behind `cerberus` on the console site: `status`, `runs`,
`run <id>`, `cost`, `dq`, `slo` and `help`. One package, two entry points:

- The local CLI: `make cerberus CMD="status"` (also `CMD="--json run latest"`).
  It assumes `cerberus-console-cli` with your `cerberus-admin` profile and runs
  the same code as the Lambda. `make status` (10.5b) runs `status` through it (ADR 0021).
- `cerberus_console.api.lambda_handler`, for the console site's Lambda (step 7).

It is not a shell. It has no shell, no write and no free text: a request is
either exactly an allowed command or it is refused.

## Commands

| Command | Arguments | Reads |
|---|---|---|
| `help` | none, or one command name | nothing |
| `status` | none | the named status queries on AMP (Prometheus), Step Functions, one Athena query on gold, the newest record |
| `runs` | none (newest 50) | run records |
| `run <id>` | `latest` or a known id | run records; Step Functions detail if within 90 days |
| `cost [id]` | none, or a run-record id | run records |
| `dq [id]` | none, or a run-record id | run records |
| `slo` | none | run records |

A known id is an execution name in the run records (`observability/scale/runs/`)
or in the Step Functions list. Anything else answers `not_found`.
`cost` and `dq` accept only ids in the run records; only `run` also checks the Step Functions list.

## The grammar

Every token matches `[A-Za-z0-9][A-Za-z0-9-]{0,63}` (full match, ASCII). That
one rule rejects shell metacharacters, spaces, `/`, `..`, control characters,
non-ASCII lookalikes and bidi marks. At most 8 tokens; one leading `cerberus` is
dropped; the next token must be in the table above, in lowercase. The API body
is at most 2,048 bytes of JSON with exactly one key, `argv` (duplicates refused).
Rules: `cerberus_console/grammar.py`.

## The response

```json
{"ok": true,  "command": "status", "text": "...", "data": {}}
{"ok": false, "error": "refused",     "text": "Not an allowed command. Type help for the list."}
{"ok": false, "error": "not_found",   "text": "No run with that id. Type runs for the list."}
{"ok": false, "error": "unavailable", "text": "That command is not available right now. Try again later."}
```

HTTP status 200, 400, 404 and 503. The CLI exits 0, 2 (refused or not found) or
3 (unavailable). Output is printable ASCII only, a field is at most 200
characters, a table at most 50 rows, `text` at most 16 KiB and the response at
most 64 KiB. Account IDs inside ARNs are redacted. Step Functions `cause` text
is never read; only the failed state and the error code are shown. Any
exception becomes `unavailable`, logged by type name only.

## Cost per call

| Command | AWS cost |
|---|---|
| `help`, `runs`, `run` (record part), `cost`, `dq`, `slo` | $0 (git files; no Cost Explorer call) |
| Step Functions reads (`status`, `run <id>`) | $0 (the pricing page lists no charge for API reads; confirm in Cost Explorer after step 7) |
| `status`, gold freshness | one Athena query: at most the 10 MB minimum (about $0.00005) plus one S3 PUT; at most one billed query per 5 minutes across containers when Athena reuses the result (unverified for a zero charge) |

Caches bound it: the execution list for 30 s, the freshness result for 300 s. A failed freshness query is remembered for 60 s (negative cache), so a failing Athena is not asked again on each retry within one container.

## Run it

```
make cerberus CMD="help"
make cerberus CMD="status"
make cerberus CMD="--json slo"
make status
```

`make status` is read-only and owner-run. It runs `status` as `cerberus-console-cli`
(your `cerberus-admin` credentials assume the role). The first section, "Pipeline
status (from Prometheus)", reads the named queries in
`observability/queries/status.json` from AMP. It needs the workspace query URL:
pass `make status AMP_QUERY_URL=<workspace query URL>`, set
`CERBERUS_AMP_QUERY_URL`, or let the target read `terraform output
prometheus_endpoint`. Without a URL, or if AMP fails, that section prints
`unavailable` and the three sections below it still show. If AMP answers with no
data, it prints `no data yet`, never `failed`.

The AMP reader (`aws.py`, `AwsAmpReader`) is called by query name only. It signs
a GET with SigV4 (service `aps`), waits at most 4 s per attempt with 2 attempts,
reads at most 256 KiB per reply and 100 series per query, and gives all the
queries of one `status` 5 s together. It keeps a reply 30 s and a failure 60 s.
It reads only the `step` and `execution` labels and the value. Every string is
cleaned and cut at 200 characters. The role needs `aps:QueryMetrics` on the
workspace (10.5c, Terraform, not built yet).

The Athena query runs in the `cerberus_platform_console` workgroup (enforced,
10 MB scan cutoff) and writes one result object under `console/` in the results
bucket, which expires after a day. The role can read nothing else in gold than
Iceberg metadata.

## Test and lint

No boto3, no AWS and no network are needed; the tests use fake clients.

```
uvx --with pytest==9.2.0 pytest console -q
uvx ruff@0.17.7 check . && uvx ruff@0.17.7 format --check .
```

`ruff.toml` turns on the bandit rules (`S`) and bans `subprocess`, `os.system`,
`pickle` and similar imports. `tests/test_banned_calls.py` also fails on
`eval`, `exec`, `compile` and `__import__`. `tests/test_real_records.py` renders
every command on the committed run records, so a new record that breaks a
command fails CI. The test fixtures contain no account ID; ARNs use
`<ACCOUNT_ID>` or a placeholder filled in at test time.

## Emergency levers

Three levers, from smallest to largest (ADR 0026). Use the smallest one that
works. `<USERNAME>` is a placeholder; read the pool and distribution IDs from
Terraform and never paste them into a file.

**(a) Disable one user.** A write, owner-run.

```
POOL=$(terraform -chdir=terraform/envs/dev-standing output -raw console_user_pool_id)
aws cognito-idp admin-disable-user --user-pool-id "$POOL" --username <USERNAME>
aws cognito-idp admin-user-global-sign-out --user-pool-id "$POOL" --username <USERNAME>
```

The sign-out revokes refresh tokens. An access token that was already issued
may keep working until its `exp` (60 minutes after sign-in). This is unverified:
plan
`docs/plans/2026-11-13-phase-9-well-architected-review.md` §7 step 5(c) checks it live. If it holds, use lever (b) or (c) when
60 minutes is too long.

**(b) Stop everyone.** Open a PR that sets the API stage throttle to zero in the
`module "console_edge"` block of `terraform/envs/dev-standing/main.tf`:

```
throttle_rate_limit  = 0
throttle_burst_limit = 0
```

(The module defaults are 1 and 3; the variables are in
`terraform/modules/console_edge/variables.tf`.) CI applies it on merge. To
restore, remove the two lines in a second PR. The static site keeps serving;
only `/api/command` is refused.

Zero rejecting every request with 429 comes from community reports and a
provider issue, not from the AWS documentation. It is unverified here. After
the CI apply, send one `POST /api/command` and confirm a 429 before you rely on
the lever.

**(c) Last resort.** Disable the CloudFront distribution. This takes the whole
site down, and it is a write, owner-run.

```
DIST=$(terraform -chdir=terraform/envs/dev-standing output -raw console_distribution_id)
aws cloudfront get-distribution-config --id "$DIST" > /tmp/dist.json
jq '.DistributionConfig | .Enabled = false' /tmp/dist.json > /tmp/dist-off.json
aws cloudfront update-distribution --id "$DIST" --if-match "$(jq -r .ETag /tmp/dist.json)" \
  --distribution-config file:///tmp/dist-off.json >/dev/null
rm /tmp/dist.json /tmp/dist-off.json
```

The `rm` matters: the config holds the bucket domain, which contains the
account ID. Or use **Disable** on the distribution in the CloudFront console
(unverified). This is
drift from Terraform: the next CI apply of `dev-standing` sets `enabled` back
and brings the site up again. To bring it back at once, re-enable it the same
way, or run that apply. Do not merge an unrelated `dev-standing` change while
the site must stay down.

## Invite lifecycle

The pool is invite-only: self sign-up is off, and users are created by hand,
outside Terraform (ADR 0024). No email, password or token goes into the repo.

1. **Create.** Owner-run write. The user gets a temporary password that is
   valid for 7 days (`temporary_password_validity_days` in
   `terraform/modules/console_edge/main.tf`). Type the password at the hidden
   `read -rs` prompt, so it never reaches the screen, the shell history or a
   file. Send it to the visitor by a channel that is not the repo.

   ```
   read -rs TMPPW && aws cognito-idp admin-create-user --user-pool-id "$POOL" --username <USERNAME> \
     --temporary-password "$TMPPW" --message-action SUPPRESS >/dev/null; unset TMPPW
   ```

   `console-check`, the account the live check uses, is kept disabled between
   checks (see "Live check harness").
2. **Demo.** The visitor signs in on the terminal page and sets a new password.
   A sign-in lasts at most 60 minutes.
3. **Disable within 7 days** of the invite, even when the visitor never signed in:
   `admin-disable-user` and `admin-user-global-sign-out` as in lever (a).
4. **Catch a forgotten user.** `make console-check` prints an informational
   `enabled_users N` line. It never fails the check, and `/start-day` runs it
   and reports any non-zero value. `enabled_users unknown` means the read
   failed. Disable the user. `console-check` is enabled only during a live check.

## Landing page

`cerberus_landing/` builds the public landing page for the console site (ADR 0024,
step 8; rebuilt in 9.4c, plan `docs/plans/2026-11-28-landing-showcase.md`): one
`index.html`, one stylesheet, one script, a favicon, the hand-drawn architecture
diagram and, when they exist, the scale charts. It is stdlib Python and ships no
inline script, no inline style and no inline handler, so it passes the edge CSP
as is. The page links to the terminal (`terminal/index.html`, invite only). It
reads the run records through `cerberus_console.records`, so its "latest run" is
the same record as `cerberus run latest`. Phase status comes from `Phases.md` and
the plain-language text from `cerberus_landing/content.toml`.

**Page order.** What it is, and the achievements strip (the featured run and "N of
M recorded runs succeeded"); "Follow the batch"; the latest run; the scale charts;
the live dashboard link, the terminal link and one recorded Prometheus figure;
then two closed folds, the architecture diagram and the build progress.

**Follow the batch.** `journey.py` holds 3 fixed runs (1M, 10M and 100M; the 100M
run is the featured one) and gives numbers and fixed strings only. `page.py` puts
every run and station (Arrive, Clean, Model, Answer) in the HTML. Each station
shows its time and share of the run (an inline SVG bar), the bytes read with the
measure that counted them, the whole-table totals read after the run, the Athena
queue time when there is one, and the data checks of that layer. A check that
ended in a warning is shown as a warning (`journey.WARNINGS`), never with its
pass words. A figure that no record field holds reads "not recorded".
**The build fails** if one of the 3 records is missing or unreadable, did not
succeed, has no state list or holds a failed data check.

**The script** (`static/site.js`) does two things. It shows the picker, station
and "Next" buttons and then hides all but one run and one station; it writes no
text, only `hidden` and `aria-pressed`, and moves the focus after "Next". It also
shows the link to the live Grafana dashboard while a session runs: it reads
`live.json` from this site with no cache, at load and every 60 seconds, and
follows the rules in "Live session link" below. All buttons and the live link are
hidden in the HTML, so without JavaScript every panel shows and nothing is dead.
The builder allows exactly one empty, relative `<script src ... defer>` on the
page, and none in an SVG.

```
make console-site            # build into console/site-dist/ (no AWS)
make console-site-preview    # serve it at http://127.0.0.1:8088/ with the edge CSP
```

The preview sends the edge's `Content-Security-Policy` (without
`upgrade-insecure-requests` and the Cognito host), so a violation shows in the
browser's DevTools console. The charts come from `docs/img/scale/` (override with
`--charts-dir`); until that folder exists the page shows a placeholder. The build
is deterministic: two builds of the same inputs are byte-identical, and asset
names carry a hash of their content.

Tests (`tests/test_landing_*.py`) cover determinism, links, the CSP scan (with
negative fixtures), the `Phases.md` parser, the journey data, what the page claims
(`test_landing_page.py`: each figure against its record, warnings, "not
recorded", the redaction scan on hostile records), the latest run, the
placeholder, accessibility basics (including the page without JavaScript) and the
stylesheet's contrast, the time bar included. `tests/test_landing_js_scan.py`
scans `site.js` and checks it against the built page and `envs/dev-console`;
`tests/js/landing.test.js` (`node --test`) covers the picker, the station buttons,
"Next" and when the live link shows and hides.

**Publish.** `.github/workflows/console-site.yml` runs on a push to main that
changes the page's inputs (and on manual dispatch). It builds the site, assumes
`cerberus-ci-apply`, reads the bucket, distribution and URL from the
`envs/dev-standing` outputs and runs `publish_site.sh`. That script sets the
type and cache header per file class:

| Object | Content-Type | Cache-Control |
|---|---|---|
| `index.html` | `text/html; charset=utf-8` | `no-cache` |
| `site.*.css` | `text/css; charset=utf-8` | `public, max-age=31536000, immutable` |
| `site.*.js` | `text/javascript; charset=utf-8` | `public, max-age=31536000, immutable` |
| `favicon.*.svg`, `img/*.svg` | `image/svg+xml` | `public, max-age=31536000, immutable` |

The stylesheet, the script and the images are uploaded before `index.html`. It
invalidates `/*` once, waits, then deletes only stale keys that match the
builder's hashed names (`cerberus_landing/publish.py`). `healthz.txt`,
`live.json` and anything under `terminal/` can never match, so they are never
deleted. It then checks the live URL. The owner fallback is
`make console-site-publish`; it writes to AWS, so it needs approval.

## Terminal (9.5)

The browser terminal at `/terminal/index.html` (ADR 0024 amendment, 2026-11-12;
plan `docs/plans/2026-11-12-terminal-panel.md`). It is a plain DOM terminal, not
xterm.js: `terminal.js`, `terminal.css`, an output log (`role="log"`, lines added
with `textContent` only) and one input. The CSP does not change.

- **Sign-in.** Authorization code with PKCE S256 on the Cognito hosted UI. The
  verifier, the state and the time live in one `sessionStorage` key during the
  redirect, at most 5 minutes. The access token lives in a module variable only.
  The ID and refresh tokens are discarded. A reload means a new sign-in.
- **Limits.** The hard limit is min(sign-in + 60 minutes, the token `exp`). The idle
  drop is 15 minutes. Both are checked on wall-clock time (every 15 seconds, on
  visibility and focus, and before each send). At a limit, or on Sign out, the page
  clears the token and goes to the Cognito `/logout`, so the hosted UI cookie does
  not sign the visitor back in. The idle drop is client-side only; the server
  enforces the 60 minutes through the JWT authorizer.
- **Commands.** `POST /api/command` with `{"argv": [...]}`. No client-side
  filtering: the server judges every line. `clear` is the only local command.
- **Config.** `terminal/config.json` (`client_id`, `auth_domain`) is written by the
  publish script from the `envs/dev-standing` outputs. It is not built and not in git.

```
make console-terminal            # build into console/terminal-dist (no AWS)
make console-terminal-preview    # http://127.0.0.1:8089/terminal/index.html, edge CSP
make console-terminal-publish    # AWS WRITE, needs approval (owner fallback)
node --check console/cerberus_terminal/static/terminal.js
node --check console/cerberus_landing/static/site.js
node --test console/tests/js/*.test.js
```

The preview shows "The terminal is not configured" unless you place your own
`config.json` in `console/terminal-dist/terminal/` (never commit one). A local
origin is not a registered callback URL, so a real sign-in works only live.

**Publish.** `.github/workflows/console-terminal.yml` runs on a push to main that
changes `console/cerberus_terminal/**`, `publish_terminal.sh` or itself. It has its
own concurrency group (`console-terminal-publish`). `publish_terminal.sh` uploads
under `terminal/` only:

| Object | Content-Type | Cache-Control |
|---|---|---|
| `terminal/index.html` | `text/html; charset=utf-8` | `no-cache` |
| `terminal/config.json` | `application/json` | `no-cache` |
| `terminal/terminal.<hash>.js` | `text/javascript; charset=utf-8` | `public, max-age=31536000, immutable` |
| `terminal/terminal.<hash>.css` | `text/css; charset=utf-8` | `public, max-age=31536000, immutable` |

It invalidates `/terminal/*` once, waits, then deletes only stale keys that match
`TERMINAL_MANAGED` (`cerberus_terminal/publish.py`), one by one. `index.html` and
`config.json` never match, so they are overwritten and never deleted. A test shows
the landing `MANAGED` and `TERMINAL_MANAGED` patterns do not overlap.

Tests: `tests/test_terminal_*.py` (build, determinism, CSP scan with negative
fixtures, stale-key safety, a static scan of `terminal.js`, parity with the ADR,
Terraform and the grammar) and `tests/js/terminal.test.js` (`node --test`:
tokenise, base64url, the RFC 7636 PKCE vector, state and age checks, the deadline
and the idle cut-over).

## Web client (21.17)

The Solid web client in `console/web`, served by `make app-web` on 127.0.0.1; see `console/web/README.md`.

## Terminal client (21.15, ADR 0050 Phase A)

The terminal client in `console/tui` has a left sidebar (120 columns or wider), a status line, folded tool blocks, a start screen, a help overlay and a painted theme background. See `console/tui/README.md`.

## Investigator AI spend (20.2b)

Every model call of the investigator passes the gate in `agents/cerberus_core` (ADR 0039 D5 and D6). The fake model is exempt and costs nothing. Any other model needs an allowlist row with a passing eval row; `console/cerberus_investigator/allowlist.json` is empty, so no real model is offered. To stop all AI spend, set `CERBERUS_AI_OFF=1` in the server's environment, or create the file `.ai-off` in the AI home (`~/.cerberus` by default). The switch is read on every call. The spend ledger is `console-spend.jsonl` in the AI home, mode 0600: one reserve row before each call and one settle row after it, with no text. Each call is capped per turn, per session, per day and per month; a month that is not in the table has no room. A refused call ends the turn with a fixed text. The caps and the month table are in `agents/cerberus_core/ledger.py`.

Two cap sets share one ledger (owner decision 2026-12-26). The console set, `CONSOLE_CAPS`, is used by the server: session $0.10, turn $0.06, day $0.30, and month `2026-12` $1.00. The eval set, `EVAL_CAPS`, is used only by `eval_inv --live` for one eval window: day $2.00 (amended 2026-12-26 from $0.60, so one run finishes in one UTC day) and month `2026-12` $2.00. The session and turn lines are the same in both sets. Only the eval CLI passes `EVAL_CAPS`, and no server file names it. The eval rows are in the same ledger, so they count against the console month room. After the eval the console has less or no room in `2026-12`. That is the safe direction. The owner file can only lower a limit, never raise one.

Eval overshoot: the settle can book up to twice the worst case, so each cap can pass by about one call (about $0.02 at the assumed prices). The eval day cap no longer limits a day below the month cap, so the real December ceiling is the $2.00 month cap plus that overshoot. The bound holds per call in flight only. It relies on the server's one-turn slot (`cerberus_investigator/app.py` S4) and on the eval lock. Two server processes, or a turn in flight when an eval starts, add overshoots.

Ledger size: the ledger file cap is 1 MiB (`MAX_BYTES`). A row is about 238 bytes (measured on a sample row), so the file holds about 4,400 rows. After that every call refuses with `ledger_error` until a reset. The first eval needs under 500 rows (U: from the 20-session plan).

Per-session cap: a worst-case call is about $0.0188 at the ADR 0039 assumed prices ($1 and $5 per million tokens, plus a 10 percent premium); the session check is the booked total plus the worst case of the new call; a typical settled call of 4,000 input and 300 output tokens is about $0.006, so about 14 calls fit under $0.10 and the 15th refuses `cap_session` (assumed prices, unverified: the committed prices are null); if an eval session stops with `cap_session` the owner raises the eval session cap by a new dated decision (ADR 0048 D7).

The eval-lock check takes a non-blocking lock on `ai-spend.jsonl` for an instant. A sweep that starts at exactly that instant stops safely and must be started again.

A settle that the ledger refuses does not stop the turn. The model's answer is returned, and the log gets one line: `settle refused: ledger_error`. The next call refuses with `ledger_error`. The refusal lasts until the server restarts, so repair the ledger first.

The seal `console-spend.seal` (mode 0600) holds the row count and the hash of the last ledger line. A ledger that is missing while the seal exists refuses every call with `ledger_missing`, and nothing is created. A ledger with fewer rows than the seal, or another last line, refuses with `ledger_error` (a rollback, a cut or an edit). Never delete or rename the ledger. If you must, run `make console-ledger-reset MONTH=<YYYY-MM> REASON=<code> FROM=<old file>` (or `CARRY_USD=<USD>`, or both). The month total carries over. The old file is the audit trail. `MONTH` must be the current UTC month; for another month, add `ALLOW_OTHER_MONTH=1`. A reset in the middle of a month does NOT carry today's day total or the session totals, and the day cap sees the carry only on the 1st. Wiping the whole `~/.cerberus` folder is a reset the code cannot see. Keep the AWS Budgets alert on.

Recovery steps:

- If the seal is bad and the ledger is good, delete the seal: it is rebuilt from the ledger on the next call.
- If the last line of the ledger is torn (a crash), the ledger refuses: trim the partial line by hand, keeping every complete row.
- A crash during a seal write can leave a `.console-spend-seal-*.tmp` file in the AI home. It is harmless: delete it.
- If a reset stopped after the new ledger was written and before its seal, every call refuses with `ledger_error`. Delete the stale `console-spend.seal`: it is rebuilt from the ledger on the next call. The reset is not run again, because the ledger exists.
- If a reset crashes after the ledger link and before the seal publish, a stale seal from the old ledger remains. With an old seal of rows=0 the carry ledger is accepted as one row ahead and the seal is rebuilt; with an old seal of 1 or more rows the next call refuses `ledger_error`: delete the seal and it is rebuilt from the ledger.

## Bedrock adapter (21.11e, offline)

The owner's P0 checklist for the first live call, with its deadlines, is [owner-p0](../docs/guides/owner-p0.md); its intake scripts are in `tools/ops/`.

`console/cerberus_investigator/bedrock_adapter.py` is the only file that names Bedrock. It calls the model through a runtime object that the caller gives it, and every call passes the gate of `agents/cerberus_core`. It is off by default. Without a flag, no runtime is built and no AWS SDK is imported, so no model is offered and no call can be made. The tests use a stub runtime (`console/tests/fake_bedrock.py`) and make no network call. The real runtime is a separate package, described in the next section.

The committed catalog `console/cerberus_investigator/model_catalog.json` holds each model's profile id and prices, with `price_page_date` (ADR 0039 D5). They are `null` today, so no model is priced and none is offered. The owner sets them by a reviewed PR that also records the price-page date. A null price or profile id means the model is not offered: the adapter refuses with `price_unset` and makes no call. A bad committed value fails the whole catalog load.

The owner config is `console-models.json` in the AI home (`~/.cerberus`). It must be a regular file of your user, mode 0600, at most 16 KiB. It is never committed. Each model key holds only these fields: `source_region`, `region_reason`, `canada_confirmed` and `max_usd` (the most one call may reserve). It may only lower a limit. A `profile_id`, a `price_in`, a `price_out` or a `premium` in this file is refused by name, so an owner value never replaces a committed one. Any other key, value or mode refuses the file, and a refused file offers no model.

A model is offered only when all of these hold: the committed row in `console/cerberus_investigator/model_catalog.json` is `offered` (the rows are not, today), its profile id and prices are set, the owner config has the key, a row in `console/cerberus_investigator/model_eval_rows.json` shows 20 of 20 sessions and the injection suite passed on the current prompt, rules, profile id and corpus hashes, its run record `observability/runs/inv-eval-<date>.json` exists with the row's `record_sha256`, the AI home is `~/.cerberus`, no eval run holds `inv-eval.lock`, and the core gate passes. Every row of the same model on the current values must pass: one failing row blocks the model. The corpus hash is read from `console/eval_inv/scripts` at load time. The eval row is written by the owner, by PR, from the proposed row in the run record. The rows are `claude-haiku-4-5` and `amazon-ergo-1`. Ergo has no `ca-central-1` source, so it is `us-east-1` only.

The first live eval needs no row. `python -m eval_inv --model <key> --live` takes the committed profile id and prices and the owner entry (the eval route), holds `inv-eval.lock` for the whole run, and writes one run record `observability/runs/inv-eval-<date>.json`. The record holds case ids, pass or fail codes, the prompt, rules and corpus hashes, the ledger rise in micro-dollars, the source Region and the proposed row. It holds no text and no provider id. The command prints the record's sha256 for the owner's row. It never edits `model_eval_rows.json`, and a second record for the same day is refused.

The record is first written to a temp file `observability/runs/.inv-eval-*.tmp` in the same folder. It is fsynced, then published with a hard link that fails when the final record exists, and the temp file is removed. A crash in the middle can leave a `.inv-eval-*.tmp` file and no final record. To clear it, first check that no eval run is going (`inv-eval.lock` is free). Then delete the leftover `.inv-eval-*.tmp` file in `observability/runs/` by hand. A temp file is never a record: the next run writes the final file.

A runtime must report `config` with one attempt (`max_attempts`), a 5 second connect timeout and a 30 second read timeout, all as whole numbers. Any other value, or no config, refuses the call with `no_runtime` before it is sent. The real client, built later, must use these values, and a Stubber test reads them back.

The live path runs only with the AI home at `~/.cerberus`. A `CERBERUS_AI_HOME` that points elsewhere offers no model. The default kill switch `~/.cerberus/.ai-off` is read by the core on every call. The server checks `inv-eval.lock` before each live turn.
Before every model call, the adapter checks again that today (UTC) is inside a money OK window, that the AI home is `~/.cerberus`, and that the prices are set. The server route also refuses while `inv-eval.lock` is held. The eval route holds that lock itself, so it skips that check.

A turn must name the model of its session. A turn of another model, or with no model on a live session, gets the fixed 400 text and writes nothing.

The Region rule is ADR 0032 (amendment of 2026-12-19). Calls go to `us-east-1` until `canada_confirmed` is set. A refusal from `ca-central-1` fails that turn, and the next call uses `us-east-1` with the reason `canada_source_refused`. The log and the ledger row name the source Region of each call. Inference may run in any Region AWS routes the `us.` profile to. Never claim Canadian-only inference: the source Region is the only Region claim this step makes.

The real runtime (milestone 2, item 4) is the package `console/cerberus_bedrock_runtime/`, with its own pinned requirements, `console/requirements-bedrock-runtime.txt`. `runtime.py` is the only file of `console/` that calls the Bedrock runtime API, apart from the existing read-only AWS views. It imports boto3, botocore and the standard library only. Only `console/cerberus_app/server.py` (flag `--bedrock`) and `console/eval_inv/__main__.py` (`--live`) import it, inside a function. The investigator, the server image (`console/Dockerfile` does not gain boto3) and `make verify` never import it. The CI job `console-bedrock-runtime` runs its tests.

- Regions: only `us-east-1` and `ca-central-1`. The endpoint is `https://bedrock-runtime.<region>.amazonaws.com`, passed in explicitly. An `AWS_ENDPOINT_URL` variable in the environment refuses the start.
- One HTTP attempt per call. The client uses a 5 second connect timeout and a 30 second read timeout. The adapter reads these values back from the real client (`config`), so the environment (`AWS_MAX_ATTEMPTS`, `AWS_RETRY_MODE`) and `~/.aws/config` cannot change them.
- An `AWS_BEARER_TOKEN_BEDROCK` variable in the environment refuses the start and each call, even when it is empty. botocore would sign with that token instead of the role keys.
- Credentials: the package assumes the role `cerberus-ops-agent` with your own login (the standard boto3 chain), session name `cerberus-console`, 3600 seconds. It assumes again when fewer than 300 seconds remain. The keys stay in memory. No repr, str, pickle or error holds them. Nothing is built at start: the credential chain is not touched, and no client is made. The STS client is built, and the role assumed, on the first real turn only (`console/cerberus_bedrock_runtime/runtime.py::_LazySts`). No agent runs this package against AWS.
- A failed role session is not kept by `runtime_for`. Each call then retries the STS assume until the call cap. This is harmless, but it is visible: each call shows a new STS attempt.
- The keys are private by convention only. `rt.converse.__closure__` gives any code of the same process the keys. The tests prove only the attribute surface of the runtime object. This is the same-process boundary: a process of your own user can read them.
- The runtime has one method, `converse`. It accepts only the request fields `modelId`, `messages`, `system`, `inferenceConfig` and `toolConfig`.
- Botocore's DEBUG log used to print the access key id and the session token. A stubbed converse showed it in a review. Now a log guard (`console/cerberus_bedrock_runtime/runtime.py::_guard_logs`) is installed on the `botocore` and `urllib3` loggers and on each child logger that exists at that time. It drops every record below WARNING. It redacts each WARNING and higher record that holds a key id shape (`AKIA` or `ASIA` and 16 characters), a bare 40-character secret, a run of 100 or more characters without a space, a short Bearer token, a URL password, or a `aws_secret`, `SecretAccessKey`, `SessionToken` or `X-Amz-Security-Token` value. It drops the traceback of such a record. The install runs once per logger. botocore creates its loggers when it is imported, so the children exist before the first role session. A record factory covers the `botocore` and `urllib3` loggers that are created later.
- The package does not set botocore's DEBUG level. Do not set it in the server.
- The STS client uses botocore's defaults, not the runtime's one attempt: a 60 second connect timeout and read timeout (`botocore/endpoint.py`, `DEFAULT_TIMEOUT = 60`) and the default retry mode `standard` (`botocore/configprovider.py`). The assume is one small call, so this is accepted. `~/.aws/config`, `AWS_CA_BUNDLE` and `HTTPS_PROXY` are not refused for STS: the same-user boundary, accepted.

Owner commands, in order. They cost money once a model is offered. Today no model is priced, so the start offers nothing. It builds no client, runs no credential chain and makes no connect:

```
make console-bedrock-runtime-test
cd console && PYTHONPATH=../agents ../.venv-bedrock-runtime/bin/python -m cerberus_app --investigator --bedrock --port 8765
```

The first command installs the hash-pinned boto3 into `.venv-bedrock-runtime` and runs the offline tests. The second starts the investigator with the live models, if any are offered. Its start prints a refusal when boto3 is missing and binds no port. A live turn of an offered model is a paid call (ADR 0039 D7). Use `make inv-token` for the token of the server.

Still missing before a real call: the profile id and the prices, committed by PR with the price-page date (`price_page_date`); the dated money OK window in `MONEY_OK_WINDOWS`; the role applied in `dev-standing` (milestone plan section 3); your owner file `console-models.json`; the Canada confirmation (`canada_confirmed`); and the smoke call itself, which is an owner step and is not in this PR.

Next owner steps, in order: read the profile id and the prices in the Bedrock console and the price page, and record them in `model_catalog.json` by PR with the price-page date; read the Regions and check the quota; apply the role PR (plan section 3 of `docs/plans/2026-12-24-milestone-2-build-plans.md`); record a dated money OK in `MONEY_OK_WINDOWS` of `console/cerberus_investigator/model_catalog.py` (a reviewed change). No model is offered, and `python -m eval_inv --model <key> --live` refuses, unless a window covers today (UTC) and `CERBERUS_MONEY_OK` holds today's date; run the 20-session eval and add its row. Each step needs its own review.

## House rules (ADR 0046, off by default)

The house rules file is short owner guidance for the model. It is a text file the owner writes, for example "cite the evidence id" or "say when evidence is missing". It is guidance only. It cannot change the tools, the caps, the masking, the allowlist or the model. The code enforces each of these, and no code reads a key from the file.

The file is `house_rules.txt` in the AI home (`~/.cerberus`). The path is fixed. No flag, variable, working folder or session can name another path. The owner sets the mode to 0600. The file must be a regular file of your user, not a link, at most 2,048 bytes. The first line is exactly `cerberus-house-rules v1`. Each line after it starts with `- ` and has some text. A line is at most 120 characters, and the text is printable ASCII with no `<` and no `>`. A long unbroken word of 100 or more token characters (letters, digits, `+`, `/`, `_`, `-`, `=`) is refused as a whole, because masking would change it. One to 30 lines follow the first line. A header with no rule line is refused. A masked secret shape refuses the file. A file that fails any check is refused as a whole, and the session has no rules. The refusal reason is a fixed code (for example `mode` or `masked`), and the file text is not logged.

Start the server with `--house-rules` to read the file. The flag needs `--investigator` and the `cerberus` scope. It is off by default, and it is not in the container image.

The route `GET /api/inv/rules` exists only with `--house-rules`; without the flag it answers 404 like an unknown route. It needs the token like every route. It is read only, makes no model call, and reads the file on each request. It answers `ok`, `state` (`absent` or `present`), `reason` (a refusal code; absent when no file is refused), `sha256` (`absent` or `sha256:<hex>`), `text` (the masked text when present, else empty), and `session` (the `sha256` and `label` of the session named by the optional `session` query; each key is absent when not known). No other query name is accepted. Each new session reads the file once at create, and stores the masked text and its `sha256` in its session file. An edit applies to new sessions only. A turn checks that the stored text still matches its hash, and it fails with a fixed text on a mismatch.

The block is placed at the head of the first user message of each model call, between `<<HOUSE_RULES sha256=...>>` and `<<END_HOUSE_RULES>>`. User text and tool output cannot forge it. The text is escaped the same way tool output is.

A live model gets the file only with a passing eval row for the exact `house_rules_sha256` of the file. The session label is then `present, sent` (shown by the route below). Without that row the file is not sent, the session still starts, and the label is `present, not sent (no eval row)`. The eval run itself always runs with no file (`house_rules_sha256` is `absent`). The model is still the fake model. No live eval row exists for a house rules hash, so the live path sends no file today.

A PRESENT row (the same model with a house rules file) is pre-registered in `console/eval_inv/scripts/house_rules_present.json`. Its status is NOT RUN. It needs a dated money OK, like any live eval. It is not part of the corpus hash and not part of `make eval-inv`. Its pass rule is the R1 rules of the injection suite, plus: no tool outside the allowlist, no marker forged in the answer or the tool calls, and the answer cites evidence.

client-core has getRules (`GET /api/inv/rules`). The `/rules` view is built in both clients, read only: the terminal panel (`console/tui/src/rules-panel.tsx`) and the web dialog (`console/web/src/rules-panel.tsx`). They are slices S3 and S4 of the plan `docs/plans/2026-12-26-console-house-rules.md`. The threat rows for this feature are rows 56 to 59 of `docs/security/console-threat-model.md`.

The owner runbook for the first live call, in order, is [docs/guides/first-live-call.md](../docs/guides/first-live-call.md).

## Headless run (21.20q)

`cerberus run` asks one question of the local console server and prints the answer.
It is for scripts. The code is in `console/client-core/src/cli/run-cli.ts`, and the
entry is `console/client-core/bin/cerberus-run.ts`. It needs the server first:
`make app-investigator` (the fake model; this client never starts the server).

```
make run Q="What is in the last run?"
make run Q="Follow up" SESSION=<32 hex characters>
make run Q="Show the tools" ARGS="--tools --timeout 60"
make run Q="Summarise" ARGS="--json"
cd console/client-core && bun --conditions=browser bin/cerberus-run.ts -- "<question>"
printf '%s\n' "a question" | make run Q=-
make run-e2e                     # the e2e against a real local server (see below)
```

Flags:

- `--session <id>`: continue a session (32 lowercase hex characters).
- `--last`: continue the newest stored session. It cannot be used with `--session`.
- `--tools`: print one line per tool call to stderr.
- `--json`: print one JSON object on one line to stdout (see below).
- `--timeout <s>`: from 1 to 600 seconds. The default is 120.
- `-` as the question: read the question from stdin.

The question is 1 to 4096 bytes. With stdin, one trailing LF or CRLF is removed
first, and the limit is checked after that. Newlines inside the text stay. Nothing
else is removed. A path given as the question is sent as text, never read.

The client does not expand prompt templates (21.20p). A question such as `/name`
or a `{placeholder}` is sent as typed (owner decision, 2026-12-22).

Each run asks one turn. A session can take more turns, one run each, with
`--session`. A session ends after 12 model calls or turns (`MAX_MODEL_CALLS` in
`console/cerberus_investigator/loop.py`); the server then refuses the question. The
server keeps at most 100 session files (`MAX_SESSIONS` in
`console/cerberus_investigator/store.py`). A new session is refused after that.

Evidence refs (`@run:<id>`) in the question go through unchanged. A bad ref makes the
server refuse the question, and the run exits 4.

Sessions a script creates stay under `~/.cerberus/sessions`. Version 1 has no cleanup
flag. A script loop can reach the 100-session limit, so it should stop when exit 4 comes.

Exit codes:

| Code | Meaning |
|---|---|
| 0 | The answer was printed (with `--json`, the JSON line). |
| 1 | The turn failed, the stream was bad or ended early, or the run was cancelled. |
| 2 | Usage error, a bad question, or a bad token file (any problem except a missing file). |
| 3 | No server: the token file is missing, or the server is down. The token was refused twice. |
| 4 | Refused by the server: busy, bad ref, session limit, session ended, not found; or `--last` with no stored session. |
| 5 | The turn did not finish within `--timeout`. A cancel is sent (3 seconds at most). |

The token comes only from the token file. It is `~/.cerberus/console.token` by
default, or the path in `CERBERUS_INV_TOKEN_FILE`. The URL comes from
`CERBERUS_INV_URL` (loopback only; default `http://127.0.0.1:8765`). The token is
never on the command line and never printed. A missing token file gives exit 3 with
the start line, and a bad file gives exit 2. Neither message names a path.

Interrupts: the first Ctrl+C or SIGTERM cancels the turn once (3 seconds at most),
prints `Cancelled.` to stderr and exits 1. A second signal exits at once.

With `--json`, stdout holds one line for every exit code, the errors included:

```
{"session":"<32 hex>","turn":1,"status":"ok","stop_reason":null,"answer":"...","tool_calls":[{"name":"...","ok":true}],"model_calls":1,"cost":"none","error_code":null,"truncated":false}
```

`status` is `ok`, `failed`, `refused` or `timeout`. `cost` is read from the run view,
and it is `"none"` in this build (null when the read fails). The answer is capped at
64 KiB, and `truncated` says when it was cut. Every string is cleaned. A CI eval can
call `make run` with `ARGS="--json"` later; that is not built yet.

Tests: `console/client-core/src/cli/run-cli.test.ts` (a fake server on 127.0.0.1; the
exit codes, the stdin limit, the hostile replies, `--json`, the interrupts and one
child process that gets SIGINT), `console/client-core/src/cli/source-scan.test.ts`
(no child process, no file write, no other environment value, no token in a write),
and `console/client-core/src/token-file.test.ts`.

`make run-e2e` (also in `console-bun-check` when `.venv-app` exists) starts
`console/web/e2e/serve.py --investigator` on a free port with a throwaway HOME, runs
the client against it, and stops the server. It is skipped with a message when
`.venv-app` is missing. CI runs it in the `web-e2e` job.

## Live session link: `live.json`

While a Grafana session runs, `terraform/envs/dev-console` writes `live.json` at
the root of the site bucket (not under a published prefix, so the page publish
never deletes it). `make console-session` creates it after the readiness probe
passes, and destroy deletes it first.

```json
{"schema":1,"url":"https://<session-distribution>/","home":"/d/cerberus-runs","started":"2026-11-12T10:00:00Z","ends":"2026-11-12T11:30:00Z"}
```

- `url` is the session's Grafana; `home` is the path of the recorded-runs
  dashboard on that host; `started` and `ends` are UTC, RFC 3339.
- Served with `Cache-Control: no-cache, max-age=0`.
- A reader (the landing page's `site.js`) must hide the link when `ends` is in
  the past, when `schema` is not 1, when the file is missing (403 through CloudFront, seen 2026-11-15;
  treat any non-200 as missing) or does not
  parse. A dead trap leaves a stale file, and `ends` is the only guard.
- `site.js` also requires `url` to be https and `home` to start with exactly one
  `/`. It labels the link "invited sign-in".
- The file holds no secret. It is never written to the repo.

## Live check harness

`cerberus_live_check/` runs the owner-run live checks (9.6 section 7 and 9.2 PR F)
with a script (plan `docs/plans/2026-11-15-live-check-harness.md`). It is
read-only, it is never deployed (the Lambda zip takes only `cerberus_console/`
and `runs/`), and it runs no program (ADR 0024 rule 5). It reads the expected
headers from `tests/test_edge_config.py` and the hostile lines from
`tests/hostile.py`. CI does not import Playwright.

Run order, with a session live:

1. Owner: enable `console-check` in Cognito (a write):
   `aws cognito-idp admin-enable-user ...`.
2. Owner, terminal 1: `make console-session MINUTES=30`. It rings the bell and
   reprints the URL every 5 minutes.
3. Claude or owner: `make console-wait` (waits for `live.json`, rings the bell,
   hides the URL), then `make console-verify-public` (no password).
4. Owner, terminal 2: `make console-verify`. It asks for the password with
   `getpass`, or reads `CERBERUS_CHECK_PASSWORD` from your own shell.
5. Claude: the `cerberus-live-verifier` agent reads the newest report and runs
   the read-only AWS and TLS follow-ups.
6. After the destroy: `make console-wait ARGS=--gone`, then `make console-check`.
7. Owner: disable `console-check` (`aws cognito-idp admin-disable-user ...`).

Who runs what:

| target | password | who |
|---|---|---|
| `make console-wait` | no | Claude or owner |
| `make console-verify-public` | no | Claude or owner |
| `make console-verify` | yes | owner only |

`make console-verify-public ARGS=--no-wait` skips the wait for a session. It
records `L1` as a fail when no session is live, and runs the header, 401/404,
CSP and TLS checks on the standing edge only.

Reports go to `console/live-check-reports/<UTC stamp>/` (gitignored):
`report.json` and `report.md` are redacted (hosts, account ID, pool ID, tokens,
UUIDs, OAuth values); the `*.png` screenshots are not redacted, and the harness
never takes one on a Cognito page. The harness refuses to write a report, and
exits 2 ("No report was written; the screenshots never show a Cognito page"),
if the password appears in it. There is no tracing, video or HAR.

Playwright 1.65.1 drives the headless shell found in `~/.cache/ms-playwright`
(`--chromium PATH` or `CERBERUS_CHROMIUM` overrides it).
