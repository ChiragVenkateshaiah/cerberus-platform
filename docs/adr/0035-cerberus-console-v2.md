# 35. Cerberus Console v2: an invite-only agent chat panel on the serverless console, installable as a PWA

Date: 2026-12-08

## Status

Accepted (2026-12-08) as a design decision. Code starts with stage 1; stage 2
stays gated on a merged E1 live report. This ADR amends
[ADR 0024](0024-demo-console.md), [ADR 0025](0025-ai-operations-agents.md) and
[ADR 0027](0027-public-showcase.md) by name, and the
[ADR 0031](0031-fde-engagement-program.md) disposition of parked item 15.3. Those
amendments apply from the acceptance on 2026-12-08. One "Amended by" line is already
in the Status of each of ADR 0024, 0025 and 0027, and no Decision text is
rewritten. [ADR 0032](0032-e1-rtr-participant-readiness.md) does not change (see
Decision 1). The facts, the options and the build steps are in
[the plan](../plans/2026-12-08-console-v2.md).

Amended by [ADR 0036](0036-cerberus-product-ops-packs-incident-lab.md) (Accepted 2026-12-08): decision 6. It adds stage L1 (hero, library and one-mode player, 12 h) and stage L2 (side by side, 8 h, after the L1 exit). The 50 percent stop applies to both. The S1 and S2 gates and the money rule do not change.

Amended by [ADR 0037](0037-console-local-product-app.md) (Accepted 2026-12-10): decisions 1, 2, 4, 5 and 6. SSE on a local surface, a local chat ledger under the $1 line, the closure test for `console/cerberus_app`, owner-only loopback use, and the Phase 21 stages.

Amended by [ADR 0039](0039-console-investigator.md) (Accepted, 2026-12-13): decisions 2, 3, 4 and 6 and the build table, for the local surface. A local transcript file, more than one model on the console line, the package `console/cerberus_investigator`, and no offline chat code (19.2a included) before the E1 live report. The Decision text is unchanged.

Amended by [ADR 0040](0040-console-frontend-stack.md) (Accepted, 2026-12-13): decision 1. Layout inspiration from OpenCode is allowed; nothing is copied. The Decision text is unchanged.

Amended by [ADR 0041](0041-console-terminal-client.md) (Accepted, 2026-12-13): decision 3, the money rule. A capped developer mode may spend the console line before stage 2. The Decision text is unchanged.

## Context

On 2026-12-08 the owner asked for a chat panel on the serverless console, with
agent tool calls shown inline, installable as a PWA on the desktop. The owner
answered: the scope is the agent chat panel; the desktop is PWA first and native
only later; the time is 6 to 8 hours a week; the ADR starts now and code starts
only after it is Accepted; E1 live results come first for any claim.

Facts this ADR relies on. (V) is verified, (U) is unverified.

- (V) The standing edge is CloudFront, S3, Cognito (invite-only, classic hosted UI),
  an HTTP API with a JWT authorizer and one Python 3.12 command Lambda in
  us-east-1 (`terraform/modules/console_edge/main.tf`, ADR 0024).
- (V) The stage throttle is 1 rps, burst 3. The Lambda timeout is 25 s and the HTTP
  API maximum is 30 s. There is no reserved concurrency (account limit 10).
- (V) The CSP is `default-src 'self'; script-src 'self'; style-src 'self'; img-src
  'self' data:; connect-src 'self' <cognito>; frame-ancestors 'none'; base-uri
  'none'; object-src 'none'`.
- (V) The token lives in memory only, with no refresh token, a 60-minute hard limit
  and a 15-minute idle drop (ADR 0024 amendment of 2026-11-12).
- (V) `agents/cerberus_agents` has 9 read-only tools. `query` takes a name only.
  CALL_BUDGET is 100.
- (V) Files frozen for E1: `agents/agent_eval/bedrock.py`,
  `agents/triage/{rtr_tools,tool_sql,triage_answer,triage_loop,triage_score}.py`
  and two transform/rtr files (`agents/triage/FROZEN.json`).
