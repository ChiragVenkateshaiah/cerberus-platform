# Plan: ADR 0052, Cerberus client settings (the settings panel and the cli.json write path)

Date: 2026-12-31. Design stage. Written from the Opus plan of 2026-12-31 (its recommendation is in section 5) and the owner's words and answers (sections 1 and 8).
Status of the record this plan leads to: Accepted (2026-12-31). The owner said "I accept ADR 0052".
Marks: (V) verified from a file on 2026-12-31; (U) unverified.

## 1. Question

How does the terminal client let the owner see, change and save client settings, from a settings panel opened from the
command menu? A record is needed because ADR 0050 Amendment 2 D12 and ADR 0045 D1 allow no such write today.

Owner words (2026-12-31, verbatim): "I would like to build the settings functionalities just like documented by
OpenCode below: https://opencode.ai/docs/cli/config/ ... Let's implement settings to Cerberus now. It should open a
command pallete just like OpenCode does and then we should wire app.tsx with that dialog ... Let's plan in this session
and create an ADR if required and push it to the GitHub before we call end-day and start a new session for settings
panel development for Cerberus just like OpenCode".

Idea source: the OpenCode public docs page https://opencode.ai/docs/cli/config/ (ideas only). The source code of that
project was not read (ADR 0043 D2). Every name in this record is ours.

## 2. Facts

- F1. (V) Only `theme`, `keys` and `keys.leader` are read (`console/client-core/src/console-config.ts`, `configFromRecord`).
  The cap is 4096 bytes.
- F2. (V) Two behaviours have a run-only switch in `console/tui/src/app.tsx`: the sidebar (`sidebarOpen`, leader `b`,
  shown at 120 columns or more) and the tool blocks (`BlockUi.all` null, true or false, set by `/tools`).
- F3. (V) No switch exists for: the side panel (width rule only), the status line parts (fixed list), the leader wait
  (`LEADER_TIMEOUT_MS`), the mouse (`useMouse: false`), alerts and diffs. They are not keys here.
- F4. (U) The theme is set once before the first render. `/theme` only prints "Restart the client". The colours are plain
  variables, not signals, so a live change needs the view tree to be drawn again. The claims 'the theme is set once before the first render' and 'the colours are plain variables' (F4) were not traced by the reviewer; the ST2 spike covers them (U).
- F5. (V) Ctrl+K opens a list built by `menuRows()`. `/draft` is terminal-only and outside the shared registry, so the web
  never sees it.
- F6. (V) `LEADER_KEYS` and `COMMAND_SPECS` are shared with the web. The web bundle is at 99.03 of 100 KB.
- F7. (V) The S2 loader refuses symlinks, foreign owners, more than one link, group or world write, and files over the cap.
  It does not check the folder (`console/tui/README.md`).
- F8. (V) `parseJsonc` drops comments. There is no writer.
- F9. (V) The old `~/.cerberus/console.json` is read only when no `cli.json(c)` exists. So a first save would hide the old
  theme and keys unless they are carried over.
- F10. (V) ADR 0045 D1: "No other write is added."
- F11. (V) ADR 0050 D8: pane state is not saved.
- F12. (V) ADR 0050 Amendment 2 D13 rule c gives as the reason for owner choice O14 that "no command of ours rewrites" the
  config files.
- F13. (V) `CLAUDE.md`: "One local write is allowed".
- F14. (V) Precedent: `/export` already writes from the client with O_EXCL, O_NOFOLLOW, mode 0600 and an owned folder
  (`console/tui/src/export-file.ts`).
- F15. (V) Existing defect: the help heading "Leader keys: Ctrl+L, then a key" is fixed text
  (`console/tui/src/help-overlay.tsx:22`). One line of `HELP_BODY` is fixed text too. Both are wrong when the leader is
  changed. Fixed in ST4.

## 3. Constraints

- $0. No AWS, Terraform or server change.
- Clean room (ADR 0043 D2): public docs only. The name of the reference project's dialog file is not used.
- ADR 0041 D5: printable ASCII, trapped focus, keyboard tests.
- No byte added to the web bundle.

