# Build and test rules

Date: 2026-12-30. This is a guide. It adds no decision. Each rule cites the file, ADR or check it comes from.

The owner wrote on 2026-12-30: "We have define rules for both development and testing to follow. We can write good code and architecture decisions can be taken."

This page puts those rules in one place. Each rule gives a short reason. The `Source` line names the file or ADR that holds the rule. Where a check enforces the rule, the `Enforced by` line names it. A rule marked "task card" comes from the brief of 2026-12-30 and has no file in the repo yet.

## 1. Who does what

1. **Haiku writes.** `cerberus-executor` writes code, tests, config and docs from a plan or a task card. Why: an exact plan keeps each write small. Source: [executor agent](../../.claude/agents/cerberus-executor.md).
2. **Sonnet plans, tests and reviews.** `cerberus-planner`, `cerberus-tester` and `cerberus-reviewer` do this work. Why: a second model checks the first model's work. Source: [CLAUDE.md](../../CLAUDE.md), Model split.
3. **Opus decides, only through `/decision`.** `cerberus-decision` plans a decision record. It does not review code, security changes or written records. Why: Opus is the costly model. Source: [decision agent](../../.claude/agents/cerberus-decision.md).
4. **Start each agent fresh.** Use a short brief. Do not resume a long thread. Why: long threads cost usage. Source: [CLAUDE.md](../../CLAUDE.md), Model split.
5. **The planner stops at a decision.** If a task needs a new decision, the planner replies `NEEDS DECISION` and plans nothing. Why: a plan must not make a design choice. Source: [planner agent](../../.claude/agents/cerberus-planner.md), Stop rule.
6. **The executor does only the plan.** A wrong or impossible step stops, and the report names it. Why: the executor must not invent a design. Source: [executor agent](../../.claude/agents/cerberus-executor.md), Standing rules.
7. **Each lane works in its own worktree.** A lane stages only the paths it names. Why: parallel lanes must not share or mix changes. Source: task card; [git agent](../../.claude/agents/cerberus-git.md), Rules.
8. **Git writes go through `cerberus-git`.** It never runs `git add -A` or `git add .`, and it never force-pushes, rebases, amends or deletes a branch. Why: the staged set and the history stay exact. Source: [git agent](../../.claude/agents/cerberus-git.md), Rules.
9. **A lane commits; the main session pushes and opens the PR.** Why: the main session holds the remote. Source: task card of 2026-12-30. The git agent file also lets `cerberus-git` push and open PRs. The main session decides which applies.
10. **Hooks are never bypassed.** Do not use `--no-verify` or any flag that skips a hook. Why: hooks run the local checks before a commit lands. Source: task card.
11. **Only the owner merges.** `cerberus-git` merges only when the owner writes "merge #N" for that PR. Why: the owner decides what reaches `main`. Source: [git agent](../../.claude/agents/cerberus-git.md), Rules; [CLAUDE.md](../../CLAUDE.md), Safety.
12. **Agents never change AWS.** No `terraform apply`, and no `put-`, `create-`, `update-` or `delete-` calls. Read-only calls are fine. Why: the owner runs apply, and CI applies only `dev-standing`. Source: [CLAUDE.md](../../CLAUDE.md), Safety.

## 2. Development rules