- (V) The eval ledger and kill file are local files in `~/.cerberus`
  (`agents/agent_eval/live.py`). A Lambda cannot read them. `ceiling_for` ($3 for
  2026-12 only, $2 otherwise) is on main since #277.
- (V) ADR 0025 Decisions 3 and 7: Converse with tool use; no Bedrock Agents,
  AgentCore or Guardrails; logs wrapped as data; account ids and ARNs masked.
- (V) ADR 0032 Decision 12 excludes a UI, streaming and a public endpoint for E1 only.
- (V) ADR 0031 holds the selection and honesty rules. Phase 15, including 15.3 (the
  run explorer), is parked.
- (V) The standing forecast is about $17.2 a month against $20, and it does not
  include any AI line. ADR 0025 Context adds the $2 AI ceiling on top
  ($17.2 + $2 = $19.2). The eval line is $2 in a normal month and $3 in
  December 2026 (`ceiling_for`). The December exception (adr-status.md) sets a
  $40 Budgets alert from 2026-12-07 and an E1-Core attributable stop of $20, with
  the $3 AI inside it. dev-standing is CI-applied.
- Sum, normal month (U on actual use; the caps are maxima): $17.2 + $2 eval + $1
  console = $20.2. At full caps this is $0.20 over the $20 guardrail. Typical use is
  below the caps (about $0.07 a session, U), but the cap sum is the number this ADR
  plans against.
- Sum, December 2026: $17.2 standing + up to $20 E1-Core attributable (with the $3
  eval inside it) = up to $37.2, inside the $40 alert. It is not inside a $20 month.
  Whether the E1-Core stop counts the standing $17.2 is (U): the sources do not say.
  This ADR therefore adds no console AI spend in December.
- (U) The HTTP API cannot stream responses. Lambda response streaming works through
  a Function URL, not through the existing JWT authorizer.
- (U) Haiku 4.5 costs about $1 in and $5 out per million tokens. A session of about
  8 turns at 6k in and 500 out costs about $0.07.
- (U) PWA install behaviour on the owner's desktop browser. Also whether
  `manifest-src` and `worker-src` fall back to `'self'` under the CSP.
- (U) The latency of one Converse turn with tools from us-east-1 through the `us.`
  profile, against the 25 s timeout.

Constraints: $0 idle. No always-on server. No WAF web ACL (a fixed monthly fee, U).
Inside $20 a month. The dev-standing destroy contract is unchanged, and nothing joins
dev-compute. Invite-only, no anonymous model call, read-only tools, no shell, no
write. The E1 prompt and the frozen files never change.

Tensions:

- Showcase value against $0 idle.
- A model behind a URL against "no public model endpoint".
- A new console against the E1 freeze.
- The owner's 6 to 8 hours a week against the size of the build.

## Decision

1. **Product and limits.** "Cerberus Console" is the owner's own product: sessions,
   inline tool calls and live turn updates. It is not a copy of another product's
   interface, name, logo or wording. It is not a shell or a write path. It is not a
   public or anonymous model endpoint. It is not part of E1, and it makes no claim
   about E1 beyond the published report. It is not a production product. Naming rule:
   "Cerberus Console" plus the stage name. No other name is used for it. The UI shows
   no third-party product name or logo. **ADR 0032 Decision 12** ("a UI", streaming,
   a public endpoint) covers E1 only. This ADR does not change it.