## 4. Options

The main tension is saving a file that may hold comments.

- **A. Refuse to save when the file has comments or trailing commas.** 0 h extra. It gives up saving for those users.
- **B. Write plain JSON and warn.** It destroys comments.
- **C. Save to a second file.** 1 to 2 h. Two sources of truth. It breaks the both-files-is-an-error rule.
- **D. Our own comment-preserving edit.** 5 to 8 h. A text editor inside a write path. The largest bug surface.
  This record designs D with strict limits (D4a).

## 5. Recommendation

The Opus plan recommended A, with D as a later option. The owner chose D now (owner answer Q2, section 8).

## 6. ADR outline

- Title: "52. Cerberus client settings: the settings panel and the cli.json write path". Status: Accepted (2026-12-31).
- D1 Catalogue. D2 The panel. D3 Run first, then Save. D4 The write path. D4a The comment-preserving edit.
  D5 Reload. D6 Server settings. D7 Owner choices of ADR 0050. D8 Other clients. D9 Version and migration.
  D10 Milestone 1 and hours.
- Amends by name: ADR 0050 Amendment 2 D12, D13 rule c, D15; ADR 0050 D8; ADR 0045 D1 and, through it, ADR 0039 D1.

## 7. Build steps

Phases.md steps 21.23p to 21.23v, one PR each, after the acceptance PR. Total 21 h (U).

- **21.23p ST0. Acceptance and record edits (1 h).** The status lines in ADR 0039, 0045 and 0050, `docs/adr-status.md`,
  `Phases.md`, and the `CLAUDE.md` wording. Sonnet record review. ST0 also (a) changes the CLAUDE.md line "Keep the console
  read-only and aggregates only (ADR 0039 D1...)" to add "except the owner's decision marks and the client settings Save",
  and (b) updates threat-model row 29, which is stale.
- **21.23q ST1. Typed catalogue (2.5 h).** The typed catalogue and the two layout keys in the loader. The merge moves to
  ST3a. The new keys work by hand edit. Tests: each value, bad types, unknown keys; the cap at 4096 and 4097;
  `make console-bun-check`; the web bundle not larger.
- **21.23r ST2. Panel for Look and Layout, run-only, live theme (4 h).** Keyboard set: open, trap, arrows, Home, End,
  Enter, Escape, visible focus, focus return. The draft is kept over a theme change. Both themes. 80x24 and 10 rows. Hostile
  file values and key names are never on screen. ST2 starts with a 30-minute spike on the live theme change.
- **21.23s ST3a. Pure edit, fuzz tests, own Sonnet review (5 h).** ST3a may run beside ST2 once ST1 is merged.
- **21.23t ST3b. Writer, Save, carry-over, Reload from file (4.5 h).** Its own Sonnet security review, a new threat-model
  row, and an update of row 29.
- **21.23u ST4. Key rows with capture; fix F15 (2.5 h).** Each reserved, taken and default-of-another chord is refused.
  Tests: 16 and 17 characters; swap case; leader clash; saved keys survive a restart.
- **21.23v ST5. Docs, capture, owner look (1.5 h).** `docs/guides/cli.md`, the TUI README, a capture, and the owner's look
  (the owner opens, changes, saves, restarts).

Rules added on review (2026-12-31). Short mirror of ADR 0052 D3, D4, D4a and D9. The ADR holds the full text.

- D3: a key that holds a default value in the file stays after a later change of our default. The panel row reads
  (set in file).
- D4 step 3 and the honest limit: the folder check uses the path (Node has no openat (U)). The first existing ancestor
  must pass the owner and mode check. A world-writable ancestor such as /tmp is refused. Mode 0600 is set with chmod on
  the open handle. Linux and macOS only. Windows refuses, so Save is not offered (U).
- D4a spans and encoding: spans are UTF-16 offsets. The baseline must re-encode to its bytes, else refuse. A BOM is
  refused. CRLF is kept. Check e uses Buffer.byteLength.
