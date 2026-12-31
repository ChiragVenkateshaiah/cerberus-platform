# Review 1: the terminal client

Date: 2026-12-30. Plan: [console product shell](../plans/2026-12-30-console-product-shell.md). Decision: [ADR 0050](../adr/0050-console-product-shell.md), Amendment 1.

## What Review 1 is

ADR 0050 Amendment 1 splits the work into three phases. Each phase ends with an owner review. Review 1 ends phase A, the terminal client. The slices T1 to T5 are merged, and the test phase is done.

You look at the terminal client with `make tui`, judge 7 of the 9 look-checklist items, read the known gaps, and answer. Items 2 and 7 are not judged yet, because the web face is not built.

The test phase added the whole-client tests (`console/tui/src/whole-client-*.test.tsx`) and the captures linked below. They found 9 points (F-1 to F-9). F-1 to F-8 are fixed (PR #541). Nothing in this review changes AWS, and the model is the fake model. See "What I tested" for the numbers.

## Commands

Open two terminals in the repository root. Neither command calls AWS or a real model. The server binds `127.0.0.1` only and answers from recorded data.

Both commands need Bun (`make app-investigator` builds the web bundle first). In each terminal, run this line first. Or add it to `~/.zshrc` once and open a new terminal:

```sh
export PATH="$HOME/.bun/bin:$PATH"
```

Terminal 1, the server:

```sh
make app-investigator
```

Terminal 2, the client:

```sh
make tui
```

- The server writes its token to `~/.cerberus/console.token`. The client reads it from there. The token is new at each server start, so start the server first.
- Another port: `PORT=8800 make app-investigator`, then `CERBERUS_INV_URL=http://127.0.0.1:8800 make tui`.
- Light theme: the client reads the key `theme` from `~/.cerberus/console.json`. This is your real settings file. If it exists, edit the key. If not: `printf '{ "theme": "light" }\n' > ~/.cerberus/console.json && chmod 600 ~/.cerberus/console.json`. Delete the file to go back to dark. Start the client again after a change.
- The terminal paints the theme background (finding F-8, fixed). The light theme is light in any terminal.
- Stop: press Ctrl+C in terminal 2 with an empty draft, then Ctrl+C in terminal 1.
- Do not use `make app-live` or `make app-investigator-live`. They ask for AWS credentials.

## The look checklist

"This review" says whether you judge the item now.

| # | Item | This review | What to do | What good looks like |
|---|---|---|---|---|
| 1 | It opens on a session, not on a page | yes | Run `make tui`. Look at the first screen. | A start screen on an empty session: the version, the fake-model notice, `Type a question and press Enter`, seven key hints. No menu or page first. The cursor is in the composer. |
| 2 | The page does not scroll | no (web) | Not judged. | Not applicable to the terminal. |
| 3 | One composer is at the bottom | yes | Open the help (F1), the palette (Ctrl+K), the sessions list (Ctrl+O) and the copy panel (Ctrl+L, then c). | One `> ` row stays above the status line in every state. No second input row. |
| 4 | The status bar shows the model, the mode, the cost and the context | yes | Ask a question. Read the bottom line. At 120 columns or more, read the right panel too. | `status`, `model calls`, `model`, `mode: fake`, `model cost`, context tokens, `eval_status`, `conn: loopback`. The line is one row and is cut at the right edge on a narrow screen. |
| 5 | Tool blocks are folded by default, with a glyph and a time | yes | Type `why was the run slow` and press Enter. Press Ctrl+L, then `[`, then Ctrl+L, then `f`. Press Ctrl+L then `f` again. | Two blocks, each one row: `+ [ok] runs   seen in 1 ms`. Folded is `+`, open is `-`. `[` and `]` move the `>` mark. A failed block opens by itself (`[!!]`). |
| 6 | Everything is reachable by a key, and F1 lists every key | yes | Press F1, then PageDown, then Escape. Press Ctrl+L alone and read the hint. Try Ctrl+K, Ctrl+O, Ctrl+L then b, Ctrl+L then 1. | The help lists the chords, every leader key and every command. Each dialog closes with Escape and the focus returns to the composer. No action needs a mouse. |
| 7 | The terminal and the web use the same names and keys | no (web) | Not judged. | The web face is not built. |
| 8 | Dark and light both pass WCAG AA | yes | Look at the dark theme in a dark terminal. Switch to the light theme in a light terminal. Compare with the captures. | Every text role is readable on its background. The token test gives 4.5 to 1 or more for each role (dark muted 5.12 to 1 on bg). See F-8 for the background. |
| 9 | The workspace has no marketing text | yes | Read the start screen and the help. | Only the fake-model notice, the start line, the keys and the commands. No slogan, no feature list, no welcome text. |

## Captures

All captures use the fake model and the recorded run data of the repository. They are plain text from `tmux capture-pane`, taken on 2026-12-30, after the fixes F-1 to F-8, with a temporary home folder and the fake model. Links: `d` is the dark theme and `l` is the light theme. The sidebar shows from 120 columns, so Ctrl+L then b changes nothing at 80 and 100 columns.

| State | What it shows | 80x24 | 100x30 | 120x35 | 140x40 |
|---|---|---|---|---|---|
| S-A | the start screen | [d](review-1-captures/80x24-dark-S-A.txt) [l](review-1-captures/80x24-light-S-A.txt) | [d](review-1-captures/100x30-dark-S-A.txt) [l](review-1-captures/100x30-light-S-A.txt) | [d](review-1-captures/120x35-dark-S-A.txt) [l](review-1-captures/120x35-light-S-A.txt) | [d](review-1-captures/140x40-dark-S-A.txt) [l](review-1-captures/140x40-light-S-A.txt) |
| S-B | after one turn, tool blocks folded | [d](review-1-captures/80x24-dark-S-B.txt) [l](review-1-captures/80x24-light-S-B.txt) | [d](review-1-captures/100x30-dark-S-B.txt) [l](review-1-captures/100x30-light-S-B.txt) | [d](review-1-captures/120x35-dark-S-B.txt) [l](review-1-captures/120x35-light-S-B.txt) | [d](review-1-captures/140x40-dark-S-B.txt) [l](review-1-captures/140x40-light-S-B.txt) |
| S-C | focus moved with `[`, one block unfolded | [d](review-1-captures/80x24-dark-S-C.txt) [l](review-1-captures/80x24-light-S-C.txt) | [d](review-1-captures/100x30-dark-S-C.txt) [l](review-1-captures/100x30-light-S-C.txt) | [d](review-1-captures/120x35-dark-S-C.txt) [l](review-1-captures/120x35-light-S-C.txt) | [d](review-1-captures/140x40-dark-S-C.txt) [l](review-1-captures/140x40-light-S-C.txt) |
| S-D | sidebar hidden | [d](review-1-captures/80x24-dark-S-D-hidden.txt) [l](review-1-captures/80x24-light-S-D-hidden.txt) | [d](review-1-captures/100x30-dark-S-D-hidden.txt) [l](review-1-captures/100x30-light-S-D-hidden.txt) | [d](review-1-captures/120x35-dark-S-D-hidden.txt) [l](review-1-captures/120x35-light-S-D-hidden.txt) | [d](review-1-captures/140x40-dark-S-D-hidden.txt) [l](review-1-captures/140x40-light-S-D-hidden.txt) |
| S-D | sidebar shown again | [d](review-1-captures/80x24-dark-S-D-shown.txt) [l](review-1-captures/80x24-light-S-D-shown.txt) | [d](review-1-captures/100x30-dark-S-D-shown.txt) [l](review-1-captures/100x30-light-S-D-shown.txt) | [d](review-1-captures/120x35-dark-S-D-shown.txt) [l](review-1-captures/120x35-light-S-D-shown.txt) | [d](review-1-captures/140x40-dark-S-D-shown.txt) [l](review-1-captures/140x40-light-S-D-shown.txt) |
| S-E | help overlay, top (F1) | [d](review-1-captures/80x24-dark-S-E-top.txt) [l](review-1-captures/80x24-light-S-E-top.txt) | [d](review-1-captures/100x30-dark-S-E-top.txt) [l](review-1-captures/100x30-light-S-E-top.txt) | [d](review-1-captures/120x35-dark-S-E-top.txt) [l](review-1-captures/120x35-light-S-E-top.txt) | [d](review-1-captures/140x40-dark-S-E-top.txt) [l](review-1-captures/140x40-light-S-E-top.txt) |
| S-E | help overlay after PageDown | [d](review-1-captures/80x24-dark-S-E-pagedown.txt) [l](review-1-captures/80x24-light-S-E-pagedown.txt) | [d](review-1-captures/100x30-dark-S-E-pagedown.txt) [l](review-1-captures/100x30-light-S-E-pagedown.txt) | [d](review-1-captures/120x35-dark-S-E-pagedown.txt) [l](review-1-captures/120x35-light-S-E-pagedown.txt) | [d](review-1-captures/140x40-dark-S-E-pagedown.txt) [l](review-1-captures/140x40-light-S-E-pagedown.txt) |
| S-E | help closed with Escape | [d](review-1-captures/80x24-dark-S-E-closed.txt) [l](review-1-captures/80x24-light-S-E-closed.txt) | [d](review-1-captures/100x30-dark-S-E-closed.txt) [l](review-1-captures/100x30-light-S-E-closed.txt) | [d](review-1-captures/120x35-dark-S-E-closed.txt) [l](review-1-captures/120x35-light-S-E-closed.txt) | [d](review-1-captures/140x40-dark-S-E-closed.txt) [l](review-1-captures/140x40-light-S-E-closed.txt) |
| S-F | leader armed (the hint) | [d](review-1-captures/80x24-dark-S-F-hint.txt) [l](review-1-captures/80x24-light-S-F-hint.txt) | [d](review-1-captures/100x30-dark-S-F-hint.txt) [l](review-1-captures/100x30-light-S-F-hint.txt) | [d](review-1-captures/120x35-dark-S-F-hint.txt) [l](review-1-captures/120x35-light-S-F-hint.txt) | [d](review-1-captures/140x40-dark-S-F-hint.txt) [l](review-1-captures/140x40-light-S-F-hint.txt) |
| S-F | leader, then h | [d](review-1-captures/80x24-dark-S-F.txt) [l](review-1-captures/80x24-light-S-F.txt) | [d](review-1-captures/100x30-dark-S-F.txt) [l](review-1-captures/100x30-light-S-F.txt) | [d](review-1-captures/120x35-dark-S-F.txt) [l](review-1-captures/120x35-light-S-F.txt) | [d](review-1-captures/140x40-dark-S-F.txt) [l](review-1-captures/140x40-light-S-F.txt) |
| S-G | copy panel (leader, then c) | [d](review-1-captures/80x24-dark-S-G.txt) [l](review-1-captures/80x24-light-S-G.txt) | [d](review-1-captures/100x30-dark-S-G.txt) [l](review-1-captures/100x30-light-S-G.txt) | [d](review-1-captures/120x35-dark-S-G.txt) [l](review-1-captures/120x35-light-S-G.txt) | [d](review-1-captures/140x40-dark-S-G.txt) [l](review-1-captures/140x40-light-S-G.txt) |
| S-H | palette (Ctrl+K) | [d](review-1-captures/80x24-dark-S-H.txt) [l](review-1-captures/80x24-light-S-H.txt) | [d](review-1-captures/100x30-dark-S-H.txt) [l](review-1-captures/100x30-light-S-H.txt) | [d](review-1-captures/120x35-dark-S-H.txt) [l](review-1-captures/120x35-light-S-H.txt) | [d](review-1-captures/140x40-dark-S-H.txt) [l](review-1-captures/140x40-light-S-H.txt) |
| S-I | sessions dialog (Ctrl+O) | [d](review-1-captures/80x24-dark-S-I.txt) [l](review-1-captures/80x24-light-S-I.txt) | [d](review-1-captures/100x30-dark-S-I.txt) [l](review-1-captures/100x30-light-S-I.txt) | [d](review-1-captures/120x35-dark-S-I.txt) [l](review-1-captures/120x35-light-S-I.txt) | [d](review-1-captures/140x40-dark-S-I.txt) [l](review-1-captures/140x40-light-S-I.txt) |
| S-J | leader 1 (the one session opens) | [d](review-1-captures/80x24-dark-S-J-1.txt) [l](review-1-captures/80x24-light-S-J-1.txt) | [d](review-1-captures/100x30-dark-S-J-1.txt) [l](review-1-captures/100x30-light-S-J-1.txt) | [d](review-1-captures/120x35-dark-S-J-1.txt) [l](review-1-captures/120x35-light-S-J-1.txt) | [d](review-1-captures/140x40-dark-S-J-1.txt) [l](review-1-captures/140x40-light-S-J-1.txt) |
| S-J | leader 2 (`no session 2`) | [d](review-1-captures/80x24-dark-S-J-2.txt) [l](review-1-captures/80x24-light-S-J-2.txt) | [d](review-1-captures/100x30-dark-S-J-2.txt) [l](review-1-captures/100x30-light-S-J-2.txt) | [d](review-1-captures/120x35-dark-S-J-2.txt) [l](review-1-captures/120x35-light-S-J-2.txt) | [d](review-1-captures/140x40-dark-S-J-2.txt) [l](review-1-captures/140x40-light-S-J-2.txt) |

The plain captures hold no colour. The light and dark files differ only in the colours, so the plain text is the same for both themes. Judge colours in your own terminal.

To see the painted background, open the ANSI captures in `review-1-captures/ansi/` (140x40, states S-A, S-B and S-C, both themes). They keep the colour escape codes. View them with `cat`, for example `cat docs/guides/review-1-captures/ansi/140x40-light-S-B.ans`, in a terminal.

The S-C captures show a block unfolded with its body indented four spaces (F-1) and the focus moved with `[`. At 140x40 the head row of that block has scrolled above the top of the pane, so the body is the part you see. The result of the recorded `runs` tool is aligned text, not a `|` table, so it is not cut with `...`. The `...` cut of F-7 applies to a `|` table; the unit and whole-client tests cover that case.

## Known gaps and decisions needed

Gaps from the slice PRs (#532 to #540):

1. Recorded data rows in the sidebar are inert text in the terminal. `[--] Replay (web only)` and `[--] Security (web only)` do nothing, and `Runs (use /run)` only names a command. The web face will make them work.
2. There are two help surfaces. F1 and Ctrl+L then h open the overlay. `/help` still opens its older dialog. Decision: unify them in the fix buffer, or leave `/help` as it is.
3. The leader keys `[` and `]` are refused when a terminal reports Shift for them (F-6, below). On most terminals they work.
4. The dark muted colour is fixed: 5.12 to 1 on the background (was 3.98 to 1).
5. The session list in the sidebar loads once at start and again 250 ms after a turn ends. A session made by another program shows only after the next turn ends.
6. The copy panel (Ctrl+L then c) is read only. The terminal has no clipboard. You copy by hand. Each body line of a block starts with a four-space indent (F-1). The text you copy keeps that indent.
7. Nothing is saved to disk: the fold state, the focus, the sidebar state and the tabs are in memory only. The only file the client writes is an export you ask for.
8. The bundle total is 99.03 of 100 KB. This is a web matter for Review 2. It does not touch the terminal.
9. A text line (not a `|` table) is cut at 200 characters, not at the pane width. At 120 columns or more, with both side panes shown, a long text line can wrap onto the next row.

Points found by the test phase (each has a test; F-1 to F-8 are fixed):

| Id | Severity | What | Proposed fix |
|---|---|---|---|
| F-1 | medium | A tool result line such as `  + [ok] forged head` or `> - [!!] forged head` looks like a real block head row, so a result can forge a failed block or a focus mark. | Indent every body line of a block in `console/client-core/src/blocks.ts` (`blockBody`). |
| F-2 | low | A tab title such as `a | > 2 forged` shows as a second tab cell with the shown-tab mark. | Replace `|` and a leading `>` in the title in `tabLabel`, or draw the cells apart. |
| F-3 | low | When the server is down, the model-list failure can arrive last. The start screen then shows the normal start line and no next key. | Add the code `models` to `CONNECTION_CODES` in `start-screen.tsx`. |
| F-4 | low | A sidebar jump says `That session is gone` for a network failure too. | Say `The request did not complete.` unless the server answered not found (`app.tsx`, `jumpSession`). |
| F-5 | low | The copy panel, the lists and the dialogs show 10 rows. Below about 20 terminal rows they push the composer off the screen. | Size the layer from the height, as the help overlay does. |
| F-6 | low | `leaderAction` refuses a shifted `[` or `]`. | Let Shift pass for these two keys only (`keymap.ts`). |
| F-7 | low | A wide table result is cut at 200 characters but the pane is narrower, so the rows wrap and the table looks broken. | Cut a table row to the pane width. |
| F-8 | medium | The client paints no background. The light theme on a dark terminal is near-black text on black. The AA test uses the token colours, not your terminal. | Paint the theme background (owner decision, 2026-12-30). Fixed (PR #541). |
| F-9 | info | The client hides 12 or more digits only inside an `arn:aws` string (ADR 0024 rule 4). A bare 12-digit number or a `tok_` string from the server shows as plain text. The server holds the rest of the masking. | Owner decided: mask bare 12-digit numbers. The amendment of ADR 0024 is Proposed. Masking is not built yet. |

### Fix status (PR #541, 2026-12-30)

F-1 to F-8 are fixed (PR #541). Each `test.failing` marker is now a normal test, and each fix has one more test for the fixed behaviour. F-9: the owner decided to mask bare 12-digit numbers. The amendment of ADR 0024 is Proposed, and the masking is not built yet.

| Id | Fix | Tests |
|---|---|---|
| F-1 | `blockBody` in `console/client-core/src/blocks.ts` indents every body line (arguments, results, diff, table, the more-lines line) by four spaces. No head row has a space at its fold column, so no body line matches a head row. | `whole-client-hostile.test.tsx` (flipped); `blocks.test.ts` (3 new: forged arguments, text, diff, table and the cap) |
| F-2 | `tabTitle` in `console/client-core/src/tabs.ts` shows `\|` and `>` as `?`. | `whole-client-hostile.test.tsx` (flipped); `tabs.test.ts` (new); `hostile.test.tsx` (expectation updated to `?`) |
| F-3 | `CONNECTION_CODES` in `console/tui/src/start-screen.tsx` adds `models`. | `whole-client-failure.test.tsx`, models last (flipped) |
| F-4 | `jumpSession` in `console/tui/src/app.tsx` says the session is gone only for `not_found`; another failure shows its own text. | `whole-client-failure.test.tsx`: network (flipped), `not_found` (new). `sidebar.test.tsx` fake now throws `not_found`. |
| F-5 | `panelRows` in `console/tui/src/ui/list.tsx`: 10 rows at 20 or more rows, then the screen less 10 rows. Eight panels and `List` use it; the default dialog body uses it (`ui/dialog.tsx`). | `whole-client-size.test.tsx`: copy panel and delete dialog floors 20 to 10 |
| F-6 | `leaderAction` in `console/client-core/src/keymap.ts` lets Shift pass for `[` and `]` only. | `whole-client-leader.test.tsx` (flipped, 2); `keymap.test.ts` updated |
| F-8 | The root box of `app.tsx` paints `BG` (the theme `bg`), and the sidebar and the layers paint `SURFACE` (the theme `surface`). `colors.ts` has the live bindings `BG` and `SURFACE`, set by `applyTheme`. The text draws over them. | `theme-paint.test.tsx` (new): every cell of a frame is `bg` or `surface` in both themes, at 80x24 and 140x40, with a resize; a mutation without the root box fails it. The tmux check of 2026-12-30 (100x30, light and dark) found truecolor backgrounds on every cell of all 30 rows. |
| F-7 | `blockBody` and `blockText` in `blocks.ts` cut each table row to the `columns` they get (default `DEFAULT_BLOCK_COLUMNS`, 44), with `...`. The timeline passes the pane width: the screen less the sidebar (28) and the side panel (44) when each shows, less the 2-column block edge. The copy panel passes the screen width. | `blocks.test.ts` (new: F-7 and the columns argument); `whole-client-size.test.tsx` (new: 80 to 200 columns, and leader b at 120) |

Checks run on the fix buffer: `make console-bun-check` three times, `make threat-model-check`, `make console-api-doc-check`, `uvx ruff@0.17.7 check` and `format --check`, and `tools/traceability/generate.py --check`. The results are in the report of the fix buffer.

## Checks to do in a real terminal

Do these two checks with your own eyes. A capture cannot show them fully.

1. Light theme on a dark terminal. Write `{ "theme": "light" }` in `~/.cerberus/console.json`, start the client, and read the screen. The client now paints a white background, so the text is readable. This was near-black on black before F-8.
2. A table at 120 columns. Make the terminal 120 columns wide. The recorded `runs` result is aligned text, not a `|` table, so its long rows wrap (gap 9). A `|` table result is cut to the pane width with `...`; the tests `whole-client-size.test.tsx` prove it, and the recorded data has no such table. Press Ctrl+L then `b` to hide the sidebar and see the pane change.

## What I tested

- The test phase added 41 whole-client tests, then more in the fix buffer. The files are `console/tui/src/whole-client-*.test.tsx` and `theme-paint.test.tsx`.
- The suites now hold: client-core 584 tests, web 309 tests, tui 615 tests.
- 120 captures: 4 sizes (80x24, 100x30, 120x35, 140x40), 2 themes, 15 states. They were made again on 2026-12-30 after F-1 to F-8, with the method above. Six more files (ANSI, 140x40) show the painted background.
- Each capture was checked for secrets: no 12-digit run, no 40-hex string, no home path, no temp path, no token, no `Bearer`, no ARN.
- The pack commands were run in a temporary home: the server start and `make tui` both work.

## Your answer

Write one of two answers.

- `accept Review 1`: phase A is accepted. The fix buffer is not used, and phase B (the web workspace) starts.
- A numbered change list, for example `1. Fix F-8 by painting the background. 2. Unify /help and F1.` The fix buffer of phase A (3 hours) works through the list, in your order. Then you review again. Phase B does not start until you accept.

A rejected phase stops the plan (ADR 0050 Amendment 1). The next phase does not start.
