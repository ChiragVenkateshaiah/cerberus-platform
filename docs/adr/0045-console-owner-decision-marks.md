# 45. Console: local owner decision marks on findings and reviews

Date: 2026-12-23

## Status

Accepted (2026-12-23), design stage. The owner approved this record on 2026-12-23: "I approve ADR 0045 and continue the development". The owner answered four questions (see the plan). Nothing is built yet. No code, no Terraform, no model call and no AWS call is part of this record.

This ADR amends [ADR 0039](0039-console-investigator.md) Decision 1 by name, for one function only: local owner decision marks. It is the first gated function of [ADR 0043](0043-console-feature-scope-clean-room.md) D3. The owner's 2026-12-23 answer points to it in place of the short list in ADR 0043 D3 (hosted share or rules file). The owner's approval of 2026-12-23 makes that pick. ADR 0043 D3 text is not edited.

Amended by [ADR 0052](0052-cerberus-client-settings.md) (Accepted, 2026-12-31): D1, one more local write, by the client only, on the owner's explicit Save of the client settings (`cli.json` or `cli.jsonc`). The decision marks text is unchanged.

The facts and steps are in [the plan](../plans/2026-12-23-console-owner-decision-marks.md). Marks: (V) verified from a file or public source on 2026-12-23; (U) unverified.

## Context

The owner's words of 2026-12-23, verbatim: "A local approve or reject record".

Facts this ADR relies on.

- (V) F1. ADR 0039 D1 (`docs/adr/0039-console-investigator.md`, lines 123 to 129): "no shell, no file-write tool, no free-text query, no URL fetch and no write path to any system". "File-write tool" means a model tool. The console already writes local files: the token (ADR 0039 D3), session JSONL in `~/.cerberus/sessions/` with a 24 h purge (D4), the TUI export under `~/.cerberus/exports` (`console/tui/src/export-file.ts`, 21.20c), and session delete (POST `.../delete`, `app.py` line 62). The decision file is therefore not the first local write. It is the first write of a lasting owner record.
- (V) F2. ADR 0043 D3: a function that conflicts with an accepted ADR, "file edit or write" included, needs its own accepted record and a Sonnet security review. It is off by default and off in the container image. The switch "is built with the first such function, not before". D3 also says the owner "then picks the first (hosted share or the rules file)". This record is neither. The owner's 2026-12-23 answer replaces that pick, pending the owner's statement in the acceptance PR. ADR 0043 D4 says it "does not amend ADR 0039 D1"; this ADR does, by name, for this function only. ADR 0043 D6 gives the switch about 6 h, counted in the first gated step.
- (V) F3. ADR 0025 Decision 7: "Every action that leaves the laptop needs human approval". The safe-action list is local only. Decision 8 covers the review file pair. ADR 0036 Decision 2: role 1 is the run reviewer and role 2 is failure triage. These are the two kinds of item in the list.
- (V) F4. `console/cerberus_investigator/findings.py` is read only. Row ids are `triage:<window>` or `review:<execution>`. Fields: id, kind, title, status, finding?, cited, subject, numbers, note. Status comes from a fixed set. A status, approved or approved_by value in a file is never read (line 13). Items are capped at 100. A review row depends on all run records (`review(run, runs)`), so a new run can change an older row.
- (V) F5. `store.py`: `hold_lock` (flock on `console.lock`, one server per state dir); `_owned_dir` mode 0700; `_write_private` with O_NOFOLLOW and mode 0600; size caps. `app.py`: `_lock` and `_slot` (one turn on the server at a time); `_ERRORS` holds fixed refusal texts; GET `/api/inv/findings` is in the route table (line 64).
- (V) F6. Threat model (`docs/security/console-threat-model.md`): row 9 (no audit trail) is open. Row 35 is partly met; its residual text says "The approval record does not exist yet". Row 36 is the live-read policy. The row 35 test `test_no_file_is_written_and_the_prompt_hash_holds` hashes the repo directories, `~/.cerberus` and the state dir before and after a run.
- (V) F7. The container image does not copy the investigator (row 35, `console/Dockerfile`).
- (U) F8. The findings list has no row in `Phases.md`.

Constraints: $20 a month and $0 idle (ADR 0037). This function costs $0. `dev-compute` and CI are untouched; there is no Terraform. A step stops at 150 percent of its hours (ADR 0039 D9).

## Decision

### D1. Scope of the write

Options considered:

- A. No write. Marks live in client memory and are lost on reload. Zero risk, no value, no audit.
- B. A local owner record under `~/.cerberus`, written only by one server route. Chosen.
- C. A write into the repository (`observability/scale/reviews/`). It puts non-deterministic owner state into committed oracle files (ADR 0025 D8) and into the frozen set. Rejected.

ADR 0039 D1 is amended for this function only, to read:

