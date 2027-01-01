# 52. Cerberus client settings: the settings panel and the cli.json write path

Date: 2026-12-31

## Status

Accepted (2026-12-31), design stage. The owner answered "I accept ADR 0052" on 2026-12-31, after the Opus plan, one re-check and a Sonnet review of the record (CHANGES; 5 blocking and 7 minor findings, all applied). Owner choice O-hours was not answered separately: the default applies, so the 21 h of settings work are accepted. Nothing is built. Amends ADR 0050
Amendment 2 D12, D13 rule c and D15, ADR 0050 D8, and ADR 0045 D1 (and through it ADR 0039 D1) by name.

Owner decisions of 2026-12-31 that this record uses:

- Owner words: "I would like to build the settings functionalities just like documented by OpenCode below:
  https://opencode.ai/docs/cli/config/ ... Let's implement settings to Cerberus now. It should open a command pallete
  just like OpenCode does and then we should wire app.tsx with that dialog ..."
- Q1: apply now, write on Save: yes.
- Q2: the owner chose to BUILD a comment-preserving edit now (Option D), not refuse files with comments.
- Q3: the start values of the sidebar and tool blocks may be saved: yes (amends ADR 0050 D8 for start values only).
- Q4: no answer on reload. The default is used: a "Reload from file" row and no file watch (owner choice O-reload).
- Q5: the settings panel is part of Milestone 1 and comes before S4b.
- O-hours (decided at acceptance, 2026-12-31): the owner accepted the record without a separate answer, so the default applies: accept 21 h for the settings work.

Plan: [the plan](../plans/2026-12-31-adr-0052-client-settings.md). Marks: (V) verified from a file on 2026-12-31; (U)
unverified.

## Context

The owner wants to see, change and save the terminal client settings from a panel. The panel opens from the command
menu, as in the OpenCode CLI docs. Idea source: https://opencode.ai/docs/cli/config/ (public docs, ideas only). The
source code of that project was not read (ADR 0043 D2). Every name in this record is ours, and the code will be ours.

Today ADR 0050 Amendment 2 D12 and ADR 0045 D1 allow no such write. Those records say that nothing writes the config
files.

Facts this record relies on (plan section 2):

- (V) Only `theme`, `keys` and `keys.leader` are read (`console/client-core/src/console-config.ts`, `configFromRecord`).
  The cap is 4096 bytes.
- (V) Two behaviours have a run-only switch in `console/tui/src/app.tsx`: the sidebar (`sidebarOpen`, leader `b`) and the
  tool blocks (`BlockUi.all`, set by `/tools`).
- (V) No switch exists for the side panel, the status line parts, the leader wait, the mouse, alerts or diffs.
- (U) The theme is set once before the first render. `/theme` only prints "Restart the client".
- The claims 'the theme is set once before the first render' and 'the colours are plain variables' (F4) were not traced by the reviewer; the ST2 spike covers them (U).
- (V) Ctrl+K opens a list built by `menuRows()`. `/draft` is terminal-only and outside the shared registry.
- (V) `LEADER_KEYS` and `COMMAND_SPECS` are shared with the web. The web bundle is at 99.03 of 100 KB.
- (V) The S2 loader refuses symlinks, foreign owners, more than one link, group or world write, and files over the cap.
  It does not check the folder (`console/tui/README.md`).
- (V) `parseJsonc` drops comments. There is no writer.
- (V) The old `~/.cerberus/console.json` is read only when no `cli.json(c)` exists.
- (V) ADR 0045 D1: "No other write is added."
- (V) ADR 0050 D8: pane state is not saved.
- (V) ADR 0050 Amendment 2 D13 rule c: "no command of ours rewrites" the config files.
- (V) `CLAUDE.md`: "One local write is allowed".
- (V) Precedent: `/export` writes from the client with O_EXCL, O_NOFOLLOW, mode 0600 and an owned folder
  (`console/tui/src/export-file.ts`).
- (V) Existing defect: the help heading "Leader keys: Ctrl+L, then a key" is fixed text
  (`console/tui/src/help-overlay.tsx:22`). It is wrong when the leader is changed. Fixed in ST4.

