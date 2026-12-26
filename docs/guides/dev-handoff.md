# Development handoff: resume from the repository

This page is for a person or a Claude session that starts without the earlier conversation. It
is also the routine that keeps lane output safe. It holds no secret and needs no AWS access.

## Resume from the repository (a new local session or a cloud session)

1. `git fetch origin` and `gh pr list --state open`: the open pull requests are the queue.
2. Read `checkpoint.md` ("Current phase", "Next up", "Notes / blockers") and
   `docs/plans/2026-12-23-console-milestones.md` (the milestone tracker).
3. Run the checks: `make verify < /dev/null` (close stdin, or the launch tests wait 150 s each),
   `make core-test`, `make console-bun-check`, `make threat-model-check`, `make eval-inv`.
4. Read the working rules in `CLAUDE.md` and the standing rules in `checkpoint.md` before any merge.

Hard limits for every session, local or cloud: an agent never runs `terraform apply`, never makes an
AWS or Bedrock call, never holds a key, and never merges an ADR record, the release pull request or
the role pull request without the owner's word.

## Work-in-progress branches (so lane output is never only on one disk)

A lane works in its own worktree and commits to its own local branch as it goes (`git add -A &&
git commit -m "WIP <lane>: ..."`; hooks stay on). The caller pushes that branch as `wip/<name>` with:

```bash
tools/ops/wip_push.sh <local-branch> <name>
```

- It first runs `tools/ops/wip_scan.py`, which reads the diff against `origin/main` and refuses the
  push for key shapes (AWS keys, private key blocks, GitHub and Slack tokens), a real-looking ARN
  with an account number, a 12-digit number outside tests, video, audio, model, archive, state, key
  and env files, and any file over 2 MiB. The repository is public: a wip branch is public.
- It never force-pushes and never touches `main`. A wip branch is not reviewed and is not a pull
  request. Open a normal pull request from a clean branch when the work is ready.
- Delete a wip branch when its pull request merges: `git push origin --delete wip/<name>`.

## Claude cloud sessions and scheduled agents

A cloud session starts fresh from the repository and the prompt. It does not see the owner's local
memory or caches. What it needs must be in the repository: this page, `checkpoint.md`, `CLAUDE.md`
and the plans. Good first jobs for a cloud agent are read-only and secret-free: watching CI,
reviewing dependency pull requests, running `make verify` on `main`, and running the hunt tests
(`agents/tests/test_hunt_*.py`, `console/tests/test_hunt_*.py`) to find flakes. The environment's
network policy and resources are not known yet: a pilot (one small task) shows what it allows.
