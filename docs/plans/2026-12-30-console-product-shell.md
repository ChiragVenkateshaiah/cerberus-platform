# Plan: ADR 0050, the Cerberus Console as a product (workspace first, one design language)

Date: 2026-12-30. Planned by the Opus decision agent. Owner answers are in section 9.
Status of the record this plan leads to: Proposed.

## 1. Question

How do we make the Cerberus Console feel like one product, as OpenCode does, and not like a service website? The
owner rejected the current web console on 2026-12-30 and chose option C: polish the terminal client first, then build
a new web shell. The design must be fixed before any code. The doubled agent limits end on 2027-01-04.

Owner words (2026-12-30, verbatim): "I console is not satisfactory. I asked you to take the features and UI/UX from
OpenCode. I want a product like OpenCode. But I got web application which is more like a service website than a
product in itself." Then: "Go with C, start the design plan". The owner also said an earlier design (the Replay
showcase, step 21.5) was good and was planned to be iterated: it stays as a showcase part.

## 2. Facts

- F1. The web default route is `#/replay`; any unknown hash also opens it. The investigator is at `#/investigator`
  (`console/web/src/route.ts`).
- F2. The web shell is a header with the title and section buttons, one scrolling `main` and a footer
  (`console/web/src/shell.tsx`). The investigator is a centred column (`max-w-4xl`) with a row of buttons
  (`console/web/src/app.tsx`). It has no sidebar, no fixed composer and no status-bar layout.
- F3. The terminal client already has a top line, a tabs bar, the timeline and a side panel that shows only at
  `WIDE_COLUMNS`. Panels open below the timeline (`console/tui/src/app.tsx`). Tool blocks show as
  `tool <name> <status>, <time>` with an accent left border (`console/tui/src/timeline.tsx`).
- F4. Colours: the terminal has 4 roles (TEXT, DIM, ACCENT, ERROR) per theme (`console/tui/src/colors.ts`). The web
  uses Tailwind gray classes and a few CSS values (`console/web/src/styles.css`). No web fonts. The two clients share
  no colour-token module.
- F5. Shared today in client-core: the theme names `dark` and `light`, the keymap and help lines (`keymap.ts`: palette
  Ctrl+K, sessions Ctrl+O, new Ctrl+G, help F1, tabs Alt+T/W/N/P, leader Ctrl+L), the reducer, meters, findings,
  rules and marks.
- F6. The terminal hostile-text rule: no string handed to the renderer may hold a byte outside printable ASCII and
  newline (ADR 0041 D5). So any state glyph in the terminal must be ASCII.
- F7. Bundle: the JS budget is 96256 B (94 KB); each raise needs an owner decision
  (`console/web/scripts/check-bundle-size.mjs`). The 2026-12-26 build in `dist/` measures 95317 B gzip -9 (93.08 KB).
  The README says 92.75 KB; a recent lane measured 93.67 KB. The size of current `main` is UNVERIFIED by the planner:
  W0 measures it first. The code has no dynamic `import(`: the Replay, Runs and Security screens are in the main
  bundle (`shell.tsx`); their sources are about 53 KB raw.
- F8. Token handover: the server writes `~/.cerberus/console.token` with mode 0600 and makes a new token at each
  start. The terminal reads the file under ownership and mode checks (threat row 10). The web keeps the token in
  memory only (threat row 12). No route answers without the token (row 3).
- F9. The threat model has 65 rows.
- F10. Fourteen e2e specs name the `#/replay` or `#/investigator` hashes. `docs/guides/demo-script.md` opens
  `#/investigator`. The e2e suite has no `toHaveScreenshot` today.
