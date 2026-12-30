---
description: Wait for CI on open PRs, rerun a first flake once, merge green PRs under the owner's standing merge word, and stop at IAM, Terraform, release and ADR gates
argument-hint: "<PR number, or empty for all open PRs>"
---

Take PRs from green CI to merge, or to a clear gate. Target: $ARGUMENTS
(empty means every open PR).

Rules: `docs/guides/build-and-test-rules.md`, section 3 (rule 7, the flaky test rule).

This command runs in the main session. It does not start a lane unless a
test needs a root-cause fix.

## Steps

1. List the PRs. With a number, use that PR only. Without one, run
   `gh pr list --state open --json number,title,isDraft,headRefName,labels`.
2. For each PR, wait for CI. Run `gh pr checks <N> --watch` with
   `run_in_background: true`. Do not poll by hand. Wait for each PR's run to exit.
3. When the check exits, read `gh pr checks <N>`. If a job failed, read its log:
   `gh run view <run-id> --log-failed`. Get the run id from `gh pr checks <N>`.
4. Apply the FLAKY TEST RULE:
   - The first failure of a test that passed before: rerun the failed jobs
     once with `gh run rerun <run-id> --failed`. Note the test name.
   - The second failure of the same test, on any PR in this run: do not rerun.
     Start a root-cause lane (`cerberus-executor`, `model: haiku`, or
     `cerberus-tester`, `model: sonnet`) with the log excerpt. The lane finds
     the race in the test or the bug in the server. It does not widen an assertion.
5. Decide the merge. Merge with `gh pr merge <N> --merge` only when ALL are true:
   - CI is green and clean, and the PR is not a draft (run `gh pr ready <N>` first).
   - The owner's standing merge word applies: green PRs, given on 2026-12-26.
   - The PR is not IAM or Terraform.
   - The PR is not a release (#464).
   - The PR is not an ADR that waits for "I accept".

   For an IAM or Terraform PR, wait for the owner's explicit "merge #N". For an
   ADR, wait for "I accept". Do not merge either without it.
6. Merge with a regular merge only. Never squash, never rebase. The main session
   runs the merge, because `cerberus-git` accepts only "merge #N" and this rule
   is the standing word.
7. After a merge: `git fetch origin main`, then report the new head with
   `git rev-parse --short origin/main`. Remove nothing. Offer
   `git worktree remove <path>` one path at a time, and only when the owner asks.
8. Report one line per PR: number, CI result, action (merged, waiting, or
   the gate it hit).

## Owner gates

- An IAM or Terraform PR: wait for "merge #N".
- An ADR: wait for "I accept".
- A release (#464): wait for the owner.
- A second failure of a test: the root-cause lane runs first.
- A billed cloud run: a fresh "Go" first.

## Never

- Never use `--admin`, never bypass a check, never force-push.
- Never delete worktrees in bulk. Remove one path at a time, and only on request.
- Never merge a PR whose CI is red, pending or skipped.
- Never write a secret, token, ARN or 12-digit account number in a comment or report.
- Never call Opus (`cerberus-decision`).
- Never run `terraform apply`.
