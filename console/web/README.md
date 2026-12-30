# Console web client (21.17)

The Solid web client of the local investigator console (ADR 0040). The server `cerberus_app`
serves its build by default. The build goes to `dist/`. Nothing is deployed from here.

## Run it

1. Start the server: `make app-web`. It builds the client, then serves it on
   http://127.0.0.1:8765/. Set `PORT=<n>` to change the port. The model is fake and the data is synthetic.
2. Print the token: `make inv-token`. The token is a secret. Copy it. Do not save it in a file or paste it into a chat.
3. Open http://127.0.0.1:8765/ in a browser. Type `127.0.0.1`, not `localhost`.
4. Type the token in the Connect form. The page keeps the token in memory only. A reload asks for it again.

To build only, run `make web-build`. It runs the build and the bundle budget.

The footer shows the release version from the repo `VERSION` at build time (21.21 S2).

## Theme

The page follows the system colour scheme. `/theme dark` or `/theme light` (card 21.20e) sets the
theme for this page only. It is kept in memory, not in storage, so a reload follows the system again.
The web client does not read `~/.cerberus/console.json`: a browser cannot read the home folder. The
settings file is for the terminal client (`console/tui/README.md`).

The design tokens for both clients are in `console/client-core/src/design-tokens.ts` (ADR 0050 D3). The web page does not use them yet; a later slice adopts them.

## Design rules

- All server text is shown through `SafeText` (`src/safe.tsx`). It is a text node, so markup in
  server text stays text.
- Trusted Types: the build writes `dist/tt-allow.js`, a default policy. It accepts only the
  compiled Solid template strings and refuses every other string (ADR 0040 D6). The policy is
  `src/tt-policy.ts`.
- No inline script and no inline style. The CSP forbids both. The build emits files only.
- The source scan (`src/source-scan.test.ts`) fails on markup parsers, tags and attributes that load
  or submit data, and APIs that could keep or show the token.
- Kobalte is pinned to exact version 0.13.15 in `package.json`. Dialogs and lists use Kobalte. The timeline is our own code.
- The Bun install runs with `--frozen-lockfile --ignore-scripts`, and `trustedDependencies` is empty (ADR 0040 D5).
- A Bun patch bump moves the pin in three places together: `console/Dockerfile` (the digest and the tag
  comment), `.github/workflows/console-bun.yml` (`bun-version` in both jobs) and `@types/bun` in `console/package.json`.

## Tests

- `bun run typecheck` and `bun run test` run offline. They are part of `make console-bun-check`.
  The tests include the source scan, the Trusted Types build test and the bundle budget logic.
- `bun run check-bundle` checks the gzip size of the shipped JS and CSS against three budgets: the entry chunk
  (named by the module script in `dist/index.html`) at most 92 KB, all JS in `dist/` at most 100 KB, and the CSS
  at most 6.5 KB. A missing or unreadable entry fails the check. It runs in `make web-build` and in the CI job
  `console-bun.yml`. The budget values and their reason are in `scripts/check-bundle-size.mjs`.
- The Replay, Runs and Security screens load on demand (`lazy` in `src/shell.tsx`, ADR 0050 D6). The build writes
  one hashed chunk for each under `dist/assets/`. `index.html` names only the entry script. The Investigator
  stays in the entry chunk. The server serves each chunk as a `.js` file under `script-src 'self'`.
- `make web-e2e` runs the browser tests on your machine. The same tests run in CI in the job `web-e2e`
  (`console-bun.yml`, ADR 0040 D7). That job is not a required check yet. Neither runs in `make verify`.
  The tests start the real server on a free port (one per run) with the fake model. It covers the connect view, the chat, the dialogs, the keyboard, the
  section buttons and the token round trip, the three screens, the light and dark themes, reduced
  motion, the CSP and its headers, and hostile data. Axe must report 0 serious and 0
  critical violations. Before the first run, run `cd console/web && bun run playwright install chromium`.

## Accepted prepare-script packages

