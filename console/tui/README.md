# Terminal client (21.15)

A terminal client for the local console server. It talks to the investigator routes over
loopback only (ADR 0040, ADR 0041). It shows synthetic text only, with a fake model.

## Two terminals

Run the server in one terminal, and the client in another.

1. Start the server:

   ```sh
   make app-investigator
   ```

   It writes its token to `~/.cerberus/console.token`. The token is new at each start.

2. In a second terminal, start the client:

   ```sh
   export PATH="$HOME/.bun/bin:$PATH"
   make tui
   ```

Bun must be on `PATH`. The client reads `CERBERUS_INV_URL` (the server address) and
`CERBERUS_INV_TOKEN_FILE` (the token file). Without them it uses the defaults in `src/config.ts`.
If the settings are bad, the client prints one line and exits with status 1.

Shared service (21.23f, `src/service.ts`): with no `--server`, no `CERBERUS_INV_URL` and no
`CERBERUS_INV_TOKEN_FILE`, the client looks for a running service (`make service ARGS='start'`). It
checks the owner and the mode of `~/.cerberus` and of its records, the process id, and `/api/health`
(no token, no redirect, 1 second) before it reads the token. A record that fails the type, owner or mode
check shows "The shared service record was not trusted." A missing or stale record shows nothing. With
no service, the default is `http://127.0.0.1:8765`. The client never starts a service, never writes its
records, and does not reconnect after a service restart.

Private server (21.23g): `make tui ARGS='--standalone [directory] [--last]'` runs the client on a private server that
ends with it. The script `console/scripts/tui.sh` starts the server, not the client. The server has its own folder
(`cerberus-standalone-*` under `TMPDIR`, mode 0700), lock, token and free port, with the fake model. The folder is
removed when the client ends, so the sessions of that run are lost. `--standalone` refuses `--server`,
`CERBERUS_INV_URL` and `CERBERUS_INV_TOKEN_FILE`. While the shared service is disabled
(`make service ARGS='set disabled true'`), plain `make tui` uses a private server too. To reach a `make serve`, give its
address: `make tui ARGS='--server http://127.0.0.1:8765'`.

Client settings: `cli.json` or `cli.jsonc` under `$XDG_CONFIG_HOME/cerberus/` when `XDG_CONFIG_HOME` is an absolute path (default `~/.config/cerberus/`, card 21.23c). With no such file, the old `~/.cerberus/console.json` is read, with a one-line notice that shows the install command. The old file is never changed. The client writes `cli.json(c)` only on Enter on the Save row of `/settings` (ADR 0052 D4). With no `cli.json(c)`, that Save copies the non-default values of the old file (ADR 0052 D9). It never writes `console.json`.

A settings file with more than one link is refused. The loader checks the file only: its owner, its mode, its links and its size. Save also checks the settings folder. It must be a real folder of this user with no group or other write bit, and its first existing parent must pass the same check. Save makes at most two missing folders, with mode 0700. Save is refused on Windows.

Layout keys (ADR 0052 D1). They set the start state only. Leader `b` and `/tools` still change it for the run, and
nothing saves that change.

| Key | Values | Default | Meaning |
|---|---|---|---|
| `startSidebar` | `"shown"`, `"hidden"` | `"shown"` | The sidebar at start, at 120 columns or wider. |
| `startToolBlocks` | `"auto"`, `"open"`, `"folded"` | `"auto"` | The start value of the tool blocks in each new session. `auto` opens failed blocks only. |

A value of another type, or another text, gives the default. Example:

```json
{ "startSidebar": "hidden", "startToolBlocks": "folded" }
```

Old settings file: `~/.cerberus/console.json` (card 21.20e). It holds no token. Only the
catalogue keys are read: `theme`, `startSidebar`, `startToolBlocks` and the `keys` object. `theme` is `"dark"` (the default) or `"light"`. Unreadable or
invalid files give the defaults and a notice that names the file: bad JSON, a file over 4096 bytes, a link, a file of
another user, or a file that the group or others can write. A bad value or an unknown key gives its default with no notice. The old file follows the JSONC rules too: a duplicate key, a `__proto__` key or a secret key name gives the defaults and a notice. The settings are read at start.
`/theme <name>` now opens the client settings panel on the theme row and ignores the name (see Client settings panel below). Example:

