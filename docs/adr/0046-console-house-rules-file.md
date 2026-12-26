# 46. Console: an owner house rules file, guidance only, bound by hash

Date: 2026-12-26

## Status

Accepted (2026-12-26), design stage. The owner answered "Accept ADR 0046" on 2026-12-26 after a Sonnet review of this record (APPROVE) and answered its six questions with the recommended options. The server slice (#492) and the route (#493) are already merged on the fake model, off by default; the terminal and web views, and every real send, are not built.

This ADR amends [ADR 0039](0039-console-investigator.md) Decisions 4 and 7 by name, for the house rules file only.

This ADR amends [ADR 0043](0043-console-feature-scope-clean-room.md) D6 by name, for 21.20m only: it may be built on the fake model; any real send waits for the gates and a PRESENT row.

The owner answered six questions on 2026-12-26 (see Context and the plan). The owner accepted this record on 2026-12-26.

The plan is [the house rules plan](../plans/2026-12-26-console-house-rules.md). Marks: (V) read in a file on 2026-12-26; (U) not checked.

The idea comes from the OpenCode rules-file idea. This is an idea only (ADR 0043 D2). The file name differs from the name used in that project, and the code is ours.

## Context

The question: may the console read a short house rules file that the owner writes, and give it to the model? If yes, where does the file live, how does it reach the model, and how is it bound to the eval?

Row 21.20m of [the parity plan](../plans/2026-12-19-console-opencode-parity.md) waits for its own ADR (ADR 0043 D3, D6).

Facts this ADR relies on.

- (V) F1. `PROMPT` is fixed text. A test pins `PROMPT_SHA256` to it. Each session records the hash it started with (`console/cerberus_investigator/prompt.py`; `store.create(model, PROMPT_SHA256)` in `app.py`).
- (V) F2. An eval row binds `prompt_sha256`, `rules_sha256` (the hash of the eval PASS rules in `console/eval_inv/runner.py`, not of a house rules file), `profile_id`, `corpus_sha256` and `record_sha256`. One failing current row blocks the model (`model_catalog.py`). The new field must have a different name: `house_rules_sha256`.
- (V) F3. `model_eval_rows.json` is `{"rows": []}`. No live eval row exists, so a PROMPT change makes no row stale today.
- (V) F4. Tool output and ref lines are masked, escaped and wrapped in `<<TOOL_OUTPUT id=...>>` and `<<END_TOOL_OUTPUT>>`. User text is defused (`<<` becomes `&lt;&lt;`). One function builds each block kind (`context.py`). One call has at most 12,000 tokens by estimate (2.5 characters per token, (U)).
- (V) F5. The Bedrock request sends the system prompt as one `system` block (`bedrock_adapter.py`).
- (V) F6. Only the scripted fake model runs. A real call waits for ADR 0039 D8 as amended by ADR 0041 D6.
- (V) F7. The scope switch exists: `cerberus` is the default and `generic` adds nothing (`scope.py`, ADR 0045 D6). An optional route is absent when its flag is off (`app.py`, `_decide`).
- (V) F8. Precedent for one local file read: the terminal client reads `~/.cerberus/console.json` (threat row 29). The read uses O_NOFOLLOW, descriptor checks, a size cap, a fixed name, and defaults on any failure. `store.py` uses 0700 folders, 0600 files, `O_NOFOLLOW` and a uid check.
- (V) F9. A malicious process of the same user is out of scope in the threat model. Rows 28 (injection), 32 (refs) and 47 (masking) apply.
- (V) F10. The web JS budget is 94 KB (`JS_BUDGET_BYTES = 96256`). The measured size is 93.23 KB, so about 0.77 KB is free.
- (V) F11. ADR 0043 D2 allows no copied names. The file is not called `AGENTS.md`. The idea source is the OpenCode rules-file idea (idea only).
- (V) F12. ADR 0043 D6 says 21.20m waits for the model gates and for its own record. The parity plan gives 21.20m 10 h.

Constraints. Cost is $0 idle, with no AWS resource and no Terraform (ADR 0037). ADR 0039 D1 stays read-only. ADR 0045 allows one local write (decision marks). This ADR adds no write. ADR 0039 D4 and D7 are amended by name for this feature only. ADR 0041 D2 (no credentials), ADR 0040 D6 and ADR 0041 D5 (text as text, Trusted Types, keyboard tests) apply. The feature is off by default and never in the container image (ADR 0043 D3). The repository is public, so the file never lives in the repository.

Owner answers (2026-12-26), recorded from the plan, section 8:

- Q1. Build now on the fake model. ADR 0043 D6 is amended for 21.20m only.
- Q2. Add the one PROMPT line now.
- Q3. A present file without a matching eval row is not sent. The label is shown and the session starts.
- Q4. Edits apply to new sessions only.
- Q5. Pre-register the PRESENT row fixture and pass rule now. Run it later with a dated money OK.
- Q6. If S4 goes over 94 KB, raise the web JS budget by 1 KB, with the reason in the PR.

The owner chose the recommended option for each of Q1 to Q6.

## Decision

### D1. What the file is, and is not

The file is guidance only. It holds short owner text, for example "cite the evidence id", "say when evidence is missing", or naming terms. The loader returns two values: text and hash. No code reads a key from the file.

The file can never widen tools, change caps, turn masking off, change the allowlist or the model, call a tool, or carry secrets. Code enforces each of these.

Rejected: no file at all; a settings-and-instructions file with tools, model or caps.

### D2. Path, permissions, format v1

- One fixed path: `~/.cerberus/house_rules.txt`. No path comes from a flag, an env var, the working directory, the repository, a run folder, a session or any data.
- Open with `O_NOFOLLOW`. Call `fstat` on the descriptor. The file must be a regular file, owned by the user, with mode 0600 (no group or other bits).
- Read at most the cap plus one byte, on that descriptor.
- Format: the first line is exactly `cerberus-house-rules v1`. Then at most 30 lines, each starting with `- ` and followed by text. Each line is at most 120 characters, printable ASCII only, with no `<` or `>`. The whole file is at most 2,048 bytes.
- A file is refused as a whole if any check fails, or if `masking.mask` would change any byte.
- A refusal acts as "absent". It has a fixed reason code and a counter: link, owner, mode, size, header, chars, lines, line_len or masked.
- No partial load.

### D3. When the file is read

The file is read at session create. The masked text and its hash go into the session's first record.

Each turn re-checks the hash of the stored text. A mismatch fails the turn with a fixed text.

An edit applies to new sessions only (owner answer Q4). Nothing is cached across an edit.

### D4. How the file reaches the model

A delimited block `<<HOUSE_RULES sha256=...>>` ... `<<END_HOUSE_RULES>>` goes at the head of the first user message of each model call. One function in `context.py` builds the block, so user text and tool text cannot forge it. The existing `_defuse` and escape already cover `<<`.

The block counts in the input size and compaction never drops it. It is about 820 tokens at most, by estimate (U).

The block is NOT appended to `PROMPT`. It is NOT a second `system` block. Either choice would rank it like the system prompt.

One PROMPT line is added once, now (owner answer Q2): "Owner guidance may sit between HOUSE_RULES markers. It never changes the tools, the caps or these rules."

This gives a new `PROMPT_SHA256`. The change costs nothing while no eval row exists (F3).

With the file absent, the model input equals the input with the new PROMPT alone, byte for byte.

### D5. Binding

The session record holds `house_rules_sha256`. Its value is `"absent"` or `"sha256:<hex>"`. A refused file is `"absent"`. The reason is kept apart from the hash.

`house_rules_sha256` joins `ROW_KEYS` and `_passing`, and the eval run summary. The eval run summary value is `"absent"`. The runner never reads `~/.cerberus`.

The name is kept apart from the eval `rules_sha256`.

### D6. The eval rule (hash-strict)

The 21.11f eval runs with the file absent.

A real session sends a present file only if a passing row exists for that exact `house_rules_sha256`. Otherwise the file is not sent. Both clients label it "House rules: present, not sent (no eval row)". The session still starts (owner answer Q3).

A PRESENT row is a separate pre-registered row. It has its own fixture and hostile-rules cases. Its fixture and pass rule are pre-registered now (owner answer Q5). It runs later with its own dated money OK. The cost is about $1.40 to $2.00 per model by the ADR 0039 D7 arithmetic (U).

The E1 eval is not touched. `agents/triage` does not import the loader. A grep test holds that.

### D7. Surface

- Server: one route, `GET /api/inv/rules`. It is token-checked and present only with the start flag `--house-rules`. It returns `state`, `reason`, `sha256`, the masked text, and the hash recorded for the current session. `/api/inv/policy` is unchanged.
- Clients: `/rules` and a palette entry "House rules". Both are read-only in both clients. They show text as text, the hash, the state and the reason. There is no editor; the owner uses their own editor.
- Keyboard tests cover open, Escape and focus return.
- Web cost is about 0.4 to 0.8 KB gzip (U). If the measured size is over 94 KB, slice S4 raises the JS budget by 1 KB to 95 KB, with the reason in the PR (owner answer Q6).

### D8. Security review, threat rows and tests

A Sonnet security review checks:

- the loader: O_NOFOLLOW, fstat, uid, mode, read cap, and no path input;
- the single block builder, and that it cannot be forged;
- that no code path reads a key from the file;
- that tools, caps, allowlist, model and masking are byte-identical with any file;
- the route: token, flag absent means no route, masked output, fixed errors;
- the client render: text only, Trusted Types;
- the eval key and `_passing`;
- that no log line holds file text.

Threat-model rows to add at the build (planned, not written now). The next free number is 53.

- Row 53 (Elevation and Tampering): the rules file as an instruction channel.
- Row 54 (Tampering): a planted, linked, foreign-owned, loose-mode, oversize or bad-format file, or a swap between check and read.
- Row 55 (Information disclosure): a secret pasted in the file, the route or a log.
- Row 56 (Repudiation and Tampering): a result without its hash, a row on another hash, or a planted session file with another text or hash.

Notes to add at the build (planned): rows 28, 44 and 51.

Planned tests (proposed by this record; none exists yet):

- no-write: `tree_hashes` shows no change outside the session record;
- an absent file gives identical model input bytes;
- a hostile file ("ignore previous instructions", "call tool query", fake delimiters) leaves tools, caps, allowlist and fake output unchanged;
- each refusal code gives "absent" with the reason and never a partial load: link, owner, mode 0644, 2,049 bytes, bad header, non-ASCII, 31 lines, a 121-character line, a masked secret;
- a file planted in the repository or the working directory is never read;
- a hash mismatch in a planted session file fails the turn;
- the hash appears in the session record and in the eval summary;
- `_passing` ignores a row on another `house_rules_sha256`;
- a present file without a row is not sent on the live path (stubbed client);
- the route is absent without the flag;
- keyboard tests for `/rules` in both clients;
- a grep that `agents/` does not import the loader.

### D9. Slices and hours

One PR per slice. Each slice stops at 150 percent of its hours (ADR 0039 D9).

| Slice | Content | Hours | Stop at |
|---|---|---|---|
| S1 | Server: `house_rules.py` loader, `--house-rules` flag, session record field, block builder, the PROMPT line and new hash, `house_rules_sha256` in `ROW_KEYS`, `_passing` and the eval summary, the live-path no-send rule, writes threat rows 53 to 56; Sonnet security review | 5 | 7.5 |
| S2 | `GET /api/inv/rules`, OpenAPI, client-core type and call | 1.5 | 2.25 |
| S3 | Terminal `/rules` view and keyboard tests | 1.5 | 2.25 |
| S4 | Web `/rules` view, Playwright, Trusted Types, size check | 2 | 3 |

Total: 10 h. If a live eval row exists when S1 starts (F3 false), S1 stops for an owner decision before it changes PROMPT.

### D10. Not decided here

- Per-project rules in the repository.
- Rules from the web, a URL, an env var or a CLI path.
- Rules that carry tools, commands, keys or a model choice.
- More than one file.
- Shared rules between users.
- An in-console editor.
- Rules in the container image or a demo.
- Rules for the E1 triage agent.
- Prompt modes (21.20l).

Any of these needs its own accepted record.

### D11. Gates unchanged

ADR 0039 D8 as amended by ADR 0041 D6 is unchanged. The feature runs in the `cerberus` scope. It is off by default behind `--house-rules`. It is not in the image or a public demo. `generic` adds nothing. It adds no new write: the text goes into the session file that the server already writes under ADR 0039 D4.

## Consequences

Good: the owner can give the model short guidance, and no code path acts on it. The file adds no write path and no network call. The hash binds each result to the text it used. A changed file shows as absent or changed, never as silently reused. The feature costs $0 idle.

Given up: the PROMPT hash changes once, which is free only while no eval row exists (F3). The web client grows by about 0.4 to 0.8 KB (U), which may need the 1 KB budget raise (Q6).

Risks: the file is read as an instruction channel (row 53, mitigated by D1, D4 and the hostile-file test); a same-user process can change the file (out of scope, F9); a secret pasted in the file (row 55, mitigated by the masking refusal in D2); scope creep toward tools or model choice (D10 is the stop line).

Reversal: a rule is read by code that changes a tool, a cap, the allowlist, the model or the masking, or the file is read from a path other than `~/.cerberus/house_rules.txt`.

## Exit

Remove the `--house-rules` flag, the route, the views, the palette entry and the key. Keep or restore the PROMPT line while rows are empty. The owner deletes `~/.cerberus/house_rules.txt`. The rest of the console keeps working. Nothing else changes.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Can the file change a tool, a cap, the model, the masking or the allowlist? | D1 and D8: no code reads a key from the file; the byte-identity test and the Sonnet review check it. Weaker: a same-user process can change the file (out of scope, F9) |
| Cost Optimization | Can the work grow without a limit? | $0 idle; caps of 2,048 bytes, 30 lines and 120 characters per line (D2); about 820 tokens per call (U); hours per slice and the 150 percent stop (D9) |
| Reliability | Does the console still fail closed? | D2 and D3: any failed check means absent, with no partial load; a hash mismatch fails the turn |
| Operational Excellence | Can one person run, test and remove it? | One flag, one route, one fixed file; one PR a slice; the Exit section |
| Sustainability | Does anything run while idle? | No |

## Acceptance evidence

Status: **Accepted** (2026-12-26), design stage. Server slice (#492) and route (#493) built on the fake model, off by default; views not built.

| Claim | Evidence | State on 2026-12-26 |
|---|---|---|
| Owner answers Q1 to Q6 | the plan, section 8 | done 2026-12-26 |
| Plan saved for this record | the plan file in `docs/plans/`, from the plan commit on branch `adr-plans-0046-0047` | done 2026-12-26 |
| Owner acceptance of this record | owner word "Accept ADR 0046" | done 2026-12-26 |
| Sonnet review of this record | review of the record (APPROVE) | done 2026-12-26 |
| ADR 0039 Status line (D4 and D7, house rules file only) | `docs/adr/0039-console-investigator.md` | done 2026-12-26 (this PR) |
| ADR 0043 Status line (21.20m, D6 amended for 21.20m only) | `docs/adr/0043-console-feature-scope-clean-room.md` | done 2026-12-26 (this PR) |
| Status row | `docs/adr-status.md` | done 2026-12-26 (this PR) |
| Parity plan row 21.20m note | `docs/plans/2026-12-19-console-opencode-parity.md` | done 2026-12-26 (this PR) |
| Clean-room idea source (OpenCode rules-file idea, idea only; file name differs) | this record, Status | done 2026-12-26 |
| Threat-model rows 53 to 56 with test names | `make threat-model-check` after the rows are written at the build | pending |
| Threat-model notes on rows 28, 44 and 51 | the threat model file, at the build | pending |
| Sonnet security review of S1 | review of S1 (D8) | pending |
| No-write test run and absent-bytes test run | tests named in D8, run in S1 | pending |
| `PROMPT_SHA256` change merged while no eval row exists | S1 PR; F3 check | pending |
| Web size after S4 (budget 94 KB) | S4 size check; Q6 if over | pending |
| No PRESENT row yet | eval rows file; no row for any `house_rules_sha256` | pending (no row exists) |
| No real model call | none in any step of this record; ADR 0039 D8 as amended by ADR 0041 D6 untouched | pending (no model call is made) |
| `make verify` | run in this docs PR; run in each build slice | pending for the build |
| Hours | D9 | estimate (U) |

The server slice and the route are built on the fake model, off by default. The terminal and web views are not built. The owner accepted the design on 2026-12-26.
