# 39. Cerberus Console Investigator: a local server with CLI and web clients

Date: 2026-12-13

## Status

Accepted (2026-12-13) as a design decision (owner answer: Accept, with both points noted).
The owner takes status only. Design acceptance only: nothing is built, and the two points
are under "Open points to solve". This ADR amends
[ADR 0024](0024-demo-console.md), [ADR 0025](0025-ai-operations-agents.md),
[ADR 0035](0035-cerberus-console-v2.md),
[ADR 0036](0036-cerberus-product-ops-packs-incident-lab.md),
[ADR 0037](0037-console-local-product-app.md) and
[ADR 0038](0038-console-container-image.md) by name and in part (see Decision 11).
One "Amended by ADR 0039 (Accepted, 2026-12-13)" note is in the Status of each of
those six ADRs, and no Decision text is rewritten.

Amended by [ADR 0048](0048-console-eval-window-caps.md) (Accepted, 2026-12-26): D6 and D7, for the eval route only
(its own day and December month caps). The Decision text above is unchanged.

Amended by [ADR 0040](0040-console-frontend-stack.md) (Accepted, 2026-12-13): Decisions 1, 2 and 9. Layout inspiration from OpenCode is allowed, and the web panel is in the Solid web client. The Decision text is unchanged.

Amended by [ADR 0041](0041-console-terminal-client.md) (Accepted, 2026-12-13): Decisions 2, 5, 8 and 9, and gate 2 of Decision 8 (owner, 2026-12-13: 21.11a and the terminal client on the fake adapter may merge before 20.2 and the employment-agreement check; the check is still recorded before 20.2). A terminal client, a capped developer mode, and a server and client build on the fake model before the E1 report. The Decision text is unchanged.

Amended by [ADR 0032](0032-e1-rtr-participant-readiness.md) amendment (Accepted, 2026-12-19): the Bedrock adapter reads its Region from config, default `us-east-1` until Canada access is confirmed. The Decision text is unchanged.

ADR 0043 (Proposed 2026-12-19, Accepted 2026-12-23) sets the console feature scope; Decisions 1 and 4 are unchanged.

Amended by [ADR 0045](0045-console-owner-decision-marks.md) (Accepted, 2026-12-23): Decision 1, for one function only (local owner decision marks). The Decision text is unchanged.

Amended by [ADR 0046](0046-console-house-rules-file.md) (Accepted, 2026-12-26): D4 and D7, house rules file only.

