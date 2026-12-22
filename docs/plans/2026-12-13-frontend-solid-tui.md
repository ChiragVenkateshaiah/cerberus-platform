# Plan: Console front end rebuild (ADR 0040, 0041, 0042)

_Opus plan of 2026-12-13, with the owner's answers. Base: origin/main 70f8878 (ADR 0039 merged). (V) read in a file, (U) not checked._

## 1. Question
How should the Cerberus Console front end be rebuilt? Three ADRs: the stack and reuse (0040), the terminal client first (0041), and desktop and Rust later (0042). Why now: the owner rejected the React look, chose SolidJS and asked for the CLI first. ADR 0039 D8 blocks all code until the E1 report.

## 2. Facts
- (V) `console/app`: React app, 46 src files, 7 Playwright specs, `package-lock.json`, `scripts/check-lockfile.mjs`, `source-scan.mjs`, `gen_hostile_fixture.py`. Referenced in the Makefile (`app-install/test/build/e2e`), code-ci.yml jobs `console-app` and `console-app-e2e`, dependabot.yml, console/Dockerfile (node stage), Dockerfile.dockerignore, docker_smoke.sh (checks `"frontend":"dist"`), README.md. Open Dependabot PR #297 targets it.
- (V) `cerberus_app/server.py` serves `console/app/dist` or a placeholder, so `make app` still runs after the removal.
- (V) `cerberus_console/sanitize.py` keeps printable ASCII and newline only (removes ESC, CSI, OSC including 52, C1, bidi, zero-width). `grammar.py` COMMANDS has `status`, `runs`, `cost`.
- (V) `dev-standing`: `ops_agent_role` has `enabled=false` and an empty profile id; policy grants `bedrock:InvokeModel` only.
- (V) `agent_eval/live.py`: ledger `~/.cerberus/ai-spend.jsonl`, December AI ceiling $3, imports the frozen `bedrock.py`.
- (V) ADR 0039 D3 token and SSE; D5 only evaluated models offered; D6 `console-spend.jsonl`, reserve before each call, kill switch, eval lock; D8 gate 1 (no code before the E1 report), gate 2 (employment check before 20.2), gate 3 (role apply plus dated money OK). ADR 0036 D10: record "done <date>"; `docs/lab/README.md` still pending.
- (V) ADR 0037 D1 "no layout ... copied", D2 React stack, D3 npm controls, D4 hostile-data scan; out of scope "Electron or Tauri". ADR 0038 D3 node stage.
- (V, main session) OpenCode v2.5.1 (2026-12-09, MIT): SolidJS 1.9.17, Vite 7, Tailwind 4, Kobalte 0.13, OpenTUI 0.9.13, Electron. `@opencode/ui` 2.5.1 is MIT on npm; `@opencode/session-ui` is private and not on npm.
- (V) Dependabot has `bun` version updates (GA 2025-02-13) for text `bun.lock`, Bun >= 1.1.39. Bun security updates (U).
- (U) OpenTUI needs Bun and ships a native (Zig) library per platform; Bun runs no dependency lifecycle scripts unless listed in `trustedDependencies`; whether `bun audit` exists; Haiku 4.5 `us.` profile id and prices.

## 3. Constraints
$0 idle; $20 a month. `dev-compute` untouched. CI applies `dev-standing` only; the owner applies the role PR locally. No frozen file in any import closure (ADR 0032; `test_app_closure.py`). Read-only tools with evidence or silence (ADR 0025 D7). Every ADR needs an ADR 0031 selection-rule line. Owner has 6 to 8 h a week; E1 owner steps first.

