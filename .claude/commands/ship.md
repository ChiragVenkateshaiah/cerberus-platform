---
description: Wait for CI on open PRs, rerun a first flake once, merge green PRs under the owner's standing merge word, and stop at IAM, Terraform, release and ADR gates
argument-hint: "<PR number (required when chained); empty lists open PRs only>"
---

Take PRs from green CI to merge, or to a clear gate. Target: $ARGUMENTS

Rules: `docs/guides/build-and-test-rules.md`, section 3 (rule 7, the flaky test rule).

This command runs in the main session. It does not start a lane unless a
test needs a root-cause fix.

## Steps

1. Choose the PRs. With a PR number, use that PR only. With no argument, only
   list and report: run `gh pr list --state open --json number,title,isDraft,headRefName,labels`,
   report the list, and stop. Do not merge in that case. When this command is
   chained, a PR number is required. If it is missing, stop.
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
5. Decide the merge. Merge only when the owner's standing merge word of
   2026-12-26 is quoted in this session or in the PR conversation and has not
   expired (it is recorded in the owner's memory notes and expires 2027-01-04);
   otherwise ask with AskUserQuestion. The owner can record it durably as one
   line in CLAUDE.md, Safety: Standing merge word: green non-IAM, non-ADR,
   non-release PRs, given 2026-12-26, expires 2027-01-04.

   Auto-merge only a PR that this run created, that is not a draft, whose CI is
   green and clean, and that matches none of the gates below. Never run
   `gh pr ready` in this command.

   Check the changed paths with `gh pr diff <N> --name-only`:
   - IAM or Terraform: any changed path under `terraform/`, or any IAM or policy
     file (`iam/`, `*.tf`, a policy JSON file). Wait for the owner's explicit "merge #N".
   - ADR: any changed path under `docs/adr/`. Wait for the owner's "I accept".
   - Release: PR #464, or a title that contains "release". Wait for the owner.

   Ask the owner first, with AskUserQuestion, and do not merge:
   - any draft PR;
   - any PR that touches `docs/guides/review-*`.
6. Merge with a regular merge only: `gh pr merge <N> --merge`. Never squash,
   never rebase. The main session runs the merge under the step 5 rule.
7. After a merge: `git fetch origin main`, then report the new head with
   `git rev-parse --short origin/main`. Remove nothing. Offer
   `git worktree remove <path>` one path at a time, and only when the owner asks.
8. Report one line per PR: number, CI result, action (merged, waiting, or
   the gate it hit).

## Owner gates

- An IAM or Terraform PR: wait for "merge #N".
- An ADR: wait for "I accept".
- A release (#464): wait for the owner.
- A draft PR, or a PR that touches `docs/guides/review-*`: ask first.
- No standing merge word quoted in this session or the PR conversation, or it has expired: ask.
- A second failure of a test: the root-cause lane runs first.
- A billed cloud run: a fresh "Go" first.

## Never

- Never use `--admin`, never bypass a check, never force-push.
- Never run `gh pr ready`.
- Never delete worktrees in bulk. Remove one path at a time, and only on request.
- Never merge a PR whose CI is red, pending or skipped.
- Never write a secret, token, ARN or 12-digit account number in a comment or report.
- Never call Opus (`cerberus-decision`).
- Never run `terraform apply`.