- F11. Step 21.5 (design pass: themes, empty and error states, video-ready) is done (#304). The next free Phase 21
  number is 21.22.
- F12. ADR 0040 D2 allows OpenCode layout ideas. ADR 0043 D2 is the stricter clean-room rule: ideas only; no code,
  text, names, logos, icons, theme files or assets.
- F13. ADR 0042 D1: no desktop wrapper until both clients are done and a need the browser cannot meet exists.

## 3. Constraints

- Budget $20 a month and $0 idle (ADR 0037): all work is local and costs $0. Nothing changes in `dev-compute` or
  `dev-standing`.
- Fake model only (ADR 0039 D8 as amended by ADR 0041 D6).
- Read-only and aggregates only (ADR 0039 D1, ADR 0043 D4). The only write stays the decision marks (ADR 0045). So
  pane sizes and collapse state are NOT saved: they live in memory.
- Hostile text stays text only (ADR 0040 D6, 0041 D5). Trusted Types stays. Each dialog, menu and list needs keyboard
  tests.
- No credentials in the clients. The web token stays in memory and never goes in the URL.
- The data flow stays: loopback `/api/inv/*`, client-core stores, no server rewrite.
- ADR 0039 D9: a step that passes 150 percent of its hours stops for an owner decision.
- ADRs amended by name: the ADR 0040 bundle-budget note of 2026-12-23 (bundle policy), D2 (new shell components; the default screen in the notes on D7 and D9) and D3 (client-core
  gains a design-token module that holds data, not components). ADR 0041 gets an "Amended by" note (the real target is D5; D1 is the terminal runtime) for the
  layout and the ASCII glyph set; D5 is not weakened.

## 4. Options

- **A. Restyle in place.** Keep the routes and the landing page. About 10 h. It gives up what the owner asked for.
- **B. Workspace-first, one product, staged (terminal, then web).** client-core gains design tokens; the terminal gets
  a sidebar, a status line, tool blocks, a start screen and a help overlay; the web opens on a session workspace and
  Replay, Runs and Security become a "Recorded data" section loaded on demand. About 40 h (U).
- **C. Web shell first, terminal later.** Fastest visible change in the browser, but against the owner's order and the
  tokens would fit the terminal badly (ASCII rule).
- **D. A separate new web app.** Clean start, but gives up the 37 e2e specs and the hash routes, and two web builds.

## 5. Recommendation

B (the owner's choice C). It is the only option where both clients share names, keys and tokens. Tokens defined first
in the terminal must fit ASCII and 16-colour limits, and the web can draw richer shapes from the same roles. The
landing page is kept as a showcase page, not deleted.

Settled points:

1. **Product definition.** Cerberus Console is an incident-investigator workspace on the owner's laptop. One product
   with two faces: the terminal (`make tui`) and the browser (`make app-web`). Both show the same sessions,
   transcript, composer, status line, commands and keys, on a local server that holds all credentials and caps. It
   opens on work (a session), not on a page about the product. It is not a website, a hosted service, a dashboard
   portal, a desktop app or (yet) a real-model agent.
2. **Information architecture.** It opens on the last session, or on an empty-workspace screen. Layout: a left sidebar
   (sessions with filter and numbers 1-9, open tabs, a "Recorded data" section with Replay, Runs, Security); a central
   transcript; one composer fixed at the bottom; a one-line status bar (connection, model, mode, cost meter, context
   meter, version). The page does not scroll; only the transcript and sidebar lists scroll. The sidebar collapses
   (leader `b`) and has one fixed width of 28 cells (no resize in v1; the plan's three widths were dropped on 2026-12-30). The palette is an overlay at the top
   centre (Ctrl+K). Showcase pages open in the central pane with their 21.5 design kept; palette commands `/replay`,
   `/runs`, `/security` open them. Connect is a small centred prompt inside the workspace frame. Token handover
   (ADR 0041 D2, ADR 0040 D6, threat rows 3 and 12): allowed: the owner pastes the token (memory only); the terminal
   reads the 0600 file. Not allowed: the token in a URL or fragment, storage or a cookie; the server putting the token
   in the page HTML or in any route without the token; a launcher writing the token to the clipboard by default. A
   one-time pairing code would need a new server route and an amendment of ADR 0039 D3: not decided here.
3. **Visual language** (tokens in `console/client-core/src/design-tokens.ts`, read by both clients): colour roles `bg`,
   `surface`, `border`, `text`, `muted`, `accent`, `ok`, `warn`, `error`, `focus`, dark and light, every text and
   background pair passing WCAG AA (a token-contrast unit test). Type: system monospace for transcript, composer,
   status bar and tool blocks; the system UI face for sidebar and dialogs; sizes 12, 13, 14, 16 px; no web fonts.
   Density: rows 24 px, padding steps 4, 8, 12; terminal rows 1 cell. Shared ASCII glyphs: `[..]` running, `[ok]`
   done, `[!!]` failed, `[--]` cancelled, `+` folded, `-` open, `>` focused row. Tool blocks are folded by default and
   show one line: glyph, name, duration aligned right; unfolded they show arguments and result as text; a diff-like
   block is a text block with `+` and `-` prefixes and the `ok` and `error` roles; a table block is a monospace grid.
   Focus: a 2 px `focus` ring on the web, an accent `>` marker plus inverse row in the terminal. Empty and error
   states: one line saying what is wrong plus one next key. Motion: 120 ms opacity and fold only; reduced motion turns
   it off; the terminal has none.
4. **Interaction model.** One keymap (`keymap.ts`) and one command list for both clients; the help overlay (F1, leader
   `h`) prints `keymapLines`. New actions: jump to session N (leader `1`-`9`); fold or unfold the focused block (leader
   `f`; all blocks `/tools`); move block focus (leader `[` previous, `]` next; j and k are tabs, checked 2026-12-30); copy the focused block as text (leader `c`; web:
   Clipboard API write, user-started only; terminal: no OSC 52 per ADR 0041 D5, it shows the block for a manual copy).
   PageUp and PageDown scroll the transcript. The mouse is secondary: every mouse action has a key and a palette row.
5. **Terminal (stage 1), 12 h (U):** slices T1 to T5 (section 7; see Amendment 1).
6. **Web (stage 2), 25.5 h (U; see Amendment 1):** reuse the timeline, composer, palette, sessions, tabs, status, panels, dialogs,
   `safe.tsx` and all of client-core; new parts `workspace.tsx`, `sidebar.tsx`, `statusbar.tsx`, `block.tsx`,
   `help.tsx`. Routes: `#/` and `#/session/<id>` (id passes `ID_RE`) open the workspace; `#/investigator` is an alias of
   `#/`; `#/replay[/<id>]`, `#/runs[/<id>]`, `#/security` open the showcase page inside the workspace; any other hash
   goes to `#/`. The switch is direct, no flag; the aliases keep the 14 specs and the demo-script link working. Tests:
   keyboard specs for the sidebar, help overlay, pane keys and block focus; axe in both themes for the workspace, the
   connect prompt and a showcase page; `hostile.spec.ts` gains the sidebar, tab, status-bar and help slots. Visual
   regression: 6 Playwright `toHaveScreenshot` images (3 views x 2 themes), Chromium only, viewport 1280x800,
   animations off, `maxDiffPixelRatio` 0.01, fixture data only, committed under `console/web/e2e/__screenshots__/`,
   made on the CI Linux image (local runs skip the compare; a skipped compare is not a pass, so CI must run it). Bundle:
   a dynamic `import()` per showcase screen; W0 measures first.
7. **Staging:** section 7 (see Amendment 1 for the three phases and the three owner reviews).
8. **Decision record:** section 6.
9. **Not decided:** the real model, MCP packaging, a desktop wrapper (ADR 0042 D1 stands), a public deployment, the
   pairing-code handover, saved pane state.
10. **Success check** (agreed before code): the look checklist in the ADR outline.

## 6. ADR outline

**ADR 0050: Console product shell, workspace first, one design language for the terminal and the web.** Status:
Proposed, 2026-12-30.

- Context: the owner's words, F1 to F7 and F12; the 21.5 showcase is kept.
- Decision: D1 product definition; D2 information architecture and routes, with the token-handover allowed and not
  allowed lists; D3 design tokens in client-core as data (amends ADR 0040 D3: clients share logic and tokens, not
  components); D4 visual language and the ASCII glyph set (within ADR 0041 D5: layout and glyphs only;
  the printable-ASCII rule stays); D5 interaction model and the shared keymap additions; D6 bundle policy (amends the ADR
  0040 bundle-budget note of 2026-12-23: an entry-chunk budget plus a total-JS budget with the numbers from the owner answer, showcase screens loaded
  on demand); D7 stages, hours (U) and the two owner look gates, with ADR 0039 D9 per slice; D8 what is not decided; D9
  clean room: ideas only from OpenCode (a session sidebar, a status line, folded tool blocks, a leader key); no names,
  text, theme files, icons or code; each PR records its idea source (ADR 0043 D2).
- Consequences: the landing page is no longer the first screen; pane state is lost on reload; the terminal stays
  ASCII-plain; the two clients have one set of names; six screenshots to maintain; the bundle is split into chunks.
- Acceptance evidence: the look checklist passes on the 3 screenshots, ticked by the owner at each gate; keyboard and
  axe specs green; `hostile.spec.ts` and the terminal `hostile.test.tsx` cover the new slots; `tt-build.test.ts` passes
  over every chunk; the bundle check passes with the new budgets; `make verify` and CI green.
- Look checklist: 1. it opens on a session, not a page; 2. no page scroll; 3. one composer at the bottom; 4. status bar
  with model, mode, cost and context; 5. folded tool blocks with glyph and time; 6. everything reachable by key and F1
  lists it; 7. terminal and web use the same names and keys; 8. dark and light both pass AA; 9. no marketing text in the
  workspace. Screenshots to compare: S1 the empty workspace; S2 a session with folded and open tool blocks and the
  palette open; S3 the Replay showcase inside the workspace, dark and light.
- Threat-model rows (66 to 69, row 12 updated): 66 new layout slots (sidebar titles, tabs, status bar, help) render
  through `SafeText` or text nodes, source scans cover the new files; 67 a lazy chunk outside the Trusted Types allow
  list or the CSP `script-src 'self'`; 68 focus confusion (an overlay or collapsed pane leaves the focus where Enter
  sends to the wrong session or saves a mark); 69 committed screenshots hold fixture data only (the repo is public); row
  12 update: the restyled connect prompt still has no form element. THE ROWS LAND IN THE SLICE PR THAT CREATES THEIR
  FILES (`make threat-model-check` fails on a missing path): the ADR lists them as planned.
- Sonnet security review points: no `innerHTML` and no data-chosen `<Dynamic>`; no storage API for pane state; copy is
  user-started and has no OSC 52; dynamic imports use fixed literal paths; the screenshot content; the route parser
  still writes only fixed strings or ids that pass `ID_RE`.
- "Amended by" pointers: one-line Status notes in ADR 0040 and ADR 0041; a row in `docs/adr-status.md`.

## 7. Build steps (new Phases.md step 21.22, sub-steps a to n; added to Phases.md when the owner accepts the record)

| # | Slice | h (U) | Verify |
|---|---|---|---|
| 21.22a | ADR 0050 PR (Proposed) | 2 | Sonnet review |
| 21.22b T1 | `design-tokens.ts` in client-core; terminal `colors.ts` reads it; token-contrast test | 2 | `make core-test`; a test that design-tokens.ts imports no DOM or Solid module (client-core is shared by web, terminal and run-cli); terminal tests |
| 21.22c T2 | Terminal layout: left sidebar (sessions 1-9, tabs), leader `b`, bottom status line | 3 | sidebar keyboard tests; `hostile.test.tsx` new slots |
| 21.22d T3 | Terminal tool blocks: glyphs, durations, leader `f`, `[` and `]` | 3 | `timeline.test.tsx`; ASCII assertion |
| 21.22e T4 | Start screen (empty state, key hints, recent sessions) and help overlay | 2.5 | help lists `keymapLines`; keyboard tests |
| 21.22f T5 | Theme roles polish, dark and light | 1.5 | contrast test |
| Gate 1 | Owner looks at `make tui` against the checklist | | owner word |
| 21.22g W0 | Showcase screens as lazy chunks; entry and total budgets in the bundle script | 3 | bundle check (the script finds the entry chunk from `dist/index.html`; a missing entry is a failure, not a skip); `tt-build`, `trusted-types`, `csp` specs over all chunks |
| 21.22h W1 | Routes: `#/` workspace, aliases kept | 2 | `route.test.ts`; all 14 hash specs green |
| 21.22i W2 | Workspace layout: sidebar, transcript, composer, status bar, no page scroll | 6 | keyboard and axe specs; S1, S2 screenshots |
| Gate 2 | Owner looks at `make app-web` (S1, S2) | | owner word |
| 21.22j W3 | Centred connect prompt | 1.5 | `connect.spec.ts` unchanged and green |
| 21.22k W4 | Web blocks: glyphs, diff and table blocks, focus rings, empty and error states | 4 | `tools.spec.ts`, `hostile.spec.ts` |
| 21.22l W5 | Key parity: jump N, fold, block focus, help overlay | 3 | `keyboard`, `leader`, `keymap` specs |
| 21.22m W7 | Recorded data section; showcase opens in the main pane | 2 | `replay`, `runs`, `security` specs; S3 screenshot |
| 21.22n W6+W8 | Screenshot baselines; README, demo script, architecture page | 4 | CI screenshot job; docs links |

Total: 37.5 h plus 2 h for this record = 39.5 h (U). W0 may run before Gate 1; it touches no layout. Lanes (max 3): 2026-12-30 21.22a and T1; with the owner's order choice (section 9): T1 and W0 in
parallel first, then T2 and T3 in parallel (different files), then T4 and T5, then Gate 1; W1 and W2, then Gate 2;
2027-01-03 to 2027-01-04 W3, W4, W5, W7 in lanes; W6+W8 last (may slip past 2027-01-04). Each slice stops at 150
percent of its hours.

### Phases and reviews (Amendment 1)

Owner words (2026-12-30, verbatim): "Let's break this plan that we are executing as phases and add a review phase in between for me to review. Let's have 3 review phases planned with development and testing phases".

This amendment replaces the Gate 1 and Gate 2 stages of the table above. Gate 1 is Review 1, and Gate 2 is Review 2. Review 3 is new. The table above stays as the original record. The slice rows in it are the same slices, with the same hours.

| Phase | Build (slice, status, hours (U)) | Test phase (hours (U)) | Owner review | Fix buffer (hours (U)) |
|---|---|---|---|---|
| A Terminal | T1 (done, #532) 2; T3 (done, #534) 3; T2 (in merge, #535) 3; T4 start screen and help overlay 2.5; T5 theme polish 1.5, including a lighter dark-muted colour that passes AA 4.5:1 (the current value is 3.98:1, the owner's figure) | 2: hostile and failure cases; real tmux captures at 80, 120 and 140 columns; full cloud `make verify` | Review 1: `make tui`; checklist items 1, 3, 4, 5, 6, 8, 9 | 3 |
| B Web workspace | W0 (done, #533) 3; W1 routes 2; W2 layout 6; W3 centred connect prompt 1.5 | 2: browser tests; axe in both themes; screenshots S1 and S2, made on CI | Review 2: `make app-web`; checklist items 1, 2, 3, 4, 8, 9 | 3 |
| C Web complete | W4 web blocks 4; W5 key parity and help overlay 3; W7 Recorded data section 2; W6 and W8 4 | 2.5: full browser suite; bundle check; demo-script walk; cloud `make verify` | Review 3 (final): all 9 checklist items; items 5, 6, 7 are judged for the first time; screenshot S3; then Milestone 1 sign-off | 3 |

Order: build A, test A, Review 1, fix buffer A; then build B, test B, Review 2, fix buffer B; then build C, test C, Review 3, fix buffer C. Each phase starts only after the review before it. The 21.22a record (2 h) comes first.

Totals (U): the slices are 37.5 h, the record is 2 h, so 39.5 h. The test phases are 6.5 h. The fix buffers are 9 h. The total is 55 h. The 150 percent stop (ADR 0039 D9) applies per slice and per buffer.

Review packs. Each review gives the owner these items:

- the exact commands to run;
- the checklist items to judge;
- the captures or screenshots to look at;
- the known gaps and the decisions needed;
- two answer forms: "accept", or a numbered change list.

- Review 1: command `make tui`; items 1, 3, 4, 5, 6, 8, 9; the captures from test phase A. Known gaps: items 2 and 7 are not judged, because the web face is not built. The pack: [Review 1, the terminal](../guides/review-1-terminal.md).
- Review 2: command `make app-web`; items 1, 2, 3, 4, 8, 9; screenshots S1 and S2 from CI. Known gaps: items 5, 6, 7 are not judged yet.
- Review 3 (final): commands `make tui`, `make app-web` and the CI screenshot job; all 9 items, with items 5, 6, 7 judged for the first time; screenshot S3; then the Milestone 1 sign-off.

The answer forms are "accept" and a numbered change list. A numbered change list goes to the fix buffer of that phase. A rejected phase stops the plan: the next phase does not start.

Status of phase A (2026-12-30). Build is done: T1 to T5 (#532, #535, #534, #540, #539). Test phase A is done (#541, #544). Review 1 is pending the owner. Fix buffer A is not used yet. The full cloud `make verify` is not run yet.

Open decisions:

- Web bundle budget: the web JS total is 99.03 KB of the 100 KB budget. The owner must decide before Review 2 (phase B). The cause of the rise from 98.82 KB is not checked.
- O1 of the ADR 0024 amendment 1: also mask the dashed 4-4-4 form, or bare 12-digit numbers only. The owner chose bare numbers on 2026-12-30. O1 is still open, and the amendment stays Proposed.
- Dev-session commands (#543): merged. No owner decision on their use for phase B is recorded here (unverified).

## 8. Open questions

(Asked on 2026-12-30; answers in section 9.)

## 9. Owner answers (2026-12-30)

1. The signs that make it feel like OpenCode: the owner chose **"Opens on a session"** (the first screen is the
   workspace, not a landing page). He chose no other sign in the list. The terminal-and-web-feel-the-same, the
   keyboard-only leader key and the sidebar-plus-composer signs stay in the plan as the recommended design, but they are
   not recorded as the owner's own priority: the owner confirms the order at Gate 1 and Gate 2.
2. Scope: **C, the terminal and then the web, in one ADR (0050)**: taken as the recommended answer; the owner chose
   option C earlier and did not object.
3. Bundle budget: **an entry chunk of 92 KB gzip plus a total of 100 KB of JS** (recommended option (i)); W0 confirms the
   numbers with a measured build before the raise.
4. Replay: **a "Recorded data" section in the sidebar plus palette commands**, opening in the main pane with its 21.5
   design kept (recommended option (i)).
5. Order: **T1 and W0 first in parallel, then the rest** (recommended option (ii)); Gate 1 still comes before any web
   layout.
6. Token handover: **paste-only now**, the one-time pairing code stays undecided (taken as the recommended answer; the
   owner did not object).