2. **Architecture.**
   - *D1, transport.* One `POST /api/chat` per model turn on the existing HTTP API and
     the same authorizer. The route has its own throttle (0.2 rps, burst 2). The
     function `cerberus-console-chat` has a 25 s timeout and 512 MB. It runs one
     Converse call plus that turn's tool calls and returns text, the tool trace and
     the session spend. The page loops per turn and shows each tool call inline as it
     lands. Each tool call has a 6 s timeout and the turn has a deadline below the
     25 s function timeout. Up to 3 sequential Athena `query` calls plus one
     Converse call can pass 25 s, so on a timeout the reserve stays held (fail
     closed) and the page shows a fixed "timed out" turn. The page backs off on
     HTTP 429 (route throttle 0.2 rps, burst 2). Token streaming is given up. A streaming Function URL behind CloudFront
     OAC is a stage 3 spike only, and only if this feels slow. WebSocket is rejected.
     Bedrock Agents and AgentCore stay excluded (ADR 0025 Decision 3).
   - *D2, state and ledger.* One on-demand DynamoDB table holds per-session, per-day
     and per-month spend with conditional reserve-then-settle writes, a `kill` item,
     and the session transcript with a 24 h TTL, stored as one item per turn (a
     single item would pass the 400 KB DynamoDB item limit with 12 turns of tool
     output, U). The client sends only `session_id`
     and the new user text, so it cannot forge tool results. A client-held transcript
     signed with an HMAC key is rejected (about $1 a month, U).
   - *D3, caps (prices U).* Per session $0.10, at most 12 model turns, 1024 output
     tokens a turn, a 4 KB user message and 3 tool calls a turn. Per day $0.30
     globally, and $0.20 a day per `sub`, so one invitee cannot use the whole day.
     Per month $1.00 for the console, as a **separate console line**. The eval ledger
     and E1 are untouched. At the $0.10 session cap the month holds 10 sessions; at
     the typical $0.07 (U) it holds about 14. The AI total is $3 a month in a normal
     month ($2 eval, $1 console) and $4 in December 2026 on paper. **Money rule:** the
     console line is $0 until stage 2 is enabled, and stage 2 is enabled only after
     the E1 live report is published (owner answer 2026-12-08: a dated owner OK). Stage 1 has no model cost. So no console AI
     spend happens in December unless the owner gives a dated OK like the December
     exception. In any month where the cap sum would pass the $20 guardrail (the
     normal-month sum is $20.2, see Context), enabling stage 2 needs the same dated
     owner OK. Kill switches: `chat_enabled = false` is the Terraform
     default and the route returns a fixed refusal; a DynamoDB `kill` item is checked
     before every call; a Budgets alert backs both up.
   - *D4, agent code.* A new package `console/cerberus_chat` (`console/cerberus_console`
     already exists; the new package is separate from it) with its own small
     Converse client and loop (about 150 lines), its own `prompt_v1.md` with a
     recorded hash, and a fixed tool list from the registry. It imports nothing from
     the frozen files. A CI test fails if a console PR touches any frozen file or
     imports from it. The test also covers transitive imports: the chat may import the
     registry's read-only tools in `agents/cerberus_agents`, but the test fails if the
     transitive import closure contains any frozen E1 file. Reuse of `triage_loop` and `bedrock.py` is rejected, because it
     couples the console to the freeze.
   - *D5, access.* Members of the Cognito group `console-chat` (the owner plus up to 5
     named invitees), checked from `cognito:groups` in the Lambda. The authorizer takes the
     access token (`console_edge/main.tf`, about lines 355 to 358, scope `openid` about
     line 391). That Cognito access tokens carry `cognito:groups` is (U), and so is
     that the HTTP API JWT authorizer passes an array claim to the Lambda as a string
     such as `[console-chat]`. Step 19.2a needs an exact-member parse test: `console-chat`
     must match as a whole member, never as a substring. A group change takes effect
     only at the next sign-in. Other invitees keep the terminal only. The public snapshot (ADR 0027) never gets chat.
   - *Role and tools.* The role `cerberus-console-chat` has `bedrock:InvokeModel` on
     the one `us.` Haiku 4.5 profile and its routed model ARNs only, plus read on the
     console data sources and the DynamoDB table. Masking (ADR 0025 Decision 7) is
     applied to tool output before the prompt. The tools are the 9 registry tools,
     with the `query` reader on the `cerberus_platform_console` workgroup. Stage 2 has
     no E1 rtr tools. E1 appears only as its published, masked report.
