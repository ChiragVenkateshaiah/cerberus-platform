---
description: Entry command for a development session after /start-day - reads the state, picks one stage, asks the owner once, then runs stages through the Skill tool until a gate
argument-hint: "<optional note for this run, or empty>"
---

Entry point for development on cerberus-platform. Run it after `/start-day`
in a new session. It reads the state, picks the next stage, asks the owner
once, and then runs stages in order. Agents cannot start agents. This command
runs in the main session, so it starts the lanes (Agent tool) and calls the
stage commands (Skill tool).

Owner note: $ARGUMENTS

Plan and phases: `docs/plans/2026-12-30-console-product-shell.md`, section 7
and "Phases and reviews (Amendment 1)". Rules: `docs/guides/build-and-test-rules.md`.

## Steps

1. Read the state. Read only these:
   - `checkpoint.md`, the "Next up" section.
   - `Phases.md`, step 21.22, and its phase lines (build, test, review, fix buffer).
   - `gh pr list --state open --json number,title,statusCheckRollup,mergeStateStatus`.
   - `git status --short`.
   - `free -m`. Note the "available" value.
   - The lesson lines in the project memory index (lane and environment lessons).
2. Pick the stage. Check the rows top to bottom. Use the first row that fits.

   | If | Stage |
   |---|---|
   | An open PR has green CI, a clean merge state, and is not IAM or Terraform | `/ship <N>` |
   | A build slice of the current phase is not merged | `/build-slice <id>`, the next slice in order |
   | All build slices of the phase are merged, and its test phase is not done | `/test-phase <A, B or C>` |
   | The test phase is done, and the owner has not answered | `/review-pack <1, 2 or 3>`, then stop |
   | The owner gave a numbered change list | `/build-slice <id>` for each item (fix buffer) |
   | Something needs a decision record | Say so, and point to `/decision`. Never start Opus yourself. |
   | Nothing is pending | Report, and stop. |

3. Print a status block of at most 8 lines: stage, next action, open PRs and
   their CI, memory (free and available), and what needs the owner. Then ask
   ONE question with AskUserQuestion: "Go with <stage>?". Offer "Go" first
   (recommended), then "Change stage", then "Stop".
4. After "Go", run the stage. Call the stage command with the Skill tool. When
   it ends, call `/dev-session` once more with the Skill tool, so it picks the
   next stage. The owner's "Go" covers the chained stages of this run. Ask
   again only after a gate.
5. Stop at a gate (see Owner gates). Say what the owner must do, and wait.
6. End with: what was done, where it lives (PR numbers), the next command, and
   the line `result:` only when the owner's ask is delivered.

## Lane limits

- At most 3 lanes at once.
- At most 2 lanes when `free -m` shows under 4 GB available.
- One heavy command at a time. Never run `make verify` locally.

## Loop guard

This command calls itself at most 8 times in one run. If nothing changed
between two calls (same stage, same PR state), stop. Print a summary and
the words "needs input".

## Owner gates

Stop and wait for the owner at each of these:

- An owner review (Review 1, 2 or 3). The owner answers "accept" or a numbered list.
- A decision record is needed. Point to `/decision`.
- A billed cloud run (cloud `make verify`). It needs a fresh "Go" for that run.
- A merge of an IAM or Terraform PR. It needs the owner's explicit "merge #N".
- An ADR. It needs the owner's "I accept". No agent sets Accepted.
- A lane stopped at 150 percent of its hours.
- A finding that changes the plan.
- A budget raise, or a change of a security rule.
- An action the auto-mode check denied. Report it. Do not retry it another way.
- Under 2 GB free memory. Do not start a lane, and say so.

## Never

- Never start Opus on your own judgment. Opus runs only through `/decision`.
- Never write a secret, token, ARN or 12-digit account number in a file or in output.
- Never run `terraform apply`.
- Never touch the real `~/.cerberus`.
- Never merge outside the rules in `/ship`.
