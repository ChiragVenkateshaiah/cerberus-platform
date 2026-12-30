---
description: Show the project slash commands and what each one is for (a cheat sheet, read-only)
---

Print the cheat sheet below as it is. Run no other command. Change no file.

Then list any file in `.claude/commands/` that is not in the table: one line each,
taken from its `description`. If every file is in the table, say nothing more.

## A day with the commands

1. `/start-day` - see where you stand.
2. `/dev-session` - let the session pick and run the next stage. Answer Go, Change or Stop.
3. Answer at each gate (a review, a decision, a merge word, a billed run).
4. `/end-day` - write the checkpoint and refresh the README.

## Use it for

| Command | Use it for | You give it |
|---|---|---|
| `/start-day` | Start a session: read the checkpoint, check the repo, propose today's plan. | nothing |
| `/dev-session` | Carry development forward by itself. Picks one stage, asks Go once, chains stages until a gate. | nothing, or a short note |
| `/build-slice <id>` | Build one slice by hand: build lane, tests, review, PR. | a slice id, for example `21.22h` |
| `/test-phase <A\|B\|C>` | Test a whole phase: whole-client tests, real captures, findings, fixes, then the review pack. | `A`, `B` or `C` |
| `/review-pack <1\|2\|3>` | Prepare the pack for one of your three owner reviews, then stop. | `1`, `2` or `3` |
| `/ship <PR>` | Wait for CI on a PR and merge it if the rules allow. With no number it only lists open PRs. | a PR number |
| `/decision <topic>` | Write a decision record (ADR): Opus plans it, Haiku writes it, Sonnet reviews it. | the topic and constraints |
| `/workflow <task>` | Do ordinary work with the model split: Haiku writes, Sonnet plans, tests and reviews. | a task, for example a `Phases.md` step |
| `/end-day` | End a session: update `Phases.md`, `checkpoint.md` and the README. Run it before you close. | nothing |
| `/git-cleaner` | Sync the repos before you start: check for local changes, pull with rebase, report what is new. | nothing |
| `/note-maker` | Write this session's textbook-style notes (`docs/notes/day-NN.md`). | nothing |
| `/write-article` | Write this week's engineering article. | nothing |
| `/commands` | Show this cheat sheet. | nothing |

## Where it stops for you

An owner review; a decision record; a billed cloud run; a merge of an IAM, Terraform,
ADR or release PR; a lane past 150 percent of its hours; low memory. Details:
[dev-session commands](../../docs/guides/dev-session-commands.md).

## Never

Never start Opus except through `/decision`. Never put a secret or an account number in a file.
Never write a file from this command.