Constraints: $0. No AWS, Terraform or server change. ADR 0043 D2 (clean room) and D3 (scope gate). ADR 0041 D5:
printable ASCII, trapped focus, keyboard tests. No byte added to the web bundle.

Options for the main tension (saving a file that may hold comments) (plan section 4):

- **A.** Refuse to save when the file has comments or trailing commas. 0 h extra. It gives up saving for those users.
- **B.** Write plain JSON and warn. It destroys comments. REJECTED.
- **C.** Save to a second file. 1 to 2 h. Two sources of truth, and it breaks the both-files-is-an-error rule. REJECTED.
- **D (chosen by the owner).** Our own comment-preserving edit. 5 to 8 h. A text editor inside a write path, and the
  largest bug surface. This record sets strict limits (D4a).

The Opus plan recommended A, with D as a later option. The owner chose D now.

## Decision

### D1. Catalogue

- One typed table in `client-core`. The names are ours and flat.
- Look / `theme`: exists; `dark` or `light`; default `dark`.
- Layout / `startSidebar`: shown or hidden; default shown. It is the sidebar state at start, at 120 columns or more.
- Layout / `startToolBlocks`: `auto`, `open` or `folded`; default `auto`. It is the start value of `BlockUi.all` in each new
  session. `auto` opens failed blocks only.
- Keys / `keys.<action>`: exists; 11 actions; a chord of 16 characters at most; default `DEFAULT_KEYMAP`.
- Keys / `keys.leader`: exists; a chord; default Ctrl+L.
- Setting a layout value in the panel also applies it to the shown screen now.
- Leader `b` and `/tools` stay run-only. They never mark a setting as changed.
- The 4096-byte cap stays.
- A later key needs a real behaviour first. Then a slice card is enough, unless the key touches a gate.

### D2. The panel

- Name: "Client settings". File: `console/tui/src/settings-panel.tsx`.
- It opens from a terminal-only row in the Ctrl+K menu, and with `/settings`. Both use the `/draft` pattern, so the web does
  not change. `/theme` opens the panel on the theme row.
- No new chord and no leader letter in this version. A new chord could clash with an owner's file. A leader letter would
  reach the web.
- The help overlay and `/help` list `/settings`.
- One layer at a time. Up, Down, Home and End move. Enter changes a choice to its next value. Escape or Ctrl+C closes the
  panel, and focus returns to the composer.
- Each row shows the name, the value and `(changed)` in plain text.
- The last rows are Save, Undo changes and Reload from file.
- Key rows: Enter starts capture and the next chord is taken. Escape keeps the old chord. A refused or taken chord shows a
  fixed line.
- Every string goes through SafeText. Values are shown only after validation, from the catalogue or `chordText`. Raw file
  text and unknown key names are never shown.
- It fits 80x24 and keeps the composer visible at 10 rows (finding F-5 of Review 1).

### D3. Run first, then Save

- A change applies at once and lasts for the run. Save writes it.
- Escape keeps the run changes and does not write.
- Quit does not ask and does not save.
- Setting a value back to its default writes the default value if the key is in the file. It writes nothing if the key is
  not in the file. No removal.
- A key that holds a default value in the file stays after a later change of our default. The panel row reads (set in file).

### D4. The write path

The writer is `console/tui/src/settings-file.ts`. The pure edit is in `client-core` (`settings-edit.ts`). Only the Save row
calls the writer. No server route, model, tool, start-up step or timer can reach it.

1. Target: the existing `cli.json` or `cli.jsonc` in `configDir`. With none, create `cli.json`. With both, refuse.
2. Baseline: the panel reads the file when it opens. It keeps a SHA-256 of the bytes, or "absent".
3. Folder: a real directory of this user with no group or other write bit, not a link. Its first existing ancestor passes the
   same owner and mode check (a parent that does not exist yet is created, at most two levels). Create at most the two missing levels, mode 0700. Never change the mode of an existing folder.