```json
{ "theme": "light" }
```

The colours of the terminal come from the design tokens in `console/client-core/src/design-tokens.ts` (ADR 0050 D3).
The terminal uses six roles: text, muted (DIM in the code), accent, ok, error and warn. The FAKE MODEL banner uses warn.
Every role passes WCAG AA 4.5 to 1 on the background and on the surface, in dark and light. The contrast table test in
`design-tokens.test.ts` checks each pair. The dark muted colour is `#7e8491`: 5.12 to 1 on bg, 4.61 to 1 on surface.
Text on bg is 15.52 to 1, so muted stays the secondary colour.

Background (finding F-8, owner decision 2026-12-30). The terminal paints the theme background itself. The root box fills
every cell with `bg` of the active theme (dark `#0b0f14`, light `#ffffff`), so the light theme is dark text on white in
any terminal, and no cell keeps the terminal default. The sidebar and the layers (panels, dialogs, the help overlay, the
block panel and the AWS view) paint `surface` (dark `#161b22`, light `#f3f4f6`). Text draws over these colours; each role
passes AA on both. The test `theme-paint.test.tsx` checks every cell of a frame in both themes, and a resize.

Borders: the terminal draws its pane and dialog borders in accent, which passes AA. The `border` role is not drawn by the
terminal. It stays decorative (dark 1.86 to 1, light 2.54 to 1 on bg; below 3 to 1 on purpose). WCAG 1.4.11 needs 3 to 1
only for a boundary a user needs to see; this role is never the only boundary.

The `keys` object (card 21.20i) sets the chord of an action. The actions are `palette`, `sessions`, `new`,
`cancel`, `export`, `retry` and `help`. A chord is Ctrl or Alt, or both, with one letter or digit, or a
function key (F1 to F12). Example: `{ "keys": { "sessions": "Alt+S" } }`. A bad chord, a clash, or a
reserved chord gives that action its default. A Ctrl chord with C, H, I, J, M, Q, S or Z is reserved,
with or without Alt. Alt+1 to Alt+8 are reserved too. The defaults are Ctrl+K palette, Ctrl+O sessions, Ctrl+G new, Ctrl+X cancel,
Ctrl+E export, Ctrl+Y retry and F1 help.

The leader key (card 21.20t) arms a second key. Press Ctrl+L, then one letter within 2 seconds. A hint
shows the letters: `s` sessions, `n` new, `x` cancel, `e` export, `r` retry, `h` help, `t` new tab,
`w` close tab, `j` next tab, `k` previous tab, `p` palette, `f` fold the focused tool block, `[` and `]` move the focus to the previous and the next tool block, `c` show the focused tool block to copy by hand, `b` sidebar and `1` to `9` (open a session). Escape closes the hint and does not cancel
a running turn. Any other key closes the hint and is not typed. The `keys.leader` value sets another
chord, for example `{ "keys": { "leader": "Alt+G" } }`. A chord that an action uses, a reserved chord or
a bad value gives Ctrl+L. The second letters are fixed in code. The web console has the same leader key, from the same tables (see `console/web/README.md`).

`make tui ARGS=--last` opens the newest stored session at start. With no session, the client
shows "No session to resume."

Usage: `cerberus-tui [directory] [--server <URL>] [--last]`. A bad argument prints one usage line and
exits with status 1. `-h` or `--help` prints the same line and exits 0.

- `--server <URL>` attaches to a running server. Only `http://127.0.0.1:<port>` and `http://[::1]:<port>`
  are accepted, with a port from 1 to 65535. `localhost` is refused. The client follows no redirect and
  reads the token only after the URL passes the check.
- `<directory>` must be an existing folder. With `--server`, the start screen says the folder is not sent.
  The folder is not used for anything else in this slice.
  With both a settings notice and the folder notice, the start screen shows one line and cuts it at the screen width; the settings notice comes first.

## Live status (owner only)

`make app-investigator-live` adds the live read-only AWS status. It needs short-lived ASIA session
credentials, and it refuses to start without them (see `console/cerberus_app/README.md`). Each live
read costs cents, so `/status` asks first every time.

