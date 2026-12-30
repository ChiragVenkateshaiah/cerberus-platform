# Dev-session commands

Date: 2026-12-30. These project commands run one development session after `/start-day`. Rules: [build and test rules](build-and-test-rules.md). Plan: [console product shell](../plans/2026-12-30-console-product-shell.md).

Agents cannot start agents. So the commands run in the main session. They start lanes with the Agent tool and call each other with the Skill tool. Unverified: the Skill tool may not resolve project commands. If it does not, the command prints the exact next command for the owner to type.

## What each command does

| Command | Does |
|---|---|
| `/dev-session` | Entry point. Reads the state, picks one stage, asks "Go", then runs stages until a gate. |
| `/build-slice <id>` | Builds one slice: a Haiku build lane, a Sonnet test lane if needed, a review, a PR. |
| `/test-phase <A, B or C>` | Runs the test phase: whole-client tests, real captures, fix lanes, then the review pack. |
| `/review-pack <1, 2 or 3>` | Prepares the owner review pack, then stops. |
| `/ship <PR>` | Waits for CI, applies the flaky test rule, merges only under the standing merge word. With no PR, it only lists. |
| `/commands` | Shows a cheat sheet of every project command and what it is for. Read-only. |

The lane brief is in [lane brief template](lane-brief-template.md).

## Order after /start-day

1. `/start-day` reads the checkpoint and the repo.
2. `/dev-session` picks the stage and asks once.
3. The stage runs. `/dev-session` calls itself again through the Skill tool, with `calls=` and `sig=` in the args.
4. A gate ends the chain. A stage that ends at `/review-pack` also ends the chain.
5. The owner answers the gate. The next `/dev-session` run starts.

The stage table order cannot skip a gate. A row above a gate row runs first.

## Gates

The run stops and waits at: an owner review, a decision record, a billed cloud run, an IAM or Terraform merge, an ADR, a 150 percent hours stop, a plan change, a budget or security change, a denied action, and under 2 GB free memory.

## Example transcript

```
You:  /dev-session
Main: Stage: Skill(skill="build-slice", args="21.22h"). Go? (Go / Change / Stop)
You:  Go
Main: build-slice ended, PR #<N> open. Chain: Skill(skill="dev-session", args="calls=1 sig=build-slice:<N>")
Main: calls=1. Stage: Skill(skill="ship", args="<N>"). CI is green: ship merges under the standing word, or asks.
Main: Chain: Skill(skill="dev-session", args="calls=2 sig=ship:<N>") until a gate stops it.
```

## How to change a command

1. Edit the file in `.claude/commands/`. Keep the frontmatter: `description` and `argument-hint`.
2. Keep the steps short and numbered. Use relative links only.
3. Keep the "Owner gates" and "Never" sections.
4. Run `python3 tools/traceability/generate.py --check` and `uvx ruff@0.17.7 check -q .`.
5. Open a PR with the idea source line. The owner reviews the change.