1. **Clean room: ideas only.** Copy no code, text, names, icons, themes or assets from any open-source project. Why: the console must be our own code. Source: [ADR 0043](../adr/0043-console-feature-scope-clean-room.md) D2; [CLAUDE.md](../../CLAUDE.md), Clean-room rule.
2. **Each PR records its idea source.** The PR also states that the code is ours. Why: the owner must be able to trace each idea. Source: [CLAUDE.md](../../CLAUDE.md), Clean-room rule; [ADR 0050](../adr/0050-console-product-shell.md) D9.
3. **One PR per slice.** A slice is one step of `Phases.md`. Why: a small PR is easy to review and easy to revert. Source: [CLAUDE.md](../../CLAUDE.md), Checks and style; [ADR 0050](../adr/0050-console-product-shell.md) D7.
4. **Small edits in shared files.** Change `keymap.ts` and `app.tsx` in the smallest local step. Why: several lanes touch these files. Source: [ADR 0050](../adr/0050-console-product-shell.md) D5 and the lane order in its plan, section 7.
5. **Reuse client-core.** Shared logic goes in `console/client-core/`. Shared colours and sizes go in `console/client-core/src/design-tokens.ts`. Why: the clients share logic and tokens, not components. Source: [ADR 0050](../adr/0050-console-product-shell.md) D3.
6. **A new key chord needs a clash check.** Check the chord against `console/client-core/src/keymap.ts` before you add it. Why: two actions on one key break the keyboard model. Source: [ADR 0050](../adr/0050-console-product-shell.md) D5.
7. **A new route, write path, dependency or budget raise needs a decision record.** See section 5. Why: each one changes the attack surface, the cost or the budget. Source: [ADR 0050](../adr/0050-console-product-shell.md) D2 (routes) and D6 (budgets).
8. **The console is read-only.** It shows aggregates only. Why: the console must not change the data it reads. Source: [ADR 0039](../adr/0039-console-investigator.md) D1; [ADR 0043](../adr/0043-console-feature-scope-clean-room.md) D4.
9. **Two owner-made local writes are allowed.** The first is the owner decision mark: off by default, and a record only. The second is the client settings Save (ADR 0052), which writes only on the owner's Enter on the Save row. No other write is allowed. Why: few narrow writes keep the review small. Source: [ADR 0045](../adr/0045-console-owner-decision-marks.md), [ADR 0052](../adr/0052-cerberus-client-settings.md); [CLAUDE.md](../../CLAUDE.md), Console rules.
10. **Hostile data is text only.** The terminal prints printable ASCII and newline only. The web renders hostile text through text nodes or `SafeText`, never `innerHTML`. Why: data from files and model output can carry control bytes or markup. Source: [ADR 0041](../adr/0041-console-terminal-client.md) D5; [ADR 0040](../adr/0040-console-frontend-stack.md) D6.
11. **Trusted Types stay on.** Dynamic imports use fixed literal paths only. Why: a path chosen by data can load code from outside the allow list. Source: [ADR 0040](../adr/0040-console-frontend-stack.md) D6; [ADR 0050](../adr/0050-console-product-shell.md) D6.
12. **Tokens stay out of URLs.** No token goes in a URL, a fragment, storage or a cookie. The web keeps the token in memory. Why: URLs reach logs and history. Source: [ADR 0050](../adr/0050-console-product-shell.md) D2; [CLAUDE.md](../../CLAUDE.md), Console rules.
13. **No secrets in files or output.** No key, token, password, ARN, email or 12-digit account number. Mask 12-digit numbers in pasted output. Why: the repo is public. Source: [CLAUDE.md](../../CLAUDE.md), Safety; [reviewer agent](../../.claude/agents/cerberus-reviewer.md) item 5.
14. **Fake model only.** No real model call until the gates of ADR 0039 D8 are met. Why: spend and data control. Source: [CLAUDE.md](../../CLAUDE.md), Console rules; [ADR 0041](../adr/0041-console-terminal-client.md) D6.
15. **Cost: $20 a month, $0 idle.** Nothing new stays up after a session. Why: the budget is fixed. Source: [ADR 0037](../adr/0037-console-local-product-app.md); [CLAUDE.md](../../CLAUDE.md), Safety.
16. **Bundle budgets.** The entry chunk is 92 KB gzip. The total JS is 100 KB gzip. The CSS limit is 6656 bytes. The check reads the entry from `dist/index.html`, and a missing entry fails. Why: a missing entry must not pass as a skip. Source: `console/web/scripts/check-bundle-size.mjs` (`ENTRY_BUDGET_BYTES`, `JS_BUDGET_BYTES`, `CSS_BUDGET_BYTES`); [ADR 0050](../adr/0050-console-product-shell.md) D6.
17. **The 150 percent stop.** A slice that passes 150 percent of its estimated hours stops for an owner decision. Why: the owner controls the time spent. Source: [ADR 0039](../adr/0039-console-investigator.md) D9; [ADR 0050](../adr/0050-console-product-shell.md) D7.
18. **Do only what the plan says.** A wrong step stops and is reported. Why: no design change is made by an executor. Source: [executor agent](../../.claude/agents/cerberus-executor.md), Standing rules.