Without `--live`, Yes shows a fixed message, and the server reads nothing.

## Slash commands

Type `/` and press Enter to open the command menu.

| Command | What it does |
|---|---|
| `/model` | choose the model for the next turn. The menu lists the models |
| `/sessions` | open a stored session. Type to filter by title or preview; Escape clears the filter, then closes |
| `/new` | start a new session |
| `/delete` | delete this session (the default is No) |
| `/cancel` | cancel the running turn |
| `/help` | show the keys and the commands |
| `/quit` | quit the terminal client |
| `/status` | live AWS status. A confirm asks "Live read, costs cents. Run?" (default No) |
| `/runs` | recorded AWS runs |
| `/cost` | recorded AWS cost |
| `/tools` | open or fold every tool block. A failed block opens by default and an ok block folds. The head line shows the glyph, the name and "seen in 12 ms" at the right (the time this client saw) |
| `/export` | saves this session as a text file in `~/.cerberus/exports` (card 21.20c). It reads the history route only, and the text is the server's masked text. The file is new each time (suffixes -2 to -9 for a taken name), mode 0600, in a folder mode 0700. The folder holds at most 100 files; the notice says so. Nothing deletes a file: you delete old exports yourself. Tool arguments and tool results are never written |
| `/retry` | sends the last message of the session again as a new turn. For an opened session, the text is the last user message of the server history; a text the server cut is refused. Refused during a turn |
| `/findings` | lists the findings and reviews, read only. Each row shows the status as recorded. Enter opens the detail; Escape closes the detail, then the list. With the server flag `--decisions`, the key `m` opens the owner mark dialog for the shown row (see below) |
| `/policy` | shows the tool policy, read only: each model tool with its limit and whether it is allowed, the AWS views, the gated functions and the session limits. It takes no argument; extra text is refused. Escape closes it. No row can be approved, edited or marked here |
| `/rules` | shows the house rules file, read only: its state, the reason when it is not used, the hash, the session label and the cleaned text. It takes no argument; extra text is refused. Escape closes it. Without `--house-rules` on the server it shows a fixed off line. No write path |
| `/import <name>` | opens one export file, read only. The name is a bare file name in `~/.cerberus/exports` (card 21.20r, slice B), for example `cerberus-export-<id>-<stamp>.txt`. Escape closes the panel. Nothing is sent, resumed or copied to the draft |
| `/draft <name>` | fills an empty draft with the text of `~/.cerberus/drafts/<name>.txt`. It never sends. Terminal only, and not in the command menu. See Long drafts below |
| `/templates` | lists the prompt templates. Enter puts the chosen `/<name> ` in the draft. See Templates below |
| `/theme <name>` | opens the client settings panel on the theme row. The name is ignored. See Client settings panel below |
| `/settings` | opens the client settings panel. Terminal only; it is also a row of the command menu. See Client settings panel below |

`/sessions`, `/new` and `/delete` do not run during a turn. The client shows a fixed text instead.

### Client settings panel

The panel opens with `/settings`, from the command menu row `/settings`, or with `/theme` (ADR 0052 D2, slices ST2, ST3b and ST4). It shows the `theme`, `startSidebar` and `startToolBlocks` rows, then the twelve key rows (`keys.palette` to `keys.tabPrev`, and `keys.leader`), then three rows: `Save`, `Undo changes` and `Reload from file (drops unsaved changes)`.