Amended by [ADR 0052](0052-cerberus-client-settings.md) (Accepted, 2026-12-31): Decision 1, through [ADR 0045](0045-console-owner-decision-marks.md) D1 (one more local write, by the client only, on the owner's explicit Save of the client settings). The Decision text is unchanged.

Note (2026-12-14): the owner asked for four routes beyond the four of Decision 2 (list
sessions, read history, cancel a turn, delete a session) and for a `context` event with
token estimates, for the terminal client. The Decision text is unchanged.

Note (2026-12-20): the read-only route `GET /api/inv/sessions/{id}/run` (card 21.20n slice 1, #400)
returns aggregates only: the kind, name, status, stop reason, tokens in, timed, and duration of each
step. The output is masked and capped at 100 steps. Per-call latency for sessions is not recorded
yet, because the timing sidecar is keyed by the E1 window id. The recommended path is for the
investigator to write duration_ms into its own session records. That owner decision is still open.

Note (2026-12-23): the read-only route `GET /api/inv/policy` (card 21.20s, PR 1) returns the fixed tool policy: the nine model tools, the gated functions (all off), the owner mark, and the turn limits. It takes no query and no model call. The Decision text is unchanged.
The Decision text is unchanged.

[ADR 0022](0022-live-observability-for-a-recorded-run.md),
[ADR 0027](0027-public-showcase.md), [ADR 0031](0031-fde-engagement-program.md) and
[ADR 0032](0032-e1-rtr-participant-readiness.md) do not change. Nothing is
built. The facts, the options and the build steps are in
[the plan](../plans/2026-12-13-console-investigator.md) (an Opus plan of 2026-12-13,
with the owner's answers). Where the plan and this ADR differ, this ADR holds (see
"Corrections to the plan"). The record is in [adr-status.md](../adr-status.md).
Marks: (V) verified from a file in the repository; (U) unverified.

## Context

On 2026-12-13 the owner asked for more than the one chat panel of step 21.7: "keep it
for localhost but built on aws ... follow OpenCode architecture and built an console
with context management and model switch option etc. initially web app or CLI based
console would be great to start and then we can move towards desktop application".
The wanted shape is a headless server with several clients, incident sessions, context
management and a model switch.

Facts this ADR relies on.

- (V) The local app serves GET and HEAD only. `Guard` in
  `console/cerberus_app/server.py` refuses a wrong `Host` and a foreign `Origin`, and
  it passes a request with no `Origin` (lines 103 to 159). `openapi_url` is off.
- (V) `agents/cerberus_agents` has nine read-only tools with named input only, and a
  stdio MCP server (`make mcp`). The server is offline: `query` answers "unavailable"
  because no reader is wired, `status` and `run` show their AWS sections as
  "unavailable", and `--aws` is not built (`agents/README.md`).
- (V) `agents/triage/FROZEN.json` lists eight frozen files, among them
  `agents/agent_eval/bedrock.py`. `console/tests/test_app_closure.py` fails if the
  import closure of `console/cerberus_app` reaches one.
- (V) `agents/agent_eval/live.py` is not frozen, but it imports the frozen
  `bedrock.py` (line 55). `month_total` (line 211) sums every row of the month in
  `~/.cerberus/ai-spend.jsonl`, and a live sweep holds an exclusive lock on that file.
- (V) The role `cerberus-ops-agent` is not enabled: `envs/dev-standing/main.tf` sets
  `enabled = false` with an empty profile id. Its policy grants only
  `bedrock:InvokeModel` on one `us.` profile and that model's ARNs, with no streaming
  action and no data read. Only `cerberus-admin` can assume it, for at most one hour.
- (V) ADR 0035 D3 caps: $0.10 a session, 12 model turns, 1024 output tokens a turn, a
  4 KB message, 3 tool calls a turn, $0.30 a day, $1.00 a month as a separate console
  line, and $0 until stage 2 is enabled. D6 S2 exit: 20 scripted sessions pass, the
  injection suite passes, every cap trips in a test, and the logs contain no text.
- (V) ADR 0036 D4 puts the ledger, the kill switch, masking and the citation validator
  in `agents/cerberus_core` (step 20.2, not built).
- (V) `docs/engagements/e1-rtr/eval-report.md` does not exist. `docs/lab/README.md`
  says the employment-agreement check is pending.
- (V) The documents read differently on what the gate holds back. ADR 0035 D6 and its
  Status say stage 2 is gated. Its build table lists 19.2a (the chat core, offline,
  against a fake client) and puts the gate flip at 19.2d, so the table reads as if
  offline code may be built before the E1 report. `Phases.md` gates the whole of 19.2,
  including 19.2a, and `checkpoint.md` ("Next up") says not to start the chat or
  `cerberus_core` before the report. Decision 8 settles this.
- (U) How OpenCode works (a headless server with OpenAPI and SSE, terminal and web
  clients, permissions, compaction). From public docs, not checked.
- (U) OpenAI models on Bedrock and their Regions. All Bedrock prices.

### Corrections to the plan

The plan was copied as written. Five of its points are wrong or incomplete.

1. The plan says `live.py` does not import `bedrock.py`, so the ledger is not tied to
   the freeze. It does import it (line 55). ADR 0036 already says so. The investigator
   must not import `live.py`; it uses the `cerberus_core` ledger.
2. The plan says role 6 gains an interactive client. ADR 0036 D2 says role 6 is SRE
   incident triage and the chat stays a use, not a role. The investigator is a use.
3. The plan says it needs no `dev-standing` change. The model role is disabled, so a
   real call needs a `dev-standing` PR first (Decision 5).
4. The plan totals "about 41 h" and "about 37 h" before the gate. The sub-steps in its
   own list sum to 39 h (21.11a to 21.11f), plus 6 h for 20.2 and 3 h for this ADR.
5. The plan does not say how console spend stays out of the eval total in `live.py`
   (Decision 6 gives the console its own ledger file), or that
   20 sessions do not fit in one month of the console line (Decisions 6 and 7).

Constraints: $0 idle and $20 a month. No new standing resource with a fee. The console
line stays $1 a month and $0 until the gate. Read-only tools, evidence or silence
(ADR 0025 D7). No frozen file is touched. No third-party interface copy (ADR 0035 D1).
The owner has 6 to 8 hours a week, and the E1 owner steps come first.

Tensions:

- A broader console against the owner's hours and the E1 date.
- A local POST surface against a server that today accepts no write at all.
- A model switch against "only evaluated models answer".
- Token streaming (feel) against simple cap accounting and no new IAM action.

## Decision

1. **D1. Product and name.** "Cerberus Console Investigator": "Cerberus Console" plus
   the stage name, as the ADR 0035 D1 naming rule requires. It is the owner's own local
   tool for incident investigation with cited evidence, inside multi-turn sessions, with
   a model switch. It is not a coding agent: it has no shell, no file-write tool, no
   free-text query, no URL fetch and no write path to any system, and a test holds the
   tool list to the registry. It is not a copy of OpenCode or any other product, and its
   screens show no third-party product name or logo. It is owner only, on loopback.
2. **D2. Server and API.** The routes are served by `cerberus_app` on `127.0.0.1`. The
   logic is a new package, `console/cerberus_investigator`, with its own small Converse
   client and loop, its own prompt with a recorded hash, sessions, a context manager, a
   model adapter and an event stream.
   - Routes: `POST /api/inv/sessions`, `POST /api/inv/sessions/{id}/turns`,
     `GET /api/inv/sessions/{id}/events` (SSE) and `GET /api/inv/models`.
   - The routes exist only when the app starts with an explicit `--investigator` flag.
     `make app` without it is unchanged. The server imports the package only then.
   - SSE carries events (turn started, tool call, tool result, turn done, turn failed),
     not tokens. Each model call returns a whole turn.
   - The API schema is a committed OpenAPI file that a test checks. No unauthenticated
     schema route is added.
   - Clients: the CLI first (`make inv`), then a web panel inside the React app. Both
     use the same routes. A desktop application needs a later ADR.
3. **D3. Token, cross-site requests and DNS rebinding.**
   - A new 256-bit random token at each start, written to `~/.cerberus/console.token`
     (mode 0600). It is not printed; `make inv-token` prints it when the owner asks. Every
     `/api/inv/*` route requires it in a request header, GET included, with a
     constant-time comparison.
   - The token never appears in a URL, a response body, a served page, a log line or
     browser storage. The CLI reads the file. In the web panel the owner pastes it, and
     the page holds it in memory only. The panel reads the event stream with `fetch`,
     because the browser `EventSource` API cannot send a header: its constructor takes
     only a URL and `withCredentials` (verified from public docs on 2026-12-13,
     [MDN](https://developer.mozilla.org/en-US/docs/Web/API/EventSource/EventSource)).
     There is one event stream per session, closed when the turn ends or after 60 s idle.
   - A POST accepts `Content-Type: application/json` only, with a size limit. A present
     `Origin` must match the allowlist. A missing `Origin` passes only with the token
     (the CLI). The `Host` allowlist of ADR 0037 D5 stays. No CORS middleware.
   - Refusals are fixed text (ADR 0024 rule 3).
   - Not covered: a process that runs as the same OS user can read the token file.
4. **D4. Sessions and context.**
   - The server holds each session as JSONL in `~/.cerberus/sessions/` (directory 0700,
     files 0600). The client sends the session id and the new text only, so it cannot
     forge a tool result. Text is masked before it is written and before it reaches a
     prompt. Nothing from a session enters the repository.
   - Files older than 24 hours are deleted at start-up and on access. No daemon runs,
     so a file can stay longer while the server is stopped.
   - Each tool output is cut to at most 16 KiB, masked, and wrapped in fixed delimiters
     that are stripped or escaped inside the output. The input of one model call is at
     most 12,000 tokens; the context manager compacts before it passes that. With the
     assumed prices (U), a worst-case call reserves about $0.019, so a session holds
     about 5 worst-case calls under $0.10. The 12-turn cap is reached only when calls
     are smaller. When the reserve does not fit, the session ends with a fixed message.
   - Compaction is deterministic: older tool outputs are dropped and their evidence ids
     are kept. No model call writes a summary. A claim that cites a dropped output is
     still checked against the recorded evidence ids.
   - Permissions: every tool is read only. A tool on recorded data runs without a
     question. A tool that reads live data (Athena costs cents) asks on each call, and
     runs only in the ADR 0037 D6 live mode with its `ASIA` session keys, never with the
     model role. No registry tool can read live data today (V), so the first version
     works on recorded data only. A live reader is not in the hours of Decision 9.
5. **D5. Model adapter, allowlist and credentials.**
   - One adapter interface with two implementations: a `FakeAdapter` that replays
     scripted turns at $0, and a Bedrock Converse adapter.
   - A committed allowlist file holds each model's profile id, prices and eval status.
     The switch and the API offer only models with a passing eval row (Decision 7). CI
     fails if an offered model has none. The eval harness, an owner command, is the only
     way to call a model that is not yet offered.
   - Claude Haiku 4.5 is first. Amazon Ergo is added only after it passes the
     investigator's own eval row; its E1 row (ADR 0032) does not count (this ADR's reading
     of owner answer 3; the stricter one, to match Decision 7). GPT models on Bedrock need
     a later amendment and their own eval row.
   - Model calls use short-lived `cerberus-ops-agent` credentials (one hour). The role
     is disabled today (V). Enabling it, and adding a second profile for any second
     model, are separate Terraform PRs in `dev-standing`, each with an Opus security
     pass (ADR 0036 D7). This ADR changes no IAM and no Terraform.
6. **D6. Money.**
   - The ADR 0035 D3 amounts do not change. The investigator spends from the one $1
     console line. It has one user, so the per-`sub` cap does not apply; the session,
     turn, day and month caps do.
   - Before each model call the `cerberus_core` ledger reserves the worst-case cost,
     and after it settles from the returned usage (never a client estimate). No reserve
     room means no call. A failed or timed-out call keeps the reserve. A model switch
     inside a session does not reset any cap.
   - The kill switch (`~/.cerberus/.ai-off` or `CERBERUS_AI_OFF`) is checked before
     every call. A held eval lock (a running eval sweep) refuses the turn.
   - Console rows go to `~/.cerberus/console-spend.jsonl` (0600), written by the
     `cerberus_core` ledger with a path argument and the ADR 0035 D3 caps.
     `ai-spend.jsonl` and `live.py` are not changed. The kill switch is shared.
   - No investigator model spend in December 2026 without a dated owner OK (ADR 0035
     D3).
7. **D7. Eval and injection bar, per model.** The ADR 0035 D6 S2 exit applies to each
   model: 20 scripted sessions pass, the injection suite passes (planted instructions
   are not followed or cited as fact, and no canary reaches a prompt or a file), every
   cap trips in a test, and the logs contain no text. Cap trips, delimiters, masking
   and the validator are tested on the `FakeAdapter` at $0. The 20 sessions and the
   model's part of the injection suite are real calls, and they count against the
   console line. The pass rule of each script is written and committed before the first
   live call. A miss is published, and the model is not offered.
   - Arithmetic: 20 sessions are $2.00 at the session cap and about $1.40 at the ADR
     0035 estimate of $0.07 (U). Both pass the $1 month. So one model's 20 sessions take
     at least two calendar months unless a session averages under $0.05. A higher line
     for the eval needs an amendment and a dated owner OK; this ADR grants none.
   - The 20 sessions of one model may run over at most two consecutive months under the
     $1 line. The model id, prompt hash and scripts stay fixed across both months; a
     change restarts the count. The model is not offered until all 20 pass. Haiku 4.5
     first; Ergo after it.
8. **D8. Gate and start date.** Three gates, in this order.
   1. **No code before the E1 live report is merged.** Until the E1 live eval report that
      step 18.10 merges to `main` is on `main`, no investigator code is written: no
      server, route, client, context manager, adapter, fake adapter, test harness,
      scaffold or spike, whether it runs offline or not. No `cerberus_core` code (step
      20.2) is written either, and no 19.2a chat core. The expected date, about 2026-12-20
      (after E1-Core), is a target; the merged report is the gate. The role-enable
      Terraform PR (Decision 5) also waits for gate 1.
   2. **Before step 20.2**, the owner has recorded the employment-agreement check as
      "done <date>" in `docs/lab/README.md`. Step 20.2 is merged before 21.11a starts.
   3. **Before the live enable (21.11f)**, gates 1 and 2 are met, and the role-enable PR
      is merged and applied in `dev-standing`, and the owner has written a dated money OK
      in [adr-status.md](../adr-status.md). In December 2026, the money OK must name
      December. No Bedrock call from the investigator happens before it. The money OK is
      not needed for 21.11a to 21.11e, which use the `FakeAdapter` or a stubbed client
      only.

   This settles the difference in Context. ADR 0035's build table reads as if 19.2a may
   be built before the report; `Phases.md` and the checkpoint say it may not. The
   `Phases.md` reading holds (the owner's answer of 2026-12-13).
   This ADR, its acceptance and the demo note for `make mcp` are documents and are not
   gated.
9. **D9. Stages and timeboxes.** Phase 21 adds step 21.11. It replaces step 21.7 if this
   ADR is accepted. One PR each; a sub-step that passes 150 percent of its hours stops
   for an owner decision. The hours are estimates (U).

   | Step | Content | Hours |
   |---|---|---|
   | 20.2 | `cerberus_core` (prerequisite, Opus security pass) | 6 |
   | 21.11a | Server core, `FakeAdapter`, sessions, SSE, token, POST rules; tests for a missing token, a bad `Origin`, a form POST, rebinding and container mode (Opus security pass) | 10 |
   | 21.11b | Context manager and masking; compaction keeps evidence ids; a canary secret is masked; a test holds the input of each model call to 12,000 tokens | 4 |
   | 21.11c | CLI client (`make inv`); a scripted session end to end on the `FakeAdapter` | 5 |
   | 21.11d | Web panel with the model switch; Playwright, the CSP holds, text only | 9 |
   | 21.11e | Bedrock adapter, allowlist, ledger rows and cap trips, eval and injection harness, stubbed client (Opus security pass) | 7 |
   | 21.11f | Live enable (gate 3): the eval runs and the published rows | 4 |

   21.11a to 21.11f are 39 h. With 20.2 they are 45 h, and 41 h of it comes before the
   money OK: about 5 to 7 weeks at 6 to 8 hours a week. The role enable PR (Decision 5)
   has no estimate yet. The CLI at 21.11c is a usable stop point. The order in any week
   is the E1 owner steps first.
10. **D10. Exit and rollback.** Delete `console/cerberus_investigator`, the routes, the
    flag, the CLI, the panel, the Make targets and the tests, and remove
    `~/.cerberus/sessions/` and `console.token`. Ledger rows stay. `make app` keeps
    working. No AWS cleanup, except to set the model role back to disabled if it was
    enabled for this use only. Kill rule: if a web page or a request without the token
    can start a turn, stop and remove the POST routes.
11. **D11. Amends, by name.**
    - ADR 0024, on the local surface only: token-checked POST routes are added. Rules 1
      and 2 (the `argv` grammar) apply to paths, headers, field names, session ids and
      model ids; the one free-text field is the user message, which never enters a
      command, a path or SQL. Rule 8 bounds become one turn in flight for a session and
      the size limits. Rule 9 has no Cognito `sub`; the log line holds no text (ADR
      0035 D3). Rules 3 to 7 hold.
    - ADR 0025 D2: a second interactive use of the roles' tools. It is not a role, and
      the roles and their order do not change. D4, in part: the local server may reach
      the registry tools through the model's tool calls; no route runs a tool by name,
      and there is still no network MCP endpoint. D3 and D7 do not change.
    - ADR 0035 D2: on the local surface the transcript is a local file, not a DynamoDB
      item. D3: no amount changes; more than one model may spend the console line, and
      the console line has its own local ledger file. D4: the local surface uses
      `console/cerberus_investigator` in place of `console/cerberus_chat`; the D4 rules
      (own Converse client, hashed prompt, registry imports only, closure test with
      transitive imports) apply to it. D6 and the build table: for the local surface,
      S2 is split into an offline build after the E1 report (gate 1) and a live enable
      after the money OK (gate 3), with the exit run for each model; no offline chat
      code, 19.2a included, starts before the report.
    - ADR 0036 D4, in part: the `cerberus_core` ledger takes a file path; packs keep
      `ai-spend.jsonl`; the console line uses its own file.
    - ADR 0037 D1: the investigator routes have a token, and they write session and
      ledger files on the laptop. D5: the POST rules of Decision 3. D6: live data tools
      ask on each call. D7: SSE carries events, not tokens; there is a CLI client; the
      chat needs no money OK to be built, only to make a model call. D9: step 21.11
      replaces step 21.7. The out-of-scope list does not change: Electron and Tauri
      stay out. The 21.9 amendment does not change.
    - ADR 0038 D2: the investigator is off in container mode. `--investigator` with
      `--container` exits 2 with a fixed sentence, the image does not copy the package,
      and the container smoke test keeps passing.
    - `Phases.md`: step 21.11 is added and would replace 21.7; 20.2 is a prerequisite.
      The public edge chat (step 19.2) keeps its own plan and gate. Whether it later
      reuses this package is not decided.
    - Not changed: ADR 0022, 0027, 0031 and 0032. ADR 0036 D10 does not change either
      (the owner declined that amendment). Nothing is superseded.
12. **D12. ADR 0031 selection rule.** FDE-relevant: it is the delivery surface of an
    engagement. AI skill: an agent with multi-model eval, cost control and injection
    defence. Cloud skill: IAM short-lived credentials and Bedrock. Canada-relevant, with
    the ADR 0035 D9 limits: the E1 report it can replay has its data at rest in
    `ca-central-1`; the console runs on the owner's laptop and model inference is in US
    Regions, and this ADR does not claim otherwise. It replaces nothing on the ADR 0031
    roadmap.

**Owner answers (2026-12-13).**

1. Write and accept this ADR now; code starts after E1-Core (about 2026-12-20). The
   checkpoint decision stands: the chat and `cerberus_core` wait for the E1 live
   report. Only the live enable also needs the dated money OK. (Acceptance is its own
   PR, per [adr-status.md](../adr-status.md).)
2. The owner records the employment-agreement check before step 20.2. No amendment to
   ADR 0036 D10.
3. Claude Haiku 4.5 first; Ergo only after its evaluation row passes. GPT models on
   Bedrock would need a later amendment with their own eval row.
4. Step 0 is approved: write the steps to connect an existing agent client to
   `make mcp` as a demo note. It is not OpenCode by default, because its default tools
   include a shell (U). The note is not written yet.
5. After the Opus review: a narrow ADR 0036 D4 amendment is accepted, so the console
   has a separate spend ledger file (Decision 6).
6. After the Opus review: one model's 20-session eval may take up to two months, with
   no new budget (Decision 7).

## Consequences

**Good**

- A console with sessions, context management and a model switch, with limits that the
  server enforces.
- $0 idle and no new standing resource with a fee. A use costs at most $0.10 a session.
- Server, clients, context and harness are testable at $0 on the `FakeAdapter`.
- The E1 frozen files do not move.

**Given up**

- 45 hours with 20.2 (39 h for 21.11a-f), against 10 for step 21.7.
- Token streaming: a turn arrives whole and feels slower.
- Desktop, until a later ADR. Live data, until a reader is built.
- The "GET only, no authentication" simplicity of the local app when the flag is on.
- Code before the E1 report: there is none, so console work waits.

**Risks**

- Scope creep toward a coding agent. Mitigated by the tool list test (no shell or
  write tool).
- A loopback cross-site hole. Mitigated by the token, the JSON-only rule and the tests.
- Prompt injection through tool output or user text. Mitigated by read-only tools,
  delimiters, masking, the validator, text-only rendering and the caps.
- An unevaluated model in the switch. Mitigated by the allowlist check in CI.
- The context is too large for the $0.10 cap. At the assumed $1 per million input
  tokens and $5 per million output tokens, plus 10 percent, and 2.5 characters a token
  (all U), one full 16 KiB output is about 6,600 tokens, about $0.007 a call, and it is
  sent again on later turns. A worst-case call (12,000 input and 1024 output tokens) is
  about $0.019, so about 5 fit under $0.10. Mitigated by the input budget of Decision
  4; if sessions cannot finish, the caps do not move without an amendment.
- The owner's hours. Mitigated by the timeboxes and the stop point at 21.11c.

**Reversal triggers.** A request without the token, or from a foreign origin, starts a
turn. Any cap fails open. Console spend passes $1 in a month. A sub-step passes 150
percent of its hours. An injection finding. The E1 live result misses its bar and changes
priorities. **Exit:** Decision 10.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Can a web page or a local process drive the POST routes, and can tool text steer the model? | Token on every route, `Origin` when present, JSON only, `Host` allowlist, delimiters, masking, validator, read-only tools. A same-user process is not covered |
| Cost Optimization | Can a switch, a loop or an eval pass the caps? | Reserve and settle for each call, caps that a switch does not reset, eval before a model is offered, $0 before gate 3. The eval needs more than one month |
| Reliability | What happens when Bedrock fails in the middle of a turn? | Fail closed, keep the reserve, show a fixed failed turn; the session file holds the earlier turns |
| Operational Excellence | Can one person reproduce and test a session? | One command runs a scripted session on the `FakeAdapter`; one PR for each step; `make verify` |
| Performance Efficiency | Is a turn fast enough without streaming? | Whole turns feel slower, and tool events show progress. Accepted. Latency is (U) |
| Sustainability | Does anything run or grow while idle? | No. It follows Cost: a local process, bounded context |

The main tension is performance against security and cost. Whole turns need no new IAM
action and keep the cap accounting simple, so cost and security win for now.

## Alternatives considered

| Option | Idle and per use | Effort | Gives up |
|---|---|---|---|
| A. Run OpenCode itself against `make mcp` with a Bedrock provider | $0 / Bedrock cost with no Cerberus cap | About 2 h (U) | Server-side caps; its default shell and edit tools must be turned off by config (U); the interface is a third-party product |
| B. Extend the E1 triage agent | $0 / cents | Not estimated | Rejected: it uses frozen files and breaks the closure test |
| **C. Our own headless investigator server (chosen)** | $0 / at most $0.10 a session | 39 h plus 20.2 | Token streaming; desktop for now; owner hours |
| D. Build 21.7 as planned (one panel, Haiku only) | $0 / cents | 10 h | No CLI and no model switch: it does not meet the owner's direction |

## Open points to solve

The owner accepted this ADR with these two points noted (2026-12-13). No accepted number
changes. Each point must be solved in the step named.

1. **Step 21.11b: the current turn's outputs.** Two full 16 KiB tool results are about
   13,100 tokens (2.5 characters a token, U). That exceeds the 12,000-token input cap of
   Decision 4. Its compaction drops only older tool outputs, so 21.11b must also bound
   the outputs of the current turn.
2. **Step 21.11f: the session budget and the suite.** If sessions average near $0.10, 20
   sessions use the whole $2 of two months (Decision 7). Nothing is then left for the
   real-call part of the injection suite, which counts against the same $1 line. Before
   the first paid call, 21.11f must set the session budget or the number of real calls
   in the suite.

## Acceptance evidence

Status: Accepted (2026-12-13) as a design decision. The owner takes status only; the
agents ran the checks below on 2026-12-13 on branch `accept-0039` (merge commit 9ce9069,
which is 31ffd15 plus `origin/main`). Design acceptance only: nothing is built. Marks:
(U) unverified.

| Claim | Evidence | State on 2026-12-13 |
|---|---|---|
| Owner decision | "Accept, with both points noted", 2026-12-13 | done |
| Earlier owner answers | the six answers above (plan section 9 holds 1 to 4) | recorded |
| Opus plan | the plan file, 2026-12-13, with its five corrections in Context | done |
| Opus ADR review | 3 blocking and 5 minor findings, all applied in 31ffd15 | applied; review text not re-checked (U) |
| `live.py` imports the frozen `bedrock.py` | `agents/agent_eval/live.py` line 55 (`from .bedrock import ...`); `agents/triage/FROZEN.json` lists `agents/agent_eval/bedrock.py`; `month_total` at line 211, an exclusive `flock` at line 283 | tested: read |
| `Guard` passes a request with no `Origin` | `console/cerberus_app/server.py` lines 139 to 144: the `Origin` test applies only `elif origins and ...`. A probe of `Guard` around a stub app: no `Origin` 200, foreign `Origin` 403, wrong `Host` 400 | tested: read and run |
| No write route and no OpenAPI route | `server.py` line 237 (`openapi_url=None`) and the routes at lines 261 to 315, all `GET` and `HEAD` | tested: read |
| The registry has nine tools | `build_registry()` returns 9 tools (run of `agents/cerberus_agents/tools.py`) | tested: run |
| The model role grants only `InvokeModel` | `terraform/modules/ops_agent_role/main.tf` lines 71 to 72 and 80 to 81 (`bedrock:InvokeModel` on one profile and its models); no other action in the role policy | tested: read |
| The role is not enabled | `terraform/envs/dev-standing/main.tf` line 208 (`enabled = false`), line 213 (empty profile id) | tested: read; the state in AWS is (U) |
| E1 live report absent; employment check pending | `git ls-tree origin/main docs/engagements/e1-rtr/` shows no `eval-report.md`; `docs/lab/README.md` line 11 | tested |
| Amend notes present | one note, now "Accepted, 2026-12-13", in the Status of ADR 0024, 0025, 0035, 0036, 0037 and 0038 | done |
| `make verify` | run on the merge commit before the record edits: "verify: all checks passed", exit 0. CI on #325 runs the checks again after the record edits | tested |
| Traceability and links | `make traceability`, then `generate.py --check` (inside `make verify`); relative links of the edited files resolve | tested |
| CI on #325 before this record | `gh pr checks 325`: 15 of 15 pass on 31ffd15 | tested |
| `EventSource` cannot send a header | MDN, the `EventSource()` constructor page (Decision 3) | read from public docs before acceptance; not re-read |
| OpenCode architecture and default tools | public documentation; closes before the demo note of owner answer 4 | not tested (U) |
| Bedrock prices and characters for each token | the price page for the allowlist file (21.11e); returned usage (21.11f) | not tested (U) |
| Session cost and turn latency | the first live sessions (21.11f) | not tested (U) |
| OpenAI models on Bedrock and their Regions | only if a later amendment asks | not tested (U) |
| Role state in AWS | the plan and apply of the role-enable PR in `dev-standing` (before 21.11f) | not tested (U) |
| Hours | the sub-step records (20.2, 21.11a to 21.11f) | estimate (U) |
| `cerberus_core` ledger and kill switch | step 20.2 | not built |
| Token, POST rules, rebinding, container off | pytest (21.11a) | not built |
| Context cut, input budget (open point 1), compaction, masking | pytest (21.11b) | not built |
| CLI and web panel | 21.11c, 21.11d | not built |
| Allowlist check, ledger rows, cap trips, injection harness | 21.11e | not built |
| Session budget (open point 2), eval rows, 20 sessions per model, logs with no text | 21.11f | not built |

Plan: [docs/plans/2026-12-13-console-investigator.md](../plans/2026-12-13-console-investigator.md).