## 4. ADR 0040: front-end stack and reuse (SolidJS, own components)
- D1 Framework: SolidJS 1.9.x (chosen) vs keep React vs Svelte (no shared TUI renderer).
- D2 Components: our own timeline and components on Kobalte and Tailwind 4 (chosen; owner learning goal). `@opencode/ui` only for a named part that passes a written "useful" test (saves at least 4 h and is not visual identity); default none. No copied source. `@opencode/session-ui` never.
- D3 Layout: `console/client-core` (types generated from the committed ADR 0039 OpenAPI file, SSE event reducer, Solid stores), `console/tui`, `console/web`. Clients share logic, not components.
- D4 Package manager: one Bun workspace (chosen, OpenTUI needs Bun (U)) vs npm web plus Bun TUI vs npm only.
- D5 Supply chain: text `bun.lock`; `bun install --frozen-lockfile`; empty `trustedDependencies`; `install.exact=true`; pinned Bun version; `oven-sh/setup-bun` pinned by SHA; port the lockfile registry check (registry.npmjs.org only); audit with `bun audit` if it exists (U) else OSV-Scanner (U), fail on high; Dependabot `bun`, weekly, grouped, cooldown (security alerts (U)); a test fails on any non-exact dependency.
- D6 Hostile data in the web: port the ADR 0037 D4 rules to Solid: no `innerHTML` prop, no HTML parsing, no data-chosen `<Dynamic>`, no `eval` or `new Function`; keep the source scan; no markdown renderer; the 0037 D5 CSP and nonce unchanged.
- D7 React removal now: delete `console/app`, the Make `app-*` front-end targets, CI jobs `console-app` and `console-app-e2e`, the Dependabot npm entry; close #297; move `gen_hostile_fixture.py` to `console/tests` first; keep `cerberus_app`. Lost until rebuilt: the local replay, runs and security screens (the public edge replay and explorer stay live). The owner chose to rebuild ALL THREE in Solid (about 12 h).
- D8 Image (amends ADR 0038 D3): remove the node stage; the image serves API and placeholder; smoke checks `"frontend":"placeholder"`; keep the image job; no release until the web returns.
- Amends by name: ADR 0035 D1 and ADR 0037 D1 no-copy rule, new wording: "Layout inspiration from OpenCode (MIT) is allowed: the pane arrangement and the turn-timeline pattern. No source, name, logo, icon, theme file or wording is copied. A used MIT package keeps its notice in THIRD_PARTY_NOTICES." ADR 0037 D2 (stack), D3 (npm to Bun controls), D4 (Solid rules); ADR 0038 D3, D5, D8; Phases 21.1 to 21.4 and 21.9g superseded for local screens.
- Exit: delete console/web, client-core and the Bun CI; the placeholder keeps working; no AWS cleanup.
- 0031: FDE delivery surface; replaces only the React part of 0037.

## 5. ADR 0041: terminal client first, with developer-mode Bedrock
- D1 Runtime: OpenTUI 0.9.x with Solid on Bun (chosen) vs Textual (Python) vs a plain line CLI. Kill rule: if OpenTUI fails the ADR 0040 D5 controls or passes 150% of its hours, fall back to the line CLI. OpenTUI is pre-1.0: the risk.
- D2 Transport: the TUI is only a client of the local server (ADR 0039 D3 token and SSE); it never holds AWS or Bedrock credentials. Run from source with `make tui`; no compiled release.
- D3 AWS reads: existing `status`, `runs`, `cost` through a server GET route in ADR 0037 D6 `--live` mode, ASIA session keys only. Shown to the owner only; never enters a model prompt; a test makes the prompt builder reject `source=live` events.
- D4 Developer mode (amends ADR 0039 D5 and D8, ADR 0035 D3 use): flag `--dev-model`; owner only, loopback; synthetic recorded data only; Claude Haiku 4.5, `eval_status: not-evaluated`; refused in container mode and web; every turn and session file says "not evaluated"; cap $1 for 2026-12 in `console-spend.jsonl` via the `cerberus_core` ledger (reserve worst case before each call, settle from usage, hard stop); January needs a new dated OK; kill switch and eval lock checked first; one-hour `cerberus-ops-agent` credentials from `cerberus-admin`; enabling the role is a dev-standing PR (Opus security pass) applied by the owner; log one JSON line per turn with ids, tokens, cost, cap state, no text; the ADR 0039 D7 evaluation bar still applies before any demo, screenshot or post; depends on 20.2 which needs the ADR 0036 D10 employment check first (ADR 0039 gate 2 stays); must not import live.py or bedrock.py.
- D5 Terminal hostile data: server sanitizes all text (model output included) with sanitize.py before SSE; the TUI sanitizes again at render (no ESC, CSI, OSC 8 links, OSC 52, title set, DCS, C0/C1, bidi); long lines wrapped or cut; model text plain, no markdown-to-ANSI; a hostile fixture test asserts no byte 0x1b reaches the terminal writer.
- D6 Gate (amends ADR 0039 D8 gate 1): server and client work on the FakeAdapter starts now; gates 2 and 3 stay; the dated money OK for December developer mode is recorded in adr-status.md (owner, 2026-12-13; $1, on top of the $3 E1 ceiling, up to $4 AI in December; the $20 month still applies, and E1 needs its own dated OK if over). Update the Phases 19.2 and 21.7/21.11 gate text.
- Exit: delete console/tui, the route and the flag; set the role back to disabled; ledger rows stay.

