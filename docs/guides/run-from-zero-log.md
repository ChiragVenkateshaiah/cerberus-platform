# Run from zero: raw log (2026-12-23)

Raw record of the run that the guide `docs/guides/run-from-zero.md` describes. Times are UTC unless a line says
otherwise. Durations come from `date` or from the tool's own report; a figure marked "1 s resolution" is a whole-second
reading. Tokens and session ids are masked. The scratch work (clone, driver script, tmux pane) lived under `/tmp/rfz/`
and was not committed. Only `docs/guides/` changed in the worktree.

Setup of the run: a fresh `git clone` of the worktree at commit `1c6fc2b` (a local clone, not the GitHub URL), a temp
HOME for every server and client, random loopback ports, fake model only, no AWS, no network model call. Start 17:04:20.

## 1. Prerequisites

Commands and output (trimmed):

```
python3 --version        -> Python 3.14.4
uv --version             -> uv 0.12.21
$HOME/.bun/bin/bun --version -> 1.5.0
bun --version            -> zsh: command not found: bun   (ERROR: bun is not on PATH in this shell)
node --version           -> v24.21.0
which tmux script        -> /usr/bin/tmux, /usr/bin/script
uv python list           -> cpython-3.12.14 found under ~/.local/share/uv/python (no download needed)
```

Source of the versions: `Makefile` line 333 (`uv venv --python 3.12`), `Makefile` line 115 and
`.github/workflows/console-bun.yml` line 54 (Bun 1.5.0), `console/requirements-app.txt` (pinned packages).
Result: step done. Surprise: bun is not on PATH by default here, only in `$HOME/.bun/bin`.

Make help: `make help` lists the targets. Lines used: `console-bun-install`, `web-build`, `app-investigator`, `app-web`,
`inv-token`, `tui`, `run`, `app`. The output is long; `make help | head -80` cut it. No problem.

## 2. Clone and install

```
git clone -q <WORKTREE> /tmp/rfz/clone   -> exit 0, 0 s
git log --oneline -1                                                            -> 1c6fc2b
ls console | grep -c node_modules                                               -> 0 (no node_modules before install)
PATH=$HOME/.bun/bin:$PATH make console-bun-install                              -> "140 packages installed [592.00ms]", 0.6 s
uv venv -q --python 3.12 .venv-app                                              -> exit 0
uv pip install -q --python .venv-app/bin/python --require-hashes -r console/requirements-app.txt -> exit 0, 0.32 s
.venv-app/bin/python --version                                                  -> Python 3.12.14
fastapi 0.168.1, uvicorn 0.57.0
```

Notes: the bun and uv times are warm-cache times. Cold-cache times were not measured. Exit status of the bun step was
not captured (zsh has no `PIPESTATUS`); the bun output shows success. Surprise: none in the install.

## 3. Build the web client

```
PATH=$HOME/.bun/bin:$PATH make web-build      -> exit 0, 2 s
```

Output (trimmed):

```
vite v8.4.2 building client environment for production...
[plugin rolldown:vite-resolve] Module "node:fs" has been externalized for browser compatibility,
  imported by "/tmp/rfz/clone/console/client-core/src/token-file.ts".
dist/assets/index-CnKK8wci.js   307.15 kB | gzip: 92.39 kB
JS gzip 89.77 KB, budget 90.0 KB; CSS gzip 5.82 KB, budget 6.5 KB
bundle budget: ok
```

Surprise: the Vite warning (see Findings F7). The build passed. The milestone plan says 89.70 KB (Findings F6).

## 4. Start the investigator server (fake model, decision marks on)

```
PORT=26862 (from shuf -i 20000-60000 -n1; the number is random per run)
mkdir -p /tmp/rfz/home
cd console && HOME=/tmp/rfz/home PYTHONPATH=../agents ../.venv-app/bin/python -m cerberus_app --investigator --decisions --port $PORT
```

Output (trimmed, the port is the random one):

```
http://127.0.0.1:26862/  (recorded data, investigator routes on, fake model, synthetic text only; token: make inv-token; decision marks on; Ctrl-C to stop)
```

Checks:

```
stat -c "%a %n" /tmp/rfz/home/.cerberus/console.token     -> 600 (file; the value was not printed)
ls -la /tmp/rfz/home/.cerberus                           -> console.lock (600), console.token (600), sessions/ (700)
curl -s http://127.0.0.1:26862/                          -> HTTP 200, text/html; charset=utf-8
curl -s http://127.0.0.1:26862/api/health                -> {"ok":true,"mode":"recorded","frontend":"dist","investigator":true}
```