- D4a recorder: it matches only the root and the root `keys` member, on the decoded key. Escaped keys match.
- D4a values: catalogue values only, from a fixed set or a valid chord. An object or array value is refused.
- D4a checks: check a runs on the gaps between edits, and the edit ranges must be sorted. Check b compares the key order.
- D4a refusals: `{}` and a comment-only root are edited or refused as the ADR says. A zero-byte file is refused. Add
  these to the fuzz tests.
- D4a fuzz: the shared JSONC cases run with and without the recorder. The oracle is a separate tokenizer. 5,000 cases in
  CI, 50,000 nightly (seed printed).
- D9: only catalogue keys are copied. Other keys of console.json are no longer read.

Until ST3b merges, the panel shows no Save row and says "Changes last for this run".

ST3b tests:

- Refusals: symlink file and folder; foreign owner by injected stat; second link; modes 0620 and 0602; writable folder and
  parent; both files; secret key at depth; `keys` not an object; invalid UTF-8.
- Boundary: a result of 4096 bytes saves; 4097 is refused.
- Failure at each step (open, write, fsync, rename): the old bytes stay identical and our temp file is removed.
- Race: an edit after the panel opens, and an edit just before the rename.
- `console.json` bytes and time unchanged. Unknown keys kept.
- Mutation proofs (one at a time): remove the baseline compare, O_EXCL, the folder check, the result check.
- Gate proofs (ADR 0052 D4): a static test of the imports of `settings-file.ts`, and a run test with the writer replaced
  by a spy. The spy is called only after Enter on the Save row.

Sonnet review points for ST3a: spans on escaped keys and on strings with comment marks; a line comment before the closing
brace; the same key name at another depth; inserted text built only from catalogue names and validated values; checks that
really stop the result; run time at 4096 bytes and depth 32; refusals that hold no input text; no `node:fs` import and no
web bundle growth.

Sonnet review points for ST3b: only the Save row reaches the writer; path choice from `XDG_CONFIG_HOME`; link and folder
swaps; raw-byte UTF-8 check; baseline compare before the edit and again before the rename; temp file name, mode and
cleanup; the edit uses the same bytes that were hashed; no secret carried over from the old file; fixed messages.

A step over 150 percent of its hours stops for the owner (ADR 0039 D9).

Proposed CLAUDE.md line for ST0: "Two owner-made local writes are allowed: decision marks, off by default (ADR 0045), and
client settings on an explicit Save (ADR 0052)."

## 8. Owner answers (2026-12-31)

- Q1 (apply now, write on Save): yes.
- Q2 (comments): the owner chose to BUILD a comment-preserving edit now (not refuse files with comments). This is Option D.
- Q3 (start values of the sidebar and tool blocks may be saved): yes. Amends ADR 0050 D8 for start values only.
- Q4 (reload): no answer. Default used: a "Reload from file" row and no file watch (owner choice O-reload).
- Q5 (order): the settings panel is PART OF MILESTONE 1 and comes before S4b.
- Open for the owner at acceptance (owner choice O-hours): accept 21 h for the settings work. It takes step 21.23 from
  35.5 h to 56.5 h (U), which is 159 percent of the old estimate. Default: accept. If less is wanted, defer ST4 (chord
  editing in the panel, 2.5 h) until after Milestone 1. Chords still work by hand edit.

## 9. Security note

The new power is one file, in one folder, written by the terminal client after one owner key press. The model, the server
and the web gain nothing. A process of the same user can already edit this file, and that stays accepted.

The clean-room rule blocks nothing: the two new key names and the panel name are ours. `theme` and `keys` are existing
Cerberus names. Each PR names the public docs URL as the idea source and says the code is ours.

The only gate is the owner's "I accept ADR 0052" before ST1.

Simply put: the settings panel is the control panel on the bridge cabin wall. A run-only change is a sticky note. Save
writes the notice on the board, and the edit tool changes only the words you changed and leaves your other notes.