The installed tree has at least these five packages with a `prepare` script: `lightningcss`,
`enhanced-resolve`, `babel-plugin-jsx-dom-expressions`, `@axe-core/playwright` and `@tybys/wasm-util`
(nested under `@tailwindcss/oxide-wasm32-wasi`). `trustedDependencies` is empty and installs use
`--ignore-scripts`, so none of them runs its script. No written list of accepted packages exists in
the repo yet; `bun pm untrusted` must show 0.

## Parity with the React app (21.18)

ADR 0040 D7 retires `console/app` only when the Solid client has an equivalent of each React test
file or spec, or a written reason. The table has one row per React file. "Dropped" means no test
here, with the reason. The web has no DOM test library, so component tests are Playwright tests.
`console/app` is gone (21.19). Its last commit is the commit before the PR C merge. The table is kept as history.

| React file | Solid counterpart (file, test) | Result |
|---|---|---|
| `app/e2e/csp.spec.ts` | `e2e/csp.spec.ts`: headers, exact CSP, fresh nonce, the four routes, inline style control. `e2e/trusted-types.spec.ts`: innerHTML refused, on a probe page (`e2e/probe.html`), not on the served app. React's "axe clean under TT" is covered by `e2e/axe.spec.ts` only | Ported (csp.spec.ts is new) |
| `app/e2e/fixtures.ts` | `e2e/fixtures.ts`: the guard (CSP, console, page error, dialog, outside request) | Ported, same shape |
| `app/e2e/hostile.spec.ts` | `e2e/hostile.spec.ts` (Investigator). Replay: `e2e/replay.spec.ts` "hostile text in the recorded bodies". Runs: `e2e/runs.spec.ts` "hostile text and extreme numbers". Security: `e2e/security.spec.ts` "hostile text in every slot" | Ported, one case per screen |
| `app/e2e/journey.spec.ts` | `e2e/replay.spec.ts`: "the library lists every recorded window", "a window opens by click", the Play timer, the Pause, "a number with no tool evidence", "a reported issuer", "a stopped window", "phone width" (no sideways scroll) | Ported |
| `app/e2e/keyboard.spec.ts` | `e2e/keyboard.spec.ts`: "replay library", "replay player", "replay tool card and evidence", "runs screen" | Ported. Keys that do not apply are "not applicable" cases, as in React |
| `app/e2e/reduced-motion.spec.ts` | `e2e/reduced-motion.spec.ts`: "replay under reduced motion: every item at once, Play disabled, no timer" | Ported |
| `app/e2e/runs.spec.ts` | `e2e/runs.spec.ts`: the journey, "the three groups", "a run in the hash", the run list keys, "an E1 window", "a launch run" (source path), "an invalid id", "the break points", "the chart", hostile, "a failed /api/runs", "a group with no runs" (new) | Ported. The source-path rule also in `src/lib/runs.test.ts` |
| `app/e2e/security.spec.ts` | `e2e/security.spec.ts`: journey, hash, axe per colour scheme, "an open finding at unknown severity", "a fixed finding", keyboard, reload, reduced motion, hostile, "a failed /api/security", "a finding with an unknown tool, severity and state" (new), "a snapshot with no tools and no summary" (new) | Ported |
| `app/e2e/theme.spec.ts` | `e2e/theme.spec.ts`: light and dark, axe and focus ring; "a change of the system colour scheme" (new). `e2e/navigation.spec.ts`: the badge on every screen. `e2e/reduced-motion.spec.ts`: no animation | Partly. Dropped: "OS dark, no choice", "OS light", "stored Dark", "blocked storage", "toggle reachable": the web has no toggle and follows the OS (`styles.css`). The scan bans `localStorage` and `sessionStorage`. "motion: items rise in normally": not applicable, the web has no rise animation (its only motion is a `motion-safe:` chevron transition). "wide screens 1920 and max width": gap, see Known gaps |
| `app/src/App.test.tsx` | `e2e/replay.spec.ts` (the rows above, "the Replay screen is the first screen"); `src/lib/replay.test.ts`; `src/route.test.ts`; `src/recorded-api.test.ts` ("keeps only ids that pass ID_RE") | Ported. Gaps: one aria-live rule and the no-request rule for an unknown id |
| `app/src/lib/contrast.test.ts` | none | Dropped: the web has no colour-token module. axe reads contrast in light and dark (`e2e/axe.spec.ts`, `e2e/theme.spec.ts`). A token-equality test is needed when a colour token module appears |
| `app/src/lib/replay.test.ts` | `src/lib/replay.test.ts` | Ported |
| `app/src/lib/runs.test.ts` | `src/lib/runs.test.ts` | Ported |
| `app/src/lib/security.test.ts` | `src/lib/security.test.ts`. The banned words: `e2e/security.spec.ts` (`BANNED`) | Ported |
| `app/src/lib/theme-boot.test.ts` | none | Dropped: the web has no boot script. `src/source-scan.test.ts` bans `localStorage`, `sessionStorage` and `eval` |
| `app/src/lib/theme.test.tsx` | none | Dropped: no toggle and no stored choice. OS following is in `e2e/theme.spec.ts` |
| `app/src/components/runs/runs-screen.test.tsx` | `e2e/runs.spec.ts`: navigation (`e2e/security.spec.ts` "the screen opens from the hash"), groups, facts, long id, source path, hash, not-in-list, fixed errors, empty group (new), chart, hostile | Ported by Playwright. Dropped: "Radix tabs activate on a mouse down". The web group buttons are plain buttons. The click switch is "the three groups" in `e2e/runs.spec.ts` |
| `app/scripts/source-scan.test.mjs` | `src/source-scan.test.ts` (the scan of `src`) | Ported. It runs in `bun run test` |
| `app/scripts/check-lockfile.test.mjs` | `console/scripts/check-bun-lock.test.mjs` (the Bun lockfile, one level up) | Ported to the Bun lockfile check. It runs in `make console-bun-check` |
| `app/eslint.config.js` (`react/no-danger`, `react/no-danger-with-children`) | none | Dropped: the web has no lint step. No lint rule for raw HTML exists here. The substitute is the source scan (`src/source-scan.test.ts`) and Trusted Types (`e2e/trusted-types.spec.ts`) |
| `app/scripts/check-bundle-size.mjs` | `scripts/check-bundle-size.mjs` and `src/bundle-size.test.ts` | Ported. The budget values are in `scripts/check-bundle-size.mjs`. It runs in `make web-build` |
| `app/src/components/security/security-screen.test.tsx` | `e2e/security.spec.ts`: snapshot, "not run", counts, banned words, hostile, failure, fallback text (new), empty tables (new). `src/lib/security.test.ts` for the rules | Ported |

