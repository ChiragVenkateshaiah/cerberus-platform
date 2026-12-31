# Lane brief template

Use: the main session fills each `<<FILL ...>>` slot and sends the brief to one lane. Keep it under 70 lines. Rules: [build and test rules](build-and-test-rules.md), [ADR 0050](../adr/0050-console-product-shell.md). Used by [build-slice](../../.claude/commands/build-slice.md) and [test-phase](../../.claude/commands/test-phase.md).

## STANDING RULES (copy as is)

1. Work only in your own isolated worktree. Never run git writes. Leave the changes uncommitted and list the paths in the report. The main session (or `cerberus-git`) commits. Hooks are never bypassed: never use `--no-verify` or any flag that skips a hook, by anyone who commits.
2. Never push. Never change the branch. Never run git writes; see rule 1. Never `git add -A` or `git add .`.
3. No AWS call of any kind. No network, except `bun install --frozen-lockfile` from the cache.
4. Never change `uv.lock`.
5. Clean room: ideas only. Copy no code, text, names, icons, themes or assets from any open-source project. Put `Idea source: none; the code is ours` in the report, or name the idea source.
6. Use the fake model only. Make no real model call.
7. Never touch the real `~/.cerberus`. Servers and tests use a temp `HOME` and a temp `CERBERUS_HOME`.
8. Never use the tmux session named `0`. Start your own tmux session with a name you choose.
9. Stop only the programs you started, by process or session id.
10. Memory is tight. Run one heavy command at a time. Never run `make verify` locally.
11. Before any build or test, run `export PATH=$HOME/.bun/bin:$PATH`, then `bun install --frozen-lockfile`.
12. Stop at 150 percent of the slice hours. The slice is `<<FILL hours>>` h, so the stop is at `<<FILL 150 percent>>` h. At the stop, write the report and stop.
13. Never edit `checkpoint.md`, `CLAUDE.md`, `Phases.md` or the agent files. Report the edit you need instead.
14. Do only what this brief says. A wrong or impossible step stops; report it.
15. No account ID, ARN, domain, token, password or email in any file or report. Write `<ACCOUNT_ID>`.

## READ FIRST (in this order; nothing else unless a step names it)

- `<<FILL the slice row, plan file and section 7 or Amendment 1 table>>`
- `docs/guides/build-and-test-rules.md`
- `<<FILL 2 to 5 files the slice changes, with the section or line range>>`

## BUILD

- Slice: `<<FILL slice id and name>>`. Hours: `<<FILL hours>>` h (U).
- Goal: `<<FILL one sentence from the slice row>>`.
- Create: `<<FILL paths, or none>>`. Change: `<<FILL paths>>`.
- Rules that apply (guide section 2): `<<FILL rule numbers>>`.
- Steps:
  1. `<<FILL step>>`
  2. `<<FILL step>>`

## TESTS

Mark each line "done" or "not needed, reason".
- Keyboard: every dialog, menu or list has a key test (guide 3.1).
- Hostile: control bytes, escape sequences, huge input, lookalike glyphs, newlines and lone surrogates on each new input path (guide 3.2).
- Boundary: the largest allowed value and the first refused value, for each limit (guide 3.4).
- Regression first: for each bug, write the test, see it fail on the old code, then fix (guide 3.5).
- Stress: shared state gets a test with concurrent readers and writers (guide 3.6).
- Mutation proof: break the code on purpose, see the test fail, restore, and note it in the report (guide 3.3).

Do not weaken a test. If a test and the code disagree, say which one is wrong.

## RUN

Run one at a time, each alone. Set `PYTHONDONTWRITEBYTECODE=1` for Python. A skip is not a pass.

1. `make console-bun-check` (three runs, one after another)
2. `make threat-model-check`
3. `make console-api-doc-check`
4. `uvx ruff@0.17.7 check -q .`
5. `uvx ruff@0.17.7 format --check -q .`
6. `python3 tools/traceability/generate.py --check`
7. `make ci-parity JOB=<name>` for each CI test job that the slice changes (not for Docker, Terraform, cargo, dbt or lint jobs). Name the job in the report.

## REPORT (at most 25 lines)

- Files: each file, with its line count and its path. Say that the changes are uncommitted.
- Tests: names, count and mutation proof result.
- Checks: each command and its summary line. Mark a skip as "skipped".
- Deviations, and unverified items (each marked "unverified").
- Idea source line. Stop reason, if the lane stopped early.