## 3. Testing rules

1. **Keyboard tests for every dialog, menu and list.** Why: the console must work without a mouse. Source: [ADR 0040](../adr/0040-console-frontend-stack.md) D2; [ADR 0041](../adr/0041-console-terminal-client.md) D5. Enforced by: `console/web/e2e/keyboard.spec.ts` and `console/web/e2e/leader.spec.ts`.
2. **Hostile-input tests for every input path.** Cover control bytes, escape sequences, huge input, lookalike glyphs, newlines and lone surrogates. Why: one missed path lets hostile text reach the screen. Source: [ADR 0041](../adr/0041-console-terminal-client.md) D5 (the terminal test asserts no `0x1b` byte reaches the writer). Enforced by: `console/web/e2e/hostile.spec.ts`; `console/client-core/src/hostile.test.ts`.
3. **Mutation proof.** Break the code on purpose. The test must fail. Restore the code and note the failure in the PR. Why: a test that cannot fail proves nothing. Source: [reviewer agent](../../.claude/agents/cerberus-reviewer.md) item 3.
4. **Boundary tests at N and N+1.** For each limit, test the largest allowed value and the first refused value. Why: off-by-one errors sit at limits. Source: [reviewer agent](../../.claude/agents/cerberus-reviewer.md) item 3 (missing negative case).
5. **A regression test for every bug.** Write it first. It must fail on the old code. Then fix the bug. Why: the test proves the fix and guards against a return. Source: [reviewer agent](../../.claude/agents/cerberus-reviewer.md) item 3.
6. **A stress test for shared state.** Code that shares state between threads or processes needs a test with concurrent readers and writers. Why: on 2026-12-30 a server read that met an append in flight answered a false 404. It showed as a CI flake on 3 PRs. Source: task card of 2026-12-30.
7. **No third rerun of a flaky test.** On the second failure, find the root cause: a race in the test or a bug in the server. Do not widen an assertion to hide a wrong answer. Why: a rerun can hide a real bug. Source: task card of 2026-12-30; [tester agent](../../.claude/agents/cerberus-tester.md).
8. **A skipped check is not a pass.** Report a skip as a skip. Why: a skipped compare can hide a broken screen. Source: [CLAUDE.md](../../CLAUDE.md), Checks and style. The screenshot compare runs on CI only; see [ADR 0050](../adr/0050-console-product-shell.md) Risks.
9. **A capture for each visible change.** A slice that changes what the owner sees attaches a real capture: `tmux capture-pane` text for the terminal, and a CI screenshot for the web. Why: the owner checks the look. Source: [ADR 0050](../adr/0050-console-product-shell.md) Look checklist and screenshots S1 to S3.
10. **Fixture data only in captures.** Screenshots and committed captures hold fixture data, never live data. Why: the repo is public. Source: [ADR 0050](../adr/0050-console-product-shell.md) threat row 69 (planned in its record; added with its slice).
11. **CodeQL lessons.** Parse permission modes; do not match them as text. Rename secret-like test canaries where they are defined. Avoid replace-based sanitising; use an allow list. Why: CodeQL flagged each of these in earlier PRs. Source: task card of 2026-12-30.
12. **Temporary files use `mktemp` and a trap.** Remove the files with `trap ... EXIT`. Why: a failed run leaves no files behind. Source: `console/docker_smoke.sh` (lines 15 and 23); `console/publish_terminal.sh` (lines 45 to 48).
13. **Watch `/tmp`.** The app container mounts `/tmp` as tmpfs. Write only what a test needs, and remove it at the end of the run. Why: a full `/tmp` stops the run. Source: `Makefile`, `APP_RUN_FLAGS` (line 424). The size of the host `/tmp` is unverified.
14. **Run `make verify` before a PR, when memory allows.** Run it with stdin closed. It was once killed for low memory. CI is the real gate. Why: CI runs the same checks on a clean image. Source: [CLAUDE.md](../../CLAUDE.md), Checks and style; task card of 2026-12-30 (the stdin and memory note).
15. **Tests are not weakened.** A tester edits tests only. If a test and the code disagree, the report says which one is wrong. Why: a weaker test hides a bug. Source: [tester agent](../../.claude/agents/cerberus-tester.md); [executor agent](../../.claude/agents/cerberus-executor.md), Standard verification.
16. **CI parity for one job.** Run `make ci-parity JOB=<name>` to run one test job of `code-ci.yml` the way CI runs it, with `PYTHONPATH` unset. The Docker, Terraform, dbt and lint jobs are not run here. The Rust oracle job of `.github/workflows/rust-oracle.yml` is not covered. The Bun jobs of `.github/workflows/console-bun.yml` are not covered; run `make console-bun-check` for them. The first run installs packages from PyPI (network). Why: a local run that differs from CI hides failures. Source: [ci_parity.py](../../tools/ops/ci_parity.py); [Phases](../../Phases.md) 21.23p (a).