## Sessions panel: filter and keys (21.20a)

- The Sessions dialog opens with the focus in a filter box (`aria-label="Filter sessions"`). Typing filters the rows by title and preview, case-insensitive, up to 40 characters.
- ArrowDown in the filter box moves the focus into the list. Up, Down, Home and End move the mark. Enter opens the marked session.
- Escape in the filter box or in the list clears a non-empty filter first. The next Escape closes the dialog and returns the focus to the Sessions button.
- Typing in the filter does not reach the composer.
- The filter is client side only. It makes no request.

## Keys (21.20i)

- The web console uses the default keys only. It reads no settings file.
- Ctrl+K (Cmd+K on Mac) opens the command palette. F1 shows the keys in the footer notice. Both work from the composer.
- The other default chords (Ctrl+O, Ctrl+G, Ctrl+X, Ctrl+E, Ctrl+Y) are not bound on the web. The composer keeps its own keys, so Ctrl+X cuts text and Ctrl+Y redoes, and the browser find keys keep working.
- The tab chords (Alt+T, Alt+W, Alt+N, Alt+P and Alt+1 to Alt+8) are bound. See Tabs below.

## Leader key: Ctrl+L (21.20t, web side)

- Ctrl+L (Ctrl or Meta) arms the leader. A hint lists the keys and takes the focus. Press one letter within 2 seconds: `s` sessions, `n` new, `x` cancel, `e` export, `r` retry, `h` help, `t` new tab, `w` close tab, `j` next tab, `k` previous tab and `p` palette.
- Escape, or any other key, closes the hint. That key is not typed and runs nothing. Escape does not cancel a running turn. The focus goes back to where it was.
- The leader does nothing while a dialog, a panel or the palette is open, as Ctrl+K does. It works from the composer and during a turn. A command that a turn blocks shows the busy notice.
- The second keys and the texts are the shared tables of `console-client-core` (`LEADER_KEYS`, `KEY_ACTION_TEXT`). The hint rows are built from them in `src/leader-logic.ts`. The hint is `src/leader.tsx`; the key handler is in `src/app.tsx`.
- Tests: `src/leader-logic.test.ts` (unit) and `e2e/leader.spec.ts` (Playwright, Chromium only).

