---
description: Finalise the owner review pack for Review 1, 2 or 3 of the console phased plan, then stop and tell the owner exactly what to run
argument-hint: "<1|2|3>"
---

Prepare Review $ARGUMENTS for the owner. The owner judges the look and
answers. This command prepares the pack and then stops.

Plan: `docs/plans/2026-12-30-console-product-shell.md` ("Phases and reviews
(Amendment 1)"). Decision: `docs/adr/0050-console-product-shell.md`, Amendment 1.

## Steps

1. Find the pack. Review 1 is `docs/guides/review-1-terminal.md`. For Review 2
   and 3, use `docs/guides/review-N-*.md`. If none exists, create one from
   `docs/guides/review-1-terminal.md` as the shape. Use `review-2-web-workspace.md`
   and `review-3-web-complete.md`.
2. Refresh the captures or screenshots.
   - Review 1: the captures in `docs/guides/review-1-captures/` from the test phase A. Check that they hold fixture data only.
   - Review 2 and 3: the screenshots S1, S2 and S3 come from the CI screenshot job. Name the CI run. Do not invent an image.
3. Check each command in the pack. For each `make <target>`, run
   `grep -n "^<target>:" Makefile`. A missing target is a failure: fix the
   pack, or report it.
4. Set the look-checklist items for this review. The nine items are in ADR 0050,
   section "Look checklist":
   1. It opens on a session, not on a page.
   2. The page does not scroll.
   3. One composer is at the bottom.
   4. The status bar shows the model, the mode, the cost and the context.
   5. Tool blocks are folded by default, with a glyph and a time.
   6. Everything is reachable by a key, and F1 lists every key.
   7. The terminal and the web use the same names and keys.
   8. Dark and light both pass WCAG AA.
   9. The workspace has no marketing text.

   - Review 1: judge items 1, 3, 4, 5, 6, 8, 9. Items 2 and 7 are not judged (no web face yet).
   - Review 2: judge items 1, 2, 3, 4, 8, 9. Items 5, 6, 7 are not judged yet.
   - Review 3 (final): judge all nine. Items 5, 6, 7 are judged for the first time. Then the Milestone 1 sign-off.
5. List the known gaps and the decisions needed. Take them from the test phase
   findings and the fix buffer. One line each.
6. Write the two answer forms at the end of the pack:
   - `accept Review N`
   - a numbered change list. Each item goes to the fix buffer of that phase.
7. Stop. Tell the owner exactly what to run. For Review 1, the commands are
   `make app-investigator` (terminal 1) and `make tui` (terminal 2), as in the pack.
   Give the pack path. Do not start any other lane. Do not call `/dev-session`
   again: this step is a gate, and the owner answers it.

## Owner gates

- Every review is a gate. The owner answers it, and no agent does.
- A rejected phase stops the plan. The next phase does not start.

## Never

- Never mark a review accepted, and never tick a look item for the owner.
- Never run `make app-live` or `make app-investigator-live`; they ask for AWS credentials.
- Never change AWS, and never run `terraform apply`.
- Never write a secret, token, ARN, email or 12-digit account number in the pack.
- Never call Opus (`cerberus-decision`).
- Never edit `checkpoint.md` or `Phases.md` from this command.
