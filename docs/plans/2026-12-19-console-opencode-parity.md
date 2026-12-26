# Console and OpenCode parity: gap analysis and steps (21.20)

Date: 2026-12-19. Status: plan, for owner decision. No code in this PR.
2026-12-23: ADR 0043 was accepted on 2026-12-23 (owner: "Accept ADR 0043 and build 21.20g first"). 21.20g is next.

## 1. Question and short answer

Owner, 2026-12-15: "exactly the same functionalities as OpenCode. When do we plan fine tuning?"

Short answer:

- "Exactly the same" is not possible and not wanted. OpenCode is a coding agent: it writes files, runs
  shell commands and calls any model. Cerberus is an incident investigator: read-only, aggregates only,
  one allowlisted model (ADR 0039 D1, D4). Section 5 lists what needs a decision record first.
- About 60 percent of the user-visible functions fit. Most of the useful ones are small and need only
  the fake model, so ADR 0039 D8 and ADR 0041 D6 do not block them.
- "Fine tuning" here means "tune the console towards OpenCode's functions" (Phases.md, line 801: "wants
  fine-tuning towards OpenCode's functionality; no step is planned for it yet"). It does not mean
  training a model. Model fine-tuning is out of scope (docs/plans/2026-11-08-ai-operations-agents.md,
  line 262). If the owner meant model training, that is a different question (Q1 below).
- Plan: start 21.20a to 21.20e (about 26 h, fake model only) now (owner, 2026-12-19). The rest waits
  for gates or for a decision record.

## 2. Sources and what is verified

- OpenCode public docs (opencode.ai/docs: tui, server, permissions, agents, lsp, config). Read 2026-12-19.
  Only page text was read. Nothing about this project was sent.
- OpenCode installed in /opt/OpenCode: file names only (an Electron desktop app, a bundled
  `opencode-cli`, version 2.5.1 in `opencode-cli.version`). I did not run it. Local help text
  is unverified, because I did not run the binary.
- Not verified: the OpenCode share page (404), themes and keybinds (config page does not cover them),
  MCP page, the last 275,000 characters of the server page. Rows marked (unverified) rest on the
  docs index or my memory only.
- Our side: ADR 0039, 0040, 0041, 0042; `console/tui`, `console/web`, `console/client-core`,
  `console/cerberus_investigator`.

## 3. What we have today

| Part | Fact | File |
|---|---|---|
| Server | 8 routes: models, sessions (list, create), turns, events (SSE), history, cancel, delete, aws/{status,runs,cost} | `console/cerberus_investigator/openapi.json` |
| Server | Read-only tools only, 3 tool calls a turn, 16 KiB per tool result, 12 model calls a session | `console/cerberus_investigator/loop.py` |
| Server | Masking and 12,000-token input cap | `console/cerberus_investigator/context.py` |
| client-core | Typed API, SSE, reducer, sanitize, validation, `MAX_MESSAGE_BYTES = 4096`, `MAX_PAGE = 50` | `console/client-core/src/api.ts` |
| TUI | 10 slash commands: model, sessions, new, delete, cancel, help, quit, status, runs, cost | `console/tui/src/commands.ts` |
| TUI | Timeline with tool blocks, own dialogs, lists, focus trap, status line | `console/tui/src/timeline.tsx`, `ui/` |
| Web | Same commands, session list, replay player, runs screen, security screen, light and dark by CSS | `console/web/src/commands.ts`, `sessions.tsx`, `styles.css` |
| Gate | Fake model only. Real model needs developer mode (21.16) and the ADR 0041 D4 rules | ADR 0041 D4, D6 |

## 4. Gap table

Size is in hours (estimate, U). "Needs": S server, C client-core, T tui, W web.
Gate codes: G = model gate (ADR 0039 D8 / ADR 0041 D6; fake model is allowed), X = security rule.
Recommendation: build, defer, skip. Rank 1 is the best value for the effort.

| # | OpenCode function | Ours today | Gap | Rec | Size | Needs | Blocked by |
|---|---|---|---|---|---|---|---|
| 1 | Session list and resume (`/sessions`, recent sessions) | `/sessions` opens a stored session; paged history (`commands.ts`, `sessions.tsx`) | No filter, no search, no title, no "last session" start flag | build (small) | 3 | C T W | none |
| 2 | Slash commands and command palette | 10 commands, menu on `/` (`commands.ts`) | Web has no Ctrl+K palette. No argument hints. No `/export`, `/theme`, `/undo` | build | 4 | T W | none |
| 3 | `@` file and context references | None. Message is plain text, 4096 bytes | We have no files. The useful form is `@run:<id>` or `@finding:<id>` that attaches one recorded evidence row | build as evidence refs, not files | 6 | S C T W | X: aggregates only, hostile text |
| 4 | Model switch (`/models`) | `/model` lists models with `eval_status` (`commands.ts`) | Works. Missing: remember the choice per session, show model in the status line | build (tiny) | 2 | C T W | G for real models |
| 5 | Agent switch (build/plan, `/agents`) | One investigator prompt (`prompt.py`) | Could offer "triage" and "explain" modes as fixed prompts. No user-defined agents (row 15) | defer | 5 | S C T W | G (needs eval per mode) |
| 6 | Tool-call display | Tool blocks in the timeline, cut at 16 KiB (`timeline.tsx`) | Collapse and expand, show arguments and run time | build | 3 | T W | X: render as text only |
| 7 | Permission prompts (allow once, always, reject) | None needed: tools are read-only. Live AWS read asks first (`CONFIRM_TEXT`) | A generic ask-first for any live read, as one rule | build (extend the existing confirm) | 3 | S C T W | X: default No, cost shown |
| 8 | Diff view | None. We write nothing | Nothing to diff. A "compare two runs" view fits the idea | defer | 8 | S C W | none (recorded data) |
| 9 | Undo and redo (`/undo`, `/redo`) | None. History is append-only | Our session is evidence. Hiding a turn from the model context is possible, but history must stay | defer, then build "retry last turn" only | 4 | S C T | none |
| 10 | Share and export | None. Session file on disk under `~/.cerberus/sessions/` | OpenCode share page not verified. A hosted share link sends data out. A local `/export` (markdown, text only) is safe | build export; skip hosted share | 4 | S C T W | X: masked text, no raw HTML, no network |
| 11 | Themes and keybindings | Web: light and dark by CSS. TUI: fixed colors (`colors.ts`). Keys fixed | A theme list and a keymap file. OpenCode theme docs not verified | build theme (small); the keymap file is 21.20i (row 147) | 3 + 4 | T W | X: Trusted Types; theme is data, never CSS from a file |
| 12 | Config file (`opencode.json`, global and project) | Env vars and one `config.ts` (`console/tui/src/config.ts`) | A small `~/.cerberus/console.json` (theme, default model, start page). No remote or managed config | build (small) | 4 | T W | X: tokens never in the file |
| 13 | Headless server API and SDK | Same server is the API. Typed client in `client-core`. OpenAPI file exists | Publish the spec as a doc with an example. OpenCode has about 30 endpoint groups; we need none of most | build docs only | 2 | S C | X: loopback, token, no CORS |
| 14 | Multi-session (tabs, parallel sessions) | One open session in each client; server holds many (`app.py`) | Tabs in web and TUI. Server limit per session stays | defer | 8 | C T W | X: one token per process |
| 15 | Custom agents and rules (AGENTS.md style) | Fixed prompt in `prompt.py` | A repo file of "house rules" added to the prompt is a prompt-injection path. Needs ADR and eval | defer; needs ADR | 10 | S | G, X: hostile text |
| 16 | MCP servers (client side) | None. `make mcp` is a read-only server for Claude Desktop (ADR 0039, demo note) | Letting the console call outside MCP servers breaks the allowlist | skip (our MCP server stays) | 0 | | X: allowlist only |
| 17 | LSP | None | Code diagnostics help a coder, not an incident investigator | skip | 0 | | not our domain |
| 18 | Shell `!cmd`, file edit, write, patch | None | Needs a decision record first (section 5) | skip | 0 | | X: read-only |
| 19 | `/editor` (external editor for prompt) | None | Useful for long drafts, but 4096-byte limit makes it rare | defer | 2 | T | none |
| 20 | `/btw` side question (not stored) | None | Needs a no-history turn. Costs a model call | defer | 3 | S C T W | G |
| 21 | Plugins, custom tools, formatters, skills | None | Plugins run code. Decision record first | skip | 0 | | X |
| 22 | Providers (`/connect`, many LLMs, OAuth) | One allowlisted model (ADR 0039 D1) | Model list is an ADR decision. Decision record first | skip | 0 | | G, X |
| 23 | Desktop app | ADR 0042: no desktop until its trigger | Already planned | follow ADR 0042 | n/a | | ADR 0042 |
| 24 | Web pairing (`opencode pair`, cookie) | Token header `X-Cerberus-Token` (`api.ts`) | Cookie sessions widen the attack surface. Keep the token model | skip | 0 | | X: tokens only in closures |

## 5. Needs a decision record first

Owner direction, 2026-12-19: build generic OpenCode-class features first, then scope them to the
incident investigator. These items conflict with an accepted ADR (read-only and aggregates-only,
ADR 0039 D1, D4; hostile text, ADR 0040 D6, ADR 0041 D5). They are not refused for good. Each one
needs a `/decision` record first, is off by default, and sits behind a scope switch. None is built
silently.

- Shell `!cmd`, file edit, write, patch (rows 9 as file revert, 18). Conflict: read-only.
- Plugins, custom tools, client-side MCP servers (rows 16, 21). Conflict: allowlist and masking.
- Many providers and models (row 22). Conflict: one allowlisted model; cost and eval decision.
- Rules file, user-defined agents (rows 5, 15). Conflict: prompt-injection path.
- Hosted share link (row 10). Conflict: session text leaves the machine.
- Browser pairing with cookies (row 24). Conflict: token header and Origin check only (ADR 0039 D2).
- LSP (row 17). No source code in scope; low value for incidents, but harmless in generic mode.
- Raw HTML or markdown rendering of model text. Conflict: hostile text rule. Stays off in both modes.
- Row-level data views. Conflict: aggregates only (ADR 0036). Stays off in both modes.

**Scope switch.** One setting, `scope = generic | cerberus`. `cerberus` is the default and keeps
every ADR rule. `generic` enables the features above, one at a time, each only after its record
is accepted. Size: about 6 h (server flag, client-core type, TUI and web indicator, tests that
`cerberus` stays closed). It needs its own decision record and an Sonnet security
review. The switch is built with the first gated function, not before (ADR 0043 D3). The model gate
stays in both modes: no real model call before the gates of ADR 0039 D8 as amended by ADR 0041 D6
(employment check recorded, 20.2 and 21.11b merged, role PR merged and applied, dated money OK). The
E1 live report is needed only for the ADR 0039 D7 eval (gate 3, 21.11f).

## Owner answers (2026-12-19)

Direction, verbatim: "keep the goal to implement completely open sourced features and then we will
scope it to the incident investigator console as Cerberus."

1. Q1: yes, tune the console toward OpenCode's functions. Not model training.
2. Q2: yes, 21.20a to 21.20e start now, on the fake model only.
3. Q3: changed. The refuse list is no longer permanent. See section 5.

## Clean-room rule

Owner: "Code is ours and ideas are ours." We take ideas, not code.

- License: OpenCode is MIT (GitHub repository page, github.com/anomalyco/opencode, About section;
  LICENSE file header "MIT License, Copyright (c) 2025 opencode", raw.githubusercontent.com,
  read 2026-12-19). MIT would allow reuse. We still do not copy.
- No copied code or text. No OpenCode package becomes a dependency.
- We may read OpenCode for behaviour, and use it to test ours: compare behaviour, never import
  its code.
- Each step PR records "idea source" (the public docs page) and "our code" (our files).

### Idea source (owner, 2026-12-21)

The idea source for every console feature in this plan is OpenCode (GitHub repository
`github.com/anomalyco/opencode` and its public documentation). It is the only repository the owner
named as the reference for features. The code and the write-up stay ours. Owner direction, 2026-12-21:
"add all the features it holds, then fine-tune it for the Cerberus Incident Investigator."

- Each step PR names OpenCode as the idea source and states that the code is ours. The earlier PR bodies
  that say "no outside project code" or "a public URL is still to be added" mean this source; this
  section is the record.
- "All the features" does not lift a gate. Functions that conflict with an accepted ADR (shell, file
  edit or write, plugins and custom tools, client-side MCP, more than one provider, a rules file or user
  agents, hosted share) stay behind the scope switch of ADR 0043 D3 and each needs its own decision record
  (ADR 0043 D3 and D6). The model gate of ADR 0039 D8, as amended by ADR 0041 D6, also holds.
- Order: build the ungated features (fake model, no spend), then fine-tune for the incident investigator
  (the `cerberus` scope is the default).
- Where a license does not allow reuse, ideas only, as above.

## 6. Proposed steps

Each step is one PR. Hours are estimates (U). The 150 percent stop rule of ADR 0039 D9 applies.
All steps below run on the fake model and are allowed now under ADR 0041 D6. Steps with a G mark
need a real model and wait.

| Step | Content | Rows | Hours | Needs | Gate or rule |
|---|---|---|---|---|---|
| 21.20a (first build, done) | Session list: filter, search, title, `--last` flag. Model name in the status line, remembered per session. Done on lane-g-21-20a-sessions: no per-session model change (owner default) | 1, 4 | 5 | C T W | none |
| 21.20b (done) | Command palette on web (Ctrl+K), argument hints, `/export` stub. Done on lane-h-21-20b-palette: shared registry in client-core; Ctrl+K also from the composer; `/model <name>` inserted as `/model ` (owner defaults) | 2 | 4 | T W | none |
| 21.20c (done) | Local `/export` (text, masked, no network); retry last turn. Done on lane-n-21-20c-export-retry: export reads the history route only; TUI file write under `~/.cerberus/exports` is in its own last commit (owner Q1 default, not yet answered); retry resends the last message, never a cut text | 10, 9 | 6 | S C T W | X masked text |
| 21.20d (done) | Collapsible tool blocks with arguments and run time. Done on lane-m-21-20d-tool-blocks: one block per call with its result; a failed block opens and an ok block folds (owner default 2026-12-20); run time is the gap this client saw ("seen in 12 ms"), no server change; TUI has no block focus, so `/tools` opens or folds all blocks (no Tab) | 6 | 3 | T W | X text only |
| 21.20e (done, #398) | Config file `~/.cerberus/console.json` and two themes (TUI and web). The web has `/theme` in memory only (a browser cannot read the home folder) | 11, 12 | 8 | T W | X no token, no CSS from file |
| 21.20f (done 2026-12-21: S1 #424, S2 #428, S3 #429, S4 #430; the Opus security pass found no BLOCK and five cheap fixes, all applied and re-checked by Sonnet; hours about 6 h of 12) | Evidence refs `@run:<id>[#n]`: the server resolves an id to one recorded aggregate row (a fixed-template line from an allowlist, inside the untrusted-data wrapper); a bad ref refuses the turn (422 `bad_ref`); at most 3 distinct refs; the current session may be referenced; completion lists sessions and `#n` is typed by hand; `@finding:` waits until E1-Core ends. Slices: S1 server 3.5 h, S2 client-core 2.5 h, S3 terminal 3 h, S4 web 3 h. Restated by the owner on 2026-12-21 from 6 h to 12 h (stop at 18 h) | 3 | 12 | S C T W | X aggregates, hostile text; Opus security pass |
| 21.20g (done: slice 1 #444 (the shared policy table); slice 2 in the new PR (number added when it is opened): the web and terminal clients use the policy, and a live read runs once after an explicit yes; about 1.5 h of 3 h, estimate; owner decisions 2026-12-23: allow once only, nothing remembered, default No, Escape is No) | Generic ask-first for any live read | 7 | 3 | S C T W | X default No |
| 21.20h (done, #402) | API doc and example client from `openapi.json` | 13 | 2 | S C | none |
| 21.20i (done, #404) | Keymap file. The terminal reads `keys` from `console.json`; the web uses the defaults (palette and help only; no other chords on the web) and shows them in help | 11 | 4 | T W | X |
| 21.20j (done: A #407, B and C #412, D #416) | Run compare view (diff of two recorded runs): `/compare <id> [id]`, client only, aligned by index | 8 | 8 | S C W | none |
| 21.20k (done: A #411, B #415, C #422) | Tabs for several sessions (8 tabs, 3 running turns on the fake model, confirm before closing a running tab) | 14 | 8 | C T W | none |
| 21.20l | Prompt modes "triage" and "explain"; `/btw` | 5, 20 | 8 | S C T W | G: waits for 21.11f (the ADR 0039 D7 eval, which includes the E1 report); needs eval per mode |
| 21.20m | House rules file (AGENTS.md style) | 15 | 10 | S | G: waits for its own ADR (ADR 0043 D6); Opus decision; ADR 0046 (Accepted 2026-12-26); server slice and route merged (#492, #493); terminal and web views not built |
| 21.20n (slice 1 done; slice 2 in review, #401) | Slice 1 done (merged in #400) on lane-v-21-20n-run-route: `GET /api/inv/sessions/{id}/run` (aggregates only, 400 bad id, 404 unknown, 100 steps cap), OpenAPI, client-core `runTimeline` with status and stop-reason filter. Web and TUI views are slice 2, in review as #401. Per-call latency is NOT done: the sidecar is keyed by E1 window id, not by session, and the plan keeps the answer record unchanged, so the run view shows `timed: false` (owner to decide). The recommended path, still open, is for the investigator to write duration_ms into its own session records (ADR 0039, note of 2026-12-20). Original card: Local run view: a read-only timeline of one recorded run or session (model call, tool call, tokens, cost, time per step, stop reason), a filter by status and stop reason, and per-call latency (added 2026-12-20, owner yes). Per-call latency is a sidecar `<answers dir>/latency/<window_id>.json`, written by agents/triage before the e1-prompt-freeze tag (ADR 0032 allows draft changes); the answer record is unchanged. The server reads the JSON files only. It never imports agents/triage or agents/agent_eval. | 6, 8 | 9 | S C T W | X masked local records only, no upload, no hosted service; latency is a sidecar file, not a change to the answer record |
| 21.20o (done, #423) | Cost and context meters: tokens, model calls and model cost in the status line (read from the server, never computed in the client), and a visible marker when the context was compacted. Owner yes 2026-12-21 | OpenCode usage display | 4 | S C T W | none |
| 21.20p (done 2026-12-22: S1 #434, S2 #435, S3 #436; about 3.3 h of 9 h; the web JS budget went from 84 KB to 85 KB with the owner approval of one raise, 84.81 KB measured; owner answers 2026-12-22) | Saved prompt templates: a BUILT-IN fixed list of investigator prompts with arguments, run as `/<name>`. The list is in client-core: no file, no `console.json`, no server route, no ADR. An expanded template fills the draft, and the user presses Enter (it never sends by itself). Templates form a group after the built-in commands. No save command (a file write is a gated function of ADR 0043 D3). A wrong argument count is refused with a fixed notice, and nothing is sent. Slices: S1 client-core 3.5 h, S2 terminal 2.5 h, S3 web 3 h; total 9 h; stop at 12 h | OpenCode custom commands | 8 | C T | X a template cannot inject shell or file text; the list is fixed in code; a ref argument must be a complete ref. Threat model row 33 |
| 21.20q (done: slice 1 #438; slices 2 and 3 in the new PR (number added when it is opened); about 3 h of 8 h, estimate; the owner decisions of 2026-12-22 apply: a stdin question loses one trailing newline, a missing token file is exit 3, and there is NO template expansion, so `/name` and `{placeholder}` are sent as typed) | Headless `cerberus run "<question>" [--session <id>]` with text output and `--json`, for scripts and the CI eval, against the same local server | OpenCode CLI run | 8 | C | X same token and read-only rules. Owner yes needed |
| 21.20r (slices A and B done; web side waits for the budget decision; PR number added when opened) | Session import: read a masked export file back as a read-only, replayable session | OpenCode session import | 6 | S C T W | X hostile-corpus cases; masked files only. Owner yes needed |
| 21.20s (done: PR 1 #452 read-only route and client-core; PR 2 #453 in review: terminal and web `/policy`, read only) | Read-only policy view: a table of each tool, its limits (3 calls a turn, 16 KiB) and whether it is allowed | OpenCode permissions page, read-only part | 4 | S C T W | none. Owner yes needed |
| 21.20t (A done (leader key, terminal only), B (external editor) deferred by ADR 0047 (Accepted 2026-12-26), C (multi-line composer) ADR 0047 D2: built (#491, #494)) | Leader key and which-key hints; external editor for a long message (4 KiB limit) | OpenCode keybinds and editor | 4 | T W | X the keymap rules of 21.20i. Owner yes needed |
| 21.20u (ACCEPTED, next; S1 server done (#447), S2 client-core built) | Owner decision marks (ADR 0045; gated; 18.5 h in 4 slices S1 server, S2 client-core, S3 terminal, S4 web; the scope switch is part of S1) | OpenCode permission and approval ideas (ideas only) | 18.5 | S C T W | X record only; no code reads a mark to act (ADR 0045 D2, D7) |
| 21.20v (done, #440, #441, #443) | Findings and reviews list, read only: slice 1 server route (#440), slice 2 terminal screen (#441), slice 3 web screen (#443) | not recorded (U) | not estimated (U) | S T W | X row 35 |

Totals: 21.20a to 21.20e are 26 h. 21.20f to 21.20k are 31 h. 21.20l and 21.20m are 18 h and wait for gates. 21.20n (about 9 h, fake model, no gate, no ADR: it reads records we already write, and the latency sidecar; the answer record is unchanged) was first slotted after 21.20c and before 21.20d, because 21.20d (collapsible tool blocks, 3 h) is its in-chat part and the E1 eval report wants the same view. In the event, 21.20d merged (#392) before 21.20n slice 1 (#400).
Order inside a week still puts the E1 owner steps first (ADR 0039 D9).

## 7. When do we plan the tuning?

- Now, on the plan: this document.
- After the owner answers the questions below: start 21.20a to 21.20e. Fake model, no spend, no gate.
- After 21.16 (developer mode) is merged: re-check rows 4, 5, 20 with a real model.
- After the E1 live report and 20.2 (ADR 0039 D8): 21.20l and 21.20m can be planned. 21.20m needs
  a decision record first, because a rules file is a prompt-injection path.
- ADR needed: yes for 21.20m only (ADR 0043 D6). 21.20f gets a Sonnet security review and keeps the ADR 0043 D4 definition of aggregate. The rest fit ADR 0039 to 0041.

## 8. Risks

- Scope creep. The goal "exactly the same" has no end. The scope switch and the decision records in section 5 are the stop line.
- Two clients. Each step touches the TUI and the web. Keep logic in `client-core` to avoid drift.
- Hostile text. Every new text path (export, evidence refs, tool arguments, titles) needs a case in
  the hostile corpus (`console/tui/src/hostile.test.tsx`, `console/web/e2e/hostile.spec.ts`).
- Bundle size. The web has a size check (`console/web/scripts/check-bundle-size.mjs`). A palette and
  tabs may push it.

## 9. Recommended first 3 steps

1. 21.20a Session list, search, title, `--last` and model in the status line (5 h). Best daily value.
2. 21.20c Local export and retry last turn (6 h). Gives a share path with no data leaving the machine.
3. 21.20b Command palette on web, with argument hints (4 h). Closes the main visible gap to OpenCode.

## 10. Questions for the owner

Answered on 2026-12-19 (see "Owner answers"). Open now:

1. Which blocked item gets its decision record first: the scope switch (about 6 h) or hosted share? Partly answered: ADR 0043 owner answer 2 says the owner picks the first after 21.20a to 21.20k are done.
2. Should `generic` mode ever ship in the public container image, or stay local only? Answered by ADR 0043 owner answer 1: `generic` stays on the laptop.
3. May 21.20f (evidence refs, Opus security pass) start after 21.20e, or wait for E1-Core?