## Tabs (21.20k, slice C)

- Up to 8 tabs are open (`MAX_TABS`). A ninth open shows "Tab limit reached (8)". Each tab has its own store and session.
- Up to 3 turns run at once over all tabs (`MAX_RUNNING`). A fourth send shows "Too many turns are running. Wait for one to end." and keeps the text in the composer.
- The tab bar is a tablist. Left and Right move the focus along the tabs, and wrap. Home and End move it to the first and the last tab. Enter or Space shows a tab.
- The close buttons sit in a group after the tab list. A button inside a tablist fails the axe check aria-required-children.
- A background tab shows its status as text: [run], [err] or [done].
- The chords are the web defaults only: Alt+T new tab, Alt+W close tab, Alt+N next tab, Alt+P previous tab, and Alt+1 to Alt+8 show tab 1 to tab 8. A chord needs Alt and no Ctrl or Meta. No chord works while a dialog or a panel is open. Alt+digit matches the digit key code.
- The commands are /tab new, /tab close, /tab <n> and /tabs. /tabs moves the focus to the shown tab in the bar. It does not open a list, as the terminal client does.
- Closing a running tab asks first. No is the default, and Escape is No. Yes cancels the turn and closes the tab. A tab that does not run closes at once.
- Opening a stored session that a tab already holds selects that tab. Any other stored session opens in a new tab, so a turn that runs in another tab is not refused.
- The view of the shown tab is made again on each switch. The text in the composer is not kept when the tab changes.
- The tab set is made in `src/chat-state.ts` after Connect, because the API client exists only after Connect. `src/main.tsx` is unchanged.
- (Superseded 2026-12-30 by the entry and total budgets above.) The bundle was 92.75 KB gzip against the 94 KB budget (measured 2026-12-26 after the shared keymap gained the leader-only `d`; before it was 92.66 KB) (raised from 93 KB on 2026-12-26 for the web leader key; the budget is in `scripts/check-bundle-size.mjs`).

## Import a session file: /import (21.20r, web side)

- `/import`, or the palette entry, opens a read-only dialog. The user picks one export file with a file input. The browser reads it in this page. Nothing is uploaded and no request is made.
- The shared client-core parser checks the file (`parseExportBytes`). A refused file shows its fixed notice, and nothing is shown from it.
- A parsed file shows the banner `Imported file, read only, not a live session`, the header facts and the transcript. The transcript uses the same `Timeline` as the live session.
- The dialog has no composer, no retry and no send. Escape closes it, and focus returns to the opener.
- A tool result in a file has no output text, so it shows its character count (`N chars`).
- An imported tool call shows no `arguments:` line, because the export file keeps no arguments.
- While the picked file is read and parsed, the dialog shows `Reading the file...`. The text goes when the file is shown or refused.
- The code is in `src/import-logic.ts` (no JSX, tested in `src/import-logic.test.ts`) and `src/import-panel.tsx`.

## Command palette: Ctrl+K (21.20b)