3. **Logs.** One JSON line per turn: sha256 of `sub`, session id, turn number, tool
   names, tokens in and out, cost and outcome. Never prompt text, tool output or model
   text. Retention is 14 days. No transcript enters the repo. The DynamoDB transcript
   TTL is 24 h (TTL deletion is lazy, U), kept as one item per turn. Invitees are told
   not to type personal data. "No PII" therefore depends on the user text, not only on
   the synthetic data.
4. **PWA.** A `manifest.webmanifest` with the owner's own icons. A service worker that
   caches only the hashed static shell. It never caches or intercepts `/api/*` or
   Cognito traffic and never sees a token. Offline shows the shell and an "offline"
   notice only. No secrets in the client: `config.json` keeps the client id and the
   domain only. The token rules of ADR 0024 do not change, and a reopened app asks for
   sign-in again. CSP: no change planned. `manifest-src` falls back to `default-src
   'self'`. `worker-src` falls back to `child-src`, then `script-src 'self'` (CSP Level 3)
   (V, see Sources). The curl check at 19.3 stays. If the install test still shows a
   need, add only `manifest-src 'self'; worker-src 'self'`.
5. **Security controls.**
   - Evidence or silence (ADR 0025 Decision 7) stays enforced by code. Chat answers
     cite tool evidence ids, and an uncited claim is shown as "unsupported". The check
     is the validator in the console chat package, with a test at 19.2a.
   - Tool output goes to the model as data inside fixed delimiters, and the prompt
     says to ignore instructions found in it.
   - No tool fetches a URL, writes, or runs free-text SQL. Injection can at worst
     mislead an answer or spend the session cap.
   - Output is written to the page as text only (`textContent`): no HTML, no markdown
     links, no images. CSP `img-src 'self'` also blocks markdown-image exfiltration.
   - Input refusals are fixed and never echo the input (ADR 0024 rules 1 to 3).
   - Per `sub`: one session at a time and 3 sessions a day.
   - A WAF is rejected because of its fixed fee. Revisit it with the 15.4 flat-rate
     spike.
   - An Opus security pass covers the chat IAM policy, the ledger conditional writes
     and the kill path, the prompt and the delimiters, the group check and the
     injection test suite.
6. **Stages and timeboxes.** A stage that runs 50% over its timebox stops for an owner
   review.
   - S0, the ADR, 3 h. Exit: Accepted.
   - S1, run explorer and E1 replay, 16 h. Static JSON, no model, no new AWS resource.
     Exit: from a clean browser the explorer lists the run records and replays the
     published E1 trace with the "(fictional)" and "synthetic" labels shown.
   - S2, chat, 24 h. Gate: the E1 live report is published, which means the file
     `docs/engagements/e1-rtr/eval-report.md` exists on main through a merged PR. The
     file name is (U): the E1 plan lists an "Eval report" at 18.10 and no path, so this
     path is to be created and the gate follows whatever name 18.10 uses. The gate
     also needs the dated money OK above. Exit: 20 scripted sessions
     pass, the injection suite passes, every cap trips in a test, and the logs contain
     no text.
   - S3, PWA polish, 8 h. Exit: installs on the owner's desktop browser (U) and a
     phone, offline shows the notice, and the CSP check passes.
   - S4, a native wrapper, is optional and not planned. It needs its own amendment.
7. **Career and FDE value, with limits.** It shows an agent product, model cost control
   and a security review. Limits: synthetic data, one author, nothing claimed past
   what is built, and a sources table.
8. **IAM and Terraform changes are stated only.** This ADR changes none. Each change
   is a separate PR with an Opus security pass.
