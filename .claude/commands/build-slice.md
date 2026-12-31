---
description: Build one slice of the console phased plan - a Haiku build lane, a Sonnet test lane when needed, a Sonnet review, then a PR and /ship
argument-hint: "<slice id like 21.22h, or a short name>"
---

Build one slice from `docs/plans/2026-12-30-console-product-shell.md`. Slice:
$ARGUMENTS

This command runs in the main session. It starts each lane with the Agent
tool. Agents cannot start agents. Never call Opus from here.

Brief template: `docs/guides/lane-brief-template.md`. Start every lane fresh.

## Steps

0. Memory gate. Before any lane, run `free -m` and note the "available" value.
   Stop under 2 GB available, and report it. Run at most 2 lanes when under 4 GB.
1. Read the slice row. Read the line for the id in `Phases.md` (step 21.22 or
   21.23). Then read the row of its step in the plan: for 21.22,
   `docs/plans/2026-12-30-console-product-shell.md` section 7 and the Amendment 1
   table; for 21.23, `docs/plans/2026-12-31-console-three-layers-cli.md` section 7.
   If the id is not there, stop and report it.
2. Note the stop. The slice hours are in the row. The lane stops at 150
   percent of them. Write that number in the brief.
3. Fill the brief. Copy `docs/guides/lane-brief-template.md`. Fill every
   `<<FILL>>` slot with the slice facts. Take the READ FIRST files from the row.
4. Start the build lane. Use the Agent tool with `subagent_type:
   cerberus-executor`, `model: haiku`, `isolation: worktree` and
   `run_in_background: true`. Give it the filled brief.
5. When the code needs tests written or hardened, start a `cerberus-tester`
   lane after the build lane. Use `model: sonnet`. Give it the TESTS section
   and the list of changed files. Do not run two lanes on the same files.
6. When a lane reports, read its report. If it stopped (150 percent, or a
   wrong step), stop this command and report the gate.
7. Commit. Use `cerberus-git` to bring the lane's files onto a branch named
   `console-<slice id>`, for example `console-21-22h`, and to commit them with
   hooks on. Stage only the paths the lane listed in its report. The main
   session does these small git steps itself only when `cerberus-git` is not
   available, or when the step is a rebase or an overlay of a lane's
   uncommitted files (as in the 2026-12-30 session). Never bypass hooks.
   Never use `--no-verify`. A tester lane does not commit: `cerberus-tester.md`
   says it runs no git writes. Its files are committed with the build lane's files.
8. Push the branch with `cerberus-git`: `git push -u origin <branch>`.
   Never force-push.
9. Open the PR with `cerberus-git`: `gh pr create --base main --head <branch>
   --title "<title>" --body-file <file>`. A slice PR is a normal (not draft) PR, so `/ship`
   can merge it after review and green CI. Add `--draft` only for a decision record, an
   amendment, a review pack (`docs/guides/review-*`) or a change the owner must read first;
   `/ship` never merges those without the owner's word. The body has four parts: What,
   Evidence (the check summary lines), Honest notes (each deviation and each
   unverified item), and the idea source line (`Idea source: none; the code
   is ours`, or the named source). Add no secret, account number or ARN. End
   the body with the attribution lines the session gives.
10. Start the review. Use `cerberus-reviewer` with `model: sonnet`, read-only.
    Give it the plan path, the base `origin/main`, and a snapshot of the commit:
    `git archive <branch> | tar -x -C <temp dir>` (the temp dir from `mktemp -d`).
    Add the security checklist for server code, routes, writes, tokens,
    permissions, hostile text and snapshots. Use `model: sonnet` only.
11. Apply the findings. Fix every `blocking` finding. Fix a `minor` finding
    unless it conflicts with the plan, and name each skipped one. Start a
    fresh `cerberus-executor` lane with the findings list. The lane leaves its
    changes uncommitted. Step 7 applies: `cerberus-git` commits and pushes the fix.
12. Wait for CI. Run `gh pr checks <N> --watch` with `run_in_background: true`.
    Do not poll by hand. When it exits, read `gh pr checks <N>`.
13. Chain to ship. Call `Skill(skill="ship", args="<N>")`. Unverified: the
    Skill tool may not resolve project commands. If it does not, print
    `/ship <N>` for the owner to type, and stop.

## Owner gates

- A finding that changes the plan.
- A decision is needed (point to `/decision`).
- A lane stopped at 150 percent of its hours.
- The review finds a security issue that changes a design.
- An action the auto-mode check denied. Report it. Do not retry it another way.

## Never

- Never call Opus (`cerberus-decision`).
- Never merge here. Merges belong to `/ship`.
- Never use `--admin`, `--no-verify`, a force push, or `git add -A`.
- Never run `make verify` locally in a lane.
- Never run a billed cloud run.
- Never write a secret, token, ARN or 12-digit account number in a commit, PR body or report.
- Never edit `checkpoint.md`, and never set an ADR to Accepted.