## 4. Review rules

1. **Sonnet security review for risky changes.** Server code, permission, token, route and write changes always get a security check in the Sonnet review. Why: these changes reach the owner's data or the network. Source: user CLAUDE.md, Model split (outside this repo); [ADR 0050](../adr/0050-console-product-shell.md) security review points.
2. **The reviewer reads and does not edit.** It runs no git writes. Why: the reviewer checks what the executor wrote. Source: [reviewer agent](../../.claude/agents/cerberus-reviewer.md).
3. **The reviewer reads a git archive snapshot.** The review reads the commit, not a dirty worktree. Why: the review then matches what will merge. Source: task card of 2026-12-30.
4. **The review checklist has eight items.** They are plan, claims, tests, fail-closed, secrets, cost and teardown, docs and style. Why: one list keeps each review the same. Source: [reviewer agent](../../.claude/agents/cerberus-reviewer.md), Checklist.
5. **Escalate only on a clash with an Accepted ADR.** Escalate to Opus only when a change contradicts an Accepted ADR, or makes a decision the plan did not make. Security stays with the Sonnet review. Why: Opus is for decisions. Source: [reviewer agent](../../.claude/agents/cerberus-reviewer.md), Escalation.
6. **Fix every blocking finding.** Fix a minor finding too, unless it conflicts with the plan. Name each skipped minor finding and say why. Why: a finding left open becomes a bug. Source: [executor agent](../../.claude/agents/cerberus-executor.md), When applying a review.
7. **Answer a wrong finding with evidence.** Do not ignore it, and do not apply it without a check. Why: the review is only useful when it is right. Source: [executor agent](../../.claude/agents/cerberus-executor.md), When applying a review.
8. **Review 1, the terminal (ADR 0050, Amendment 1).** It runs after phase A: slice T5 and the test phase. The owner gets `make tui`, the nine look items, the `tmux capture-pane` captures and the known gaps. Source: [ADR 0050](../adr/0050-console-product-shell.md) D7 and Look checklist; [plan](../plans/2026-12-30-console-product-shell.md) section 7.
9. **Review 2, the web workspace (ADR 0050, Amendment 1).** It runs after phase B: slices W1 to W3 and the test phase. The owner gets `make app-web`, screenshots S1 and S2, the look items and the known gaps. Source: [ADR 0050](../adr/0050-console-product-shell.md) D7; [plan](../plans/2026-12-30-console-product-shell.md) section 7.
10. **Review 3, the web complete (ADR 0050, Amendment 1).** It runs after phase C: slices W4 to W8 and the test phase, and it ends with the Milestone 1 sign-off. The owner gets screenshots S1 to S3, the full look checklist and the known gaps. Source: [ADR 0050](../adr/0050-console-product-shell.md) D7 and Look checklist.
11. **Each owner review ends in one answer.** The owner writes "I accept" or a numbered change list. Why: the answer is clear and easy to act on. Source: [ADR 0050](../adr/0050-console-product-shell.md) Status (owner words of 2026-12-30). The three reviews are defined in ADR 0050 Amendment 1 (2026-12-30).

## 5. Architecture decisions

