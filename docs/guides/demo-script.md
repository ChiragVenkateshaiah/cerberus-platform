# Demo script: Cerberus console, Milestone 1

Status: written 2026-12-23. Corrected 2026-12-24 after the Milestone 1 verification run (`docs/guides/m1-verification.md`). Not rehearsed or recorded yet. The owner rehearses and records it.

This script shows the local Cerberus console. It runs on the fake model, on one laptop, with recorded data.
Use it for a live demo of about 10 minutes. The recording plan is in `docs/guides/demo-recording-plan.md`.

Every command here comes from `docs/guides/run-from-zero.md`, unless a line says "(not verified)".
A step marked "(not verified)" was not checked in the runs of 2026-12-23 or 2026-12-24. Do not claim it on stage until
you have run it once.

Fake model, local only, recorded data.

## Audience

- Main audience: a hiring manager and a peer engineer.
- Side branch: a security audience. Use the security branch in the 20-minute version.

## Length

- 10 minutes: the full script (scenes 1 to 8).
- 5 minutes: scenes 1, 2, 3, 5 and 8 at 0:30, 1:00, 1:30, 1:30 and 0:30 (5:00 in total).
- 20 minutes: the full script, then the extension at the end of this file.

## Opening line (20 seconds)

Say:

"This is Cerberus, a console that helps an engineer investigate a platform incident, and today it runs on a scripted fake model, on my laptop, with recorded data."

## The story

A recorded platform run went wrong. The viewer follows the investigator from "What happened?" to "Who decides?".
The answers are scripted. The console does not analyse the run. The viewer must see that clearly.

## Scenes

| Scene | Time | Do (exact commands or keys) | Say (plain words) | The viewer should notice |
|---|---|---|---|---|
| 1 Setup and honesty | 0:30 | Terminal 1: run the server command from step 5 of the guide, with `--decisions`. Terminal 2: run `curl -s "http://127.0.0.1:$PORT/api/health"`, then `make tui ARGS=--version`. Browser: open `http://127.0.0.1:<PORT>/#/investigator` and point at the footer. | "Local only. Fake model. Recorded data. Nothing leaves this laptop." | The banner says "recorded data", "fake model" and "loopback" (127.0.0.1). The health line says `"mode":"recorded"`. The footer says `Cerberus 0.1.0-dev Acheron (alpha)`. The terminal prints `cerberus 0.1.0-dev Acheron alpha`. |
| 2 Open a recorded incident | 1:30 | Browser: connect with the token. The token is pasted off camera. Click "Sessions". Open a session with the keys: Down, Down, Enter. A mouse click on a session row did not open it in one test (2026-12-24), so use the keys. Optional: open the Replay screen and step through one window. Optional: `/runs` in the terminal. | "This is a recorded run. A platform run went wrong. I start with: what happened?" | The header shows `Synthetic data, recorded` and `FAKE MODEL - synthetic text only`. The list shows the earlier sessions. |
| 3 Ask a question, see tools and evidence | 2:00 | Browser: type `What is in the last run?` and press Enter. Type `@`. The session list opens. Terminal: ask the same question. Optional: `/tools`. Optional: Ask: `demo: failed tool`. Show the failed tool block: it opens by default and shows its failure text. Then the answer says the tool could not read the record. This is a real tool failure through the real loop; the model is still the scripted fake. | "The answer is scripted. It does not analyse the run. Each tool call is shown with its result." | The text "This is a scripted reply from the fake model. No model was called". The terminal shows the tool blocks `runs ok` and `review ok`. The `@` list opens. With the optional question, one failed block opens and the answer says the tool could not read that record. |
| 4 Compare two runs | 1:30 | Browser: `/compare <id> <id>`, with two full 32-character session ids copied before the take. Take the ids from the terminal client (the CONTEXT panel, "session id"). Use one id of a session with 1 turn and one id of a session with 2 turns. Two runs of the same question show `No differences.`, so do not compare a session with itself. Do not use the 8-character ids in the Sessions list. | "Two runs, side by side. Which values change?" | Each row is one step. It shows `same` or `only in the second run`. Show a row with values only after you find a pair that shows them. The Sessions list shows 8-character ids only (gap F5). |
| 5 Findings and the owner mark | 1:30 | The server from scene 1 already runs with `--decisions`, so do not restart it. Browser: type `/findings`, open a row, press "Mark...", then "Mark approved". Terminal 2: `stat -c "%a %n" "$TMP_HOME/.cerberus/decisions" "$TMP_HOME/.cerberus/decisions/decisions.jsonl"`. | "A mark is a note on this laptop. It runs nothing and sends nothing." | The line `Owner mark: approved (record only)`. The status of the row stays as recorded. The folder mode is 700 and the file mode is 600. |
| 6 Ask first, then policy | 1:15 | Terminal 2: type `/status`. At the confirm, answer No. Press Escape or Enter, and the dialog closes with no read. Then type `/policy`. | "Live AWS reads ask first. The default is No. I say No." Then: "The tool policy is read only. It is set in code." | The confirm text "Live read, costs cents. Run?" with No as the default (checked on 2026-12-24). The policy dialog says "Read only. Set in code, not here." |
| 7 Export, import, tabs and keys | 1:15 | Terminal 2: `/export`. Note the file name. Then `/import <file name>`. Press Escape. Optional: Ctrl+L, then `t`. Browser: Ctrl+K opens the Commands dialog. Click "New tab". Optional: Alt+T adds a tab. Alt+1 and Alt+2 select tab 1 and tab 2. | "Export writes this session to a text file on this laptop. Import reads it back as read-only text. It is not a live session." | The banner `Imported file, read only, not a live session`. The Commands dialog opens and closes with Escape. Two tabs show, the second named "New". |
| 8 Close: cost and meters | 0:30 | Terminal 2: `/cost`. Then say the cost line. Stop the server with Ctrl-C in terminal 1. Check Ctrl-C once before the take. The run of 2026-12-24 stopped the server with SIGTERM by PID, not with Ctrl-C. | "The idle cost is $0. The budget is $20 a month. The real model comes only after named gates." | The cost table, with `source: recorded`. The token meter, marked as an estimate. The server stops. |