4. Read: the S2 rules. Refuse a link, a foreign owner, a second link, group or world write, an over-cap file, an invalid
   file, a file that holds a secret, and a file that is not valid UTF-8 (compare the raw bytes).
5. Edit: for an existing file, run the D4a edit on the exact text of the baseline read. Only the changed catalogue keys are
   edited. The owner's comments, spacing, order and unknown keys stay.
6. New file: with no `cli.json(c)`, write plain JSON with a two-space indent. It holds the changed keys plus the carry-over
   of D9. Comments of the old `console.json` are not copied. That file is not touched.
7. Check the result: the D4a checks a to e (for a new file only d and e apply).
8. Write: a temp file in the same folder, with a random name, O_EXCL and O_NOFOLLOW, mode 0600. fsync. Compare the target
   with the baseline again. Rename. fsync the folder.
9. Failure: remove only our own temp file. The old file stays as it was. A temp file left by a crash is ignored and never
   deleted.
10. Messages: one fixed line per refusal. The file name only, never a path, key value or content.

Honest limit: a very small window stays between the last compare and the rename. A hand edit or a second client in that
window can be lost. The file is never half-written.

Folder and file rules (step 3 and the honest limit): Node has no openat (U), so the folder check and the rename use the path. A same-user swap of the folder between check and rename is inside the honest limit. The first existing ancestor of the folder must pass the same owner and mode check. A world-writable ancestor such as /tmp (or a sticky 1777 folder) is refused, so XDG_CONFIG_HOME=/tmp refuses to save. Rename replaces a link at the target and does not follow it (U). A temp name has at least 64 random bits. Mode 0600 is set with chmod on the open handle, as /export does (U). An existing file that was 0644 becomes 0600 (stricter). Linux and macOS only. On Windows process.getuid is undefined (U) and the loader refuses, so Save is not offered.

Never written: `console.json`, `cerberus.json(c)`, project files, the token.

Gate: an owner action in the client, not a model file tool. Available in the `cerberus` scope. Needs no flag. It gets its
own Sonnet security review (ADR 0043 D3).

Two tests prove the gate. (1) A static test: only settings-panel.tsx and app.tsx import settings-file.ts, and client-core imports no node:fs. (2) A run test: with the writer replaced by a spy, drive every other path (each command, the menu rows, every chord, the leader keys, Reload, Escape, Ctrl+C, quit, start-up, a model or tool message, a server reply). The spy is called only after Enter on the Save row. The server has no route and the model has no tool that reaches the writer.

### D4a. The comment-preserving edit

A pure function in `client-core` (`settings-edit.ts`). It takes the file text and the changed keys. It returns the new
text and its edit list, or a refusal. It touches no file.

- Approach: one grammar. The existing `parseJsonc` reader gets an optional recorder. The recorder notes the start and end
  of each member's key and value, at the root and inside `keys` only. A second scanner is rejected, because two grammars can
  disagree. Normal parsing does not change.
- The recorder also notes, per object: the offset after the last value, whether a comma follows it (the offset of that comma, even after a block comment), the offset of the closing brace, and whether that brace is the first non-space text on its line. The comma is inserted at the end of the last value, before any comment. Members match on the decoded key, only in the root object and in the `keys` member of the root. Nested `theme`, `keys.theme`, `keys` inside another object, and names in comments or strings are never matched. An escaped key such as "th\u0065me" matches, and its value is replaced in place.
- THREE edits only:
  1. Replace: the key exists and its value is a scalar. Only that value token is replaced.
  2. Insert: the key is missing. A comma goes directly after the last value if there is none. The new member goes directly
     before the closing brace: on its own line if the brace has its own line, else on the same line. The indent and the line
     ending (LF or CRLF) are copied from the last member, else two spaces and LF. So comments keep their place and still
     follow the value they describe.
  3. Insert `keys`: if `keys` is missing, it is added as one member on one line.
