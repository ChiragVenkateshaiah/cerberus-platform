# Run the Cerberus console from zero

Run on 2026-12-23: pass with notes, tested in a fresh checkout, fake model only.
The version display was re-verified on 2026-12-23 on commit `e43f02d` (the tree after #461).

This guide starts from a clone. It runs the investigator server, the web client and the terminal client on your own machine. It uses the fake model and the recorded data only. No AWS call and no model call are made.

Raw record of the run: `docs/guides/run-from-zero-log.md`. Screenshots: `docs/guides/run-from-zero/`. Findings that the owner should decide on: the log, section "Findings", F1 to F12. Open gaps: section "Known gaps found by the run" at the end of this guide.

## Prerequisites

| Tool | Version used on 2026-12-23 | How to check | Notes |
|---|---|---|---|
| git | any recent | `git --version` | to clone |
| uv | 0.12.21 | `uv --version` | makes the app venv with Python 3.12 |
| Python 3.12 | 3.12.14 | (created in step 3) | uv finds it or downloads it. The download was not tested: 3.12.14 was already installed |
| Bun | 1.5.0 (the CI pin) | `bun --version` | on the test machine it was in `$HOME/.bun/bin` and not on PATH |
| Node | not used | none | the run commands do not call node |
| tmux | not recorded | `tmux -V` | only to hold the terminal client in a pseudo terminal. Any pseudo terminal works (not verified) |
| Chromium | 160.0.8195.19 (cached) | none | only for the browser checks. If it is missing: `cd console/web && bun run playwright install chromium` (not run here) |

Set the Bun path in every new terminal before you use bun:

```
export PATH="$HOME/.bun/bin:$PATH"
```

## Steps

Use one terminal for the server (step 5), one for the web and the commands, and one for the terminal client (step 8).
Set the same two values in each terminal that talks to the server:

```
export PORT=$(shuf -i 20000-60000 -n1)
export TMP_HOME=$(mktemp -d)
```

`TMP_HOME` keeps the token file and the session files out of your real `~/.cerberus`.

### 1. Get the code

```
git clone <REPO_URL> cerberus-platform
cd cerberus-platform
```

Expected: a checkout of `main`. `<REPO_URL>` is the public repository URL. The test run used a local clone of the
worktree, not the URL, so the network clone time was not measured.

### 2. Check the tools

```
export PATH="$HOME/.bun/bin:$PATH"
bun --version
uv --version
```

Expected: `1.5.0` and `uv 0.12.21` (or a later uv). Time: under 1 second.

### 3. Install the dependencies

```
make console-bun-install
uv venv --python 3.12 .venv-app
uv pip install --python .venv-app/bin/python --require-hashes -r console/requirements-app.txt
```

Expected: bun prints `140 packages installed`. The venv runs Python 3.12.14 with FastAPI 0.168.1 and uvicorn 0.57.0.
Time: bun 0.6 seconds and the venv 0.3 seconds, with a warm cache. A cold cache was not timed.

### 4. Build the web client

```
make web-build
```

Expected: the Vite build ends, and the last lines are `JS gzip 93.16 KB, budget 94.0 KB` and `bundle budget: ok`.
The build shows a warning about `node:fs`. It is harmless (see the troubleshooting table).
Time: about 2 seconds. An older tree printed 89.77 KB on the same day.

### 5. Start the investigator server

In terminal 1:

```
cd console
HOME="$TMP_HOME" PYTHONPATH=../agents ../.venv-app/bin/python -m cerberus_app --investigator --decisions --port "$PORT"
```

Expected banner, with your port:

```
http://127.0.0.1:<PORT>/  (recorded data, investigator routes on, fake model, synthetic text only; token: make inv-token; decision marks on; Ctrl-C to stop)
```

Leave the server running. The token is in `$TMP_HOME/.cerberus/console.token`, mode 600. It is new at each start. Do not print it into a chat or a file.

In terminal 2, check the server:

```
curl -s "http://127.0.0.1:$PORT/api/health"
```

Expected: `{"ok":true,"mode":"recorded","frontend":"dist","investigator":true}`.
Time: the server answers about 4 seconds after start.

`--decisions` turns on the owner marks (ADR 0045). `make app-investigator-marks` starts the same server with the marks on, on port 8765. `make app-investigator` starts the server with the marks off, which is the default (ADR 0045). Use it only when you do not need the marks. Both targets use the real home unless you set HOME. `make app-investigator-marks` refuses to start while another investigator uses the same state folder (the same HOME). It then prints `Cannot start: another investigator is running on this state folder.` Stop that server first, or use another HOME. `make app-investigator` answered its health check after 5 seconds, including the web build.

### 6. Open the web client

In a browser, open `http://127.0.0.1:<PORT>/#/investigator`. Type `127.0.0.1`, not `localhost`.

Get the token value with `HOME="$TMP_HOME" make inv-token` (a secret: copy it, do not paste it into a chat). Paste it into the field "Access token" and press Enter.

Expected: the page shows the heading "Connect" first. After Enter, the "Message" box has the focus. The header shows `Synthetic data, recorded` and `FAKE MODEL - synthetic text only`.

The web client keeps the token in memory only. A reload asks for the token again.

Time: not timed.

### 7. Check each Milestone 1 feature in the web client

Each row was run in a browser on 2026-12-23. Keys work on the web client as listed in `console/web/README.md`. Time: the scripted run of all rows took 8 seconds (the script's own timer). Manual use was not timed.

| # | Feature | How to reach it | Expected result | Result on 2026-12-23 |
|---|---|---|---|---|
| 1 | Question and scripted answer | type a question in "Message", press Enter | "This is a scripted reply from the fake model. No model was called and nothing was analysed..." | pass |
| 2 | Session list and new session | "Sessions" button, then Escape; "New session" button | the list shows the earlier sessions; the new session has no old turn | pass |
| 3 | Command palette | Ctrl+K, or the "Commands (Ctrl+K)" button | the "Commands" dialog opens; Escape closes it | pass |
| 4 | Tabs | "New tab" button; Alt+T; Alt+1 to Alt+8 | two tabs, the second one named "New" | pass |
| 5 | Compare | `/compare <id> <id>` with two full 32-character session ids | the "Compare" dialog. Each row is one step and shows `same` or `only in the second run`. Two runs of the same question show `No differences.` | pass (the ids came from the server list, see the known gaps, F5). The 2026-12-24 check used one id of a session with 1 turn and one with 2 turns |
| 6 | Findings and reviews (read only) | `/findings` | the "Findings and reviews" dialog, one row per item, status as recorded | pass (25 rows) |
| 7 | Owner mark (a local record) | the server must run with the marks on: step 5, or `make app-investigator-marks`; then `/findings`, select a row, "Mark...", "Mark approved" | the mark dialog; then the line `Owner mark: approved (record only)` | pass |
| 8 | Tool policy (read only) | `/policy` | the "Tool policy" dialog; one row per tool; nothing can be changed | pass |
| 9 | Export | "Export" button, or `/export` | a text file `cerberus-export-<8 hex>-<stamp>.txt` downloads | pass |
| 10 | Evidence references | type `@` in "Message" | a list of sessions to reference | pass |
| 11 | Version footer | look at the bottom of the page | the footer text `Cerberus 0.1.0 Acheron (alpha)` after `Cerberus Console, served by the local server.` | pass on 2026-12-23 on commit `e43f02d`. The first run used an older tree with no footer (F9) |

Check the owner mark file after feature 7:

```
stat -c "%a %n" "$TMP_HOME/.cerberus/decisions" "$TMP_HOME/.cerberus/decisions/decisions.jsonl"
```

Expected: `700` for the folder and `600` for the file. The file holds one line per mark.

Screenshots of features 1 to 10 are in `docs/guides/run-from-zero/`: `01` answer, `02` sessions, `03` palette, `04` tabs,
`05` compare, `06` findings, `07` mark dialog, `08` mark saved, `09` tool policy, `10` evidence references. Export has no picture: it is a download.
`11-version-footer.png` shows the footer at 1280 by 800 pixels, on commit `e43f02d`. It shows no token and no home path.

### 8. Start the terminal client

Check the version first. This needs no server:

```
make tui ARGS=--version
```

Expected: `cerberus 0.1.0 Acheron alpha`, and the exit code is 0 (checked on 2026-12-24 at `VERSION` 0.1.0).

In terminal 3, from `cerberus-platform`, hold the client in a pseudo terminal with tmux:

```
tmux new-session -d -s cerberus-tui -c "$PWD" -x 120 -y 40 \
  "env HOME=$TMP_HOME CERBERUS_INV_URL=http://127.0.0.1:$PORT CERBERUS_INV_TOKEN_FILE=$TMP_HOME/.cerberus/console.token PATH=$HOME/.bun/bin:\$PATH make tui; sleep 600"
tmux capture-pane -t cerberus-tui -p
```

Expected: `FAKE MODEL - synthetic text only`, and the composer line `> ` at the bottom.
Time: the screen was ready about 8 seconds after the start (timed by a sleep, not exactly).

Send keys and read the screen with:

```
tmux send-keys -t cerberus-tui "/findings" Enter
tmux capture-pane -t cerberus-tui -p
```

Commands to check, in this order. Press Escape to close each panel before the next command:

| Command or key | Expected result |
|---|---|
| a question, then Enter | the scripted reply and the tool blocks `runs ok` and `review ok` |
| `/help` | the help panel with the keys and commands |
| `/findings` | "Findings and reviews: recorded status, read only." and the rows |
| `m` on a row (in the list) | the "Owner mark" dialog with `No`, `Mark approved`, `Mark rejected`, `Withdraw mark` |
| `/policy` | "Tool policy", "Read only. Set in code, not here." and one row per tool |
| `/export` | `Exported cerberus-export-<8 hex>-<stamp>.txt in ~/.cerberus/exports` |
| `/import <that file name>` | "Imported file, read only, not a live session", then the items. Escape closes it |
| `C-l` (Ctrl+L) | the leader hint, for example `k  show the previous tab` |
| `/quit` | the client ends |

Not done here: saving a mark from the terminal, `/retry`, and the Ctrl+L second letters.

Stop the tmux session after you are done: `tmux kill-session -t cerberus-tui`.

### 9. Ask one question from the command line

In terminal 2:

```
CERBERUS_INV_URL="http://127.0.0.1:$PORT" CERBERUS_INV_TOKEN_FILE="$TMP_HOME/.cerberus/console.token" HOME="$TMP_HOME" make run Q="What is in the last run?"
```

Expected: the scripted reply on one line, and exit code 0. Time: under 1 second.

For one JSON line on stdout, add `ARGS="--json --timeout 60"`. Expected: `{"session":"<32 hex>","turn":1,"status":"ok",...}`.

The headless client has a version line too. From `console/client-core`, run `bun --conditions=browser bin/cerberus-run.ts --version`. Expected: `cerberus 0.1.0 Acheron alpha`, and exit code 0 (checked on 2026-12-24 at `VERSION` 0.1.0). It reads no token and makes no request (`console/client-core/src/cli/cli-version.test.ts`).

Exit codes, checked by running `bun --conditions=browser bin/cerberus-run.ts -- "<question>"` from `console/client-core`:

| Code | Meaning | Checked on 2026-12-23 |
|---|---|---|
| 0 | the answer was printed | yes |
| 1 | the turn failed or was cancelled | not tested |
| 2 | usage error (for example, no question) | yes |
| 3 | no server, or the token file is missing | yes |
| 4 | the server refused: unknown session, or an invalid 32-digit ref | yes |
| 5 | the turn did not finish within `--timeout` | not tested |

### 10. Stop the server

In terminal 1, press Ctrl-C. Optional: `rm -rf "$TMP_HOME"` removes the temp home and its token file.

## Troubleshooting

Each row was seen on 2026-12-23, unless the row says it is from the README only.

| Problem | What you see | Fix |
|---|---|---|
| bun is not found | `bun: command not found` (`make console-bun-install` or `make tui`) | `export PATH="$HOME/.bun/bin:$PATH"`. This is where bun 1.5.0 sat on the test machine |
| The client cannot find the server | `No console server is running on this machine. Start it with: make app-investigator` (exit 3) | the server is not running, or `CERBERUS_INV_URL` has another port. Set it to `http://127.0.0.1:<PORT>` |
| The token file is missing | the same message as above (exit 3) | set `CERBERUS_INV_TOKEN_FILE` to the file that step 5 wrote |
| No owner marks | `m` does nothing; no mark text in the findings | the server runs without `--decisions`. Use step 5, or `make app-investigator-marks` (F1, fixed on `e43f02d`) |
| Keys do nothing in the terminal client | typed text disappears | a dialog or the help panel is open. Press Escape, then type again (F12, see known gaps) |
| `make inv-token` shows a different token | the token is from your real home | set HOME to the same temp dir as the server: `HOME="$TMP_HOME" make inv-token`. `make inv-token` reads the real HOME unless HOME is set (F11) |
| Vite warning about `node:fs` | `Module "node:fs" has been externalized for browser compatibility` | harmless. The build passes and the budget holds (F7, see known gaps) |
| Playwright cannot be loaded | `Cannot find module 'playwright'` | the package in `console/web` is `@playwright/test` |
| Session ids are short in the list | the Sessions list shows 8 characters | the full 32-character id is needed for `/compare`. The terminal shows it in the CONTEXT panel as "session id" (F5, see known gaps) |
| Compare shows a fixed notice and opens nothing | a short or same id is refused | use two different full 32-character ids |
| `@run:zzzz` in a question | no error, exit 0 | a ref must have 32 lowercase hex digits. A malformed ref is sent as text (F4, see known gaps) |
| An unknown valid-looking ref | exit 4, "a reference in it is not valid" | expected. Use a session id from the list |
| `cerberus --version` | `command not found`: there is no `cerberus` command | use `make tui ARGS=--version` or `bun --conditions=browser bin/cerberus-run.ts --version` (F10, fixed on `e43f02d`) |
| An older checkout prints `The only option is --last.` for `--version` | the checkout is from before the version work | pull the code to commit `e43f02d` or later |
| No version footer | the page has no version text | the checkout is older than `e43f02d`. Pull the code (F9, fixed on `e43f02d`) |
| Token refused (from the README, not seen in this run) | `Token refused. Another server may have replaced it.` | restart one server. The token changes at each start (`console/tui/README.md`) |

## What to show in a demo

Run the steps in this order. Each line names the command or key, and what to say.

1. Start the server (step 5). Say: fake model, recorded data, loopback only, nothing leaves the machine.
2. Point at the footer at the bottom of the page (feature 11). Say: this is release 0.1.0, Acheron, alpha.
3. Connect with the token (step 6). Say: the token is in memory only, never in the URL.
4. Ask a question (feature 1). Say: the answer is scripted. No model was called.
5. Open Sessions, then "New session" (feature 2).
6. Press Ctrl+K (feature 3).
7. Open "New tab" (feature 4). Alt+1 and Alt+2 are in `console/web/README.md`, but they were not pressed in this run.
8. Type `@` in the message box (feature 10).
9. Run `/findings`, then open a row. Say: the status is as recorded; nothing changes it.
10. Press "Mark..." and then "Mark approved" (feature 7). Say: a local note; it runs nothing and sends nothing. Show the file mode with `stat` (700 and 600).
11. Run `/compare <id> <id>` with two full ids (feature 5). Get the full ids from the terminal client, because the web list shows 8 characters (F5).
12. Run `/policy` (feature 8). Say: read only, set in code.
13. Press "Export" (feature 9). Say: the export is a text file of the session.
14. Switch to the terminal client (step 8): `make tui ARGS=--version`, then `/findings`, `m`, `/export`, `/import <file>`, then Ctrl+L.
15. Run one question from the command line (step 9), with `--json`.

Do not say that the answers come from a real model, that the console runs on AWS, or that it is public. The scope is in `console/README.md` and `console/web/README.md`.

## What was not verified

The second run on 2026-12-24 (`docs/guides/m1-verification.md`) covered tool blocks, themes, `/retry`, the cost and
context meters, saved templates, the Replay, Runs and Security screens, the keymap file, the leader second keys, the
terminal mark save, and the headless exit codes 1 and 5. Still not verified:

- The footer was checked on Chromium at 1280 by 800 pixels, on Linux only. The `--version` output was checked on
  Linux only. Firefox and Safari were not run.
- A failed tool block: the default fake script has only successful calls. Ask `demo: failed tool` (exact text) to see one failed block (B5). The failure is real, through the real loop; the model is still a scripted fake.
- The full end-to-end suite (`make web-e2e`): not run in these runs. CI runs it.
- Cold-cache install times and a Python download by uv: not measured.
- A clone from the public URL: the tests used a local clone. Other operating systems: not verified.
- Any AWS path (`make app-investigator-live`, `make app-live`): out of scope, not run.

## Findings for the owner

The F-numbers match the raw log. Status on commit `e43f02d`:

- F1. `Makefile` (`app-investigator`, `app-web`): the targets start without `--decisions`. Fixed by a new target `app-investigator-marks`. The existing targets were not changed, so they still start with the marks off.
- F2. `README.md` prerequisites: Python 3.12 and Bun 1.5.0 are now listed. Fixed.
- F3. `README.md` has a run section for the local console ("Run the local console"). Fixed.
- F4. A malformed ref is sent as text and exits 0. Open. See known gaps.
- F5. The web Sessions list shows 8-character ids. Open. See known gaps.
- F6. The milestone plan said 89.70 KB. It now says 89.80 KB, the value the build printed on `e43f02d`. Fixed.
- F7. The `node:fs` warning at build time. Open. See known gaps.
- F8. `console/README.md` says Playwright 1.65.1, and `console/web/package.json` pins 1.66.0. Not changed. The README line is about the live check harness (`cerberus_live_check`), and the Makefile pins that harness to 1.65.1 (`Makefile` lines 95 and 100). The two pins may differ by design. The owner should confirm.
- F9. The version footer. Present on `e43f02d` and checked in the browser. The first run used an older tree, so the footer was missing then.
- F10. There is no `cerberus` command. The `--version` flag exists on the terminal client and on `cerberus-run.ts`. Checked on `e43f02d`.
- F11. `make inv-token` reads the real HOME unless HOME is set. The guide and the troubleshooting table now say so. The code was not changed.
- F12. Typed keys are lost while a dialog is open. This is documented behaviour. See known gaps.

## Known gaps found by the run

These gaps are open. This guide does not change the code for them.

- F4. `console/README.md:379-380` says a bad ref makes the run exit 4. A ref must be `@run:` plus 32 lowercase hex digits (`console/cerberus_investigator/refs.py:17`). A malformed ref such as `@run:zzzz` is sent as text and exits 0. A well-formed unknown ref exits 4.
- F5. The web Sessions list shows 8-character id prefixes (screenshot `02-sessions-list.png`). `/compare` needs full 32-character ids. The web UI shows no full id. The terminal client shows it in the CONTEXT panel ("session id:"). A demo that compares in the web client needs another way to get the id. The line in the web code was not traced.
- F7. `console/client-core/src/token-file.ts:4` imports `node:fs`. The web build warns that the module is externalized for the browser. The build passes and the budget holds. The import chain that puts this file in the browser graph was not traced.
- F12. While a dialog or the help panel is open, typed keys do not reach the composer. The rule is documented in `console/tui/README.md:137`. It is not a fault, but a command typed at that time is lost. Say so before a demo.
- B1. `console/client-core/src/cli/run-cli.ts:555`. The timeout text says `1 seconds` for a 1-second timeout. Being fixed in a follow-up PR.
- B2. `console/tui/src/commands.ts:206-208` and `console/tui/src/status.tsx:51`. Success notes, such as the export note and the `/theme` note, show with the label `error:`. Being fixed in a follow-up PR.
- B3. `console/web/src/commands.ts:68` and `console/tui/src/commands.ts:72`. `/status` always sets the source to `live`, even when nothing is read. The panels then show `Source: live.` or `source: live`. Being fixed in a follow-up PR.
- B5. `console/cerberus_investigator/adapter.py`. The default fake script has only ok tool calls. Fixed in this PR: the question `demo: failed tool` gives one failed block. The browser check of that block was not run in this PR.
- B6. `console/web/src/list.tsx` and `console/web/src/sessions.tsx:120`. In one Playwright test, a mouse click on a session row did not open the session. The keyboard works. Open, not traced.
- B7. `console/cerberus_app/server.py:496`. `make app-investigator-marks` refuses to start while another investigator uses the same state folder. Documented in step 5 and in the demo script.
- B8. `docs/guides/m1-verification/tui/t12-import.txt`. The first `/import` after `/export` showed no panel in 1.5 seconds. The next try opened it. Not reproduced in a loop. Open.
- B9. The status line shows `- of - tokens (estimate)` before the first turn, in the web and the terminal. Cosmetic. Open. The verification doc gives no file or line.
