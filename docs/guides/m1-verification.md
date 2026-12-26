# Milestone 1: verification of the features marked "not verified"

Run on 2026-12-24 on a fresh checkout of `main` (commit `eaa457f`, the tree after #462). Fake model only. No AWS call, no model call, no `make verify`.

This record checks the features that `docs/guides/run-from-zero.md` (section "What was not verified") and `docs/guides/demo-script.md` (branch `docs-demo-script`, PR #463) mark as not verified. It is the input for the owner's rehearsal.

## How it was run

- Setup: `run-from-zero.md` steps 2 to 5. `make console-bun-install`, the app venv, `make web-build` (bundle `89.80 KB gzip, budget 90.0 KB`, `bundle budget: ok`).
- Server: started in a temp HOME on a random port, with `--decisions`. `/api/health` returned `{"ok":true,"mode":"recorded","frontend":"dist","investigator":true}`. The banner said `decision marks on`.
- Web: Playwright 1.66.0 (`playwright-core` under `console/node_modules`), the cached Chromium, viewport 1280 by 800. The scripts are kept outside the repo in a job temp directory. The token was read from the token file and typed into the field. It was never printed.
- Terminal: tmux 3.6, session `m1-tui`, 120 by 40, `make tui` with the same env as step 8. Captures were taken with `capture-pane` and saved with the temp path and port replaced by placeholders.
- Headless: `bun --conditions=browser bin/cerberus-run.ts` from `console/client-core`.
- Every server and tmux session was stopped by PID or name at the end (see "Cleanup").

Evidence folder: `docs/guides/m1-verification/`. PNG files are 1280 by 800 and were read to check that no token and no home path show. Terminal captures are in `docs/guides/m1-verification/tui/`.

## Web client

| # | Item | How checked | Result | Evidence |
|---|---|---|---|---|
| W1 | Replay: open a recorded window and step | Replay nav, click `w01` (4 items). Play, wait, Pause if enabled, Step, Restart. Read the `Item N of 4` counter | PASS. Item 1, then 2 after Play, then 3 after Step, then 1 after Restart | `web-replay.png` |
| W2 | Replay: stopped window | Click `w04` | PASS. Stopped badge and text shown | (text only) |
| W3 | Runs screen | Runs nav, click `Launch Day` | PASS. Groups `Scale runs (17)`, `Launch Day (5)`, `E1 windows (8)` | `web-runs.png` |
| W4 | Security screen | Security nav | PASS. Fixed text `Security checks`, snapshot line and counts | `web-security.png` |
| W5 | Tool block folds and opens | Question `What is in the last run?`. Read `aria-expanded` of `Tool runs ok` and `Tool review ok`. Click the runs header, then again | PASS. Both start `false` (folded). After one click `true`, after two `false`. The result text shows when open | `web-tool-blocks.png` |
| W6 | Failed tool block opens by default | Question `demo: failed tool`. Read `aria-expanded` of the failed block. The first run (2026-12-24) found no such question | FIXED in this PR (B5). The question gives one failed block. The browser click check was not run in this PR. The open default is tested in `console/web/src/tool-view.test.ts` and, with mocked answers, in `console/web/e2e/tools.spec.ts` | none |
| W7 | `/tools` | Send `/tools`, read headers, send again | PASS. Opens all blocks, then folds all | (text) |
| W8 | `/cost` and the meters | Send `/cost`. Read the request and the panel. Read the status line | PASS. One `GET /api/inv/aws/cost`, no confirm. Meters `2114 of 12000 tokens (estimate) [##--------] 18%` and `model calls 3 of 12` | `web-cost.png` |
| W9 | `/status` ask first | Send `/status`. Read dialog text and focus. Escape. Then `/status` and Enter | PASS. Text `Live read, costs cents. Run?`. Focus on `No`. Escape and Enter sent no `/api/inv/aws` request | `web-status-confirm.png` |
| W10 | `/status` then Yes, no `--live` | `/status`, click `Yes` | PASS. One `GET /api/inv/aws/status?confirm=1`. Panel: `Live status is off. Start the app with --live to read it.` The header also says `Source: live.` (see Bugs, B3) | `web-status-yes.png` |
| W11 | `/runs` | Send `/runs` | PASS. One `GET /api/inv/aws/runs`, recorded table shown | `web-runs-cmd.png` |
| W12 | `/theme` | `/theme dark`, `/theme light`, `/theme purple` | PASS. The page theme attribute follows dark, then light. `purple` shows `Choose dark or light.` and the theme stays light | (text) |
| W13 | `/retry` | Question, then `/retry` | PASS. User messages go from 1 to 2 and `turn 2 started` shows | (text) |
| W14 | `/templates` and a saved template | `/templates` opens the palette. Then `/last-run` in the draft | PASS. The palette opens. `/last-run` fills the draft with the template text and sends nothing (turn count unchanged) | (text) |
| W15 | Leader key does not exist on the web | Ctrl+L in the composer. Read dialogs and text. Search `console/web/src` for `leader` | PASS. No dialog, no leader hint. No file under `console/web/src` mentions a leader key | (text) |
| W16 | `/import` on the web | Send `/import somefile.txt` | PASS. Notice `Import is available in the terminal client only.` | (text) |
| W17 | Version footer | Scroll to the bottom | PASS. `Cerberus Console, served by the local server. Cerberus 0.1.0-dev Acheron (alpha)` | `web-footer.png` |
| W18 | `/quit` on the web | Send `/quit` | PASS. Notice `Quit is for the terminal client.` | (text) |
| W19 | Tab keys Alt+T, Alt+1, Alt+2 (demo scene 7, optional) | Alt+T makes 2 tabs. Alt+1 selects tab 1. Alt+2 selects tab 2 | PASS | `web-tabs.png` |
| W20 | Ctrl+K and New tab (demo scene 7) | Ctrl+K opens `Commands`. Escape closes. Click `New tab` | PASS. Two tabs after the click | `demo-tabs-click.png` |
| W21 | Sessions list (demo scene 2) | Click `Sessions` | PASS. Dialog with the stored sessions | `demo-sessions.png` |
| W22 | Open a stored session (demo scene 2) | Keyboard: ArrowDown (focus into the list), ArrowDown (mark the second row), Enter | PASS. The dialog closes and the history shows `you: What is in the last run?` | `demo-session-opened.png` |
| W23 | `@` session list (demo scene 3) | Type `@` in Message | PASS. Listbox `Sessions to reference` opens | `demo-at-list.png` |
| W24 | `/compare` with two full ids (demo scene 4) | Two one-turn ids: `No differences`. A one-turn and a two-turn id: `Differences found.` with rows `1 same` to `5 same` and `6 only in the second run` to `10 only in the second run` | PASS for the command. The script's example row `tokens_in 1153 -> 1155` did not appear (see Differences) | `demo-compare.png` |
| W25 | `/findings` and owner mark (demo scene 5) | `/findings`, open a row, `Mark...`, `Mark approved` | PASS. Line `mark: Owner mark: approved (record only)` and `Mark saved.`. The row status stays `no_finding` | `demo-mark-saved.png` |

## Terminal client

| # | Item | How checked | Result | Capture |
|---|---|---|---|---|
| T1 | `/tools` | `/tools` | PASS. Ok blocks open (they fold by default) | `tui/t03-tools.txt` |
| T2 | `/cost` | `/cost` | PASS. `source: recorded`, cost table | `tui/t20-cost.txt` |
| T3 | `/status` confirm, default No | `/status` | PASS. `Live status`, `Live read, costs cents. Run?`, `> No`, `Yes` | `tui/t14-status-confirm.txt` |
| T4 | `/status` Escape is No | Escape at the confirm | PASS. Closed. No view and no `Reading` text | `tui/t15-status-escape.txt` |
| T5 | `/status` Enter on default | `/status`, Enter | PASS. Closed, no view | `tui/t16-status-enter-default.txt` |
| T6 | `/status` Yes without `--live` | `/status`, Tab, Enter | PASS. `source: live`, `Live status is off. Start the app with --live to read it.` The server log has no access lines, so the request count is not proven on the server side | `tui/t17-status-yes.txt` |
| T7 | `/runs` | `/runs` | PASS. `source: recorded` | `tui/t19-runs.txt` |
| T8 | Ctrl+K palette | Ctrl+K | PASS. Command list opens | `tui/t23-palette.txt` |
| T9 | F1 help | Escape, F1 | PASS. `Help` panel | `tui/t24-f1.txt` |
| T10 | Leader Ctrl+L then `s` | Ctrl+L, s | PASS. Sessions list with `Filter:` | `tui/t26-leader-s.txt` |
| T11 | Leader Ctrl+L then `n` | Ctrl+L, n | PASS. Tab 1 is a new `New` session, no old turn | `tui/t27-leader-n.txt` |
| T12 | Leader Ctrl+L then `h` | Ctrl+L, h | PASS. `Help` panel | `tui/t28-leader-h.txt` |
| T13 | Leader Ctrl+L then `t` | Ctrl+L, t | PASS. New tab `2 New` selected | `tui/t29-leader-t.txt` |
| T14 | Alt+T | Alt+T | PASS. A third tab `3 New` | `tui/t32-alt-t.txt` |
| T15 | Alt+1 and Alt+2 | Alt+1, then Alt+2 | PASS. Tab 1, then tab 2 selected | `tui/t30-alt1.txt`, `tui/t31-alt2.txt` |
| T16 | `/new` | `/new` | PASS. Empty tab | `tui/t36-new.txt` |
| T17 | `/sessions` | `/sessions`, Escape | PASS. Rows with `Filter:` | `tui/t37-sessions.txt` |
| T18 | `/templates` | `/templates`, Enter | PASS. `/last-run` and `/why-failed` listed. Enter fills `> /last-run |` in the draft and sends nothing | `tui/t33-templates.txt`, `tui/t34-template-enter.txt` |
| T19 | `/theme` | `/theme light`, `/theme` | PASS as documented. The command does not switch the theme. It prints `The theme is set in the settings file. Restart the client to change it.` | `tui/t21-theme.txt`, `tui/t22-theme-bare.txt` |
| T20 | Save an owner mark | `/findings`, `m` on the first row, Tab to `Mark approved`, Enter. Then Enter on the row | PASS. `Owner mark: approved (record only)`, `Mark saved.`. `decisions.jsonl` has one line, file mode 600, folder 700 | `tui/t05-mark-dialog.txt`, `tui/t06-mark-focus.txt`, `tui/t07-mark-saved.txt`, `tui/t08-finding-detail.txt` |
| T21 | Keymap file, chord change | Temp `console.json` (mode 600) with `keys.leader` `Alt+G` and `keys.sessions` `Alt+S`. Ctrl+L: no hint. Alt+G: hint. Alt+S: Sessions with `Filter:` | PASS | `tui/t41-ctrl-l-with-alt-g.txt`, `tui/t42-alt-g.txt`, `tui/t43-alt-s.txt` |
| T22 | Keymap file, bad value falls back | `keys.leader` `Ctrl+Q` (reserved). Ctrl+L shows the hint | PASS. The leader falls back to Ctrl+L | `tui/t44-bad-leader.txt` |
| T23 | Light theme from the settings file | `{ "theme": "light" }`, mode 600 | PASS. Accent colour code changes from `96;165;250` to `29;78;216` | (colour codes only) |
| T24 | `/quit` | `/quit` with `echo EXIT=$?` after `make tui` | PASS. `EXIT=0`, the shell prompt returns | none |
| T25 | Ctrl+C on an empty draft | Ctrl+C | PASS. `EXIT=0`, prompt returns | none |
| T26 | `/export` and `/import` | `/export`, then `/import <file>`, Escape | PASS. Export note in the status line (see Bugs, B2). Import shows `Imported file, read only, not a live session` and the transcript | `tui/t11-export.txt`, `tui/t12b-import.txt`, `tui/t13-import-closed.txt` |
| T27 | `/import` first try | Same command, 1.5 s wait | OBSERVED. The first try showed no panel. The second try opened it. Not reproduced in a loop (see Bugs, B8) | `tui/t12-import.txt` |
| T28 | `/policy` | `/policy` | PASS. `Tool policy`, `Read only. Set in code, not here.`, one row per tool | `tui/t10-policy.txt` |
| T29 | `make tui ARGS=--version` | run | PASS. `cerberus 0.1.0-dev Acheron alpha`, exit 0 | none |

## Headless exit codes (`cerberus-run.ts`)

| Code | Trigger used | Result |
|---|---|---|
| 0 | a question | PASS. Scripted reply, exit 0 |
| 0 (JSON) | `--json --timeout 60` | PASS. One line with `"status":"ok"` and `"cost":"none"` |
| 1 | SIGINT 0.05 s after start (SIGINT at 0.05 s and 0.1 s gave 1; 0.15 s and later gave 0) | PASS. stderr `Cancelled.`, exit 1 (`console/client-core/src/cli/run-cli.ts` line 55 and the cancel path near line 551) |
| 2 | no question after `--` | PASS. exit 2 |
| 3 | `CERBERUS_INV_TOKEN_FILE` set to a missing file | PASS. exit 3 |
| 5 | server paused with SIGSTOP (our own server, by PID), `--timeout 1`, then SIGCONT | PASS. stderr `The turn did not finish within 1 seconds.`, exit 5 (see Bugs, B1) |
| `--version` | `make tui ARGS=--version`, and `cerberus-run.ts --version` | PASS. Both exit 0 |

## Differences from the demo script

The demo script is on branch `docs-demo-script` (`docs/guides/demo-script.md`). Each row is one step where the run differed from the script, with the fix text.

1. Scene 4, `Compare`: the script says the rows look like `tokens_in 1153 -> 1155`. For the two pairs tested, the rows were `N same` and `N only in the second run`. Fix: replace the example with "Each row is one step. It shows `same` or `only in the second run`." Use the example only after the owner finds a pair that shows values.
2. Scene 4, `Compare`: two runs of the same question show `No differences.` Fix: choose a one-turn run and a two-turn run for the take (for example the ids of two sessions with 1 turn and 2 turns).
3. Scene 2, `Open a session`: a mouse click on a session row did not open it in one test. The keyboard works: ArrowDown, ArrowDown, Enter. Fix: "Use the keys: Down, Down, Enter, after you open Sessions." (See Bugs, B6.)
4. Scene 6, `/status`: the script says the ask-first dialog was not checked. It is now checked: `No` has the focus, and Escape and Enter sent no read. Fix: remove "(not verified: the ask-first dialog was not checked in the run)".
5. Scene 7, Ctrl+L then `t`: now checked (T13). Fix: remove "Optional (not verified)".
6. Scene 7, Alt+T, Alt+1, Alt+2: now checked (T14, T15, W19). Fix: remove "Optional (not verified)".
7. Scene 8, `/cost`: now checked (T2 and W8). Fix: remove "(not verified)".
8. Scene 8, stop the server: this run stopped the server with SIGTERM by PID. Ctrl-C on the server was not pressed. Fix: check Ctrl-C once before the take.
9. Scene 1 note, `make app-investigator-marks`: now checked. It refuses to start while another investigator uses the same HOME. The message is `Cannot start: another investigator is running on this state folder.` Fix: stop the step 5 server first, or use another HOME. The target uses port 8765 unless `PORT` is set.
10. Note for `/quit`: the script says the exit was not seen. It is seen now: `EXIT=0` and the shell prompt returns (T24). Fix: remove the note, or keep "check it once before the take".
11. Extension item 4, keymap file: now checked in the terminal (T21). The script's `Alt+S` works. The web does not read the file, as the script says.
12. Extension item 2: this run called `bun --conditions=browser bin/cerberus-run.ts` directly. `make run Q=...` was not run. Its output is the same command with the same arguments.
13. Pre-flight: after `/quit` the shell prompt shows the short path of the repo. Fix: use a short prompt with no path before the take.

## Bugs and gaps found

- B1. `console/client-core/src/cli/run-cli.ts` line 555: the timeout text is `The turn did not finish within ${args.timeoutS} seconds.` With 1 it prints `1 seconds`. Fix: use the singular for 1. **Status: fixed in d2461f7 (on main). Tests for 1, 2 and 30 seconds added in this PR.**
- B2. `console/tui/src/commands.ts` lines 206 to 208: `notice()` sends every notice as `api/error`. `console/tui/src/status.tsx` line 51 shows that value with the label `error:`. So a success note such as `Exported cerberus-export-...` and the `/theme` note show as `error: ...`. Fix: a separate notice slot, or another label. **Status: terminal fixed in d2461f7 (on main); terminal test added in this PR. Web still open: `console/web/src/status.tsx` line 36 shows `error:` for every notice (web lane F-B).**
- B3. `console/web/src/commands.ts` line 68 and `console/tui/src/commands.ts` line 72 set the source of `/status` to `live` always. The panel then says `Source: live.` (web, `console/web/src/aws-view.tsx` line 99) and `source: live` (terminal, `console/tui/src/ui/aws.tsx` line 90) even when the server reads nothing. Fix: take the source from the server answer, or word the label as "requested". **Status: fixed in d2461f7 (on main), both panels. The server answer already says it: `available` is false when nothing was read. No field was added.**
- B4. Gap in the docs: `docs/guides/run-from-zero.md` line 131 and demo scene 4 give the example `tokens_in 1153 -> 1155`. That row did not appear for the pairs tested. Fix the example (see Differences 1). **Status: fixed. The example is gone from `run-from-zero.md` and the demo script; checked in this PR.**
- B5. Gap in the demo: no question shows a failed tool block (see W6). **Status: fixed in this PR. Ask `demo: failed tool` (exact text). The scripted fake model calls `run` with a malformed id, and the real tool refuses it with its fixed text. The failure is real, through the real loop. The model is still a scripted fake. The demo script has the step in scene 3.**
- B6. Observation, not traced: a mouse click on a row in the web Sessions list did not open the session in one Playwright test. The keyboard did. The list is `console/web/src/list.tsx`, and the row handler is `console/web/src/sessions.tsx` line 120. Not confirmed as a bug.
- B7. Gap in the docs: `make app-investigator-marks` refuses to start while another investigator uses the same state folder. The check is `console/cerberus_app/server.py` line 496. Fix: say so in the guide and the script (see Differences 9). **Status: fixed in this PR in `run-from-zero.md` (step 5). The demo script scene 1 already says it.**
- B8. Observation: the first `/import` after `/export` showed no panel in 1.5 s (`tui/t12-import.txt`). The next try opened it (`tui/t12b-import.txt`). Not reproduced in a loop. Watch for it in the rehearsal. **Status: not reproduced in the export and import file path (50 runs of write, then read, in this PR). The suite failed once on a fixed 20 ms wait in `hostile.test.tsx`; that wait is now a poll. The import panel has no loading mark; open.**
- B9. Cosmetic: the status line shows `- of - tokens (estimate)` before the first turn (web and terminal). Not a bug, but the owner may want a different text on stage. **Status: fixed in this PR (terminal only). Before the first turn the line says `context: no turn yet`. The web still shows the empty meter (lane F-B).**

## Not possible

- W6 and the failed tool block: the 2026-12-24 run found no question that fails a tool. This PR adds the question `demo: failed tool` (B5, fixed in this PR). The browser check of W6 is still to run.
- Headless exit 4 (unknown session or invalid ref): not run in this check. The guide reports it as checked on 2026-12-23.
- Exit 5 and exit 1 were triggered with a pause of our own server and a SIGINT. These are test methods, not a path a user takes.
- Mouse click on a session row (B6): one test only. Not traced.
- Server Ctrl-C (demo scene 8): not pressed. The server was stopped with SIGTERM.
- Chromium only. Firefox and Safari were not run.

## Counts

- Web list items (16 items: W1, W3 to W17; W2 is an extra check): PASS 15. NOT POSSIBLE 1 (W6, fixed in this PR, see B5; not re-run in a browser). FAIL 0.
- Terminal list items: 22 checked. PASS 22. FAIL 0.
- Extra checks (W18 to W25, T21 to T29, headless 0, JSON, 2, 3, `--version`): all PASS.
- Observations that are not failures: B3, B6, B8.

## Cleanup

- The server (started in the temp HOME) was stopped by PID. The marks-target server was also stopped by PID.
- The tmux session `m1-tui` was stopped by name.
- The temp HOME holds the token file. It was removed.
- Nothing in the repo was staged, committed, or tagged. `uv.lock` was not touched.
