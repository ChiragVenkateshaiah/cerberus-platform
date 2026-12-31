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

The tokens `calls=` and `sig=` in $ARGUMENTS are loop state, not part of the
owner note. See the loop guard.

Plan and phases: `docs/plans/2026-12-30-console-product-shell.md`, section 7
and "Phases and reviews (Amendment 1)". For step 21.23, the plan is
`docs/plans/2026-12-31-console-three-layers-cli.md`, section 7. Rules: `docs/guides/build-and-test-rules.md`.

## Steps

0. Read the owner decisions. Take "owner decisions recorded in this session"
   from the project memory index (`MEMORY.md`) and from this session's
   messages. Never invent a decision. If none is found, write "none found".
1. Read the state. Read only these:
   - `checkpoint.md`, the "Next up" section.
   - `Phases.md`, steps 21.22 and 21.23, and their phase lines (build, test, review, fix buffer). The plan for step 21.23 is `docs/plans/2026-12-31-console-three-layers-cli.md`, section 7.
   - `gh pr list --state open --json number,title,statusCheckRollup,mergeStateStatus`.
   - `git status --short`.
   - `free -m`. Note the "available" value.
   - The lesson lines in the project memory index (lane and environment lessons).
2. Pick the stage. Check the rows top to bottom. Use the first row that fits.

   | If | Stage |
   |---|---|
   | An open PR has green CI and a clean merge state | `Skill(skill="ship", args="<N>")`. `/ship` applies its own merge rule and asks the owner when it must. |
   | A build slice of the current phase is not merged | `Skill(skill="build-slice", args="<id>")`, the next slice in order |
   | All build slices of the phase are merged, and its test phase is not done | `Skill(skill="test-phase", args="<A, B or C>")`. It calls review-pack at its end. |
   | The test phase is done, and no review pack is prepared | `Skill(skill="review-pack", args="<1, 2 or 3>")`, then stop |
   | A review pack is ready, and the owner has not answered | Stop. Say what the owner must do. Do not call `/dev-session`. |
   | The owner gave a numbered change list | `Skill(skill="build-slice", args="<id>")` for each item (fix buffer) |
   | Something needs a decision record | Say so, and point to `/decision`. Never start Opus yourself. |
   | Nothing is pending | Report, and stop. |

   The table order cannot skip a gate. A row above a gate row runs first.

   Note: web slices 21.22h to 21.22n are paused (ADR 0050 Amendment 2, D7).
   The next build slice is the next open sub-step of 21.23 (the S-names are in
   the plan, section 7).
   21.23 has no phase A, B or C. Do not call /test-phase for it. S6b and M1 stop for the owner (own owner reviews).

   "The owner answered" means one of two things. The owner's message in this
   session says `accept Review N` or gives a numbered list. Or the review pack
   file has an `accept Review N` line that the owner wrote. The template lines
   in the pack do not count. An agent never writes an owner answer.

3. Print a status block of at most 8 lines: stage, next action, open PRs and
   their CI, memory (free and available), owner decisions found (step 0), and
   what needs the owner. On the first call (no `calls=` token), ask ONE question
   with AskUserQuestion: "Go with <stage>?". Offer "Go" first (recommended),
   then "Change stage", then "Stop". On a chained call, do not ask again. The
   owner's "Go" covers the chained stages of this run.
4. After "Go", run the stage. Call the stage command with the Skill tool, for
   example `Skill(skill="build-slice", args="21.22h")`. When the stage ends and
   did not stop at a gate, call this command again with the Skill tool and the
   loop state in the args:
   `Skill(skill="dev-session", args="calls=<N+1> sig=<stage>:<PR list>")`.
   `<N>` is the `calls=` value read from $ARGUMENTS (default 0). `<stage>:<PR list>`
   is the signature of this call (see the loop guard).
   Do NOT call `/dev-session` again after `/review-pack`, after a `/test-phase`
   that ended with `/review-pack`, or after any gate. Stop and wait instead.
   Unverified: the Skill tool may not resolve project commands. If it does not,
   print the exact command for the owner to type, and stop.
5. Stop at a gate (see Owner gates). Say what the owner must do, and wait.
6. End with: what was done, where it lives (PR numbers), the next command, and
   the line `result:` only when the owner's ask is delivered.

## Lane limits

- At most 3 lanes at once.
- At most 2 lanes when `free -m` shows under 4 GB available.
- One heavy command at a time. Never run `make verify` locally.

## Loop guard

This command calls itself at most 8 times in one run. A Skill call keeps no
state, so the loop state lives in the args:

- `calls=N` counts the calls of this run. Read it from $ARGUMENTS. The default is 0.
- `sig=<stage>:<PR list>` is the signature of the call that chains. `<PR list>`
  is the sorted list of open PR numbers, each with its CI state, for example
  `21=green,22=red`. Write `none` when no PR is open.
- Stop when `calls` is 8 or more. Print a summary and the words "needs input".
- Nothing changed means: this call picks the same stage and reads the same PR
  list as the `sig=` in the args. If so, stop. Print a summary and the words
  "needs input".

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