Note for scene 1: the guide also names the make target `make app-investigator-marks`. It starts the same server
with the marks on, on port 8765 (or the `PORT` value, if set). It was checked on 2026-12-24.
It refuses to start while another investigator uses the same HOME. The message is `Cannot start: another investigator is running on this state folder.` Stop the scene 1 server first, or use another HOME.
Use the step 5 command for the take.
If you use the make target, set `HOME="$TMP_HOME"` first. The guide says both targets use the real HOME unless HOME is set.

Note for scene 1: the terminal command in the guide runs inside tmux. The same command runs in a plain terminal (not verified).
The command is `env HOME=$TMP_HOME CERBERUS_INV_URL=http://127.0.0.1:$PORT CERBERUS_INV_TOKEN_FILE=$TMP_HOME/.cerberus/console.token make tui`.
Bun must be on PATH. Run `export PATH="$HOME/.bun/bin:$PATH"` first (the guide's step 8).

Note for `/quit`: in the run of 2026-12-24, `/quit` ended the terminal client with exit code 0. The shell prompt returned.

## Trim to 5 minutes

Scenes 1, 2, 3, 5 and 8, with these times: scene 1 0:30, scene 2 1:00, scene 3 1:30, scene 5 1:30, scene 8 0:30. That is 5:00. Scene 2 keeps only one incident and scene 3 keeps one question and one evidence ref.
Drop the optional lines in each scene.

## Extend to 20 minutes

Add these parts after scene 5. Each part is in the verified guide, or marked (not verified).

1. Threat-model tour (security audience). Open `docs/security/console-threat-model.md`. Show rows 1, 2, 3, 13, 14, 36, 37 and 39. Use the safety points below. Do not call it an audit.
2. Headless run (engineers). Run `make run Q="What is in the last run?"`, then the same question with `ARGS="--json --timeout 60"` added. The JSON line has `"cost":"none"`. The check of 2026-12-24 ran the direct command `bun --conditions=browser bin/cerberus-run.ts` from `console/client-core` with the same arguments, not `make run`.
3. Web bundle and Trusted Types. Run `make web-build`. The output shows `JS gzip 93.16 KB, budget 94.0 KB` and `bundle budget: ok`. Show row 14 for Trusted Types. The Trusted Types browser test was not run (not verified).
4. Keymap file. In the temp home only, write `$TMP_HOME/.cerberus/console.json` with `{ "keys": { "sessions": "Alt+S" } }`. Set file mode 600. Start the terminal client and press Alt+S. The check of 2026-12-24 passed in the terminal. The web client does not read this file.

## What NOT to claim

- That a real model answered. Every answer is scripted.
- That the answers are intelligent, or that the console measures them.
- That the demo is public or hosted. It runs on one laptop, on loopback only.
- That inference is Canadian-only. No real inference runs in Milestone 1.
- That an owner mark approves anything. A mark is a local note. It runs nothing (ADR 0045, threat model row 39).
- That the web client has the leader key or session import. The leader key is in the terminal client only, and the web import screen is not built.
- That the threat model is an audit. It is a list of controls, checked by tests (the target `make threat-model-check` is in the Makefile; it was not run for this script).

## Safety points for a security audience

Pick three. Each point names its row in `docs/security/console-threat-model.md`.

1. Loopback only, with Host and Origin checks and a token. Rows 1 (Host must be 127.0.0.1, one Host header, fixed 400), 2 (a foreign Origin gets a fixed 403), 3 (one token header, compared in constant time) and 25 (an IPv4 socket only).
2. Hostile text renders as text only. Row 13 (text nodes, and a source scan that bans HTML write APIs), row 14 (Trusted Types accepts only strings the build collected) and row 11 (the terminal cleans escape codes and bidi text).
3. Live reads ask first, default No, read only. Row 36 (one policy table, default choice always "no", no live read without a yes), row 8 (the AWS view needs `confirm=1`, else 400). Aggregates only, with one local write: the owner mark (row 37 and row 39).

## Watch for these in the rehearsal

- The first `/import` right after `/export` showed no panel within 1.5 seconds once (B8 in `docs/guides/m1-verification.md`).
  Wait two seconds and run `/import <name>` again. Do not repeat it more than once on camera.
- Notices such as "Exported ..." showed under the label "error:" in the terminal (B2). A follow-up PR fixes it. If the
  label is still there on the day, say "that is a notice, not an error" and move on.
- `/status` without `--live` showed "Source: live" although nothing was read (B3). A follow-up PR fixes it. If the old
  text is still there on the day, say so: "the server runs without --live, so nothing was read".

## Pre-flight checklist

- Use a clean temp home: `export TMP_HOME=$(mktemp -d)`. Never show the real home folder on camera.
- Set the port: `export PORT=$(shuf -i 20000-60000 -n1)`. Confirm that nothing else uses it (no command verified).
- Check recorded data: the banner says "recorded data", and `/api/health` returns `"mode":"recorded"`.
- Terminal size: 120 by 32 or more (the guide used 120 by 40 in tmux). Font 16 pt or more. One dark theme (the terminal default is dark).
- Use a short prompt with no path and no hostname. After `/quit`, the 2026-12-24 run showed the short path of the repo in the prompt.
- Never run `make inv-token` on screen. Run it off camera with `HOME="$TMP_HOME" make inv-token`, copy the value, and paste it into the browser off camera.
- The `stat` line shows the temp folder path. Crop it, or show only the two modes.
- Turn notifications off on the laptop.
- Run `make verify` once on the demo commit. Report the result. (Not run for this script.)

## If a step fails live

- Say: "This is why there is a recording."
- Switch to the scene clip. Do not debug on stage.
- After the demo, write the failure in the rehearsal log below. Write the fix when you have one.

## Q and A

1. Why a fake model? The real model is gated. The gates are in `docs/plans/2026-12-23-console-milestones.md` and ADR 0039 D8 as amended by ADR 0041 D6. They are: the employment-agreement check (owner, not done), `cerberus_core` 20.2 (not started), the role PR applied by the owner (not started), a dated money OK from the owner (not given), an E1 live run and a merged E1 report (not started), and the ADR 0039 D7 eval (waiting).
2. What is real? The server, token login, sessions on disk, the terminal and web clients, the tool policy view, evidence references (`@run:`), run compare, findings, owner marks and export are real code. The answers are not real. They come from the fake model.
3. How is it secure? It has loopback-only binding, Host and Origin checks, a token, Trusted Types, a strict CSP and ask-first live reads. The threat model lists 42 rows with their tests (`docs/security/console-threat-model.md`). It is a list of controls, not an audit.
4. What does it cost? The idle cost is $0 (ADR 0037). The monthly budget is $20 (ADR 0037). A live AWS read costs cents, and it asks first (terminal README).
5. How is it different from other agent consoles? Its scope is the evidence of recorded runs. It is read only, shows aggregates only, and has no real model yet. Its feature ideas come from public tools, and the code is ours (ADR 0043 D2). We do not claim it is better than another tool.
6. Where does the data come from? From synthetic text and recorded runs. The E1 engagement is a fictional bank (`docs/plan.md`, step 18).
7. Can I try it? Yes. Follow `docs/guides/run-from-zero.md`. It runs on your own machine with the fake model. The guide's run of 2026-12-23 passed with notes.
8. Is it hosted? No. It runs on one laptop, on loopback only. There is no always-on demo. The owner's decision of 2026-12-05 is recorded in the owner's notes, not in the repo (not verified in the repo).
9. What is next? Milestone 2 starts only when its gates close. The gates are listed in `docs/plans/2026-12-23-console-milestones.md`.
10. What does an owner mark do? It writes one local record on this laptop. Nothing runs and nothing is sent (ADR 0045). A mark does not approve a finding, and it does not change the recorded status.
11. What is the version? `0.1.0-dev`. Release 0.1.0 "Acheron" is tagged by the owner after the owner accepts Milestone 1. The release notes are a draft (`docs/releases/notes/0.1.0.md`).

## Rehearsal log

For the owner. Fill in after each rehearsal or take.

| Date | Who | What failed | Fix |
|---|---|---|---|
|  |  |  |  |
|  |  |  |  |
|  |  |  |  |
|  |  |  |  |
|  |  |  |  |