> No write to AWS, GitHub or any external system. No execution. No model tool that writes. Aggregates only. The server may append owner decision marks to `~/.cerberus/decisions/decisions.jsonl` through one route. No other write is added. Nothing is executed or sent.

The rest of ADR 0039 D1 is unchanged. ADR 0039 D4 and D8 (as amended by ADR 0041 D6) are unchanged.

### D2. Meaning and words

A mark is the owner's judgment of one recorded item. It is never an authorization to run, post, send or change anything. No code reads a mark to choose an action.

> A mark is a record. No code reads a mark to choose an action.

Client words, decided by the owner on 2026-12-23:

- Buttons: "Mark approved" and "Mark rejected".
- Display: "Owner mark: approved (record only)".
- One fixed line: "A mark is a note on this laptop. It runs nothing and sends nothing."

Rejected: "Agree" and "Disagree" (they move from the owner's words); "Approve" alone (it reads as authorization).

One module holds every mark string: `console/client-core/src/mark-text.ts` (planned). Terminal and web take every mark string from that module. No other file holds a mark string.

Forbidden words: authorize, execute, apply, send, deploy, and the phrase "approved for action". The test `test_forbidden_words_absent_from_mark_text` searches only `mark-text.ts`, for these words as whole words. The one allowed exception is the fixed line in this decision, matched as that exact string. The test does not search other client strings, because existing strings already use "send" (TUI `commands.ts`, client-core `retry.ts`, `keymap.ts`).

### D3. Storage, schema, caps, hash binding, chain and withdraw

Storage is option A: one append-only JSONL log. One file is the audit. A later line supersedes an earlier one. Rejected: one file per item replaced in place (no history; many files to check for links); and a log plus a derived state file (two sources of truth).

- File: `~/.cerberus/decisions/decisions.jsonl`. The folder is mode 0700 and refuses a link (reuse `_owned_dir`).
- The file is opened with O_NOFOLLOW and O_APPEND, mode 0600, then fsync.
- Schema v1, keys only: `v`, `at` (UTC ISO, seconds), `item_id`, `item_sha256`, `mark` (approved, rejected or withdrawn), `note` (rules in D4), `prev_sha256`.
- Caps: a line is at most 1 KiB. A log at 1 MiB or at 5,000 lines is a failed validation (D5): all marks are ignored, writes are refused with a fixed text, and the owner moves the file.
- Records never expire. They are not purged like sessions.
- Hash binding: `item_sha256` is the SHA-256 of the canonical JSON (sorted keys, no spaces) of the row as `collect()` serves it, without the mark field.
- A row whose current hash differs from its latest mark shows "changed since the mark". It is never shown as approved (owner answer Q3).
- The `prev_sha256` chain detects edits and damage. It is not a security boundary: a same-user process can rewrite the whole chain. This is accepted, as in threat-model rows 4 and 35.
- Withdraw writes a new line with mark "withdrawn". No line is ever deleted or rewritten.
- Chain: `prev_sha256` of a line is the SHA-256 of the previous line's exact bytes, without the newline. The first line uses a genesis value of 64 zeros.
- A latest line with mark "withdrawn" gives `owner_mark` state `none`.
- Withdrawing an item with no mark writes no line and answers 200 with `unchanged:true`.
- A mark whose item left the 100-item list stays in the log and is not shown. Whether an audit view counts hidden marks is not decided here.

### D4. Route and checks

One route: `POST /api/inv/decisions`, with body `{item_id, item_sha256, mark, note?}`. The id is in the body, not the path, because ids contain ":".

The existing rules apply: token header; Host allowlist; a present Origin must match; Content-Type `application/json` only; body at most 2 KiB; unknown keys refused.

The route exists only when the function is on (D6). Otherwise the server answers 404, as for any absent route.

Checks, in order. All fail closed with no write:

1. The item id is in the current `collect()` list.
2. The client hash equals the current hash. Otherwise 409 "The item changed. Reload the list." This closes the gap between what the owner saw and what is written.
3. The mark is in the fixed set.
4. The note rule: refused with a fixed text if it is over 200 characters or has control characters; otherwise cleaned through `context.mask` and `findings._clean` before the write.
5. The log validates (D5).

Idempotence: the same mark, hash and note as the latest line gives 200 with `unchanged:true`, and no line is written.

Rate cap: 30 marks a minute. Over it, 429 with a fixed text.

Concurrency: a new in-process `_decision_lock` is taken without blocking. A second write gets 409 busy. `console.lock` already makes one server the only writer of the state dir. Marks do not take the turn slot, and a turn does not block a mark, because marks never touch the model.

### D5. Display and validation

The list gains a separate field `owner_mark` with `{mark, at, note, state}`. The state is `current`, `changed` or `none`. `none` also covers a latest "withdrawn" line (D3). The agent status is never changed or merged. List rows keep their fixed templates.

Log validation runs on each read:

- a regular file, owned by the user, with no group or other bits, under 1 MiB and under 5,000 lines (a log at either cap fails, D3);
- every line parses to the schema;
- the chain holds;
- every `item_sha256` is 64 hex characters.

A failed check means every mark is ignored (owner answer Q4). The response carries `marks_ignored:true` and a count. Clients show a fixed text. Writes are refused until the owner moves the file.

Other files in the folder are ignored. A forged mark in a repository file stays ignored (threat-model row 35).

### D6. Scope switch and the --decisions flag

The scope switch is built now, with this first gated function, as ADR 0043 D3 says ("with the first such function"). ADR 0043 needs no amendment. Owner answer Q2.

Rejected: defer (it needs an ADR 0043 D3 amendment and saves about 4 h); build with marks in the generic scope only (a literal reading, and a poor fit for an investigator function).

- The function runs in the `cerberus` scope, on aggregates.
- It is off by default. The server needs a start flag `--decisions`, like `--investigator` and `--live` today.
- It is never in the container image (F7).
- The `generic` scope adds nothing yet.
- The switch means a server and client setting, a test that `generic` never reaches the image or a demo build, and a status-line label.

### D7. The model gate is untouched

Marks never enter a model prompt, a tool result, an `@run:` or future `@finding:` reference, or an export. This holds unless a later accepted record says otherwise.

Planned tests: a closure test shows that `context.py`, `loop.py`, `refs.py` and the registry do not import the decisions module; a package import test shows that only the list builder (`collect()` in `findings.py`) and the decision route import the decisions module; the pinned prompt hash holds; a canary planted in a note never reaches the fake adapter input. Rows 28 and 32 do not widen. No real model call is made.

### D8. Security review, threat rows and tests

A Sonnet security review examines:

- the route gate (token, Origin, Host, Content-Type, size);
- that no route other than the decision route writes `decisions/`;
- O_NOFOLLOW and owner and mode checks on read and on append;
- the chain and hash code;
- that the note rule (D4) holds before the write, and that the note passes `mask` and `clean` before the write and on display (text only, Trusted Types);
- the forbidden words in `mark-text.ts`, and that terminal and web take every mark string from it;
- the closure tests (D7);
- that the flag defaults off and the image excludes the function.

Threat-model rows to add (planned; not written yet):

- Row 37 (Tampering, Elevation): a forged or cross-site mark write.
- Row 38 (Tampering, Repudiation): a planted, linked, oversize or damaged log, or an edited chain. This row is the audit record for marks: the decisions log and its chain.
- Row 39 (Elevation, misuse): a mark is read as an authorization or reaches a prompt.

Rows to update (planned): row 9 stays open, because it does not cover marks; the threat model gets a note saying so at acceptance. The residual text of row 35 is updated after the build.

Planned test names. None of them exists yet. The names are proposed by this record.

- `test_only_decision_route_writes_decisions_dir`: extends `tree_hashes`; every GET and every other POST leaves `decisions/` byte-identical.
- `test_decision_route_changes_only_decisions_jsonl`: the repository directories are unchanged.
- `test_decision_route_refuses_no_token`, `test_decision_route_refuses_bad_origin`, `test_decision_route_refuses_form_post`, `test_decision_route_refuses_extra_keys`.
- `test_decision_note_hostile_text_refused_or_cleaned`: HTML, control characters, a fake delimiter, a 12-digit number, and over 200 characters.
- `test_log_bad_mode_or_owner_ignored`, `test_log_symlinked_folder_or_file_ignored`, `test_log_oversize_ignored`, `test_log_bad_line_ignored`, `test_log_broken_chain_ignored`: each one gives ignored marks, a count and a refused write.
- `test_two_concurrent_marks_one_200_one_409`.
- `test_marks_survive_restart`.
- `test_hash_mismatch_gives_409`, `test_changed_item_shows_changed`.
- `test_idempotent_repeat_adds_no_line`, `test_withdraw_adds_line`.
- `test_rate_cap_gives_429`.
- `test_route_404_with_flag_off`.
- `test_decisions_module_not_imported_by_model_path`: the closure test (D7).
- `test_decisions_module_imported_only_by_list_and_route`: the package import test (D7).
- `test_canary_note_never_reaches_fake_adapter`.
- `test_forbidden_words_absent_from_mark_text`: searches only `mark-text.ts`; allows only the fixed line (D2).
- `test_mark_dialog_keyboard_terminal` and `test_mark_dialog_keyboard_web` (ADR 0040 D2).
- The existing prompt-hash test in row 35 is re-run; it is not renamed.

### D9. Slices and hours

One PR per slice. Each slice stops at 150 percent of its hours (ADR 0039 D9).

| Slice | Content | Hours | Stop at |
|---|---|---|---|
| S1 | Server: scope setting and `--decisions` flag; decisions store, chain and validation; route; `owner_mark` in the list; OpenAPI; rows 37 to 39; server tests | 9 | 13.5 |
| S2 | Client core: API call, types, mark state, forbidden-words test, scope reading | 3 | 4.5 |
| S3 | Terminal: mark dialog (default No), display, keyboard tests | 3 | 4.5 |
| S4 | Web: the same, with Playwright, CSP and Trusted Types | 3.5 | 5.25 |

Total: 18.5 h. The scope switch is about 4 of the 6 h that ADR 0043 D6 gives. D6 sets 6 h as an estimate, not a cap.

Each build PR records an `Idea source:` line: the OpenCode permission and approval ideas, ideas only. The code is ours (ADR 0043 D2).

### D10. Not decided here

- Running any action: a Grafana annotation, a draft PR or issue, or a runbook step.
- Any write outside `~/.cerberus/decisions/`.
- Any mark or approval that leaves the laptop.
- The ADR 0025 Decision 7 flow for roles 1 to 6, beyond this list.
- Marks in prompts.
- Multi-user marks.
- Functions in the generic scope only.

Any of these needs its own accepted record. This is the stop line for the function.

## Consequences

Good: an audit record for marks (threat-model row 38); row 9 stays open; a mark that a changed item cannot keep; one append-only file and one route; no idle cost; the list keeps working read-only.

Given up: tamper-proofing against a same-user process (accepted, as in rows 4 and 35); about 4 h for the scope switch, which this ADR builds now.

Risks: a mark is read as a go-ahead later (mitigations D2, row 39 and the forbidden-words test); a same-user process forges the chain (accepted, and stated here); review rows change when new runs land, so an old mark shows "changed" (correct, may be noisy); scope creep into acting on marks (D10 is the stop line); S1 is the largest slice (9 h).

Reversal: a mark is read by code that acts, or a write happens outside `~/.cerberus/decisions/`.

## Exit

Remove the `--decisions` flag, the route, the decisions module and its tests. The owner deletes `~/.cerberus/decisions/`. The list keeps working read-only. Nothing else changes.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Can a mark reach a write path, a prompt or an action? | D1 limits the write to one route and one folder; D2 and D7 keep marks out of actions and prompts; D8 names rows 37 to 39 and a Sonnet review. Weaker: a same-user process can rewrite the chain (accepted) |
| Cost Optimization | Can the work grow without a limit? | $0 and $0 idle; the 30-a-minute rate cap, the 1 MiB and 5,000-line caps (D3, D4); hours per slice and the 150 percent stop (D9) |
| Reliability | Does the console still fail closed? | D4 and D5: every check fails closed with no write; a damaged log ignores all marks (Q4) |
| Operational Excellence | Can one person run, test and remove it? | One flag, one route, one file; one PR a slice; the Exit section |
| Sustainability | Does anything run while idle? | No |

## Acceptance evidence

Status: **Accepted** (2026-12-23), design stage. Nothing is built yet. The owner approved this record on 2026-12-23.

| Claim | Evidence | State on 2026-12-23 |
|---|---|---|
| Owner yes to the design | owner answer of 2026-12-23, relayed by the main session | done 2026-12-23 |
| Owner answers Q1 to Q4 (UI words, scope switch, changed item, damaged log) | the plan, "Owner answers (2026-12-23)" | done |
| The owner pick that replaces the ADR 0043 D3 short list | owner approval of this record, 2026-12-23; ADR 0043 D3 text not edited | done 2026-12-23 |
| ADR 0043 acceptance table: a line "first gated function: ADR 0045" and the "none built" text updated | the ADR 0043 file | done 2026-12-23 |
| Sonnet review of this record | review of the record, 2026-12-23: verdict CHANGES, 8 findings applied | done 2026-12-23 |
| Sonnet security review of the build | review of S1 (D8) | pending |
| Threat-model rows 37 to 39 with test names | `make threat-model-check` after the rows are written | pending |
| Row 9 note (does not cover marks) and row 35 residual text | the threat model file: the row 9 note at acceptance, row 35 after the build | row 9 note done 2026-12-23; row 35 pending |
| No-write test run (`tree_hashes` extended) | test named in D8, run in S1 | pending |
| Closure tests (no model-path import; only the list builder and the route import the decisions module) | tests named in D8, run in S1 | pending |
| Flag default off; route 404 with the flag off; image excludes the function | tests named in D8; the image check in S1 | pending |
| `make verify` | run in each slice | pending |
| No real model call | none in any step of this record; ADR 0039 D8 as amended by ADR 0041 D6 untouched | pending (no model call is made) |
| Hours | D9 | estimate (U) |

Nothing is built yet. The design is accepted. The build starts with slice S1.
