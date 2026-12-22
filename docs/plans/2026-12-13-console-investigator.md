# Plan: Cerberus Console Investigator (local, Bedrock-backed)

_Opus plan of 2026-12-13 for ADR 0039. Marks: (V) verified on origin/main by the planner, (U) unverified._

## 1. Question

Should the local console grow into a multi-session incident investigator with its own server, clients, context management and a model switch? If so, what can be built before the E1 report? Needed now because the owner wants console work to continue, and step 21.7 (one SSE chat panel, Haiku only) is smaller than the owner's direction.

Owner's direction (2026-12-13): "keep it for localhost but built on aws ... follow OpenCode architecture and built an console with context management and model switch option etc. initially web app or CLI based console would be great to start and then we can move towards desktop application".

## 2. Facts

- ADR 0039 is free (V).
- Server routes are GET/HEAD only. `Guard` rejects a bad `Origin` but passes a request with no `Origin` (console/cerberus_app/server.py:103-141) (V).
- `agents/cerberus_agents` has a registry, tools and a stdio MCP server ("no network, no write, named-input tools") (V).
- The freeze list holds `agents/agent_eval/bedrock.py` and `agents/triage/*` (agents/triage/FROZEN.json); the closure test is console/tests/test_app_closure.py (V).
- `agents/agent_eval/live.py` does not import `bedrock.py`; its only project import is `cerberus_console`, so the cost ledger is not tied to the freeze (V).
- `ops_agent_role` grants only `bedrock:InvokeModel` on one `us.` profile, no streaming action; only cerberus-admin can assume it, 1 h at most (terraform/modules/ops_agent_role/main.tf) (V).
- ADR 0035 D3 caps: $0.10 a session, 12 turns, $0.30 a day, $1.00 a month, $0 until stage 2 is enabled. D6 S2: the gate (the E1 report on main plus a dated money OK) and the S2 exit (20 scripted sessions, the injection suite, every cap trips, no text in logs) (V).
- ADR 0035 D4: separate package with its own Converse client; registry imports allowed (V).
- ADR 0037 D7: local chat is SSE and needs `cerberus_core` (20.2); gated. Electron and Tauri are out of scope (V).
- ADR 0038 D2: container mode bans `--live`, `AWS_*` and boto3 (V).
- ADR 0036 D10: the employment check runs before step 20.1; 20.2 (`cerberus_core`) comes after (V). Whether it blocks 20.2 is (U).
- `docs/engagements/e1-rtr/eval-report.md` does not exist (U, from an inventory).
- How OpenCode works (headless server, OpenAPI, SSE, TUI and web clients, permissions, compaction) is (U): public docs, not checked in the plan.
- OpenAI models on Bedrock and their Regions are (U).

The gate text is ambiguous and the ADR must state it plainly: ADR 0035's build table has 19.2a (offline chat core against a fake client) and puts the gate flip at 19.2d after the report, while `Phases.md` gates the whole of 19.2 including 19.2a, and the 2026-12-09 checkpoint says not to start the chat or 20.2 before the E1 live report.

## 3. Constraints

$0 idle, no new standing resource. Spend: the $1 console line, $0 until the gate. No `dev-compute` or `dev-standing` change in this plan; any IAM change is a separate PR with an Opus pass. No frozen file is touched. No third-party UI copy (ADR 0035 D1). Read-only tools with evidence-or-silence (ADR 0025 D7).

## 4. Options

- A. Run OpenCode itself against `make mcp` with a Bedrock provider. About 2 h. Gives up: server-side caps, its default shell and edit tools must be turned off by config, and the UI is a third-party product.
- B. Extend the E1 triage agent. Rejected: frozen files, closure test.
- C. Our own headless investigator server (chosen): same pattern, our own code. New package `console/cerberus_investigator` with sessions, a context manager, a model adapter with an allowlist, an SSE event stream and a per-start token. Clients: CLI, then web panel (replaces 21.7), then desktop under a later ADR. About 41 h. $0 idle, cents per use inside $0.10 a session. Gives up token streaming (whole turns; SSE carries events only).
- D. Build 21.7 as planned (one panel, Haiku, no CLI, no switch). 10 h. Fails the owner's direction.

## 5. Recommendation

C. A `FakeAdapter` replays scripted model turns at $0, so the server, CLI, web panel, context management, switch UI and the whole eval and injection harness can be built and tested without spend. Only the enable step (a real Bedrock call) waits for the gate. Whole turns win over token streaming: no IAM change, simpler cap accounting (reserve then settle per call), same shape as the edge.