Time to answer health: about 4 s after start (the script waited 4 s; the exact time was not measured).

Second check, the one-target start (the lightest path):

```
env HOME=/tmp/rfz/home2 PORT=<random> make app-investigator      (background, nohup)
curl http://127.0.0.1:<random>/api/health                        -> {"ok":true,"mode":"recorded","frontend":"dist","investigator":true}
health answer after 5 s (includes the web build)
banner has no "decision marks on" text                           -> 0 matches (no --decisions in the target)
HOME=/tmp/rfz/home2 make -s inv-token | wc -c                     -> 65 (64 hex + newline; not printed)
```

Surprise: `make app-investigator` does not pass `--decisions` (Findings F1).

## 5. Web client and browser checks

Browser: Playwright package `@playwright/test` 1.66.0 from `console/web/node_modules`, and the Chromium already in
`~/.cache/ms-playwright` (version 160.0.8195.19). `bun run playwright install chromium` was not run (the cache existed).

Surprise (own script error, not a repo fault): the first `require("playwright")` failed with `Cannot find module
'playwright'`. The installed package is `@playwright/test`. Fixed in the driver. The driver file is
`/tmp/rfz/scripts/drive.cjs`, not committed.

Driver run (one fresh page and one Connect per feature):

```
node drive.cjs      -> DRIVER_EXIT=0, 8 s in total for 11 checks
PASS F1-answer (0.8s)      scripted reply shown
PASS F2-sessions (1.2s)    list opened, new session has no old turn, new turn answered
PASS F3-palette (0.5s)     Ctrl+K opened Commands, Escape closed it
PASS F4-tabs (0.7s)        two tabs shown
PASS F5-compare (0.7s)     compare of two of 4 session ids
PASS F6-findings (0.5s)    25 rows shown
PASS F7-mark (0.8s)        mark saved, record only text shown
PASS F8-policy (0.5s)      policy dialog opened, read only
PASS F9-export (0.6s)      download saved as cerberus-export-<ID8>-<stamp>.txt
PASS F10-version (0.3s)    version footer NOT shown
PASS F11-refs (0.6s)       @ opened the session list
```

Caveat for F10: the driver prints PASS for "footer absent". It does not count as a pass of a feature. The footer does not
exist in the tree (Findings F9).

Other checks in this step:

```
Mark check: stat -c "%a" /tmp/rfz/home/.cerberus/decisions              -> 700
Mark check: stat -c "%a" /tmp/rfz/home/.cerberus/decisions/decisions.jsonl -> 600 (1 line)
Export check: download written to /tmp/rfz/downloads (outside the home)  -> 431 bytes
```

The web Sessions list shows 8-character ids only (Findings F5). The driver read the full ids from the server list
(`GET /api/inv/sessions`, header `X-Cerberus-Token`, token read from the file and not printed).

Screenshots: 11 captured in `/tmp/rfz/shots/`, each read and checked for tokens and home paths. The one for `@` was
named 11 and is now 10 in the worktree (`docs/guides/run-from-zero/`). The first one was numbered 02; the files were
renumbered from 01 to 10 in the worktree only.

## 6. Terminal client (tmux pseudo terminal)

`--version` first (no pty needed):

```
cd console/tui && HOME=/tmp/rfz/home CERBERUS_INV_URL=http://127.0.0.1:26862 CERBERUS_INV_TOKEN_FILE=/tmp/rfz/home/.cerberus/console.token bun --conditions=browser src/main.tsx --version
  -> "The only option is --last."   exit 1   (1 s resolution)
```

Surprise: there is no `--version` flag and no `cerberus` command (Findings F10).

Start in tmux:

```
tmux new-session -d -s rfz -x 120 -y 40 "cd /tmp/rfz/clone && env HOME=/tmp/rfz/home CERBERUS_INV_URL=http://127.0.0.1:26862 CERBERUS_INV_TOKEN_FILE=/tmp/rfz/home/.cerberus/console.token PATH=$HOME/.bun/bin:\$PATH make tui; sleep 600"
sleep 8; tmux capture-pane -t rfz -p
```

Result: the pane shows `FAKE MODEL - synthetic text only` and the composer `> |` after about 8 s (sleep-based, not timed exactly).

Steps and results (keys by `tmux send-keys -t rfz ... Enter`):

