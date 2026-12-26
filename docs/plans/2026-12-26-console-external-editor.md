# Plan: console long drafts and the external editor (21.20t slice B), ADR 0047

Date: 2026-12-26. Status: plan for ADR 0047 (Accepted 2026-12-26). The multi-line composer (#491) and `/draft` (#494) are merged; the external editor is not built. Planned by Opus (read only), saved by the main
session. Marks: (V) read in a file on 2026-12-26; (U) not checked.

## 1. Question

Should the terminal client start the owner's own editor (`$VISUAL` or `$EDITOR`) so the owner can write a long draft (up to 4 KiB),
or should a way that starts no process cover the same need? Row 21.20t B of
[the parity plan](2026-12-19-console-opencode-parity.md) is blocked until a gated record exists (ADR 0043 D3). This would be the
first console feature that starts a process.

## 2. Facts

- F1 (V). `MAX_MESSAGE_BYTES = 4096` (`console/client-core/src/api.ts`). The composer is one line, shows at most 6 rows
  (`console/tui/src/composer.tsx`). A send runs `clampBytes(clean(sent), MAX_MESSAGE_BYTES)` (`console/tui/src/app.tsx`).
- F2 (V). Paste works: `usePaste` turns each line break into one space and cleans the text; a paste does not reach the draft while a
  dialog is open. The owner can already paste up to 4 KiB; only the line breaks are lost.
- F3 (V). `clean` keeps printable ASCII and `\n`, turns a tab into a space and any other character into `?`
  (`console/client-core/src/sanitize.ts`). The draft is never masked; only exports are masked.
- F4 (V). No TUI source file (tests excluded) uses `child_process` or `spawn`.
- F5 (V). OpenTUI 0.9.17 `CliRenderer` has `suspend()`, `resume()`, `pause()`, `destroy()`. Whether `suspend()` gives a clean
  handoff to a child program at run time is (U).
- F6 (V). `export-file.ts` writes into `~/.cerberus/exports`: the folder is not a link, owned by this user, no group or other write
  bit, then mode 0700; files open with `O_CREAT|O_EXCL|O_NOFOLLOW`, mode 0600; it never deletes. `import-file.ts` reads with
  `O_NOFOLLOW|O_NONBLOCK`, fstat checks (regular file, owner, mode, size), reads size+1 bytes to catch growth, returns fixed notices.
- F7 (V). Leader letters in use: p s n x e r h t w j k (`keymap.ts`); `d` and `o` are free (the web leader key shares the table, #485).
- F8 (V). ADR 0039 D1 says "no shell, no file-write tool ... no write path to any system"; ADR 0045 D1 adds "No execution. ... No other write is added."
- F9 (V). ADR 0043 D3 gates "shell, file edit or write": each gated function needs its own accepted record and a Sonnet security review.
- F10 (U). Whether the server keeps `\n` inside a user message, and whether a session title made from a multi-line first message shows safely (row 28 covers titles).

## 3. Options

- **A. Build the external editor (gated).** Leader key and `/editor` suspend the renderer, start the owner's editor on a private temp
  file, read it back into the draft, remove the file. About 10 h. Gives up the "No execution" line, the single-write rule, and
  simplicity; the handoff is hard to test (F5). Real security gain for an attacker is small: anyone who can set `EDITOR` already runs
  code as this user.
- **B. Multi-line composer only (slice C).** Paste keeps line breaks, Alt+Enter adds a new line, up to 10 rows shown. About 4 h.
- **C. B plus `/draft <name>` (CHOSEN by the owner, 2026-12-26).** The owner writes `~/.cerberus/drafts/<name>.txt` in any editor in
  another pane; `/draft <name>` loads it into the draft with the import reader's rules; nothing is sent until Enter. A read, like
  21.20r import: no process and no write by the console. About 3 h on top of B (7 h in total).
- **D. Do nothing.** Paste already covers 4 KiB.

## 4. Decision

- **D1.** Options A to D and the choice of C. A is deferred, with a reopen trigger: reopen after the model gate (ADR 0041 D6), and
  only if the owner records that `/draft` is too slow in real use.
- **D2. Multi-line composer (slice C).** Paste keeps `\n` (CRLF becomes LF). Alt+Enter adds a new line; Enter sends (owner answer:
  Alt+Enter, because Shift+Enter is not reliable in terminals, U). Up to 10 rows shown. The 4 KiB cap and `clean` do not change.
  A test shows a multi-line first message as a safe title (row 28).
- **D3. `/draft <name>`.** Folder `~/.cerberus/drafts`. The OWNER creates it (`mkdir -m 700`); the console never makes, lists, writes
  or deletes anything there (owner answer). Name pattern `^[a-z0-9][a-z0-9-]{0,39}\.txt$` (the command takes the name without the
  extension or with it: choose one and test). The import-reader rules apply: `O_NOFOLLOW|O_NONBLOCK`, fstat (regular, owned by the user,
  folder not group or other writable, file mode no group or other WRITE bit, as import-file.ts checks it (mode & 0o022); the 4096-byte cap is a deliberate difference from IMPORT_MAX_BYTES of 256 KiB), cap 4096 bytes read as size+1 and refused if over (never cut),
  strict UTF-8 (`fatal`), then `clean`. It fills the draft only and never sends. Refused while a dialog is open; allowed while a turn
  runs, as typing is. Leader letter `d`. Fixed notices hold no path and no file text.
- **D4. Scope.** ADR 0039 D1 (as amended by ADR 0045) and ADR 0043 D3 are NOT amended: C is a read and starts no process. CLAUDE.md
  "one local write" stays true.
- **D5. Not decided here.** A web editor; any other external command; an editor for the system prompt, the rules file (ADR 0046) or
  templates; remote editing; Windows.
- **D6. Deferred design A (in short, so a later record can cite it).** Command from `$VISUAL` then `$EDITOR` only (never data, a server
  answer, a session file, a template, a command argument or `console.json`); refuse empty, over 256 bytes, or any of `; | & $ ` < > ( ) ' "
  \` and control characters; split on ASCII whitespace only; argv array, never `sh -c`; resolve `argv[0]` to an absolute path and
  refuse a file or folder not owned by root or this user or writable by group or other; no editor-name allowlist. Temp file in
  `~/.cerberus/tmp` (0700), name `draft-<32 hex>.txt`, `O_CREAT|O_EXCL|O_NOFOLLOW` mode 0600, read back with the import-file rules,
  removed in `finally`, start-up cleanup of matching files older than 24 h. Handoff: `await renderer.suspend()`, spawn with stdio
  inherited, wait, `await renderer.resume()` in `finally`. Environment allowlist (`HOME PATH TERM COLORTERM LANG LC_* USER SHELL
  TMPDIR`); refuse while a turn runs, while a dialog is open, or on Windows; opt-in key `externalEditor: false` in
  `~/.cerberus/console.json`; leader `o` and `/editor`. A future record must amend ADR 0039 D1 and the ADR 0045 D1 text ("No
  execution") by name and add a CLAUDE.md line. Residual: the editor's own swap or backup files; secure delete is out of scope.
- **D7. Security review scope, threat rows, tests.** Sonnet security review of slice 3 (the `/draft` reader flags and fstat checks;
  fixed notices; `clean` before the draft is set; no folder made; the source scan; hostile text through SafeText). Threat rows (next
  free numbers at write time): (a) Tampering and Information disclosure: a planted, linked, foreign, oversize or non-UTF-8 draft file
  changes or floods the draft; (b) Elevation: a process launch enters the client (test: a source scan that no `console/tui/src` or
  `client-core` file imports `child_process` or `Bun.spawn`). Update row 41 for leader letter `d`. Tests: `test_draft_symlink_refused`,
  `test_draft_folder_group_writable_refused`, `test_draft_foreign_owner_refused`, `test_draft_oversize_refused_not_cut`,
  `test_draft_grew_after_stat_refused`, `test_draft_bad_utf8_refused`, `test_draft_hostile_text_cleaned` (escape sequences, OSC 52, a
  fake delimiter, 12-digit numbers shown as text), `test_draft_name_with_path_refused` (`../`, `/`, uppercase), `test_draft_never_sends`,
  `test_draft_refused_while_dialog_open`, `test_draft_console_writes_nothing` (tree hash of `~/.cerberus` before and after),
  `test_multiline_paste_keeps_newlines`, `test_multiline_title_safe`, `test_no_process_launch_in_clients` (source scan), and keyboard
  tests for `/draft` and leader `d` (ADR 0040 D2).
- **D8. Slices and hours (stop at 150 percent, ADR 0039 D9).** PR 1: ADR 0047 Accepted, `adr-status.md` row, plan row update, threat rows:
  1 h (stop 1.5). PR 2: slice C multi-line composer (client-core newline rules, TUI keys, paste): 4 h (stop 6). PR 3: `/draft` reader in
  client-core and TUI, leader `d`, palette row, README: 3 h (stop 4.5), Sonnet security review.

## 5. Pointers and status

Title: "47. Console: long drafts in the terminal client (external editor deferred; `/draft` and the multi-line composer)". Status Proposed,
2026-12-26. No "Amended by" lines under C. One row in `docs/adr-status.md` in the 0045 row form ("0047, Proposed 2026-12-26, design stage,
nothing built"). In the parity plan mark row 21.20t B "deferred by ADR 0047" and C "ADR 0047 D2". If the owner later picks A: add "Amended
by ADR 0047" lines to ADR 0039 and ADR 0043 Status and a CLAUDE.md line (listed in D6). What stays true either way: no AWS, no network,
no write to the repo or any data folder, aggregates only. Include Context (F1 to F10, the owner's request, idea source: OpenCode's editor
key, idea only), Consequences (good: line breaks and the owner's editor with no process and no new write; given up: the one-key editor;
risk: drift toward A without a record, the source-scan test is the stop line; reversal: any `spawn` or `child_process` in
`console/tui/src`), a short Well-Architected table as in ADR 0043, and an Acceptance evidence table (F1 to F7 file paths, test names, the
review PR, the state on the acceptance date; Status takes the owner's words verbatim).

## 6. Owner answers (2026-12-26)

Route: `/draft` plus multi-line (recommended; the editor is deferred). New-line key: Alt+Enter. The OWNER creates `~/.cerberus/drafts`
(`mkdir -m 700`); the console never creates it. The two editor-only questions (opt-in form, name allowlist) do not apply.
