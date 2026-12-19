# Console and OpenCode parity: gap analysis and steps (21.20)

Date: 2026-12-19. Status: plan, for owner decision. No code in this PR.

## 1. Question and short answer

Owner, 2026-12-15: "exactly the same functionalities as OpenCode. When do we plan fine tuning?"

Short answer:

- "Exactly the same" is not possible and not wanted. OpenCode is a coding agent: it writes files, runs
  shell commands and calls any model. Cerberus is an incident investigator: read-only, aggregates only,
  one allowlisted model (ADR 0039 D1, D4). Section 5 lists what we refuse on purpose.
- About 60 percent of the user-visible functions fit. Most of the useful ones are small and need only
  the fake model, so ADR 0039 D8 and ADR 0041 D6 do not block them.
- "Fine tuning" here means "tune the console towards OpenCode's functions" (Phases.md, line 801: "wants
  fine-tuning towards OpenCode's functionality; no step is planned for it yet"). It does not mean
  training a model. Model fine-tuning is out of scope (docs/plans/2026-11-08-ai-operations-agents.md,
  line 262). If the owner meant model training, that is a different question (Q1 below).
- Plan: start 21.20a to 21.20e (about 26 h, fake model only) after 21.16 and in parallel with E1 work
  only if the owner agrees. The rest waits for gates or is refused.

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
| 11 | Themes and keybindings | Web: light and dark by CSS. TUI: fixed colors (`colors.ts`). Keys fixed | A theme list and a keymap file. OpenCode theme docs not verified | build theme (small); defer keymap | 3 + 4 | T W | X: Trusted Types; theme is data, never CSS from a file |
| 12 | Config file (`opencode.json`, global and project) | Env vars and one `config.ts` (`console/tui/src/config.ts`) | A small `~/.cerberus/console.json` (theme, default model, start page). No remote or managed config | build (small) | 4 | T W | X: tokens never in the file |
| 13 | Headless server API and SDK | Same server is the API. Typed client in `client-core`. OpenAPI file exists | Publish the spec as a doc with an example. OpenCode has about 30 endpoint groups; we need none of most | build docs only | 2 | S C | X: loopback, token, no CORS |
| 14 | Multi-session (tabs, parallel sessions) | One open session in each client; server holds many (`app.py`) | Tabs in web and TUI. Server limit per session stays | defer | 8 | C T W | X: one token per process |
| 15 | Custom agents and rules (AGENTS.md style) | Fixed prompt in `prompt.py` | A repo file of "house rules" added to the prompt is a prompt-injection path. Needs ADR and eval | defer; needs ADR | 10 | S | G, X: hostile text |
| 16 | MCP servers (client side) | None. `make mcp` is a read-only server for Claude Desktop (ADR 0039, demo note) | Letting the console call outside MCP servers breaks the allowlist | skip (our MCP server stays) | 0 | | X: allowlist only |
| 17 | LSP | None | Code diagnostics help a coder, not an incident investigator | skip | 0 | | not our domain |
| 18 | Shell `!cmd`, file edit, write, patch | None | We refuse these (section 5) | skip | 0 | | X: read-only |
| 19 | `/editor` (external editor for prompt) | None | Useful for long drafts, but 4096-byte limit makes it rare | defer | 2 | T | none |
| 20 | `/btw` side question (not stored) | None | Needs a no-history turn. Costs a model call | defer | 3 | S C T W | G |
| 21 | Plugins, custom tools, formatters, skills | None | Plugins run code. Refuse | skip | 0 | | X |
| 22 | Providers (`/connect`, many LLMs, OAuth) | One allowlisted model (ADR 0039 D1) | Refuse. Model list is an ADR decision | skip | 0 | | G, X |
| 23 | Desktop app | ADR 0042 plans a thin desktop shell | Already planned | follow ADR 0042 | n/a | | ADR 0042 |
| 24 | Web pairing (`opencode pair`, cookie) | Token header `X-Cerberus-Token` (`api.ts`) | Cookie sessions widen the attack surface. Keep the token model | skip | 0 | | X: tokens only in closures |

## 5. What does not fit Cerberus, and is refused on purpose

- File edit, write, patch, shell, `!cmd` (rows 18, 9 as "revert files"). Reason: Cerberus is read-only
  (ADR 0039 D4). One write path breaks the "no change to AWS or code" promise.
- Any provider or model the owner did not allow (row 22). Reason: model choice is a cost and an eval
  decision (ADR 0039 D1; developer mode is Haiku 4.5 only, ADR 0041 D4).
- Client-side MCP servers, plugins, custom tools (rows 16, 21). Reason: each is a new code or data
  path that the tool allowlist and masking do not cover.
- A hosted share link (row 10). Reason: it moves session text off the machine. Local export is enough.
- Browser pairing with cookies (row 24). Reason: the server trusts only the token header, loopback and
  a strict Origin check (ADR 0039 D2).
- LSP (row 17). Reason: no source code is in scope.
- Raw HTML or markdown rendering of model text, in any form. Reason: hostile text rule (ADR 0040 D6,
  ADR 0041 D5). Text stays plain, sanitized twice.
- Anything that shows row-level data. Reason: aggregates only (ADR 0036).

## 6. Proposed steps

Each step is one PR. Hours are estimates (U). The 150 percent stop rule of ADR 0039 D9 applies.
All steps below run on the fake model and are allowed now under ADR 0041 D6. Steps with a G mark
need a real model and wait.

| Step | Content | Rows | Hours | Needs | Gate or rule |
|---|---|---|---|---|---|
| 21.20a | Session list: filter, search, title, `--last` flag. Model name in the status line, remembered per session | 1, 4 | 5 | C T W | none |
| 21.20b | Command palette on web (Ctrl+K), argument hints, `/export` stub | 2 | 4 | T W | none |
| 21.20c | Local `/export` (text, masked, no network); retry last turn | 10, 9 | 6 | S C T W | X masked text |
| 21.20d | Collapsible tool blocks with arguments and run time | 6 | 3 | T W | X text only |
| 21.20e | Config file `~/.cerberus/console.json` and two themes (TUI and web) | 11, 12 | 8 | T W | X no token, no CSS from file |
| 21.20f | Evidence refs `@run:<id>`: server resolves an id to one recorded aggregate row | 3 | 6 | S C T W | X aggregates, hostile text; Opus security pass |
| 21.20g | Generic ask-first for any live read | 7 | 3 | S C T W | X default No |
| 21.20h | API doc and example client from `openapi.json` | 13 | 2 | S C | none |
| 21.20i | Keymap file | 11 | 4 | T W | X |
| 21.20j | Run compare view (diff of two recorded runs) | 8 | 8 | S C W | none |
| 21.20k | Tabs for several sessions | 14 | 8 | C T W | none |
| 21.20l | Prompt modes "triage" and "explain"; `/btw` | 5, 20 | 8 | S C T W | G: needs eval per mode |
| 21.20m | House rules file (AGENTS.md style) | 15 | 10 | S | G and an ADR; Opus decision |

Totals: 21.20a to 21.20e are 26 h. 21.20f to 21.20k are 31 h. 21.20l and 21.20m are 18 h and wait for gates.
Order inside a week still puts the E1 owner steps first (ADR 0039 D9).

## 7. When do we plan the tuning?

- Now, on the plan: this document.
- After the owner answers the questions below: start 21.20a to 21.20e. Fake model, no spend, no gate.
- After 21.16 (developer mode) is merged: re-check rows 4, 5, 20 with a real model.
- After the E1 live report and 20.2 (ADR 0039 D8): 21.20l and 21.20m can be planned. 21.20m needs
  a decision record first, because a rules file is a prompt-injection path.
- ADR needed: yes for 21.20m and 21.20f (new data path into the model). The rest fit ADR 0039 to 0041.

## 8. Risks

- Scope creep. The goal "exactly the same" has no end. The refuse list in section 5 is the stop line.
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

1. By "fine tuning", do you mean tuning the console towards OpenCode's functions (this plan), or
   training a model? The second one is out of scope today.
2. May 21.20a to 21.20e (26 h, fake model, no spend) start before the E1 live report, as ADR 0041 D6
   allows? Or do they wait until after E1-Core?
3. Do you accept the refuse list in section 5, in particular: no hosted share link, no client-side
   MCP, no plugins and no user-defined agents until a decision record exists?