| Step | Result |
|---|---|
| "What is in the last run?" | turn 1 done, "This is a scripted reply from the fake model...", tool blocks "runs ok", "review ok" |
| `/help` | help panel with the keys and the commands |
| `/findings` sent while the help panel was open | NOT run: the keys went to the help panel (the README rule for open dialogs). Escape first, then `/findings` again |
| `/findings` (after Escape) | "Findings and reviews: recorded status, read only.", rows `triage status: finding ...` and `review status: reviewed ...` |
| `/policy` | "Tool policy", "Read only. Set in code, not here.", one row per tool with its limit |
| `/export` | `Exported cerberus-export-<ID8>-<stamp>.txt in ~/.cerberus/exports` (file in the temp HOME, mode 0600 per README) |
| `/import cerberus-export-<ID8>-<stamp>.txt` | "Imported file, read only, not a live session", banner, Session, Turns, the items, "Lines 1-8 of 8. Up and Down scroll. Escape closes." |
| Ctrl+L (C-l) | hint shows the leader keys, for example `k  show the previous tab` |
| `m` on a finding | Owner mark dialog: `No` (focused), `Mark approved`, `Mark rejected`, `Withdraw mark` |
| `/quit` | sent; whether the client exited was checked in cleanup (see the cleanup entry) |

Not done in the TUI: saving an owner mark (only the dialog was opened and closed), Ctrl+L followed by a letter, `/retry`.

## 7. Headless `cerberus run`

Through make (the documented command):

```
CERBERUS_INV_URL=http://127.0.0.1:26862 CERBERUS_INV_TOKEN_FILE=/tmp/rfz/home/.cerberus/console.token HOME=/tmp/rfz/home make run Q="What is in the last run?"
  -> the scripted reply line, exit 0 (time: under 1 s, 1 s resolution)
make run Q="Give me JSON" ARGS="--json --timeout 60" > /tmp/rfz/run-json.out
  -> exit 0, one JSON line: {"session":"<SESSION>","turn":1,"status":"ok","stop_reason":null,"answer":"This is a scripted reply ...","tool_calls":[{"name":"runs","ok":true},{"name":"review","ok":true}],"model_calls":3,"cost":"none","error_code":null,"truncated":false}
```

Exit codes, the bun entry point called directly (`cd console/client-core && bun --conditions=browser bin/cerberus-run.ts -- "<question>"`):

| Case | Exit | stderr (first line, trimmed) | Doc says |
|---|---|---|---|
| ok question | 0 | (none) | 0 |
| token file missing | 3 | `No console server is running on this machine. Start it with: make app-investigator` | 3 |
| server down (port 1) | 3 | same text | 3 |
| session not found (`--session` 32 zeros) | 4 | `The server refused the question: the session was not found.` | 4 |
| malformed ref `@run:zzzz` | 0 | (none); the text was sent as plain text | 4 (Findings F4) |
| valid-shape unknown ref `@run:` + 32 zeros | 4 | `The server refused the question: a reference in it is not valid.` | 4 |
| no question | 2 | `Usage: cerberus-run [--session <id> | --last] [--tools] [--json] [--timeout <s>] -- "<question>" ...` | 2 |

Token leak check: `grep -c <token value>` on every stdout and stderr file above returned 0. Exit codes 1 (turn failed)
and 5 (timeout) were not tested.

## 8. Cleanup

- `tmux kill-session -t rfz`: the pane was still alive (`sleep 600` kept it open). The pane's own process was `sleep`.
  Before the kill, three processes matched `bun --conditions=browser src/main.tsx`. After the kill there were none.
  So `/quit` was sent, and the client process ended only with the kill.
- The first `kill` used the PID from `$!`, which was the wrapper (2258501). The Python server was child 2258503.
  The second server's wrapper was 2274264 and its python child 2274514. Both Python processes were killed by PID.
  Result: `pgrep -af cerberus_app` returns 0 lines, and both health URLs answer nothing.
- Playwright browser: closed by the driver (`browser.close()`).
- Real HOME: `~/.cerberus` existed before this run (its files date from 2026-12-14 to 2026-12-19, and the newest
  change is 2026-12-19). This run did not write to it. The stale `console.token` in it was not read or printed.
- The scratch tree `/tmp/rfz/` (clone, shots, temp HOMEs) was left in place. It holds no committed file.

## Findings (no code was changed; each one is a note for the owner)

- F1. `Makefile:345` (`app-investigator`) and `Makefile:347` (`app-web`, an alias) start the server without
  `--decisions`. The owner marks (ADR 0045) are off with these targets. The banner shows no decision-mark text. The web
  README (`console/web/README.md:174`) and the terminal README (`console/tui/README.md:97`) say marks appear when the
  server runs with `--decisions`. The command that enables them is not in any target except the e2e launcher
  (`console/web/e2e/serve.py`).