- Up, Down, Home and End move the marked row. Enter moves a row to its next value. Escape or Ctrl+C closes the panel.
- A changed row reads `(changed)`. The `startSidebar` and `startToolBlocks` rows apply to the screen at once.
- A row whose key is in the settings file, when the panel opened, reads `(set in file)`.
- Enter on a key row starts a capture. The next key press is the new chord. Escape ends the capture and keeps the old chord. Ctrl+C closes the panel, and no chord changes and nothing is written. Any other press ends it too: a good chord changes the row for this run, and a bad one shows a fixed line and keeps the old chord. The leader key row takes a chord the same way.
- A capture refuses, with a fixed line and no change: a reserved key (Ctrl+C, Ctrl+H, Ctrl+I, Ctrl+J, Ctrl+M, Ctrl+Q, Ctrl+S, Ctrl+Z, and Alt+1 to Alt+8), a key that is not one letter, one digit or F1 to F12, a letter or digit with neither Ctrl nor Alt, a Shift chord, a chord that is the default of another action, a chord that another action uses now, and for an action, the leader chord. For the leader, a chord that an action uses is refused. Another action's default chord is always refused, even after that action moves. A chord that another action uses now is refused until you move that action.
- `Undo changes` drops every run change, the keys too. It reads no file and writes nothing.
- The `theme` row reads `applies at next start`. The colours are set once at start-up, so a theme change is not drawn while the client runs.
- The panel says `Changes last for this run. Save writes them to the file. Escape closes.` Escape keeps the run changes and writes nothing (ADR 0052 D3).
- Save writes only the rows that changed in this run. It writes the file in `$XDG_CONFIG_HOME/cerberus` (default `~/.config/cerberus`): `cli.json` or `cli.jsonc`, whichever exists. Only Enter on the Save row writes. The owner's comments, spacing, order and unknown keys stay. A link, a foreign owner, a second link, a group or world write bit, a folder that is not private, a secret key, invalid UTF-8 or a result over 4096 bytes is refused with one fixed line, and nothing is written (ADR 0052 D4 and D4a). A save that works shows `Saved to <file name>. A theme change applies at next start.`
- With no `cli.json` or `cli.jsonc`, the first Save writes `cli.json` in plain JSON. It copies the non-default catalogue values of the old `~/.cerberus/console.json`: `theme`, `startSidebar`, `startToolBlocks`, the `keys` actions and `keys.leader`. The old file is not changed. The panel says so before Save (ADR 0052 D9).
- Reload from file reads the file again and drops the run changes. It applies the keys, the leader key and the two layout rows of the file at once. The theme applies at next start. A file that is refused (both files, a bad, secret or unreadable file) changes nothing and shows its line. A gated key is ignored with its notice, and the rest of the file applies (ADR 0052 D5).
- Save is refused on Windows. The settings file is written on Linux and macOS only.
- A running turn does not block the panel. The panel takes the keys until it closes; typed text does not reach the draft.

`/policy` shows the limits and the tool rules that the server sends. It is read only, and the values come from `GET /api/inv/policy`. A failed read shows a fixed text, never the server's text.

`/findings` shows the status the server recorded for each item. The panel has no action that changes a recorded status. It shows the `skipped` count as "N files skipped" when it is above 0. A failed read shows a fixed text, never the server's text.

`/rules` shows the owner's house rules file (ADR 0046 D7). It reads `GET /api/inv/rules` once when the panel opens, and asks about the session of the shown tab when one is open. The lines are the state, the reason, the sha256, the session label (`absent`, `present, sent` or `present, not sent (no eval row)`; another word shows `unknown`) and the text, each line cleaned to printable text. Up, Down, PageUp, PageDown, Home and End move the marked line. A 404 shows `house rules are off (start the server with --house-rules)`. A failed read shows a fixed text, never the server's text. The panel has no key that writes the file; the owner edits it in an editor of their own.

`/import` shows an export file as a transcript, not a replay. The panel starts with the banner "Imported file, read only, not a live session". It shows the date, the model, the eight-character session id and the turns, then the items as text lines. Up, Down, PageUp, PageDown, Home and End scroll the items. A name that is not an export file name, a folder that is a link or that another user owns or that has a group or other write bit, a file that is a link, a folder or a pipe, a file that another user owns or that has a group or other write bit, and a file over 256 KiB are refused. A missing folder or file gives the missing notice. The notice is fixed text. A file that does not parse shows the notice with its line number. The client reads the file only; it never writes, moves or deletes it. While the file is read and parsed, the screen shows `Reading the file...` above the footer. The line goes when the panel opens or a notice shows. A tool call in the panel shows its name only, because the export file keeps no arguments. The web client answers `/import` with a terminal-only notice.

Owner marks (ADR 0045). When the server runs with `--decisions`, the header shows the scope, and the key `m` opens the mark dialog on the shown row, in the list or in the detail. The dialog has "No" first, then "Mark approved" and "Mark rejected", and "Withdraw mark" only when a mark stands. It has a note field of 200 characters at most. The fixed line says that a mark is a note on this laptop and that it runs nothing and sends nothing. The detail shows "Owner mark: approved (record only)" apart from the recorded status. A mark that no longer matches its item shows "changed since the mark". When the decision log is not usable, the panel shows a fixed text and the key `m` does nothing. Without `--decisions`, the panel shows no mark text and the key `m` does nothing.