9. **Amends, by number.**
   - ADR 0024: adds a chat route, a role, a table and a group, and the PWA files.
   - ADR 0025: adds a second, server-side ledger with a separate $1 a month console
     line. Chat answers are not "actions" under Decision 7, and Decision 7's
     evidence-or-silence rule still applies (Decision 5). Decision 2 (five agent roles):
     the chat is a sixth use, an interactive one. It does not change the agents' roles
     or their order. Bedrock Agents, AgentCore and Guardrails stay excluded.
   - ADR 0027: chat is never anonymous. The public snapshot does not change.
   - ADR 0031: stage 1 (run explorer and E1 replay) **replaces parked item 15.3**.
     The ADR 0031 disposition of 15.3 (parked with Phase 15) changes by name. The rest
     of Phase 15 stays parked. ADR 0031 itself is not edited. Selection rule (ADR 0031
     Decision 2): FDE-relevant, because the console is the delivery surface of an
     engagement. Canada-relevant, because the E1 report it replays has its data at rest
     in `ca-central-1`; the console itself runs in us-east-1, and this ADR does not
     claim otherwise. It shows AI skill (an agent with cost control and injection
     defence) and cloud skill (a serverless edge).

**Options considered.** The full list is in the plan, section 5.

- **A. D1-A, D2-A, D3, D4-A, D5 (chosen).** $0 idle, one new standing table (cents),
  four caps and two kill switches. Gives up token streaming.
- **B. Streaming Function URL.** Held for a stage 3 spike. A second origin, CSP and
  OAC work, and the streaming claim is (U).
- **C. WebSocket API.** Rejected. A new auth path and high effort.
- **D. Bedrock Agents or AgentCore.** Excluded by ADR 0025 Decision 3.
- **E. Signed client-held transcript.** Rejected. A key to look after, and the client
  holds more.
- **F. Reuse the E1 triage loop.** Rejected. It couples the console to the freeze.

## Consequences

**Good**

- $0 idle. The only new standing resource is one on-demand table.
- An agent showcase on the existing invite-only edge.
- The nine registry tools are reused, and the frozen E1 files stay untouched.

**Given up**

- Token streaming.
- A second ledger to keep in line with the first.
- One more standing table and role.
- Owner hours taken from coding practice.

**Risks**

- Prompt injection through tool output. Mitigated by Decision 5: fixed read-only
  tools, text-only output, the session cap and the injection suite.
- A cap that fails open. Mitigated by conditional writes, two kill switches and a
  Budgets alert.
- The owner's hours. Mitigated by the timeboxes and the 50% stop.

**Reversal triggers.** Console spend above $1 in a month, or any cap failing open.
Abuse or an injection finding. A stage 50% over its timebox. An E1 live miss that
changes priorities. A Haiku pricing or profile change. More than 5 chat invitees.

**Build steps after acceptance** ("Phase 19" is a plan name only; `Phases.md` is
edited by `/end-day`).

| Step | Work |
|---|---|
| 19.0 | This ADR |
| 19.1a | Run-explorer data builder, offline, from `observability/scale/runs/*.json` and the published E1 report. No account id or ARN in the output |
| 19.1b | Explorer and replay page. Same-origin JS, CSP unchanged |
| 19.2a | Chat core, offline, against a fake client and an in-memory table, plus the freeze-isolation test. Opus security pass |
| 19.2b | IAM: the chat role policy and `cerberus-ci-apply` statements. Opus pass. A root paste only if `cerberus-admin` lacks DynamoDB |
| 19.2c | Terraform in `console_edge`. `chat_enabled = false`. The plan shows only additions. Local standing-apply, then CI |
| 19.2d | Chat panel UI and the gate flip after the E1 live report. 20 scripted sessions, caps tripped, logs read, Cost Explorer after 7 days |
| 19.3 | Manifest, service worker, icons. Install test, offline test, headers by curl |
| 19.4 | Optional native wrapper, behind a new amendment |

The executor writes all files. Sonnet reviews code steps. Opus reviews 19.2a, 19.2b
and this ADR.

## Well-Architected

- Cost Optimization (the driving pillar): $0 idle, a separate $1 console line, four
  caps and two kill switches. Streaming is given up to stay on the standing edge.
- Security: invite plus group, read-only fixed tools, masked output, text-only
  rendering, no WAF (fixed fee), and an Opus pass on the IAM, ledger and prompt.
- Operational Excellence: hard timeboxes, one small PR per step, logs with no text,
  and a freeze-isolation test in CI.