- Values: every catalogue value is a JSON string from a fixed set (dark, light, shown, hidden, auto, open, folded) or a chord text that passes chordText (printable ASCII, 16 characters at most). The inserted text is JSON.stringify of that value. An existing value of any scalar type (string with escapes, number, boolean or null) is replaced by our string. An object or array value is refused.
- Spans and encoding: all spans are UTF-16 offsets into the decoded text of the baseline bytes. The edit works on that text. Check a first encodes the result and the original to UTF-8 and compares bytes. The decoded text of the baseline must re-encode to the baseline bytes exactly, else refuse (this catches invalid UTF-8). A BOM is refused, because parseJsonc refuses it. CRLF is kept: the indent and line ending come from the last member. Check e uses Buffer.byteLength, not .length.
- NO removal. If a key is in the file and the owner picks the default, the default value is written in its place. If the key
  is not in the file, nothing is written. Deleting a member would mean guessing which comments and commas belong to it.
  The cost: that key does not follow a later change of our default.
- Checks after every edit. Any failure is a refusal.
  - a. Outside bytes: check a is done on the gaps. Cut each edit range out of the result and the matching old range out of the original. The remaining pieces must be equal byte for byte, and the edit ranges must be sorted and must not overlap. The check uses only the offsets, not the recorder.
  - b. Meaning: parse the old and new text. All values are equal except the changed keys. This catches a wrong span, which
    check a alone cannot. Compare the ordered key list of the root and of `keys` too, so a changed member order fails. A deep-equal that ignores order does not catch it.
  - c. Comments: the list of comments, in order and text, is identical.
  - d. Settings: the strict S2 loader reads the result with no new notice. The effective settings equal what the panel
    shows.
  - e. Size: the result is at most 4096 bytes.
- Empty and comment-only files: `{}`, `{ // c\n}` and a root object with a comment after the last brace are valid and are edited (no comma is needed; the new member goes on its own line with two spaces, or on the same line when the brace is not alone on its line). A zero-byte file or a file with only comments is refused. Add these cases to the fuzz generator and as named tests.
- Still refused: a catalogue key whose value is an object or an array; `keys` that is not an object; a file that is invalid,
  empty, over the cap, has a duplicate key or holds a secret key; a file that is not valid UTF-8; both `cli.json` and
  `cli.jsonc` present; every link, owner, mode and folder refusal; a result over 4096 bytes.
- The owner sees one fixed line, for example "cli.json cannot be edited safely. Nothing was saved. Edit it by hand." The
  run keeps the changes. The line may name a catalogue key, never a value.
- Fuzz plan: a seeded generator makes JSONC with line and block comments in every gap, trailing commas, LF and CRLF, tabs,
  one-line and many-line objects, escaped key names, unknown nested values, and strings that contain `//`, `/*`, braces and
  commas. It applies 1 to 5 random changes. At least 5,000 cases run in CI. The seed prints on failure.
  - Properties: checks a to e hold; the same edit twice changes nothing more; a generated valid case is never refused except
    for size.
  - The test uses its own oracle for checks a to c, not the function's code.
  - The Python parser (console/cerberus_investigator/jsonc.py) and the 34 shared cases in console/jsonc-fixtures/cases.json (U) are not changed. A new test runs every shared case with and without the recorder and compares the results. The fuzz oracle for checks a to c is a separate tokenizer in the test file that does not import the recorder. Run 5,000 cases in CI and 50,000 in a local nightly run, seed printed.
- Mutation proofs (each must make a test fail): span end off by one; comma always added; comma never added; member inserted
  before a line comment's newline; CRLF ignored; each of checks a to e removed.

### D5. Reload

- A "Reload from file" row in the panel re-reads the file and applies it. It drops unsaved run changes, and the row says so.
- An invalid file changes nothing and shows the fixed notice.
- No file watch in this version. Editors replace files, so a watch must watch the folder, wait for quiet and handle
  half-written text. That is about 3 h (U) plus flaky tests. It is a later slice.
- Owner choice O-reload: the owner was asked on 2026-12-31 and gave no answer. The default is used.

### D6. Server settings

This panel never reads or writes `cerberus.json(c)`. A later server-settings panel needs its own record, because it would
need a new HTTP route and would change trust and permission settings.

### D7. Owner choices of ADR 0050

