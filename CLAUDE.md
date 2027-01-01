# CLAUDE.md

A solo AWS data platform portfolio, evidence-first. The repo is public.

## Model split

- Project agents are in `.claude/agents/cerberus-*.md`. Use `/decision` for a decision record (ADR).
- Opus (`cerberus-decision`) plans decisions only, through `/decision`.
- Sonnet (`cerberus-planner`, `cerberus-tester`, `cerberus-reviewer`) plans, tests and reviews.
- Haiku (`cerberus-executor`, `cerberus-git`) writes files and runs git.
- Start each agent fresh with a short brief. Do not resume long threads.
- Through 2027-01-04 (owner, 2027-01-01): use Sonnet for every Haiku role (pass `model: sonnet`); Opus plans and reviews ADRs and decisions.

## Where things live

- `checkpoint.md`: current phase and next up. Only `/end-day` writes it.
- `Phases.md`: the steps, with their status.
- `docs/adr/`: decision records. `docs/adr-status.md`: their status table.
- `docs/plans/`: plans for steps and decisions.
- `docs/security/console-threat-model.md`: the console threat model.
- `observability/`: alert rules, dashboards and run records.

## Console rules

- Use the fake model only until the gates in ADR 0039 D8, as amended by ADR 0041 D6, are met.
- Keep the console read-only and aggregates only, except the owner's decision marks and the client settings Save (ADR 0039 D1, ADR 0032 D8; defined in ADR 0043 D4).
- Two owner-made local writes are allowed: decision marks, off by default (ADR 0045; a mark is a record only), and client settings on an explicit Save (ADR 0052; the Save writes only on Enter on the Save row).
- Render hostile text as text only (ADR 0040 D6, ADR 0041 D5).
- Every dialog, menu and list needs keyboard tests (ADR 0040 D2, ADR 0041 D5).
- Use Trusted Types (ADR 0040 D6).
- Clients hold no AWS or Bedrock credentials (ADR 0041 D2). The web client keeps its token only in memory, never in the URL (`console/web/README.md`).
- The `cerberus` scope is the default. The `generic` scope stays local only (ADR 0043 (Accepted 2026-12-23) D3).

## Clean-room rule

- Take ideas only. Copy no code, text, names or assets from any open-source project.
- Each PR records its idea source and states that the code is ours.
- See ADR 0043 (Accepted 2026-12-23) D2.

## Inference Region

- Bedrock calls use `ca-central-1` when the account can use it, else `us-east-1` with a recorded reason (ADR 0032, amendment of 2026-12-19). Data stays in `ca-central-1`. Reports never claim Canadian-only inference.

## Safety

- Never print or store secrets, keys, tokens, ARNs or account IDs. Mask 12-digit numbers in pasted output.
- The owner runs `terraform apply`. Agents run plan only. CI applies `dev-standing` only.
- Never delete bucket data. Never merge without the owner's word, or the standing merge word below.
- Standing merge word (given 2026-12-26, expires 2027-01-04): an agent may merge a green, clean PR that is not IAM, Terraform, ADR or release.
- `dev-compute` is destroyed to zero after each session.
- Budget: $20 a month and $0 idle (ADR 0037).
- A step that passes 150 percent of its hours stops for an owner decision (ADR 0039 D9).

## Checks and style

- Run `make verify` before a PR. CI is the real gate. A check that skips is not a pass.
- One PR per step. Use plain technical English in files. Write absolute dates (YYYY-MM-DD).