- Ctrl+K (Cmd+K on Mac) opens the command palette from the page and from the composer. The toolbar button `Commands (Ctrl+K)` opens it too, for the mouse and touch. The composer draft is kept.
- Ctrl+K does nothing while another layer is open. It does nothing during an IME composition.
- The palette has a filter box (`aria-label="Filter commands"`, up to 32 characters). Typing matches the command names: a prefix first, then names that contain the text. The summaries are not searched.
- ArrowDown in the filter moves into the list. Up, Down, Home and End move the mark. Enter runs the marked command. Escape clears the filter first, then closes; focus returns to the opener.
- A command with an argument (`/model`) puts `/model ` into the composer, and the focus goes to the composer. A command without one runs at once.
- A typed message is never replaced. `/model` from the palette goes into the draft only when the draft is empty or holds a command. Otherwise the draft stays and the notice says "Clear the message first, then choose /model".
- After a command that opens a confirm (Delete, Status), the confirm returns the focus to the Commands button when it closes.
- A lone `/` and Enter opens the palette. This is the accepted choice (card 21.20b).
- A draft that starts with `/` is a command on submit. It is never sent as a message. An unknown command keeps its text in the draft and shows "Unknown command. Press Ctrl+K to see the commands."; the text is not echoed. Commands: `model`, `sessions`, `new`, `delete`, `cancel`, `help`, `quit`, `status`, `runs`, `cost`, `tools`, `export`, `retry`, `run`, `compare`, `findings`, `policy`. `/tools` opens or folds every tool block (21.20d). `/export` builds the session text from the history route and starts one download (a Blob, no disk path, no server route); the buttons Export and Retry do the same. `/retry` sends the last message again as a new turn. `/quit` shows "Quit is for the terminal client.".
- The web console can no longer send a message that starts with `/`, also after leading spaces. The terminal client has the same rule.
- The palette makes no request. The source scan and the Trusted Types rules hold for it.
- CI tests Chromium only. Ctrl+K is not checked in Firefox or Safari, where the browser may use the shortcut first. The toolbar button is the fallback there.

## Evidence refs: the `@` list (21.20f, web slice S4)

