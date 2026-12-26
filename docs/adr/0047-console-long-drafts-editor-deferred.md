# 47. Console: long drafts in the terminal client (external editor deferred; /draft and the multi-line composer)

Date: 2026-12-26

## Status

Accepted (2026-12-26), design stage. The owner answered "Accept ADR 0047" on 2026-12-26 after a Sonnet review of this record (CHANGES, applied). The multi-line composer (#491) and /draft (#494) are merged; the external editor stays deferred (D6). The owner's answers of 2026-12-26 are recorded below. No code, no Terraform, no model call and no AWS call is part of this record.

This ADR amends nothing. It does not amend [ADR 0039](0039-console-investigator.md) D1, [ADR 0043](0043-console-feature-scope-clean-room.md) D3 or [ADR 0045](0045-console-owner-decision-marks.md). The option that starts an editor (option A) is deferred, not rejected. A later record must amend ADR 0039 D1 and ADR 0045 D1 by name before it can be built.

The facts and steps are in [the plan](../plans/2026-12-26-console-external-editor.md). Marks: (V) verified from a file on 2026-12-26; (U) not checked.

The owner's answers of 2026-12-26 (plan, section 6): the route is `/draft` plus the multi-line composer, and the editor is deferred. The new-line key is Alt+Enter. The owner creates `~/.cerberus/drafts` with `mkdir -m 700`. The console never creates that folder. The two editor-only questions (an opt-in form and a name allowlist) do not apply.

## Context

The terminal client sends one message of at most 4 KiB. The owner asked for a way to write a long draft. Facts this ADR relies on.

- (V) F1. `MAX_MESSAGE_BYTES = 4096` (`console/client-core/src/api.ts`). The composer is one line and shows at most 6 rows (`console/tui/src/composer.tsx`). A send runs `clampBytes(clean(sent), MAX_MESSAGE_BYTES)` (`console/tui/src/app.tsx`).
- (V) F2. Paste works. `usePaste` turns each line break into one space and cleans the text. A paste does not reach the draft while a dialog is open. The owner can already paste up to 4 KiB; only the line breaks are lost.
- (V) F3. `clean` keeps printable ASCII and `\n`. It turns a tab into a space and any other character into `?` (`console/client-core/src/sanitize.ts`). The draft is never masked; only exports are masked.
- (V) F4. No TUI source file (tests excluded) uses `child_process` or `spawn`.
- (V) F5. OpenTUI 0.9.17 `CliRenderer` has `suspend()`, `resume()`, `pause()` and `destroy()`. Whether `suspend()` gives a clean handoff to a child program at run time is (U).
- (V) F6. `export-file.ts` writes into `~/.cerberus/exports`. The folder is not a link, is owned by this user, has no group or other write bit, and is set to mode 0700. Files open with `O_CREAT|O_EXCL|O_NOFOLLOW`, mode 0600. The code never deletes. `import-file.ts` reads with `O_NOFOLLOW|O_NONBLOCK`, runs fstat checks (regular file, owner, mode, size), reads size+1 bytes to catch growth, and returns fixed notices.
- (V) F7. Leader letters in use are p, s, n, x, e, r, h, t, w, j and k (`keymap.ts`). `d` and `o` are free. The web leader key shares the table (#485).
- (V) F8. ADR 0039 D1 says "no shell, no file-write tool ... no write path to any system". ADR 0045 D1 adds "No execution. ... No other write is added."
- (V) F9. ADR 0043 D3 gates "shell, file edit or write". Each gated function needs its own accepted record and a Sonnet security review.
- (U) F10. Whether the server keeps `\n` inside a user message, and whether a session title made from a multi-line first message shows safely. Threat-model row 28 covers titles.

Idea source: OpenCode's editor key, from its public repository and docs. The idea only is used. No code, text, name or key table is copied (ADR 0043 D2). The URL is recorded in the build PR, not here (U).

Constraints: $20 a month and $0 idle (ADR 0037). This record costs $0. `dev-compute` and CI are untouched; there is no Terraform. A step stops at 150 percent of its hours (ADR 0039 D9).

## Decision

### D1. Options and choice

Options considered:

- A. Build the external editor (gated). Leader key and `/editor` suspend the renderer, start the owner's editor on a private temp file, read the file back into the draft, and remove it. About 10 h. It gives up the "No execution" line, the single-write rule and simplicity. The handoff is hard to test (F5). The security gain for an attacker is small: anyone who can set `EDITOR` already runs code as this user. Deferred (D6).
- B. Multi-line composer only (slice C). Paste keeps line breaks, Alt+Enter adds a new line, and up to 10 rows show. About 4 h.
- C. B plus `/draft <name>`. The owner writes `~/.cerberus/drafts/<name>.txt` in any editor in another pane. `/draft <name>` loads it into the draft with the import reader's rules. Nothing is sent until Enter. This is a read, like the 21.20r import: no process starts and the console writes nothing. About 3 h on top of B (7 h in total). Chosen.
- D. Do nothing. Paste already covers 4 KiB.

Option C is chosen. Option A is deferred. Its reopen trigger: the model gate (ADR 0041 D6) is met, and the owner records that `/draft` is too slow in real use.

### D2. Multi-line composer (slice C)

Paste keeps `\n`. CRLF becomes LF. Alt+Enter adds a new line. Enter sends. Shift+Enter is not used, because it is not reliable in terminals (U). Up to 10 rows show. The 4 KiB cap and `clean` do not change. A test shows a multi-line first message as a safe title (row 28).

### D3. `/draft <name>`

- The folder is `~/.cerberus/drafts`. The owner creates it (`mkdir -m 700`). The console never makes, lists, writes or deletes anything in it.
- The name pattern is `^[a-z0-9][a-z0-9-]{0,39}\.txt$`. The command takes the name with or without `.txt`. The build PR picks one form and tests it (open).
- The import-reader rules apply: `O_NOFOLLOW|O_NONBLOCK`; fstat (regular file, owned by the user, folder not writable by group or other, file mode with no group or other WRITE bit, as `import-file.ts` checks it: it tests `mode & 0o022` for the folder and the file; a stricter rule such as 0o077 would be new and is not decided here, and the cap of 4096 bytes is a deliberate difference from the import reader's `IMPORT_MAX_BYTES` of 256 KiB); a cap of 4096 bytes read as size+1, and refused if over (never cut); strict UTF-8 (`fatal`); then `clean`.
- The command fills the draft only and never sends.
- It is refused while a dialog is open. It is allowed while a turn runs, as typing is.
- Leader letter `d`. Fixed notices hold no path and no file text.

### D4. Scope

ADR 0039 D1 (as amended by ADR 0045) and ADR 0043 D3 are not amended. Option C is a read and starts no process. The CLAUDE.md line "one local write" stays true. No CLAUDE.md edit is made by this record.

Why `/draft` is not a gated function: the reader opens the file read-only and starts no process. It has no write flag and spawns nothing. The test `test_draft_console_writes_nothing` and the source scan `test_no_process_launch_in_clients` prove both. If the console ever creates or writes `~/.cerberus/drafts`, that is a file write. It then needs a new record that amends ADR 0039 D1 and the ADR 0045 D1 text ("No execution ... No other write is added.").

### D5. Not decided here

- A web editor.
- Any other external command.
- An editor for the system prompt, the rules file (ADR 0046) or templates.
- Remote editing.
- Windows.

### D6. Deferred design A (in full, so a later record can cite it)

Option A is deferred. If the owner picks it later, this design is the starting point, and a new record must amend ADR 0039 D1 and the ADR 0045 D1 text ("No execution") by name. It also adds a CLAUDE.md line.

- The command comes from `$VISUAL`, then `$EDITOR`, only. It never comes from data, a server answer, a session file, a template, a command argument or `console.json`.
- Refuse an empty value, a value over 256 bytes, or any of these characters: semicolon, pipe, ampersand, dollar sign, backtick, less-than, greater-than, parentheses, single quote, double quote, backslash; or any control character.
- Split on ASCII whitespace only. Use an argv array, never `sh -c`.
- Resolve `argv[0]` to an absolute path. Refuse a file or folder that is not owned by root or this user, or that is writable by group or other.
- No editor-name allowlist.
- The temp file goes in `~/.cerberus/tmp` (mode 0700). Its name is `draft-<32 hex>.txt`. It opens with `O_CREAT|O_EXCL|O_NOFOLLOW`, mode 0600. It is read back with the import-file rules and removed in `finally`. Start-up cleanup removes matching files older than 24 h.
- Handoff: `await renderer.suspend()`, spawn with stdio inherited, wait, then `await renderer.resume()` in `finally`.
- Environment allowlist: `HOME PATH TERM COLORTERM LANG LC_* USER SHELL TMPDIR`.
- Refuse while a turn runs, while a dialog is open, or on Windows.
- An opt-in key `externalEditor: false` in `~/.cerberus/console.json`. Leader `o` and `/editor`.
- Residual: the editor's own swap or backup files. Secure delete is out of scope.

### D7. Security review, threat rows and tests

A Sonnet security review covers slice 3: the `/draft` reader flags and fstat checks; fixed notices; `clean` runs before the draft is set; no folder is made; the source scan; hostile text through SafeText.

Threat rows are planned, not written. The numbers are set when the rows are written: each row takes the next free number after the last row in the threat model at that time.

- (a) Tampering and Information disclosure: a planted, linked, foreign, oversize or non-UTF-8 draft file changes or floods the draft.
- (b) Elevation: a process launch enters the client. The test is a source scan that no `console/tui/src` or `client-core` file imports `child_process` or `Bun.spawn`.

Row 41 is updated for leader letter `d`.

Planned tests (names proposed by this record; none exists yet):

- `test_draft_symlink_refused`, `test_draft_folder_group_writable_refused`, `test_draft_foreign_owner_refused`.
- `test_draft_oversize_refused_not_cut`, `test_draft_grew_after_stat_refused`, `test_draft_bad_utf8_refused`.
- `test_draft_hostile_text_cleaned`: escape sequences, OSC 52, a fake delimiter and 12-digit numbers shown as text.
- `test_draft_name_with_path_refused`: `../`, `/` and uppercase.
- `test_draft_never_sends`, `test_draft_refused_while_dialog_open`.
- `test_draft_console_writes_nothing`: a tree hash of `~/.cerberus` before and after.
- `test_multiline_paste_keeps_newlines`, `test_multiline_title_safe`.
- `test_no_process_launch_in_clients`: the source scan.
- Keyboard tests for `/draft` and leader `d` (ADR 0040 D2).

### D8. Slices and hours (stop at 150 percent, ADR 0039 D9)

| Slice | Content | Hours | Stop at |
|---|---|---|---|
| PR 1 | This ADR Accepted (by the owner), the `adr-status.md` row, the plan row update, and the threat rows | 1 | 1.5 |
| PR 2 | Slice C: multi-line composer (client-core newline rules, TUI keys, paste) | 4 | 6 |
| PR 3 | `/draft` reader in client-core and TUI, leader `d`, palette row, README; Sonnet security review | 3 | 4.5 |

Total: 8 h (7 h of build plus 1 h for this record and the threat rows). The hours are estimates (U).

## Consequences

Good: line breaks and the owner's editor, with no process and no new write. The 4 KiB cap and `clean` stay as they are.

Given up: the one-key editor (option A), until a later record allows it.

Risks: drift toward option A without a record (the source-scan test is the stop line); a `/draft` file that is planted or linked (D3 checks and the threat rows).

Reversal: any `spawn` or `child_process` in `console/tui/src`, or a write by the console outside its own files.

## Exit

This record adds no code, so no code is removed. If the build is stopped, remove the `/draft` command, leader `d` and the multi-line keys. The owner deletes `~/.cerberus/drafts/` if it exists. The one-line composer returns. Nothing else changes.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Can a draft file or a process launch reach the console? | D3 uses the import-reader checks; the source scan (D7) is the stop line for process launch. Weaker: a planted file in a folder the owner made (the threat rows) |
| Cost Optimization | Can the work grow without a limit? | $0 and $0 idle. The 4 KiB cap; hours per slice and the 150 percent stop (D8) |
| Reliability | Does the console still fail closed? | D3: every refusal writes nothing and sends nothing |
| Operational Excellence | Can one person run, test and remove it? | One command, one leader key, one folder; one PR a slice |
| Sustainability | Does anything run while idle? | No |

## Acceptance evidence

Status: **Accepted** (2026-12-26), design stage. The multi-line composer (#491) and /draft (#494) are merged; the external editor stays deferred (D6).

| Claim | Evidence | State on 2026-12-26 |
|---|---|---|
| Owner route and answers (`/draft` plus multi-line; Alt+Enter; owner creates the folder) | plan, section 6 | recorded |
| Owner acceptance of this record | owner word "Accept ADR 0047" | done 2026-12-26 |
| Sonnet review of this record | review of the record (CHANGES, applied) | done 2026-12-26 |
| Build PRs merged (multi-line composer #491, `/draft` #494) | `git log` on `main` | done 2026-12-26 |
| Facts F1 to F9 | the source files named in Context (F1 to F7 by path; F8 and F9 are ADR text) | (V) read on 2026-12-26. F5 run-time part (U) |
| F10 (multi-line message and title) | a server and title test in PR 2 | pending (U) |
| Option A deferred with its design (D6) | this record, D6 | recorded |
| Idea source (OpenCode's editor key, ideas only) | the build PR records the URL | pending |
| Threat rows (a) and (b) with numbers | rows 55, 60 and 61, added in the build PRs; `make threat-model-check` | done in the build PRs |
| Row 41 update (leader letter `d`) | the threat model file, in PR 3 | pending |
| Tests in D7 (no-write, reader, keyboard, source scan) | the named tests, run in PRs 2 and 3 | pending |
| Sonnet security review of PR 3 | review of slice 3 (D7) | pending |
| `make verify` | run in each slice | pending |
| No real model call | none in any step of this record; ADR 0039 D8 as amended by ADR 0041 D6 untouched | none: this record makes no call |
| Hours | D8 | estimate (U) |

The owner accepted the design on 2026-12-26. The multi-line composer and `/draft` are built. The external editor is not built (D6).