- F2. `README.md:212` (prerequisites) lists AWS account, Terraform or OpenTofu, AWS CLI, Docker and uv. It does not list
  Bun 1.5.0 (`Makefile:115`, `.github/workflows/console-bun.yml:54`) or Python 3.12 (`Makefile:333`). A newcomer
  without Bun gets `make console-bun-install` failing with "bun: command not found".
- F3. `README.md` (root) has no run section for the console. The investigator run steps are only in
  `console/tui/README.md:10-16` and `console/web/README.md:6-10`, and the headless steps in `console/README.md:340-355`.
  `console/README.md:338` points to `console/web/README.md` for the web client.
- F4. `console/README.md:379-380` says "A bad ref makes the server refuse the question, and the run exits 4." A ref
  must be `@run:` plus 32 lowercase hex digits (`console/cerberus_investigator/refs.py:17`). A malformed ref such as
  `@run:zzzz` is sent as text and exits 0 (observed). A well-formed unknown ref exits 4 (observed). The sentence should
  name the 32-digit rule.
- F5. The web Sessions list shows 8-character id prefixes (screenshot `02-sessions-list.png`). `/compare <id> [id]` needs
  full 32-character ids. The web UI shows no full id; the terminal shows it in the CONTEXT panel ("session id:").
  A demo that compares in the web client needs another way to get the id.
- F6. `docs/plans/2026-12-23-console-milestones.md:57` says the web JS bundle is 89.70 KB of 90 KB. The build printed
  89.77 KB gzip (budget 90.0 KB). One of the two numbers is stale.
- F7. The web build warns: Module "node:fs" has been externalized for browser compatibility, imported by
  `console/client-core/src/token-file.ts` (its `node:fs` import is at line 4). The build passes and the budget holds.
  The import chain that puts this file in the browser graph was not traced.
- F8. `console/README.md:492` says Playwright 1.65.1 drives the headless shell. `console/web/package.json:21` pins
  `@playwright/test` 1.66.0. One of the two is stale, or the live-check harness uses a different version (not traced).
- F9. The version footer `Cerberus <VERSION> <Codename> (<stability>)` is not in the tree. `VERSION` holds `0.1.0-dev`.
  No codename or stability text exists in `console/tui`, `console/client-core` or `console/web` source. The milestone
  plan does not list the footer, so this may be a wrong expectation, not a bug.
- F10. There is no `cerberus --version` and no `cerberus` command. The terminal client (`console/tui/src/main.tsx`)
  prints `The only option is --last.` and exits 1 for any other argument. The headless CLI is
  `console/client-core/bin/cerberus-run.ts`, reached through `make run`.
- F11. `make inv-token` (`Makefile:354-355`) and the server's token file path use the real HOME unless HOME is set.
  The guide sets HOME for a temp run. The README does not say so.
- F12. Note for the demo, not a fault: while a dialog or the help panel is open, typed keys do not reach the composer
  (`console/tui/README.md:137`). A command typed at that time is lost.

## 9. Re-check on the tree at commit e43f02d (2026-12-23)

Done after #461 (versioning S2 and the web footer) merged. Scratch files under `/tmp/rfz/`. Fake model only, temp HOME,
random loopback port, the server stopped by PID after the check.

```
make web-build                         -> JS gzip 89.80 KB, budget 90.0 KB; bundle budget: ok
grep in console/web/dist/assets/*.js   -> the footer text "Cerberus 0.1.0-dev Acheron (alpha)" is in the bundle
headless Chromium (Playwright 1.66.0), footer read from the page:
  FOOTER_TEXT="Cerberus Console, served by the local server. Cerberus 0.1.0-dev Acheron (alpha)"
  TOKEN_VISIBLE=false, HOME_VISIBLE=false
  screenshot 1280 x 800 -> docs/guides/run-from-zero/11-version-footer.png (read back: no token, no home path)
make tui ARGS=--version                -> cerberus 0.1.0-dev Acheron alpha   exit 0
bun --conditions=browser bin/cerberus-run.ts --version (console/client-core) -> cerberus 0.1.0-dev Acheron alpha   exit 0
```

Result: F9 and F10 are fixed on this tree. The guide, the feature 11 row and the troubleshooting rows now say so.
F1 has a new target, `make app-investigator-marks`. The step for the owner mark names it. The existing targets are unchanged.