An unknown command keeps its text in the draft. The notice does not repeat the text.

## Templates (card 21.20p)

A template is a saved prompt. The list is fixed in `console/client-core/src/templates.ts`. No file is read or written.

- The `/` menu lists the commands, then a `Templates` group. Enter on the group header does nothing.
- A template with no argument fills the draft at once, for example `/last-run`.
- A template with an argument puts `/<name> ` in the draft. Type the argument, then press Enter.
- `/templates` lists the templates with their argument hints. Up, Down, Home and End move the marker. Enter puts `/<name> ` in the draft. Escape closes the list.
- A fill never sends. Press Enter again to send the filled draft.
- A ref argument is `@run:<id>[#n]`. The `@` menu still opens after `/why-failed `, and it inserts the ref.
- A refused fill shows a fixed notice and keeps the draft. A refusal is a wrong argument count or a ref that is not one complete reference.
- A running turn does not stop a fill.
- The draft belongs to the screen, not to a tab. A fill goes to the shown tab when it is sent.

There is no command to save a template.

The commands come from the shared registry in `console/client-core/src/commands.ts` (card 21.20b). The web console lists the same commands in its palette (Ctrl+K).

## Session references (@)

- Type `@` in the draft to open the session menu. Up to 8 sessions are listed. Type after `@` to filter by title or preview.
- Up, Down, Home and End move the marker. Enter or Tab inserts `@run:<id>` for the marked session, and closes the menu.
- Escape closes the menu and keeps the draft. A running turn keeps running on the first Escape.
- The menu lists the sessions of the shown tab. The list loads once when the menu opens with no session loaded.
- A turn with refs shows a chip such as `@run:<first 8 characters>#2` and the server's line under the user text.
- A refused turn (`bad_ref`) keeps the draft. `@finding:` refs are not supported.

## Layout (ADR 0050, slice T2)

At 120 columns or wider, a left sidebar of 28 cells shows three sections:

- `Sessions`: the first 9 sessions, numbered. The open session has the `>` marker. Leader 1 to 9 open that session in a new tab. The list is asked for once, at start.
- `Tabs`: the open tabs. The shown tab has the `>` marker.
- `Recorded data`: Replay and Security show as text only, because the web showcase is not in the terminal. Runs names the `/run` command.

Leader `b` hides and shows the sidebar. The state is kept in memory only, and it is not saved. The start state is set by `startSidebar` (see the layout keys above). Below 120 columns the sidebar is absent.

The bottom status line holds the status, the model calls, the model, the mode (fake), the cost, the context, the eval status and the connection (loopback). It is one row, cut at the right edge. At 120 columns or wider the version row shows above it. The error row is below it.

## Tool blocks (ADR 0050 D4 and D5)

A tool call and its result form one block. The head line shows the focus mark (`>`), the fold marker (`+` folded, `-` open), the glyph (`[..]` running, `[ok]` done, `[!!]` failed, `[--]` cancelled), the name, and the time at the right. A failed block opens by default, and an ok block folds.

- Leader f folds or unfolds the focused block. The newest block is the focused one by default.
- `/tools` opens every block when one is folded, and folds every block when all are open.
- Leader c shows the focused block as text in a read-only panel, so you can copy it by hand. The terminal has no clipboard and writes no OSC 52 (ADR 0041 D5). Escape closes the panel.
- An open block shows the arguments and the result. A diff-like result (every text line starts with + or -) shows its lines in the ok and error colours. A table-like result (lines with the same number of `|`) shows a grid. Any other result is plain text.
- Each line is cut at 200 characters. A table shows at most 12 columns. A block shows at most 200 lines; a longer block ends with `[..] N more lines`.
- The fold and focus state is in memory only. It is not saved, and a new session resets it.
- Leader `[` moves the focus to the previous block, and leader `]` to the next block. They stop at the first and the last block. Leader j and k stay tabs (checked 2026-12-30).
- A focus on the newest block follows the newest block, so a new block takes the focus.