- Reliability: the kill switches fail closed. Per-tool timeouts and a turn deadline
  keep a slow turn inside 25 s, and a timeout holds the reserve. Turn latency is (U).
- Performance Efficiency: one turn per request. Latency is (U) until measured.
- Sustainability: nothing runs idle. One on-demand table with a 24 h TTL.

## Acceptance evidence

For [adr-status.md](../adr-status.md). The owner takes status only. Stage 0 is
design acceptance. Stage 1 and later evidence closes at each exit in Decision 6.

| Claim | Evidence | State on 2026-12-08 |
|---|---|---|
| Design reviewed | An Opus review of this ADR; a Sonnet review APPROVE; `make verify` green | not tested |
| ADR 0032 unchanged | `git diff` shows no edit to ADR 0032 or ADR 0031 | not tested |
| Amend lines present | One line each in the Status of ADR 0024, 0025 and 0027 | done in this PR |
| Haiku price and session cost | Price page read at 19.2a | not tested |
| Install on the desktop browser | S3 install test | not tested |
| `manifest-src` and `worker-src` fall back to `'self'` | CSP Level 3 read (V); S3 install test and headers by curl | spec read; curl not tested |
| Turn latency under 25 s | 19.2d scripted sessions | not tested |
| Uncited claims shown as "unsupported"; exact-member group parse | 19.2a tests | not tested |
| Streaming is not possible on the HTTP API | Read of the API Gateway docs | not tested |
| Caps trip and the logs contain no text | 19.2d, 20 scripted sessions and a log read | not tested |
| Spend under $1 a month | Cost Explorer after 7 days | not tested |

## Sources

| Claim | Status | Source |
|---|---|---|
| Edge shape, CSP, throttle, timeout | V | `terraform/modules/console_edge/main.tf`; [ADR 0024](0024-demo-console.md) |
| Token rules | V | ADR 0024 amendment of 2026-11-12 |
| 9 read-only tools, CALL_BUDGET 100 | V | `agents/cerberus_agents` |
| Frozen E1 files | V | `agents/triage/FROZEN.json` |
| Eval ledger and kill file are local; `ceiling_for` on main | V | `agents/agent_eval/live.py`; PR #277 |
| Converse with tool use; no Agents, AgentCore or Guardrails | V | [ADR 0025](0025-ai-operations-agents.md) Decisions 3 and 7 |
| UI, streaming and public endpoint excluded for E1 only | V | [ADR 0032](0032-e1-rtr-participant-readiness.md) Decision 12 |
| Phase 15 and 15.3 parked | V | [ADR 0031](0031-fde-engagement-program.md) |
| Standing forecast about $17 a month | V (stated forecast, ADR 0031) | ADR 0031 |
| HTTP API cannot stream responses | U (from memory) | none |
| Haiku 4.5 about $1 in and $5 out per million tokens | U (from memory) | none |
| Session cost about $0.07 | U (computed from the price above) | none |
| `manifest-src` falls back to `default-src`; `worker-src` falls back to `child-src`, then `script-src` | V | [CSP Level 3](https://www.w3.org/TR/CSP3/) |
| PWA install on the owner's desktop browser | U | none |
| Access tokens carry `cognito:groups`; the JWT authorizer passes an array claim as a string | U | none |
| DynamoDB item limit 400 KB | U (from memory) | none |
| E1 report path `docs/engagements/e1-rtr/eval-report.md` | U (to be created at 18.10) | none |
| Standing forecast of $17.2 excludes AI; $17.2 + $2 = $19.2 | V | [ADR 0025](0025-ai-operations-agents.md) Context |
| December exception: $40 alert, $20 E1-Core stop, $3 AI inside | V | [adr-status.md](../adr-status.md) |
| Whether the E1-Core $20 stop counts the standing $17.2 | U | none |
| Turn latency through the `us.` profile | U | none |
| WAF web ACL has a fixed monthly fee | U (from memory) | none |
| DynamoDB TTL deletion is lazy | U (from memory) | none |