## 6. ADR 0042: desktop and Rust, later and only on a trigger
- D1 Desktop: none now (chosen) vs Tauri 2 vs Electron. Trigger: web and TUI done plus a named need the browser cannot meet; then choose in an amendment. ADR 0037's out-of-scope line stays until then.
- D2 Rust: only for a measured hotspot (a committed benchmark, for example JSONL or event parsing in the server). Python stays for data processing. When it comes: `Cargo.lock`, cargo-deny or cargo-audit, Dependabot cargo, pinned toolchain.
- Consequences: no hours now; ADR 0039 D2's "desktop needs a later ADR" becomes "not yet".

## 7. Build steps (hours estimates (U); one PR each; CLI first)
1 ADRs 0040 to 0042 and amend notes, 3 h. 2 React removal plus image, CI, README, 3 h. 3 21.11a server core, FakeAdapter, token, SSE (Opus security), 10 h. 4 Bun workspace and supply-chain CI, 3 h. 5 client-core types, reducer, stores, 4 h. 6 TUI timeline, input, status, AWS view, hostile tests, 12 h. 7 20.2 cerberus_core after the employment check, 6 h. 8 Role-enable PR (owner applies) and developer-mode adapter, 2 + 5 h. 9 Web: own timeline, 25 h. 10 Web: rebuild replay, runs, security screens, 12 h.
The terminal client is about 19 h (steps 4 to 6); CLI usable on fake data at about 35 h with the server; developer mode 13 h more; web 25 h plus 12 h. About 85 h in all, 11 to 14 weeks at 6 to 8 h a week.

## 8. Well-Architected
Security (can data or a dependency drive the client or terminal: server and client sanitize, no ESC, token, frozen Bun lock, no scripts). Cost (can developer mode pass $1: reserve before each call, hard stop, kill switch, $0 idle). Reliability (Bedrock or server fails mid-turn: fail closed, keep the reserve, session file). Operational Excellence (`make tui` on FakeAdapter, one PR per step). Performance (whole turns; events show progress; Rust only on a benchmark). Sustainability (nothing idle).

## 9. Risks
OpenTUI pre-1.0 with a native library (kill rule); Bun security alerts (U); lost local screens until step 10; developer-mode output leaking into a post (label plus 0039 D7 bar); hours slipping against E1; the open threat-model PR #312 may cite the React app.

## 10. Owner answers (2026-12-13)
1. TUI runtime: OpenTUI with the fallback rule.
2. $1 developer-mode line on top of the $3 E1 ceiling, separate ledger.
3. Docker image: keep it, server and placeholder only.
4. Screens: rebuild ALL THREE (replay, runs, security) in Solid.
5. (later) Retire the React app only after SolidJS parity; this replaces the earlier "remove now" answer.
Earlier answers the same day: SolidJS; our own timeline and components; CLI first; developer mode Haiku $1 December; AWS reads by the existing commands; remove the React app now; separate ADRs.