## Start screen and help overlay (ADR 0050 D2, D4 and D5, slice T4)

- The start screen shows at the top of the transcript on an empty tab. It has the version line, the fake-model notice, the line `Type a question and press Enter`, up to five recent sessions (numbered 1 to 5, the same numbers as leader 1 to 9), and seven key hints. The hints are built from the keymap in client-core, so they cannot drift.
- The recent list is cut first: it shows only when the terminal has 30 rows or more. At 80 by 24 the start line and the key hints still show.
- The start screen goes away when the first turn starts. It also stays away while a panel, a list, the `@` menu or the leader hint is open, or while the draft has text, so no row pushes a layer out of the frame.
- A connection problem on an empty tab (code `network`, `stream` or `unauthorized`) replaces the start line with its one line of text, and a second line gives the next key: `Ctrl+G  start a new session` (the default chord).
- F1 and leader h open the help overlay. It lists the chords, the leader keys (every leader key and the digits 1 to 9) and the slash commands, generated from client-core. PageDown and PageUp, or j and k, scroll it. Escape or Ctrl+C closes it, and focus goes back to the composer. The overlay is read only.
- `/help` still opens its own dialog, with the text in `HELP_BODY`. It is not the overlay. Unifying the two is a follow-up.

## Keys

- Enter sends the draft, or presses the focused button.
- Alt+Enter adds a line break to the draft at the caret. The draft holds up to 4096 bytes, as one message (`MAX_MESSAGE_BYTES`).
- Escape cancels a running turn. In a menu or dialog, it closes that menu or dialog.
- Ctrl+C clears the draft. With an empty draft, it quits. In a menu or dialog, it closes that layer.
- Up and Down move the marker in a menu. Home and End go to the first and the last row.
- PageUp and PageDown scroll the timeline. In the AWS view they move one page of rows.
- Tab moves between the buttons of a dialog.
- Shift+Enter and Ctrl+Enter send the draft like Enter. They do not add a line break; use Alt+Enter (ADR 0047). This is kept on purpose, because Shift+Enter is not reliable in terminals. The test `BUG-9 documents: Shift+Enter and Ctrl+Enter send the draft like Enter (ADR 0047)` records it.

While a menu or dialog is open, typed text and paste do not reach the draft.

## Multi-line draft

- A paste keeps its line breaks. CRLF and a lone CR become one line break. Other control characters are cleaned as before.
- The draft shows up to 10 rows. A longer draft shows the rows around the caret, with `...` on a cut side.
- Up and Down do not move the caret between lines. In the draft they do nothing, as before; they move only the `@` menu and the lists.
- The title of a session is one line. Each line break in it becomes a space, in the list and in the tabs.
- The export and import files hold each line break of a message as an indented line, so a message cannot forge a line of the file. A message with about 3000 line breaks is cut from an export, as a whole item. The writer keeps every export readable by the import reader: a tool name keeps only letters, digits, dot, underscore and hyphen (64 characters at most), so a colon or a comma never reaches a line. A reason or a model name is one line. A line over 8000 characters is cut at export time and marked `[cut]`. An export holds at most 500 items, the import cap, and the rest is cut with the cut footer.
- The cut footer says `size limit` for a cut by the line limit too. The word covers the byte, line and item limits. The importer accepts the footer.
- A raw paste that does not use bracketed paste (for example `x` CR `y`) cannot be told from typing, so its CR sends the draft. Use a terminal with bracketed paste.
- A paste that contains its own end marker (`ESC [ 201 ~`) ends the paste at that marker in the terminal parser. The text after the marker reaches the client as typed keys, so it can send the draft (BUG-8, open). The client does not strip the marker: the parser in OpenTUI ends the paste first. Use a terminal that strips it.
- A paste start with no end marker (BUG-12, open) keeps the parser in paste mode until an end marker arrives. The parser belongs to OpenTUI, and this client has no hook for a paste timeout. Close the terminal if a paste never ends.

## Stream batching