- Typing `@` in the composer opens a list of sessions (`role="listbox"`, `aria-label="Sessions to reference"`). The textarea is `role="combobox"`: it keeps the focus, names the marked row in `aria-activedescendant`, and sets `aria-expanded` and `aria-controls` while the list shows rows. The list loads the sessions with the existing sessions call each time it opens. It shows up to 8 rows and filters as you type.
- The list lists sessions only. The current session may be referenced. A `#n` step is typed by hand. `@finding:` is not supported.
- Up, Down, Home and End move the mark and stop at both ends. Enter or Tab inserts `@run:<id> ` in place of the token and closes the list. A click on a row inserts it too. Shift+Tab moves the focus as usual.
- Escape closes the list and keeps the draft and the focus. The first Escape never cancels a running turn, and it never clears the draft.
- The loading, empty and failed states show fixed text: "Loading sessions.", "No session matches." and "The sessions could not be loaded.". The list is not shown while another layer is open, and it closes when the focus leaves the composer.
- The server accepts the refs with the turn. The timeline shows each ref under the user text: a chip (`@run:<id8>` or `@run:<id8>#n`) and the resolved line, both as text.
- A refused turn (422 `bad_ref`) keeps the draft and shows the fixed text "An evidence reference could not be resolved. Nothing was sent.".
- Keys and texts: `src/refs-menu-logic.ts`; the list and the completion state: `src/refs-menu.tsx`; the parser and the completion helpers: `console/client-core/src/refs.ts`.
- Tests: `e2e/refs.spec.ts` (the keys with live reads, Escape, click, chips, 422, no token in the URL or storage, the shown tab), and the hostile case in `e2e/hostile.spec.ts`.
- Idea source: OpenCode `@` references (https://github.com/anomalyco/opencode). Ideas only; the code is ours (ADR 0043 D2).

## Saved prompt templates (21.20p, web slice S3)

- A template is a fixed prompt with `$1`, `$2` or `$ARGUMENTS` placeholders. The seven built-in templates are in `console/client-core/src/templates.ts`. No file is read or written, and no save command exists.
- `/name` in the draft expands the template. The expanded text fills the draft, the composer keeps the focus, and nothing is sent. Press Enter to send it. A template never runs a command.
- The palette (Ctrl+K) lists a Templates group after the built-in commands, under a heading that is not a row. Enter on a template with an argument puts `/name ` in the draft. Enter on a template with no argument fills the draft at once. `/templates` opens the palette.
- A name that is a built-in command wins over a template. A name that is neither gives "Unknown command". `__proto__` and the other object names are unknown.
- A run argument must be one complete reference (`@run:<id>` and an optional `#n`). A wrong argument count, a bad reference, a result over the message limit or a refused fill shows a fixed notice, and the draft stays as it was. The typed text is never shown.
- A template fills the draft even while a turn runs (it sends nothing). A typed message in the draft is never replaced: the notice says "Clear the message first.".
- Logic: `runSlash` (`src/commands.ts`) and the palette groups (`src/palette.tsx`, `src/list.tsx`). Tests: `src/commands.test.ts` (the template branch), `e2e/templates.spec.ts` (the group, fill and send, ref chip, missing argument, hostile argument, keys with live reads, axe), and the hostile case in `e2e/hostile.spec.ts`.
- Idea source: OpenCode custom commands (https://opencode.ai/docs). Ideas only; the code is ours (ADR 0043 D2).

## Tool policy (21.20s, PR 2)

- `/policy` in the composer, or from the palette (Ctrl+K). The dialog opens at once with the loading text. The reply fills it. `/policy` with extra text shows "/policy takes no argument." and opens nothing.
- The dialog is read only. It shows the title, the header, the limits line and one row per policy row (client-core `policyRows` and `policyLine`). Its one button is Close. No row can be approved, edited or marked.
- The one request is `GET /api/inv/policy`, with no query and no token in the URL. The client reads it through client-core `getPolicy()`.
- Keys: Up, Down, Home and End move the mark and stop at both ends. PageUp and PageDown move it 10 rows (`PAGE_ROWS`) and stop at both ends. Escape closes the dialog. Focus returns to the opener. Tab stays inside.
- A reply that comes after the dialog closed is dropped (`policy-logic.ts`). A failed read, or a body that breaks the schema, shows the fixed text only.
- The Playwright cases are in `e2e/policy.spec.ts` (mocked route, with axe) and the hostile case in `e2e/hostile.spec.ts`.

## Findings and reviews (21.20r, web slice)

- `/findings` in the composer, or from the palette. The dialog opens at once with the loading text. The reply fills it.
- The list is read only. Each row shows the status AS RECORDED (`status: finding`, `status: reviewed`, and so on). No recorded status says "approved", and no action changes a finding's recorded status. A title that says "approved" is text. An owner mark is a separate line (see below).
- Owner marks (ADR 0045, slice S4). When the server runs with `--decisions`, the detail has a `Mark...` button, and the key `m` on a row opens the mark dialog. The dialog is a Kobalte AlertDialog with a note field (200 characters at most) and the buttons No (focused first), Mark approved, Mark rejected and Withdraw mark (only when a mark stands). Escape, the overlay and No send nothing. The dialog holds one save at a time, so a double Enter sends one `POST /api/inv/decisions`. A saved mark changes only its row, with no reread. The detail shows the mark line, for example `Owner mark: approved (record only)`. A mark that the server says is `changed` reads the list again.
- The mark text is in client-core `mark-text.ts`; the web client has no mark string of its own. The scope line (`scope: cerberus`) shows in the header when the decision log is on. `Marks ignored: ...` shows when the log is not usable, and then no mark button and no `m` key. With the decision log off, nothing of the marks shows.
- The findings dialog stops trapping the focus while the mark dialog is open (`modal` follows the mark dialog). Two focus traps moved the focus back and forth in Kobalte 0.13.15 (the Playwright run hit a call stack overflow).
- The one request is `GET /api/inv/findings`, with no query and no token in the URL. The client reads it through client-core `getFindings()`. The row and detail texts come from client-core `findings.ts`, the same as the terminal client.
- Keys: Up, Down, Home and End move the mark and stop at both ends. PageUp and PageDown move it 10 rows (`PAGE_ROWS`) and stop at both ends. Enter, or a click on a row, opens the detail. Escape closes the detail first, then the dialog. Focus returns to the opener.
- The mark stays on its row when a detail closes. The detail is text, in the dialog, cut to 14 lines and 2048 characters.
- A reply that comes after the dialog closed is dropped (`findings-logic.ts`). A failed read shows the fixed text only. No server text is shown.
- Notices: "N files skipped" when files were skipped, and "Showing N of M findings." when the server cut the list. Each row is cut to 200 characters.
- The Playwright cases are in `e2e/findings.spec.ts` (mocked route, with axe), `e2e/marks.spec.ts` (the mark dialog: mocked list and POST, one case on the real server, axe) and the hostile case in `e2e/hostile.spec.ts`. The e2e server runs with `--investigator --decisions` (`e2e/serve.py`), and its decision folder is cleared on each run.
- Idea source: ADR 0025 drafts and reviews (our own design). The owner decided on 2026-12-22 that a finding has no approve or reject action of its own. The owner marks (ADR 0045) are a separate local record only.

## Compare view (21.20j, web slice D)

- `/compare <id> [id]` in the composer, or from the palette. The palette puts `/compare ` into the composer, as it does for `/model`. One id compares the open session (the first run) with that id. Two ids compare the first with the second.
- The two runs come from the existing run route, two GETs in this order: `/api/inv/sessions/<id>/run`. No query, no token in the URL, and no other request. There is no server route for the compare (client only).
- Bad, short or same ids give a fixed notice and open nothing. A reply whose session id differs is refused (`replyMismatch`). A 404 on either run shows one fixed sentence, and no server text.
- Rows pair by index: row 1 with row 1. A longer run gives one-sided rows. The compare reads at most 100 steps of each run (`MAX_RUN_STEPS`); a cut run shows a fixed line.
- Each name is cleaned and cut to 40 characters (client-core `compare.ts`). Every value is shown as text through SafeText and the List.
- "Changes only" is a button with `aria-pressed`, and the `d` key does the same. Changing the filter starts the mark at the first row.
- Keys: Up, Down, Home and End move the mark and stop at the ends. PageUp and PageDown move it 10 rows and stop at the ends. Escape closes; focus returns to the opener.
- The timing and cost lines are fixed (`no timing`, `no cost`): those values are constants today.
- The index alignment is noisy: one added row shifts the rows after it. This is accepted (threat model row 30).
- The Playwright cases are in `e2e/compare.spec.ts` and the hostile case in `e2e/hostile.spec.ts`. The JS budget is in `scripts/check-bundle-size.mjs`.

## Tool blocks (21.20d)

- Each tool call and its result form one block. The header is a button (`aria-expanded`, `aria-controls`) that reads "Tool NAME ok seen in 12 ms", "Tool NAME failed ..." or "Tool NAME running". The name is cut at 40 characters.
- A failed block opens by default. An ok block folds by default. Enter and Space open or fold it, and the focus stays on the header. Tab moves from one header to the next.
- An open block shows the arguments, then the result. The result keeps its 16 KB and line limits.
- The time is the gap this client saw between the call event and its result event. It is not server latency (that is 21.20n). A result with no seen call shows "time n/a".
- `/tools` opens every block when any is folded, and folds them all otherwise. It clears the single choices.
- Every text in a block goes through the safe text component. The header text is bounded.

## Known gaps

- No IME (input method) test.
- No mouse-focus test: the focus ring after a click is not checked.
- The history "more" row has no browser test.
- The scan is a tripwire (see below), not a control. Trusted Types and the CSP are the real controls.
- No test at 1920 px, and no check of the max-width rule. The React app has one (`theme.spec.ts`, wide screens).
- One aria-live region rule is not ported. The web has polite live regions in Connect, in the Replay
  player and in status lines. A test that counts them is not written.
- An unknown id in the Replay hash is not checked for "no request to the server".
- The stop reason of a stopped window: the Runs facts show it only if `/api/runs` sends it. The owner notes
  that `/api/runs` does not send it. Not re-checked against the server body.
- The web e2e runs in CI in the job `web-e2e` (`console-bun.yml`). It is not a required check yet. The owner
  decides when it becomes one. The React e2e job (`console-app-e2e`, `code-ci.yml`) is not required either.
- No token-equality test (React `app/src/lib/contrast.test.ts`). The web has no colour token module yet. A test
  is needed when one appears.

## Known gaps of the scan

The source scan (`src/source-scan.test.ts`) is a tripwire for honest mistakes. It is not a barrier.
The CSP, Trusted Types and code review are the real controls. The scan cannot see:

- Indirect access through a computed property name, such as `window["loc" + "ation"]`.
- A getter chain built at runtime, where a banned object is read through a value the scan does not name.

## Done in 21.19 (PR #351, #352 and this PR)

ADR 0040 D7 removed `console/app`. The list below is what the repo shows.

- PR #351 (PR A): `console/app/scripts/gen_hostile_fixture.py` is now `console/tests/gen_hostile_fixture.py`, with a drift test.
- PR #352 (PR B): `console/Dockerfile` builds `console/web` in a Bun stage. `console/Dockerfile.dockerignore` and `console/docker_smoke.sh` match the web build. `console/cerberus_app/server.py` serves the web build by default. The Dependabot docker ignore rule names `oven/bun`.
- This PR (PR C): `console/app/` is deleted. `server.py` no longer has `DIST`, `FRONTENDS` or `--frontend app`. `Makefile` no longer has `app-install`, `app-test`, `app-build`, `app-e2e` or the temporary `app-react`. `code-ci.yml` no longer has the `console-app` and `console-app-e2e` jobs. `dependabot.yml` no longer has the `/console/app` npm entry. The docs are updated.
- The `console-image` filter in `code-ci.yml` names no path under `console/app`. No change is needed.

Leftovers, and why they remain:

- `observability/showcase/security.json`: the npm-audit row became the bun-audit row (lane D). It is counts only, from `make security-collect-bun` (report-only CI job `bun-audit`). It reads `ran: false` until a snapshot is regenerated with a collector file.
- Threat-model PR #312: ADR 0040 (line 274) cites `console/app` paths. PR #312 is not in this repo, so its paths must be rechecked there.
- `articles/linkedin/2026-12-18-console.md` cites `console/app` paths. Re-cite them by commit or by the parity table above, before the post.
- ADR 0040 (line 204) names the old `console/app` path. That is history, so the text stays.

## House rules view (21.20m, slice S4)

- `/rules` opens a read-only dialog (ADR 0046 D7). It shows the state, the hash, the reason when the server sends one, and the
  recorded label and hash of the open session. Then it shows the masked text, one row per line.
- The text is data. It goes through `SafeText` and the list, never `innerHTML`. The source scan and the Trusted Types build test
  hold that.
- With the server flag off, the route answers 404. The dialog then shows `house rules are off (start the server with --house-rules)`.
- Escape closes the dialog, and the composer gets the focus back. Arrow keys, Home, End, PageUp and PageDown move the mark, as in `/policy`.
- The dialog has no write path. The owner edits the file in their own editor; a new session reads the edit.
- The dialog is `src/read-panel.tsx`, shared with `/policy`. The logic is `src/rules-logic.ts` (no DOM).
- Tests: `src/rules-logic.test.ts`, `console/client-core/src/rules-view.test.ts` and `e2e/rules.spec.ts` (Playwright, with the route answered by `page.route`).
