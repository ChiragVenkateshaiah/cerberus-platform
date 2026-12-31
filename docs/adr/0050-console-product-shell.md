# 50. Console product shell: workspace first, one design language for the terminal and the web

Date: 2026-12-30

## Status

Accepted (2026-12-30), design stage. The owner answered "I accept ADR 0050" on 2026-12-30 after the Opus plan and a Sonnet review of the record (CHANGES; six findings applied). Amends ADR 0040 (its bundle-budget note of 2026-12-23, D2 for the new shell components, and D3) by name, and adds the terminal layout and glyph set within ADR 0041 D5 (its rule is kept). Phase A built and tested 2026-12-30; Review 1 pending. Amendment 2 of 2026-12-31 (Accepted) adds three layers, the config split and CLI slices: see the end of this record.

Amendment 1 of 2026-12-30 changes the stages into three phases with three owner reviews (D7).

Plan: [the plan](../plans/2026-12-30-console-product-shell.md) (an Opus plan of 2026-12-30, with the owner's answers in its section 9). Marks: (V) verified from a file on 2026-12-30; (U) unverified.

Accepted by the owner on 2026-12-30. Step 21.22 is added to `Phases.md` on this acceptance (plan section 7). The first slices, T1 (design tokens) and W0 (lazy showcase chunks), change nothing the owner sees.

Amended by [ADR 0052](0052-cerberus-client-settings.md) (Accepted, 2026-12-31): Amendment 2 D12 (only the owner's Save writes `cli.json(c)`), Amendment 2 D13 rule c (the reason only), Amendment 2 D15 (Milestone 1 also needs the settings panel), and D8 (a chosen start value may be saved; live pane state is still not saved). D11 of Amendment 2 gains the keys of D1 (ADR 0052, Amends by name). The Decision text is unchanged.

The threat-model rows in this record (66 to 69, and the row 12 update) are planned here only. They are not in `docs/security/console-threat-model.md`. The slice PR that creates each file adds its row, because `make threat-model-check` fails on a path that does not exist yet.

## Context

On 2026-12-30 the owner rejected the current web console. The owner's words, verbatim:

> "I console is not satisfactory. I asked you to take the features and UI/UX from OpenCode. I want a product like OpenCode. But I got web application which is more like a service website than a product in itself."

Then the owner wrote:

> "Go with C, start the design plan"

Option C was: polish the terminal client first, then build a new web shell (the letter C is from the owner's earlier option list; plan section 4 labels the same choice B). The owner also said the Replay design from step 21.5 was good. That design stays, as a showcase part of the product.

Facts this record relies on (plan section 2, with the marks):

- (V) The web default route is `#/replay`, and the investigator route is `#/investigator`. Source: the header of `console/web/src/route.ts`. (U) The rule for any other hash is the plan's fact F1; it was not re-read on 2026-12-30.
- (U) The web shell is a header, one scrolling `main` and a footer (`console/web/src/shell.tsx`). The investigator is a centred column. The plan's facts F2 and F3 describe the layouts; these files were not re-read on 2026-12-30.
- (V) The terminal client has 4 colour roles per theme: TEXT, DIM, ACCENT and ERROR, in `dark` and `light` (`console/tui/src/colors.ts`). The colours are hex values, not terminal colour names.
- (U) Shared today in client-core: the theme names, the keymap (`console/client-core/src/keymap.ts`), the reducer, meters, findings, rules and marks (plan F5).
- (V) The printable-ASCII rule for terminal text is ADR 0041 D5 (plan F6). The rule is restated in this record and is not changed.
- (V) The JS budget is 96256 bytes, which is 94 KB (`JS_BUDGET_BYTES` in `console/web/scripts/check-bundle-size.mjs`). The CSS budget is 6656 bytes, which is 6.5 KB.
- (U) The 2026-12-26 build measured 95317 bytes gzip (plan F7). It was not re-measured on 2026-12-30. The README figure (92.75 KB) and a lane figure (93.67 KB) are also unverified.
- (V) The web source has no dynamic `import(` (a search of `console/web/src`, 2026-12-30). The Replay, Runs and Security screens are in the main bundle. Their raw size of about 53 KB is (U).
- (V) The threat model table has rows numbered up to 65 (`docs/security/console-threat-model.md`). Rows 66 to 69 do not exist yet.
- (V) Fourteen e2e spec files name `#/replay` or `#/investigator`. No e2e file uses `toHaveScreenshot`, and `console/web/e2e/__screenshots__` does not exist.
- (V) Step 21.5 is marked done in `Phases.md`. Step 21.22 is not in `Phases.md`, so 21.22 is the next free number in Phase 21 (plan F11).
- (V) `make tui` and `make app-web` are Makefile targets.
- (V) ADR 0043 D2 is the clean-room rule: ideas only, with no code, text, names, logos, icons, themes or assets. It replaces the no-copy wording of ADR 0040 D2 (plan F12).
- (V) ADR 0042 D1 is titled "Desktop" (plan F13). Its content was not re-read on 2026-12-30.
- (V) In the file, ADR 0040 D2 is titled "Components", and ADR 0041 D1 is titled "Terminal runtime". The bundle budget is a note of 2026-12-23 in the Status block of ADR 0040, not in D2. The plan named D2 and D3 of 0040, and D1 and D5 of 0041. The main session corrected the targets on 2026-12-30: this record amends the ADR 0040 bundle-budget note of 2026-12-23, D2 (the new shell components) and D3 by name, and it adds the terminal layout and the glyph set within ADR 0041 D5 (D1 is the terminal runtime and sets no layout). The Sonnet review checks that these targets are right.

Constraints (plan section 3):

- The budget is $20 a month and $0 idle (ADR 0037). All work is local and costs $0. Nothing changes in `dev-compute` or `dev-standing` (CLAUDE.md, "Safety").
- Fake model only (ADR 0039 D8, as amended by ADR 0041 D6).
- Read-only and aggregates only (ADR 0039 D1, ADR 0043 D4). The only write stays the owner decision marks (ADR 0045).
- Hostile text stays text only (ADR 0040 D6, ADR 0041 D5). Trusted Types stays. Each dialog, menu and list needs keyboard tests.
- No credentials in the clients. The web token stays in memory and never goes in the URL.
- The data flow stays: loopback `/api/inv/*`, client-core stores, and no server rewrite.
- A sub-step that passes 150 percent of its hours stops for an owner decision (ADR 0039 D9, V).

## Decision

### D1. Product definition

Cerberus Console is an incident-investigator workspace on the owner's laptop. It has two faces: the terminal (`make tui`) and the browser (`make app-web`).

Both faces show the same sessions, transcript, composer, status line, commands and keys. A local server holds all credentials and caps.

The product opens on work, a session, and not on a page about the product. It is not a website, a hosted service, a dashboard portal, a desktop app, or (yet) a real-model agent.

### D2. Information architecture, routes and token handover

The product opens on the last session. If there is no session, it opens on an empty-workspace screen.

The layout has these parts:

- a left sidebar with the sessions (a filter, and numbers 1 to 9), the open tabs, and a "Recorded data" section with Replay, Runs and Security;
- a central transcript;
- one composer, fixed at the bottom;
- a one-line status bar with the connection, the model, the mode, the cost meter, the context meter and the version.

The page does not scroll. Only the transcript and the sidebar lists scroll.

The sidebar collapses with leader `b`. It has 3 fixed widths. There is no drag resize in version 1.

The palette is an overlay at the top centre (Ctrl+K). The showcase pages (Replay, Runs, Security) open in the central pane, with their step 21.5 design kept. The palette commands `/replay`, `/runs` and `/security` open them. The landing page is kept as a showcase page. It is not deleted.

Connect is a small centred prompt inside the workspace frame.

Web routes (plan section 5, point 1):

- `#/` and `#/session/<id>` open the workspace. The id must pass `ID_RE`.
- `#/investigator` is an alias of `#/`.
- `#/replay[/<id>]`, `#/runs[/<id>]` and `#/security` open the showcase page inside the workspace.
- Any other hash goes to `#/`.

The switch is direct, with no flag. The aliases keep the 14 e2e specs and the demo-script link working.

Token handover (ADR 0041 D2, ADR 0040 D6, threat rows 3 and 12):

Allowed:

- the owner pastes the token, and the web keeps it in memory only;
- the terminal reads the file `~/.cerberus/console.token` under the ownership and mode checks (threat row 10).

Not allowed:

- the token in a URL, a fragment, storage or a cookie;
- the server puts the token in the page HTML, or in any route that does not need the token;
- a launcher writes the token to the clipboard by default.

A one-time pairing code would need a new server route and an amendment of ADR 0039 D3. It is not decided here.

### D3. Design tokens in client-core (amends ADR 0040 D3)

`console/client-core/src/design-tokens.ts` holds data only, and no components. Both clients read it. The terminal `colors.ts` reads it first (slice T1).

The colour roles are `bg`, `surface`, `border`, `text`, `muted`, `accent`, `ok`, `warn`, `error` and `focus`, for `dark` and `light`. Every text and background pair must pass WCAG AA. A unit test checks the contrast.

This amends ADR 0040 D3 by name. Clients share logic and tokens, not components.

Open point: plan section 5 says the first tokens must fit "ASCII and 16-colour limits". The terminal file uses hex colours today (V, `console/tui/src/colors.ts`). The plan does not say which limit applies to the terminal in slice T1. The owner or the Sonnet review must settle this before T1 starts.

### D4. Visual language and the ASCII glyph set (within ADR 0041 D5; its rule is kept)

Type: a system monospace face for the transcript, composer, status bar and tool blocks. The system UI face for the sidebar and dialogs. Sizes are 12, 13, 14 and 16 px. No web fonts.

Density: rows 24 px, and padding steps of 4, 8 and 12 px. A terminal row is 1 cell.

The shared ASCII glyphs are:

- `[..]` running;
- `[ok]` done;
- `[!!]` failed;
- `[--]` cancelled;
- `+` folded;
- `-` open;
- `>` focused row.

Tool blocks are folded by default. A folded block shows one line: the glyph, the name, and the duration aligned right. An unfolded block shows the arguments and the result as text. A diff-like block is a text block with `+` and `-` prefixes, in the `ok` and `error` roles. A table block is a monospace grid.

Focus: a 2 px `focus` ring on the web. In the terminal, an accent `>` marker and an inverse row.

Empty and error states: one line that says what is wrong, plus one next key.

Motion: 120 ms of opacity and fold change only. Reduced motion turns it off. The terminal has no motion.

This adds the terminal layout and the glyph set within ADR 0041 D5 (D1 is the terminal runtime and sets no layout, so it is not amended). The printable-ASCII rule of ADR 0041 D5 stays. Every glyph above is printable ASCII.

### D5. Interaction model and the shared keymap

There is one keymap (`console/client-core/src/keymap.ts`) and one command list for both clients. The help overlay (F1, or leader `h`) prints `keymapLines`.

Existing keys (plan F5): palette Ctrl+K, sessions Ctrl+O, new Ctrl+G, help F1, tabs Alt+T, W, N and P, and leader Ctrl+L.

New actions:

- jump to session N with leader `1` to `9`;
- fold or unfold the focused block with leader `f`, and all blocks with `/tools`;
- move the block focus with leader `[` (previous block) and `]` (next block). j and k are tabs (checked 2026-12-30);
- copy the focused block as text with leader `c`. The web uses the Clipboard API, started by the user only. The terminal does not use OSC 52 (ADR 0041 D5). It shows the block for a manual copy.

PageUp and PageDown scroll the transcript. The mouse is secondary: every mouse action has a key and a palette row.

The leader keys above are the plan's choice. A clash check against `keymap.ts` belongs to slice T2.

### D6. Bundle policy (amends the ADR 0040 bundle-budget note of 2026-12-23)

Each showcase screen (Replay, Runs, Security) loads with a dynamic `import()`, with fixed literal paths. The fixed paths keep the Trusted Types and CSP checks valid. The lazy chunks follow ADR 0040 D6 (the Trusted Types and CSP allow list).

The budgets are two numbers, set by the owner (answer 3 in the owner answers):

- an entry chunk of 92 KB gzip (U, owner choice);
- a total of 100 KB of JS (U, owner choice).

The current JS budget is 94 KB (V). The current build size is (U) (see Context). Slice W0 measures a build first, and confirms these numbers before any raise. The bundle script finds the entry chunk from `dist/index.html`; a missing entry is a failure, not a skip. A raise needs an owner decision, recorded in the pull request and in the history note of `check-bundle-size.mjs` (ADR 0040 Status note, 2026-12-23).

The `tt-build`, `trusted-types` and `csp` specs run over every chunk.

### D7. Stages, hours and owner gates

The work has two stages. Hours are estimates (U). Each slice stops at 150 percent of its hours (ADR 0039 D9).

| Slice | Content | Hours (U) |
|---|---|---|
| 21.22a | This record | 2 |
| 21.22b T1 | `design-tokens.ts`; terminal `colors.ts` reads it; token-contrast test | 2 |
| 21.22c T2 | Terminal left sidebar (sessions 1 to 9, tabs), leader `b`, bottom status line | 3 |
| 21.22d T3 | Terminal tool blocks: glyphs, durations, leader `f`, `[` and `]` | 3 |
| 21.22e T4 | Start screen (empty state, key hints, recent sessions) and help overlay | 2.5 |
| 21.22f T5 | Theme roles polish, dark and light | 1.5 |
| Gate 1 | The owner looks at `make tui` against the look checklist | |
| 21.22g W0 | Showcase screens as lazy chunks; entry and total budgets in the bundle script | 3 |
| 21.22h W1 | Routes: `#/` workspace, aliases kept | 2 |
| 21.22i W2 | Workspace layout: sidebar, transcript, composer, status bar, no page scroll | 6 |
| Gate 2 | The owner looks at `make app-web` (screenshots S1 and S2) | |
| 21.22j W3 | Centred connect prompt | 1.5 |
| 21.22k W4 | Web blocks: glyphs, diff and table blocks, focus rings, empty and error states | 4 |
| 21.22l W5 | Key parity: jump N, fold, block focus, help overlay | 3 |
| 21.22m W7 | Recorded data section; showcase opens in the main pane | 2 |
| 21.22n W6 and W8 | Screenshot baselines; README, demo script, architecture page | 4 |

(W0 may run before Gate 1; it touches no layout.)

The terminal stage (T1 to T5) is 12 h (U). The web stage (W0 to W8) is 25.5 h (U). The slices total 37.5 h, plus 2 h for this record, which is 39.5 h (U).

Order (owner answer 5): T1 and W0 run first, in parallel. Then T2 and T3, in parallel, since they touch different files. Then T4 and T5. Then Gate 1. Then W1 and W2. Then Gate 2. Then W3, W4, W5 and W7 in lanes. W6 and W8 come last, and may slip past 2027-01-04 (the end of the doubled agent limits, U, owner statement). At most 3 lanes run at once.

Gate 1 comes before any web layout. The owner ticks the look checklist at Gate 1 and at Gate 2.

#### Amendment 1 (2026-12-30, the owner's word)

Owner words (2026-12-30, verbatim): "Let's break this plan that we are executing as phases and add a review phase in between for me to review. Let's have 3 review phases planned with development and testing phases".

This amendment replaces the two stages of the table above with three phases. Each phase has a build, a test phase, an owner review and a fix buffer. The table, the order paragraph and the Gate 1 and Gate 2 wording above stay as written. Where they say "Gate 1" read "Review 1", and where they say "Gate 2" read "Review 2". Review 3 is new. The owner may reject a phase. The next phase then does not start.

| Phase | Build (slice, status, hours (U)) | Test phase (hours (U)) | Owner review | Fix buffer (hours (U)) |
|---|---|---|---|---|
| A Terminal | T1 (done, #532) 2; T3 (done, #534) 3; T2 (in merge, #535) 3; T4 start screen and help overlay 2.5; T5 theme polish 1.5, including a lighter dark-muted colour that passes AA 4.5:1 (the current value is 3.98:1, the owner's figure) | 2: hostile and failure cases; real tmux captures at 80, 120 and 140 columns; full cloud `make verify` | Review 1: `make tui`; checklist items 1, 3, 4, 5, 6, 8, 9 | 3 |
| B Web workspace | W0 (done, #533) 3; W1 routes 2; W2 layout 6; W3 centred connect prompt 1.5 | 2: browser tests; axe in both themes; screenshots S1 and S2, made on CI | Review 2: `make app-web`; checklist items 1, 2, 3, 4, 8, 9 | 3 |
| C Web complete | W4 web blocks 4; W5 key parity and help overlay 3; W7 Recorded data section 2; W6 and W8 4 | 2.5: full browser suite; bundle check; demo-script walk; cloud `make verify` | Review 3 (final): all 9 checklist items; items 5, 6, 7 are judged for the first time; screenshot S3; then Milestone 1 sign-off | 3 |

Totals (U): the slices are 37.5 h, and 21.22a (this record) is 2 h, so 39.5 h. The test phases are 6.5 h (A 2, B 2, C 2.5). The fix buffers are 9 h. The total is 55 h. Each slice and each buffer stops at 150 percent of its hours (ADR 0039 D9).

Each review gives the owner these items:

- the exact commands to run;
- the checklist items to judge;
- the captures or screenshots to look at;
- the known gaps and the decisions needed;
- two answer forms: "accept", or a numbered change list.

Review contents:

- Review 1 (`make tui`): items 1, 3, 4, 5, 6, 8, 9. The captures from test phase A. Items 2 and 7 are not judged yet, because the web face is not built.
- Review 2 (`make app-web`): items 1, 2, 3, 4, 8, 9. Screenshots S1 and S2, made on CI. Items 5, 6, 7 are not judged yet.
- Review 3 (final): all 9 items, with items 5, 6, 7 judged for the first time. Screenshot S3 (the Replay showcase in the workspace, dark and light). The commands are `make tui`, `make app-web`, and the CI screenshot job. Then the Milestone 1 sign-off.

Answer forms, for each review:

- "accept": the owner accepts the phase.
- A numbered change list: the fix buffer (3 h) works through the listed changes.

A rejected phase stops the plan. The next phase does not start.

### D8. Not decided here

- The real model.
- MCP packaging.
- A desktop wrapper. ADR 0042 D1 stands.
- A public deployment.
- The pairing-code handover (see D2).
- Saved pane state. Pane sizes and collapse state live in memory only. They are not saved, because the only write allowed is the owner decision marks (ADR 0045).

### D9. Clean room

Ideas only come from OpenCode. The ideas are: a session sidebar, a status line, folded tool blocks and a leader key.

No names, text, theme files, icons or code come from OpenCode. Each PR records its idea source and states that the code is ours (ADR 0043 D2, CLAUDE.md "Clean-room rule").

## Threat-model rows (planned, not yet in the file)

These rows land in the slice PR that creates their files. Until then, `docs/security/console-threat-model.md` does not change.

- Row 66 (planned): the new layout slots (sidebar titles, tabs, status bar and help) render through `SafeText` or text nodes. Source scans cover the new files.
- Row 67 (planned): a lazy chunk lies outside the Trusted Types allow list, or outside the CSP `script-src 'self'`.
- Row 68 (planned): focus confusion. An overlay or a collapsed pane leaves the focus where Enter sends a message to the wrong session, or saves a mark.
- Row 69 (planned): committed screenshots hold fixture data only. The repository is public.
- Row 12 update (planned): the restyled connect prompt still has no form element.

Sonnet security review points (plan section 6):

- no `innerHTML`, and no `<Dynamic>` chosen by data;
- no storage API for pane state;
- copy is user-started, and there is no OSC 52;
- dynamic imports use fixed literal paths;
- the screenshot content is fixture data only;
- the route parser still writes only fixed strings, or ids that pass `ID_RE`.

## Consequences

Good:

- The landing page is no longer the first screen.
- The terminal and the web use one set of names, keys and tokens.
- The owner can check one design against one checklist.

Given up:

- Pane state is lost on reload.
- The terminal stays ASCII-plain. It cannot draw richer shapes than the web.
- Six screenshots must be kept up to date.
- The bundle is split into chunks, with more checks to run.

Risks:

- The 16-colour question in D3 may change the token values.
- System monospace fonts differ between a laptop and the CI Chromium, so the S1 to S3 baselines are made on CI only; a font change on the CI image breaks them.
- Screenshots are made on the CI Linux image only. Local runs skip the compare. A skipped compare is not a pass, so CI must run it.
- The hours are estimates (U). A slice that passes 150 percent stops for an owner decision.

## Look checklist

The owner checks these nine items at Gate 1 (`make tui`) and at Gate 2 (`make app-web`):

1. It opens on a session, not on a page.
2. The page does not scroll.
3. One composer is at the bottom.
4. The status bar shows the model, the mode, the cost and the context.
5. Tool blocks are folded by default, with a glyph and a time.
6. Everything is reachable by a key, and F1 lists every key.
7. The terminal and the web use the same names and keys.
8. Dark and light both pass WCAG AA.
9. The workspace has no marketing text.

Screenshots to compare:

- S1: the empty workspace (Gate 2).
- S2: a session with folded and open tool blocks, and the palette open (Gate 2).
- S3: the Replay showcase inside the workspace, in dark and light (slice W7).

## Exit

The plan does not set an Exit. This follows from the slices: each slice is one PR, so a slice is removed by reverting its PR, in reverse order. The only write stays the owner decision marks, so no data changes.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Does the new shell widen the attack surface? | No new route answers without the token. Fixed literal chunk paths. Text nodes only. Fixture screenshots only (threat rows 66 to 69, planned) |
| Cost Optimization | What does it cost to build and keep? | $0. About 37.5 h plus 2 h for this record = 39.5 h of build (estimate, U) |
| Reliability | Can the two clients drift apart? | One keymap, one command list and one token module (D3, D5) |
| Operational Excellence | Can one person keep it? | Six screenshots and one bundle script to keep; slices are small PRs |
| Performance Efficiency | Is the bundle still small? | Entry chunk and total budgets (D6); sizes are (U) until W0 measures |
| Sustainability | Does anything run while idle? | No |

## Owner answers

Owner answers of 2026-12-30, from section 9 of the plan:

1. The signs that make it feel like OpenCode. The owner chose one sign: **"Opens on a session"** (the first screen is the workspace, not a landing page). The owner chose no other sign from the list. The other signs (the terminal and the web feel the same, the keyboard leader key, the sidebar with a composer) stay in the plan as the recommended design. They are not recorded as the owner's own priority. The owner confirms the order at Gate 1 and Gate 2.
2. Scope: option C, the terminal first and then the web, in one ADR (0050). This is the recommended answer. The owner chose option C earlier, and did not object to this answer.
3. Bundle budget: an entry chunk of 92 KB gzip, and a total of 100 KB of JS. This is the recommended option (i). W0 confirms the numbers with a measured build before any raise.
4. Replay: a "Recorded data" section in the sidebar, plus palette commands. The section opens in the main pane, and the step 21.5 design is kept. This is the recommended option (i).
5. Order: T1 and W0 first, in parallel, then the rest. This is the recommended option (ii). Gate 1 still comes before any web layout.
6. Token handover: paste-only now. The one-time pairing code stays undecided. This is the recommended answer, and the owner did not object.

In short: answer 1 is the owner's choice of one sign. Answers 3, 4 and 5 were dialog answers: the owner picked the recommended option. Answers 2 and 6 were not asked as dialog questions. They were taken as recommended and the owner did not object.

## Acceptance evidence

Status: **Accepted** (2026-12-30), design stage. Phase A built and tested 2026-12-30; Review 1 pending. Built so far: T1 (#532), T2 (#535), T3 (#534), T4 (#540), T5 (#539) and W0 (#533); test phase A (#541, #544). Amendment 1 of 2026-12-30 sets three phases with three owner reviews (D7).

| Claim | Evidence | State on 2026-12-30 |
|---|---|---|
| Owner words, verbatim (the rejection, and "Go with C, start the design plan") | the plan, section 1; quoted in Context | done 2026-12-30 (quoted) |
| Opus plan | [the plan](../plans/2026-12-30-console-product-shell.md), 2026-12-30 | done 2026-12-30 |
| Owner answers 1 to 6 | "Owner answers" in this record, from plan section 9 | done 2026-12-30 (answer 1 is the owner's choice. Answers 3, 4 and 5 were dialog answers: the owner picked the recommended option. Answers 2 and 6 were not asked as dialog questions. They were taken as recommended and the owner did not object.) |
| Status lines in 0040 and 0041 | `docs/adr/0040-console-frontend-stack.md` and `docs/adr/0041-console-terminal-client.md`, Status (one line each) | done 2026-12-30 (#531) |
| Row in the status table, and a Proposed record block | `docs/adr-status.md` | done 2026-12-30 (#533) |
| Target of the 0040 amendment (D2 is "Components" in the file; the bundle budget is a Status note) | the Sonnet review of this record | done 2026-12-30 (the targets were corrected: the bundle-budget note, D2 for new components, D3) |
| Sonnet review of this record | review of the written record | done 2026-12-30 (CHANGES; six findings applied) |
| Owner says "I accept" | owner word | done 2026-12-30 ("I accept ADR 0050") |
| Amendment 1: three phases and three owner reviews | owner words of 2026-12-30; the plan, section 7 "Phases and reviews (Amendment 1)"; D7 "Amendment 1" of this record | done 2026-12-30 (owner words) |
| Phase 21.22 in `Phases.md` (added when the owner accepts) | `Phases.md` | done 2026-12-30 (#533) |
| Slices T1 to T5 and Review 1 | `design-tokens.ts` and a token-contrast test (`make core-test`); a test that design-tokens.ts imports no DOM or Solid module (client-core is shared by web, terminal and run-cli); terminal tests; sidebar keyboard tests; `hostile.test.tsx` new slots; `timeline.test.tsx` and an ASCII assertion; help lists `keymapLines`; the owner looks at `make tui` against the look checklist | T1 (#532), T2 (#535), T3 (#534), T4 (#540) and T5 (#539) done. Review 1 pending the owner; pack: [Review 1, the terminal](../guides/review-1-terminal.md) |
| Slices W0 to W2 and Review 2 | bundle check with the new budgets; `tt-build`, `trusted-types` and `csp` specs over every chunk; `route.test.ts`; the 14 hash specs; keyboard and axe specs in both themes; screenshots S1 and S2; the owner looks at `make app-web` | W0 (#533) done. W1, W2 and Review 2 pending |
| Slices W3 to W8 | `connect.spec.ts` unchanged and green; `tools.spec.ts`; `hostile.spec.ts`; `keyboard`, `leader` and `keymap` specs; `replay`, `runs` and `security` specs; screenshot S3; the CI screenshot job; docs links | pending |
| Test phase A (Amendment 1) | hostile and failure cases; real tmux captures at 80, 120 and 140 columns; full cloud `make verify` | done (#541, #544: 41 whole-client tests, findings F-1 to F-9, F-1 to F-8 fixed; captures). The full cloud `make verify` is not run yet (the owner has not said go) |
| Test phase B (Amendment 1) | browser tests; axe in both themes; screenshots S1 and S2 made on CI | pending |
| Test phase C (Amendment 1) | full browser suite; bundle check; demo-script walk; cloud `make verify` | pending |
| Review 3, final (Amendment 1) | the look checklist, all 9 items, with items 5, 6, 7 new; screenshot S3; Milestone 1 sign-off by the owner | pending |
| Threat rows 66 to 69 and the row 12 update | `docs/security/console-threat-model.md`; `make threat-model-check` (in the slice PR that creates each file) | row 66 done (#535); rows 67 to 69 and the row 12 update pending |
| Hours (39.5 h, U) and the 150 percent stop per slice | the slice PRs; ADR 0039 D9 | pending |
| Bundle budgets (92 KB entry, 100 KB total, U) | W0 measured build; `check-bundle-size.mjs` history note | W0 measured 2026-12-30: entry 82.36 KB, total 98.82 KB, CSS 5.82 KB (#533). After the terminal slices (Phase A, 2026-12-30) the web JS total is 99.03 KB of the 100 KB budget, so the headroom is 0.97 KB. The cause of the 0.21 KB rise is not checked. A budget decision is needed before Review 2 (plan, Phases and reviews) |
| Terminal colour depth (16-colour or hex) decided before T1 | owner or Sonnet review | done 2026-12-30: hex as today (colors.ts already uses hex); no 16-colour fallback; the Sonnet review of this slice confirms |
| Idea source and clean-room statement in each PR | the PR description (ADR 0043 D2) | pending |

## Amendment 2 (2026-12-31)

Status of this amendment: **Accepted** (2026-12-31), design stage. The owner answered "I accept Amendment 2" on 2026-12-31 after the Opus plan and two Sonnet reviews of the record. The record above stays Accepted (2026-12-30).

Plan: [the plan](../plans/2026-12-31-console-three-layers-cli.md), 2026-12-31. Marks: (U) unverified. The facts are in the plan, section 2.

Owner words (2026-12-31, verbatim):

> "accept Review 1. But I am going to feed the designs and concepts to build on. Let's start with CLI firstly. I mean, I will read the document https://opencode.ai/docs/cli/ and we will implement only the CLI features and functionalities for now. Let's alter the defined plan with PR that we created yesterday to the feature by feature development now, We will focus on building three layers for Cerberus: 1. Terminal Client - It owns Theme, keybinds, input, tabs, alerts, diffs - ~/.config/cerberus/cli.json 2. Background server - it owns Sessions, agents, models, permissions, tools, plugins, MCP - ~/.config/cerberus/cerberus.json(c) and project cerberus.json(c) 3. Extension points - Plugins, SDK, HTTP API, client library - @cerberus/plugin, @cerberus/client, /openapi.json. Let's connect two different clients (TUI and desktop) to the same server. This is why CLI settings live in cli.json and agents, model, and permission settings live in cerberus.json. Let the docs state this split in the CLI intro page."

Owner answers of 2026-12-31: Milestone 1 is "just CLI local". A small local Ollama model makes the calls for testing. The first commands are `serve` and `attach`.

## Context

Review 1 (the terminal) was accepted on 2026-12-31. The owner asked to change direction. The owner chose a CLI first milestone, built one feature at a time. Phase B must not start. The web comes later, on AWS.

This amendment changes D7 of Amendment 1 and adds D10 to D16. Facts and options are in the plan.

### Change to D7 (Amendment 1)

Web Phases B and C are paused, not cancelled. Reviews 2 and 3 move with them. Phase A's fix buffer is closed by the owner's acceptance. F-9 (masking) stays a separate item. It must be fixed before Milestone 1 closes, because real model text now reaches the screen.

### D10. Three layers

1. **Terminal client.** It owns the theme, keybinds, input, tabs, alerts and diff display. This is `console/tui` and the display parts of `console/client-core`.
2. **Background server.** It owns sessions, agents, models, permissions, tools, plugins and MCP. This is `console/cerberus_investigator`.
3. **Extension points.** `@cerberus/plugin`, `@cerberus/client` (the future name of the API part of client-core) and `/openapi.json`. These are design only. Nothing is built or published here.

A client never reads `cerberus.json`. The server never reads `cli.json`.

### D11. Config split

1. **Client config.** `$XDG_CONFIG_HOME/cerberus/cli.json` or `cli.jsonc`. The default folder is `~/.config/cerberus/`. It holds the theme, `keys`, `keys.leader`, and later client-only keys.
2. **Server config.** The global file `~/.config/cerberus/cerberus.json(c)`, and a project file `cerberus.json(c)`. The project file is searched upward from the start folder. The search stops at the git root. With no git root, the search stops at the start folder.
3. **Precedence, low to high:** defaults, the global file, the project file, then server start flags. Objects deep-merge. Arrays and scalars replace.
4. **JSONC** (comments and trailing commas) in both files. Each side has a small parser, with shared test fixtures: TypeScript in client-core, Python in the server. No new dependency. If `x.json` and `x.jsonc` sit in one folder, that is an error. The error names both files.
5. **Project trust.** A project file may only make settings stricter. It may narrow permissions, pick a model, or pick a default agent. A project file may pick a model only from the entries that the global file allows. It may not set the scope, add a plugin, MCP, shell or provider. It may not widen a permission or point outside the project. A key that loosens a setting is an error. A project file is read with an allowlist. Any key not on the allowlist is an error, not a warning. The allowlist holds only the strict-only keys of this item.
6. **Bad files.** The client falls back to the defaults and shows a one-line notice (today's rule). The server stops at start and prints the path and the reason. The defaults are the strictest settings.
7. **Reserved keys.** Keys for gated functions are rejected with "gated by ADR 0043 D3": plugin, mcp, shell, edit, provider and share. The `provider` key opens only for the `ollama` sub-key, and only after ADR 0051 is accepted.
8. **Limits.** `cli.json` is 4 KB. `cerberus.json` is 16 KB. Unknown keys warn on the server, except in a project file, where they are errors (D11.5). The client ignores them.
9. **Secrets.** Loaders reject keys named `token`, `key`, `secret`, `password` and `apiKey`. No `{env:...}` or `{file:...}` substitution in v1.
10. **File modes.** The server refuses a config file (global or project) that is group-writable, world-writable, or owned by another user. The check follows the style of `house_rules.py:93`.
11. **Error text.** Config errors print the file path and the key name. They never print the value.

### D12. Migration and state

With no `cli.json(c)`, the client reads `~/.cerberus/console.json`. It shows a one-line notice with the copy command. Nothing writes or moves the file automatically. ADR 0045 allows one write only. The fallback is removed one release after 0.1.0 (owner choice O6). The token, sessions, decision marks and house rules stay in `~/.cerberus/`, unchanged.

### D13. One server, many clients

The HTTP API (`/api/inv/*` and `openapi.json`) is the only contract. A client imports no server code.

- The server binds 127.0.0.1 only. Bind host is not a config key.
- Every client uses the bearer token from `~/.cerberus/console.token`, under the existing owner and mode checks.
- One live event stream and one running turn per session. A second stream or a second run gets "busy". The Ollama adapter is serial: one turn at a time on the whole server. A missing `serial` flag counts as serial.
- S4 either keeps this rule or changes it, and the slice card must say which. Two TUIs on one server mean two different sessions, or one writer plus a refused second stream. Only an S4 decision can change this rule.
- Serving `/openapi.json` is design only here.
- The TUI and the desktop are the two named clients. The web is a later third client.
- The desktop is NOT built. ADR 0042 D1 and ADR 0050 D8 stand until a new record.

**The shared service (owner decision 1).** One background Cerberus server runs per user. It binds loopback only, and it uses the same token file and checks as `serve`. `service start` starts it. `service set disabled true` stops it and makes private servers the default. `service unset disabled` returns to the automatic use of the shared service. It starts nothing but the Cerberus server. It ends when stopped. There is no systemd unit and no start at reboot in this amendment (owner choice O13, default: none). A second start finds the running server (lock file) and does not start another. `--server` refuses any URL that is not loopback (`http://127.0.0.1:<port>` or `http://[::1]:<port>`). S4b needs the card check and a Sonnet security review.

Shared service rules (a to f):

a. A `--standalone` server uses its own new state folder: its own lock, its own token file, its own port, and mode 0700. It never reads or writes the shared service's token, lock or port record. It ends when its client ends. S4c needs a private folder, so it does not wait on O12. The CLI creates the folder under a per-run temp name.

b. The running server writes its port to a file in the state folder (mode 0600, `O_NOFOLLOW`, owner check, the same as the token). A client trusts that file only if the owner and mode checks pass and the port answers on loopback. A file whose port does not answer is stale. A client ignores it, never deletes it, and the lock decides.

c. `service set disabled true` stops only the shared service. It never stops a `serve` or `--standalone` server. It is the owner's switch; a client never flips it. The flag lives in a small state file in `~/.cerberus` (mode 0600, `O_NOFOLLOW`, owner check). Only `service set disabled true` and `service unset disabled` write that file. It is not in `cli.json` or `cerberus.json`: the owner writes those files by hand, and no command of ours rewrites them. A switch that a command flips is runtime state, so it belongs in the state folder. This is owner choice O14 (default: the state file).

d. The shared service is per user. Its state folder, token and port file are mode 0600 or 0700 and owner-checked. A client refuses a token, lock or port file owned by another user. The service has an idle limit and a hard maximum lifetime (values chosen in the S4b card). `service start` prints that it started and where it listens.

e. `--server` accepts only the literal forms `http://127.0.0.1:<port>` and `http://[::1]:<port>`. A hostname such as `localhost` is refused. The client follows no redirect and sends the token only to the URL given. A response from another host or port is an error. The token is never sent to a URL that fails the loopback check.

f. Clients of the shared service share the one server-wide slot for serial adapters. A second client gets "busy".

### D14. CLI slices, one feature at a time

The loop for each slice:

1. The owner reads one section of the OpenCode CLI docs.
2. The main session writes a card: the command, the flags, the owner's look, the test, and the gate touched.
3. Haiku builds. Sonnet tests. Sonnet reviews. A pull request opens. The owner gives the merge word.
4. The PR body names OpenCode as the idea source, and says the code is ours (ADR 0043 D2).

Page 1 of the OpenCode docs: https://opencode.ai/docs/cli/ (read by the owner). Classes:

- **Open now** (fake model, or Ollama once ADR 0051 is accepted; no new write): TUI (exists), `<directory>` (project folder for the project `cerberus.json`), `run`, `--server` (loopback only), the shared service (`service start`, `service set disabled true`, `service unset disabled`), `--standalone`, `mini`, `debug paths`.
- **Out of scope:** `uninstall` (nothing is distributed). The web (paused).

`mini` uses only the same HTTP API and the same token as the TUI. It adds no server power and no new write. It uses the same masking and hostile-text rules, and the same key names and command names as the TUI.

Reserved, not on this page, no slice planned (they came from memory of an older docs layout): session list, models, stats, export, import, auth, mcp, agent create, github, pr, acp, share, upgrade. Each comes with its own docs page when the owner reads it. Gates stay: import and stats need a card check (import must write only inside the session store, with the existing caps, without widening ADR 0045 D1; stats must read only aggregates). Auth and any live cloud model are gated by ADR 0039 D8 and ADR 0041 D6. Mcp, agent create, github, pr, acp and share are gated by ADR 0043 D3, and each needs its own record.

### D15. Milestone 1 and the web

Milestone 1 is redefined as "local CLI". It closes when the owner reviews the CLI slices S4 to S6b and the slices the owner picks. Web Review 3 no longer closes it.

Release 0.1.0 (PR #464) stays a draft. Its scope becomes "local CLI with the fake model and Ollama". Release notes and the tag text are updated after acceptance. The name "Acheron" and version 0.1.0 are kept (owner choice O8).

Review 3 and Phases B and C move to a later web milestone. The web is out of scope now. The owner plans to run it on AWS. That is a separate future record. It must deal with the $20 budget and $0 idle (ADR 0037). This amendment says only that the web is a later third client of the same HTTP contract.

### D16. Ollama pointer

A local Ollama model is a second provider. It gets its own record, **ADR 0051 "Local model provider (Ollama), test use"**. That record is not written here. Its step is S5a: an Opus plan through `/decision`. This amendment only reserves the config keys and points to ADR 0051.

Rules proposed for ADR 0051 (intent only, not decided here):

1. **Local only.** The URL must be `http://127.0.0.1:<port>` or `http://[::1]:<port>`. Any other host, `https`, or a redirect away from loopback is an error. No AWS credentials are read or passed.
2. **No new power.** The same read-only, aggregates-only allowlist as the fake model (ADR 0039 D1 and D4, `allowlist.json`). No shell, no file edit or write, no MCP, no plugin. It never writes.
3. **Output is hostile text.** The same masking (ADR 0024, 21.11b) and hostile-text rendering (ADR 0040 D2 and D6, ADR 0041 D5). No raw HTML or markdown.
4. **Data.** Synthetic or replay fixture data only, by default. Real incident or engagement data only if the owner decides for each session (O10).
5. **Off by default.** It runs only if the global `cerberus.json(c)` turns it on. A project file cannot turn it on. It is not in the container image, a public demo, or the evaluation.
6. **Label.** "local test model, not evaluated" appears in the status line and in exports.
7. **Caps unchanged.** The cost meter shows $0.
8. **Clean room.** Our own code calls the Ollama HTTP API. No new SDK (U).

Config, server side only: `provider.ollama` with `enabled` (default false), `url` (loopback only), and `model` (a name from an allowlist that the owner writes in the same global file). A project file may pick only a model that the global file allows. `cli.json` never holds a provider setting.

ADR 0051 decides whether the real-model gate (ADR 0039 D8, ADR 0041 D6, which says any real model call) applies to a local model. Fact: 20.2 and 21.11b are merged (Phases.md:682, :780). The owner agreed (O9, 2026-12-31) that the gate counts as met for Ollama and that the Bedrock-only conditions do not apply. ADR 0051 records this decision.

Ollama is a generic-scope function (ADR 0043 D3: more than one provider is scope-gated); the generic scope never ships outside the laptop. Before the first Ollama call, the masking and hostile-text path must be in place, and the scope switch must be built.

## Consequences

Good:

- One config contract per layer.
- A safe default for project files.
- A working CLI after every slice.
- The desktop and the web can join later, at no cost to the server.

Given up:

- The web workspace, for now. Review 3, and Milestone 1 as first defined.
- Automatic migration.

Risks: scope creep through "one more command" (the D14 classes are the stop line); project-file trust bugs (Sonnet security review in S3); two JSONC parsers that disagree (shared fixtures); Ollama output injection (masking, no write tool); the busy behaviour is not yet checked (S4 proves it); a shared service that outlives the owner's intent (idle limit and hard maximum lifetime; S4b security review); a token or port file mix-up between the shared service and a private server (separate state folders).

Reversal triggers: a project file loosens a setting; a client reads `cerberus.json`.

Well-Architected: Security (project trust, secrets, file modes); Operational Excellence (clear config errors); Cost ($0).

## Owner choices and build steps

Owner choices O1 to O14: see the plan, section 8.

Build steps S0 to S8 (with S4b, S4c and S6b) and M1: see the plan, section 7.

## Acceptance evidence

| Claim | Evidence | State on 2026-12-31 |
|---|---|---|
| Owner words and Review 1 acceptance | owner words, quoted above | done 2026-12-31 (quoted) |
| Owner answers Q1 and Q2 | plan section 11 | done 2026-12-31 |
| Owner accepts Amendment 2 | owner word | done 2026-12-31 ("I accept Amendment 2") |
| Plan | [the plan](../plans/2026-12-31-console-three-layers-cli.md) | done 2026-12-31 |
| Phases updated (S0) | `Phases.md` (step 21.23 added; `checkpoint.md` is written by `/end-day`) | done in this PR |
| CLI intro page (S1) | `docs/guides/cli.md` (written in this PR) | done in this PR |
| Config loaders (S2, S3) | client-core tests; server pytest; Sonnet security review | pending |
| ADR 0051 (S5a) | `docs/adr/0051-*` (written as Proposed in a separate PR; the number is for Ollama only) | pending the owner's "I accept ADR 0051" |
| OpenCode docs page 1 read by the owner | owner words; D14 page 1 list | done 2026-12-31 |
| S4b shared service (`service start`, `disabled` flag, loopback `--server`) | tests: lock file, second start, non-loopback URL refused; card check; Sonnet security review | pending |
| S4c `--standalone` | tests | pending |
| S6b `mini` | owner review of `mini`; card check | pending |
| S7 `debug paths` | tests | pending |

## How to review

1. Read D10 to D16 in this amendment.
2. Read O1 to O14 in the plan, section 8.
3. Answer one of two ways: "accept Amendment 2", or a numbered change list.
