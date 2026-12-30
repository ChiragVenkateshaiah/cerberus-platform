---
description: Run test phase A, B or C of the console phased plan - whole-client tests, real captures, findings, fix lanes, then the review pack
argument-hint: "<A|B|C>"
---

Run the test phase for phase $ARGUMENTS of `docs/plans/2026-12-30-console-product-shell.md`
(Amendment 1 table). Phase A maps to Review 1, B to Review 2, C to Review 3.

This command runs in the main session. It starts lanes with the Agent tool.
Agents cannot start agents. Never call Opus from here.

## Steps

0. Memory gate. Before any lane, run `free -m` and note the "available" value.
   Stop under 2 GB available, and report it. Run at most 2 lanes when under 4 GB.
1. Read the test row for the phase in the Amendment 1 table:
   - A: hostile and failure cases; real tmux captures at 80, 120 and 140 columns; full cloud `make verify` (billed, see step 6).
   - B: browser tests; axe in both themes; screenshots S1 and S2, made on CI.
   - C: full browser suite; bundle check; demo-script walk; full cloud `make verify` (billed).
2. Start the tester lane. Use `cerberus-tester` with `model: sonnet`, the Agent
   tool and `run_in_background: true`. Brief it from `docs/guides/lane-brief-template.md`,
   with the TESTS section filled for the phase. For phase A, the brief asks for:
   - whole-client tests in `console/tui` (size sweep, seeded key fuzz, hostile
     data in every slot, failure paths);
   - real `tmux capture-pane` captures: a temp `HOME`, its own tmux session,
     never session `0`; fixture data only;
   - each finding with a severity (blocker, major, minor), the file, the line
     and the evidence.
   Captures go to `docs/guides/review-<N>-captures/`, where N is 1, 2 or 3.
3. Open a PR with the tests. Use the commit, push and draft PR steps of
   `/build-slice` (steps 7 to 9), run through `cerberus-git`. Do not merge the
   PR here. The merge waits for the billed verify result and the owner's
   decision on it.
4. Start fix lanes for each plain bug (blocker or major, not an owner decision).
   Use `cerberus-executor` with `model: haiku`. Each fix writes its regression
   test first and shows it fails on the old code. At most 3 lanes at once, and
   at most 2 under 4 GB available. Fix lanes leave their changes uncommitted.
5. When a finding is an OWNER DECISION (a masking rule, a theme rule or a
   security rule), stop that item. Ask with AskUserQuestion. Offer the
   options with the recommended one first. Never decide it for the owner.
6. Before any cloud `make verify` run (billed), ask the owner for a fresh "Go"
   with AskUserQuestion. Run it only after that "Go". Report its result to the
   owner. Do not merge anything before the result and the owner's decision on it.
7. When the test phase is done, call `Skill(skill="review-pack", args="<N>")`.
   N is 1 for A, 2 for B and 3 for C. Unverified: the Skill tool may not resolve
   project commands. If it does not, print the exact command for the owner to
   type. After review-pack, this command ends. It does not call `/dev-session`.

## Owner gates

- An OWNER DECISION found by the tests.
- Each cloud `make verify` run needs a fresh "Go".
- The merge of the test PR waits for the billed verify result and the owner's decision.
- A finding that changes the plan.
- A lane stopped at 150 percent of its hours.
- An action the auto-mode check denied. Report it. Do not retry it another way.

## Never

- Never call Opus (`cerberus-decision`).
- Never run `make app-live` or `make app-investigator-live`; they ask for AWS credentials.
- Never use the tmux session `0`, and never touch the real `~/.cerberus`.
- Never weaken a test to make it pass. Report which one is wrong.
- Never write live data, a secret, a token or a 12-digit account number in a capture or file.
- Never run `make verify` locally in a lane.
