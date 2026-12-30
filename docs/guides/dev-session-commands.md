# Dev-session commands

Date: 2026-12-30. These project commands run one development session after `/start-day`. Rules: [build and test rules](build-and-test-rules.md). Plan: [console product shell](../plans/2026-12-30-console-product-shell.md).

Agents cannot start agents. So the commands run in the main session. They start lanes with the Agent tool and call each other with the Skill tool.

## What each command does

| Command | Does |
|---|---|
| `/dev-session` | Entry point. Reads the state, picks one stage, asks "Go", then runs stages until a gate. |
| `/build-slice <id>` | Builds one slice: a Haiku build lane, a Sonnet test lane if needed, a review, a draft PR. |
| `/test-phase <A, B or C>` | Runs the test phase: whole-client tests, real captures, fix lanes. |
| `/review-pack <1, 2 or 3>` | Prepares the owner review pack, then stops. |
| `/ship [PR]` | Waits for CI, applies the flaky test rule, merges under the standing merge word. |

The lane brief is in [lane brief template](lane-brief-template.md).

## Order after /start-day

1. `/start-day` reads the checkpoint and the repo.
2. `/dev-session` picks the stage and asks once.
3. The stage runs. `/dev-session` calls itself once more, and so on.
4. The run stops at a gate. The owner answers, then the next run starts.

## Gates

The run stops and waits at: an owner review, a decision record, a billed cloud run, an IAM or Terraform merge, an ADR, a 150 percent hours stop, a plan change, a budget or security change, a denied action, and under 2 GB free memory.

## Example transcript

```
You:  /start-day
Main: Phase 21.22, phase A: T1 to T5 merged. No open PR.
You:  /dev-session
Main: Stage: /test-phase A. Go with /test-phase A? (Go / Change / Stop)
You:  Go
Main: Test phase A done. PR #<N> open. Next: /review-pack 1.
Main: Review 1 pack ready. Stop. Run: make app-investigator, then make tui.
```

## How to change a command

1. Edit the file in `.claude/commands/`. Keep the frontmatter: `description` and `argument-hint`.
2. Keep the steps short and numbered. Use relative links only.
3. Keep the "Owner gates" and "Never" sections.
4. Run `python3 tools/traceability/generate.py --check` and `uvx ruff@0.17.7 check -q .`.
5. Open a PR with the idea source line. The owner reviews the change.