None of O12, O13 or O14 is a client setting. O12 stays open for S7. O13 stays with S4b. O14 keeps its default, the state file.

### D8. Other clients

- The desktop, when a record allows it, reads the same `cli.json` through the same catalogue. Look and keys apply. A key it
  cannot use is ignored.
- The web reads no home folder. Its settings last for one page. It does not import the catalogue now.
- The catalogue, the merge and the edit carry no terminal imports.

### D9. Version and migration

- No version key. Unknown keys are ignored, and new keys have defaults. A renamed key needs a record.
- First save with no `cli.json(c)`: the new file holds the changed keys plus the valid non-default settings read from the old
  `console.json`. The panel says "Settings from console.json will be copied".
- Only catalogue keys are copied. Other keys of console.json stay in that file and are no longer read.
- If the old file is refused or holds a secret key, nothing is carried over, and the panel says so before Save.
- The old file is never changed. O6 (fallback removal) stands.

### D10. Milestone 1 and hours

- ADR 0050 Amendment 2 D15 is amended. The new sentence: "Milestone 1 is redefined as 'local CLI'. It closes when the owner
  reviews the CLI slices S4 to S6b, the client settings panel (ADR 0052, slices ST1 to ST5), and the slices the owner picks."
- Order: ST0, ST1, ST2, ST3a, ST3b, ST4, ST5, then S4b, S4c, F9, S5b1, S5b2, S6, S6b, S7, M1. F9 still merges before the
  first Ollama call.
- The settings work is 21 h (U). Step 21.23 goes from 35.5 h to 56.5 h (U). Line for `Phases.md` and this record: "The owner
  added the settings panel to 21.23. Its estimate is now 56.5 h (U). The 150 percent rule (ADR 0039 D9) applies to each slice
  and to this new total."
- PR #464 (the draft release): its scope becomes "local CLI with client settings, the fake model and Ollama". The notes are
  updated at M1, not now.
- Owner choice O-hours (decided at acceptance, 2026-12-31): accept 21 h (the default). ST4 is not deferred.

## Amends by name

- **ADR 0050 Amendment 2 D12.** "Nothing writes" becomes "only the owner's Save writes `cli.json(c)`" (D2 to D4).
- **ADR 0050 Amendment 2 D13 rule c.** The reason only. The `disabled` flag stays in the state file, because it is runtime
  state of the service.
- **ADR 0050 Amendment 2 D15.** Milestone 1 also needs the settings panel. The exact new sentence is in D10.
- **ADR 0050 D8.** A chosen start value may be saved. Live pane state is still never saved.
- **ADR 0045 D1,** and through it **ADR 0039 D1.** One more local write, by the client only, on the owner's explicit Save.
- D11 of ADR 0050 Amendment 2 gains the keys of D1. Its rules do not change.

## Build steps

Phases.md steps 21.23p to 21.23v, one PR each, after the acceptance PR. Total 21 h (U). The full plan is in plan section 7.

- **21.23p ST0.** Acceptance and record edits: the status lines in ADR 0039, 0045 and 0050, `docs/adr-status.md`,
  `Phases.md`, and the `CLAUDE.md` wording (1 h; Sonnet record review). ST0 also (a) changes the CLAUDE.md line "Keep the console read-only and aggregates only (ADR 0039 D1...)" to add "except the owner's decision marks and the client settings Save". It also (b) updates threat-model row 29, which says "Only the `theme` key is read" and names `console.json`. That text is stale.
- **21.23q ST1.** The typed catalogue and the two layout keys in the loader. The new keys work by hand edit (2.5 h).
- **21.23r ST2.** The panel for Look and Layout, run-only, with a live theme (4 h).
- **21.23s ST3a.** The pure edit, the fuzz tests, and its own Sonnet review (5 h).
- **21.23t ST3b.** The writer, Save, the carry-over, Reload from file, its own Sonnet security review, a new threat-model row
  and an update of row 29 (4.5 h).
- **21.23u ST4.** Key rows with capture; fix F15 (2.5 h).
- **21.23v ST5.** `docs/guides/cli.md`, the TUI README, a capture, and the owner's look (1.5 h).