- The first stream event after a quiet time is applied at once. Events that come in the next 30 ms wait in a queue (`src/event-batch.ts`).
- A timer applies the queue every 30 ms, in one store write. The batch doubles while a write takes under 5 ms, and halves when a write takes over 10 ms. It never holds more than 200 events. Any other action applies the queue first, so the order holds.
- One event is never split. An event that costs more than the budget still runs in one tick.
- The queue has no cap. A flood of large events can grow it.
- A send that ends flushes its queue before it returns.
- Large events (lane P11, BUG-11): a stream of 70 KB tool results cost a rising time per write, about 0.5 ms per timeline entry. One new event re-ran every tool block, and each block cleaned its whole text again. Now each block cleans only when its own text changes (`src/timeline.tsx`, `src/safe.tsx`), and `boundText` cleans only the head it keeps. Stored and exported text is not changed. The test is in `src/hunt-render.test.tsx`.
- Still open with 70 KB events: the client stays responsive (F1 opens Help within 4 s, measured with `hunt/hostile.sh huge` on 2026-12-26), but a quit during the stream can end with exit 1 and the line `NativeSession graceful close ran late` from the OpenTUI shutdown, about 5.6 s after Ctrl+C. The terminal is restored. The cause is in the library's close path, not in this client.

## Signals and exit codes

- The client restores the terminal when a signal ends it, and it does not wait for the render loop (`installSignalHandlers` in `src/crash.ts`).
- SIGINT exits with 0, the same status as the Ctrl+C quit. SIGHUP exits with 129, SIGQUIT with 131 and SIGTERM with 143.
- A signal writes no line. A crash still writes one fixed line and exits 1.

## Long drafts (ADR 0047)

The composer holds up to 4096 bytes. For a longer draft, write the text in a file:

1. Make the folder once: `mkdir -m 700 ~/.cerberus/drafts`.
2. Write the text in your own editor, in `<name>.txt`.
3. In the client, type `/draft <name>` (without `.txt`) and press Enter.
4. Read the draft in the composer. Press Enter to send it. The command never sends.

The rules:

- The name has 1 to 40 characters: a to z, 0 to 9 and dashes. It starts with a letter or a digit. A dot, a slash, upper case, a space or a non-ASCII letter is refused.
- The client never makes, lists, writes, renames or deletes anything in `~/.cerberus/drafts`.
- The folder must be a real folder, not a link, owned by you, with no group or other write bit.
- The file must be a regular file, not a link, a hard link or a pipe, owned by you, with no group or other write bit.
- The file holds at most 4096 bytes. A larger file is refused, not cut.
- The file must be UTF-8 text. CRLF becomes LF. Other control characters are cleaned as in a paste.
- An empty file, or a file with only spaces and line breaks, is refused.
- The command fills an empty draft only. A draft with text is kept, with the notice `The draft is not empty. Clear it first.`
- The command runs while a turn runs. It is refused while a dialog or list is open, and a dialog that opens during the read gets no text.
- The leader key, Ctrl+L then `d`, shows the hint `Type /draft <name>`. It loads nothing.
- Every refusal shows a fixed notice. A notice shows no path and no file text. On a refusal the typed `/draft <name>` line stays in the draft, so you can edit it.

The name in the command is the file name without `.txt`. A name with `.txt` in it is refused.

## AWS views

- `/status` opens a confirm. Only Yes sends one live read. No, or Escape, sends nothing.
- `/runs` and `/cost` read the recorded views. No confirm is needed.
- The view shows the source as `recorded` or `live`. When the server returned no live data (live off, or a live read that gave nothing), it shows `not read (no live data returned)`. Up, Down, PageUp, PageDown, Home and End scroll it.
  Enter or Escape closes it.
- While a read is pending, the view says `Reading`. Escape discards the read. A late reply opens nothing.
- Only one read runs at a time.

## Errors

- `Token refused. Another server may have replaced it. Restart one server.` is the text for a
  401 reply. Another server may have replaced the token. Restart one server.
- Other errors show one fixed line in the footer. The server text is never shown.

## Tests

Run these in `console/tui`:

```sh
export PATH="$HOME/.bun/bin:$PATH"
bun --conditions=browser test
bun run typecheck
```

`src/source-scan.test.ts` checks the source. Only `src/safe.tsx` draws text, so every other screen
shows text through `SafeText`. Every other rule in that file applies too.