Architecture:
- Server inside `cerberus_app` on 127.0.0.1 with an OpenAPI schema: `POST /api/inv/sessions`, `POST /api/inv/sessions/{id}/turns`, `GET /api/inv/sessions/{id}/events` (SSE), `GET /api/inv/models`.
- Auth: a 256-bit token made at each start, written to a 0600 file `~/.cerberus/console.token` and printed once, required on every `/api/inv/*` route.
- POST rules: `Content-Type: application/json` only; a browser `Origin` must match the allowlist; a missing `Origin` passes only with the token (the CLI); the Host allowlist stays (DNS rebinding); investigator routes are off in `--container` mode.
- Sessions: server-side JSONL at `~/.cerberus/sessions/`, mode 0600, deleted after 24 h; the client sends only session id and text.
- Context: tool output cut to 64 KiB, masked, wrapped in delimiters. Compaction is deterministic (older tool outputs dropped, evidence ids kept); no summary model call.
- Models: an allowlist file with profile id, prices and eval status; only models with a passing eval row appear in the switch. Calls use `cerberus-ops-agent` credentials (1 h).
- Permissions: all tools read-only; recorded data always allowed; live-data tools (Athena cents) ask on each call; no write path.

## 6. ADR outline

Title: "ADR 0039: Cerberus Console Investigator, a local headless server with CLI and web clients". Status Proposed.
Decisions: D1 product and name; D2 server and API; D3 token, CSRF and rebinding; D4 sessions and context; D5 model adapter, allowlist and the eval rule per model; D6 money (ADR 0035 D3 unchanged; per-call reserve and settle through the `cerberus_core` ledger); D7 eval and injection bar (the S2 exit per model, a planted-instruction suite and a cap-trip test per model); D8 gate and start date; D9 stages; D10 exit; D11 amends by name; D12 ADR 0031 selection rule (FDE-relevant: the delivery surface of an engagement; AI skill (multi-model eval, cost control, injection defence) and cloud skill (IAM short-lived credentials, Bedrock); same Canada wording as ADR 0035 D9; replaces nothing).
Amends: ADR 0024 (new local POST routes with token auth); ADR 0025 D2 (role 6 gains an interactive client; D3 and D7 unchanged); ADR 0035 D4 (new package name, in the closure test) and D6 (S2 split into an offline build and a gated enable); ADR 0037 D7 (SSE carries events, not tokens; a CLI client) and D9; ADR 0038 D2 (investigator off in the container); Phases 19.2a (scope widened), 21.7 replaced by 21.11a-f, 20.2 a prerequisite. The plan also offered an ADR 0036 D10 amendment; the owner declined it (see section 9).
Consequences: about 41 h, $0 idle, no token streaming, desktop deferred to its own ADR.

Pillar table: Security (can a page or a localhost process drive POST: token, Origin when present, JSON only; injection: delimiters plus validator); Cost (can a switch or loop pass the caps: reserve and settle before each call, eval before offered); Reliability (Bedrock fails mid-turn: fail closed, keep the reserve, fixed failed turn); Operational Excellence (one CLI command reproduces a session; FakeAdapter is the fixture); Performance (whole turns feel slower; accepted); Sustainability (falls out of Cost). Main tension: Performance against Security and Cost; Cost and Security win for now.

## 7. Build steps (new Phases.md step 21.11; one PR each; 50% overrun stop)

- 21.11.0 this ADR, 3 h.
- 20.2 `cerberus_core`, 6 h, Opus pass (prerequisite).
- 21.11a server core, FakeAdapter, sessions, SSE, token, Guard POST rules, 10 h, Opus pass. Tests: missing token, bad Origin, form POST, rebinding, container off.
- 21.11b context manager and masking, 4 h. Compaction keeps evidence ids; a canary secret is masked.
- 21.11c CLI client (`make inv`), 5 h. Scripted session end to end against FakeAdapter.
- 21.11d web panel with model switch, 9 h. Playwright, CSP holds, text only.
- 21.11e Bedrock adapter, allowlist, cap trips, injection and eval harness, stubbed client, 7 h, Opus pass.
- 21.11f (gated) live enable: 20 sessions per model, publish eval rows, 4 h.
- Desktop: a later ADR (amends ADR 0035 S4 and the ADR 0037 out-of-scope list).
Order: after E1-Core (about 2026-12-20); E1 owner steps first. Pre-gate work about 37 h, 5 to 6 weeks at 6 to 8 h a week.
Risks: scope creep toward a coding agent (no shell or write tools, by test); a loopback CSRF hole (token plus tests); an unevaluated model reaching the switch (allowlist check in CI); owner hours (21.11c is a usable stop point).
Exit: delete `console/cerberus_investigator`, the routes and the CLI; no AWS cleanup.

## 8. Step 0 (optional, approved)

Connect an existing agent client to `make mcp` (read-only, no Bedrock spend from Cerberus). Not OpenCode by default, because its default tools include a shell.

## 9. Owner answers (2026-12-13)

1. Start: write and accept ADR 0039 now; code starts after E1-Core (about 2026-12-20). This keeps the checkpoint decision that the chat and `cerberus_core` wait; D8 must say that no investigator code, offline or not, starts before the E1 live report is merged, and that only the live enable also needs the dated money OK.
2. Employment check: the owner records it first ("done <date>" in docs/lab/README.md) before 20.2. No amendment to ADR 0036.
3. Models: Claude Haiku 4.5 first; Ergo only after its evaluation row passes. GPT models on Bedrock would need a later amendment with their own eval row.
4. Step 0: yes, write the steps as a demo note.