Until ST3b merges, the panel shows no Save row and says "Changes last for this run".

A step over 150 percent of its hours stops for the owner (ADR 0039 D9).

Proposed `CLAUDE.md` line for ST0 (not written by this record): "Two owner-made local writes are allowed: decision marks, off
by default (ADR 0045), and client settings on an explicit Save (ADR 0052)."

## Consequences

Good:

- Settings are visible, and they need no hand edit.
- One table feeds the panel, the loader and the docs.
- The owner's comments survive a save.

Given up:

- Removal of a key from the file.
- Automatic reload.
- The cost of 21 h.

Risks and how they are closed:

- The edit damages owner text. Control: three edit types only, checks a to e, refusal on doubt, fuzz tests.
- The recorder changes how the parser accepts text. Control: the shared JSONC fixtures still pass, and fuzz compares results
  with and without the recorder.
- The edit grows into a general JSONC editor. Control: no removal, no reflow, no arrays, catalogue keys only.
- A save loses owner text through another path. Control: baseline compare, and unknown keys kept.
- Old settings vanish on the first save. Control: the D9 carry-over and its test.
- A live theme change loses the draft, scroll or focus (U). Control: state stays in `App`. ST2 starts with a 30-minute
  spike. Fallback: the theme applies at the next start, and the row says so.
- The owner binds a chord and cannot get out. Control: the menu, Escape and Ctrl+C work by fixed keys. "/" then Enter always
  opens the menu.
- Scope creep into a full settings clone. Control: the D1 rule, no behaviour and no key.

Reversal triggers:

- A save changes a key the owner did not change.
- Any path other than Save writes the file.
- Any reported loss of owner text returns the panel to "refuse files with comments" until it is fixed.

Security. The new power is one file, in one folder, written by the terminal client after one owner key press. The model,
the server and the web gain nothing. A process of the same user can already edit this file, and that stays accepted.

Well-Architected pillars: Security (D4, D4a); Reliability (atomic write, result checks); Operational Excellence (fixed
messages); Cost ($0).

## Acceptance evidence

Status: **Accepted** (2026-12-31). Steps ST0 to ST5 are built and merged (2027-01-01).

| Claim | Evidence | State on 2027-01-01 |
|---|---|---|
| Owner words, verbatim (settings panel as in OpenCode docs) | the plan, section 1; quoted in Status | done 2026-12-31 (quoted) |
| Owner answers Q1 to Q5 | the plan, section 8 | done 2026-12-31 |
| Owner answers O-hours and O-reload | the plan, section 8 | done 2026-12-31 (O-hours: the default applies; O-reload: default used) |
| Owner says "I accept ADR 0052" | owner word | done 2026-12-31 ("merge #556 and I accept ADR 0052") |
| ST0 merged (acceptance and record edits) | the ST0 PR | done 2026-12-31 (the ST0 PR) |
| ST1 merged (typed catalogue, layout keys) | the ST1 PR | done (#559) |
| ST2 merged (panel for Look and Layout, run-only) | the ST2 PR | done (#562) |
| ST3a merged (pure edit and fuzz tests) | the ST3a PR | done (#561) |
| ST3b merged (writer, Save, carry-over, Reload) | the ST3b PR | done (#564) |
| ST4 merged (key rows, F15 fix) | the ST4 PR | done (#565) |
| ST5 merged (docs, capture, owner look) | the ST5 PR | done 2027-01-01 (#566; owner look below) |
| Sonnet record review | review record | done 2026-12-31 (CHANGES, all findings applied) |
| Sonnet security review of ST3a | review record | done (#561, the review-findings fix commit) |
| Sonnet security review of ST3b | review record | done (#564, the security-review-findings fix commit) |
| Owner's look (open, change, save, restart) | the ST5 PR and the owner's word | done 2027-01-01 (owner, after the steps of the settings-look guide: "all pass") |

## How to review

1. Read D1 to D10 and D4a in this record.
2. The owner accepted this record on 2026-12-31. A later change is a numbered change list or an amendment.