1. **A decision record is needed for these changes.** They are a new write path, a new route, a new dependency, a budget raise, a change of a security rule, a change of the stage plan, a new inference Region or model, and any amendment of an Accepted ADR. Source: task card of 2026-12-30; [CLAUDE.md](../../CLAUDE.md), Model split; [ADR 0050](../adr/0050-console-product-shell.md) D6.
2. **A plan card is enough for other work.** Ordinary work that changes none of the rules in item 1 needs a plan, not an ADR. Source: [planner agent](../../.claude/agents/cerberus-planner.md), Stop rule.
3. **Use `ca-central-1` first.** A new Bedrock call uses `ca-central-1` when the account can use it. `us-east-1` needs a recorded reason. Why: the data stays in Canada. Source: [CLAUDE.md](../../CLAUDE.md), Inference Region; [ADR 0032](../adr/0032-e1-rtr-participant-readiness.md) (amendment of 2026-12-19).
4. **Opus plans the decision once.** The `/decision` flow starts with a plan, before any file is written. Source: [decision agent](../../.claude/agents/cerberus-decision.md), Mode 1.
5. **The executor writes the ADR as Proposed.** Source: [executor agent](../../.claude/agents/cerberus-executor.md), Standing rules.
6. **Sonnet reviews the written record.** Opus reviews it only when the reviewer says a finding changes the decision. Source: [decision agent](../../.claude/agents/cerberus-decision.md), last paragraph.
7. **Only the owner accepts.** The owner writes "I accept" and an agent never sets Accepted. Source: [executor agent](../../.claude/agents/cerberus-executor.md); [ADR 0050](../adr/0050-console-product-shell.md) Status.
8. **Each accepted record has an evidence table.** The table lists each claim, its evidence and its state. Source: [ADR 0050](../adr/0050-console-product-shell.md) Acceptance evidence; [status table](../adr-status.md).
9. **Amend by name.** An amendment names the ADR and the decision it changes, in a Status note. The Decision text is not rewritten. Source: task card of 2026-12-30; [ADR 0050](../adr/0050-console-product-shell.md) Status.
10. **Record every decision in the status table.** Add a row to `docs/adr-status.md`. Source: [CLAUDE.md](../../CLAUDE.md), Where things live.

## 6. Definition of done for a slice

- [ ] The change does what the plan says, and nothing more.
- [ ] Code and tests are in the PR. Tests cover the failure cases, hostile input and, for each dialog, menu or list, the keyboard.
- [ ] A regression test exists for each bug fixed, and it fails on the old code.
- [ ] Shared state has a stress test with concurrent readers and writers.
- [ ] Docs match the change: the README of the console part, the plan and `Phases.md` status.
- [ ] A new slot has its threat-model row in the same PR, and `make threat-model-check` passes.
- [ ] The PR states its idea source, and that the code is ours.
- [ ] The owner-visible change has a capture (a `tmux capture-pane` text or a CI screenshot).
- [ ] No secret, token, ARN, email or 12-digit account number is in a file or in the output.
- [ ] The standard checks ran, and their summary lines are in the report. A skipped check is marked as skipped.
- [ ] The estimated hours are not past 150 percent. If they are, the slice stops for the owner.
- [ ] The Sonnet review is answered: every blocking finding is fixed.
- [ ] CI is green.
- [ ] The PR body names what ran, what was skipped, and each unverified item.

Checks named in this guide:

| Target | What it checks | Source |
|---|---|---|
| `make verify` | The standard offline checks. `make verify-full` adds the Docker checks. | `Makefile`, lines 173 to 177; `orchestration/verify.sh` |
| `make console-bun-check` | Console Bun workspace, offline: typecheck, tests, exact versions and lockfile. | `Makefile`, line 118 |
| `make threat-model-check` | Every path, symbol and line that the threat model names exists. | `Makefile`, line 184; `orchestration/check_threat_model.py` |
| `make console-api-doc-check` | `docs/console-api.md` is not stale. | `Makefile`, line 130 |
| `make claude-md-check` | The root `CLAUDE.md` is under 60 lines, is ASCII, has no private markers, and every `docs/` and `.claude/` path it names exists. | `Makefile`, line 187; `orchestration/test_claude_md.py` |

Threat-model rows are kept in [the console threat model](../security/console-threat-model.md). The threat model says that each row has a named test or says that none exists.
