# Console milestones: Milestone 1 and Milestone 2

Created 2026-12-23. Owner request: "Add milestone 1 and milestone 2 progression as a checkpoint for us to lookup.
Once milestone 1 is completed, I will have a look at it. Until then let's keep building."

This file is a lookup table, not the session checkpoint. `checkpoint.md` is written only by `/end-day`. Update the
status columns here in the PR that changes a status, with the PR number and an absolute date.

## How to read this file

- **Milestone 1** is a local demo of the console on the fake model. It spends nothing and needs no AWS account.
  The owner looks at it when every row in the "Done when" list is ticked.
- **Milestone 2** is the console with the real model, and the public version. It waits for gates that the owner and the
  plan hold. It does not start before Milestone 1 is accepted.
- Status words: done (merged, with the PR), in review (PR open), planned (plan written), waiting (a gate), not started.

## Milestone 1: local console demo on the fake model

Accepted by the owner on 2026-12-26 ("Accept Milestone 1"). The release 0.1.0 (#464) waits for the owner to set the real release date and tag.

Goal: show the investigator console (terminal and web) and its safety design, running locally, with recorded data and
the scripted fake model. No real model answer is claimed. The demo is about 10 minutes.

### Features (all fake model, read-only except one local record)

| Feature | Plan row | Status |
|---|---|---|
| Investigator server, token auth, loopback only, sessions on disk with purge | 19.x, ADR 0039 | done |
| Terminal and web clients, shared client-core | ADR 0040, ADR 0041 | done |
| Session list, palette, export, retry, tool blocks, themes, config file, keymap | 21.20a to 21.20e, 21.20i | done |
| Evidence refs (`@run:<id>`), API doc and example client | 21.20f, 21.20h | done (#424 to #430, #402) |
| Ask-first policy for live reads (default No) | 21.20g | done (#444, #445) |
| Run compare, tabs, cost and context meters, saved templates, headless `cerberus run` | 21.20j, 21.20k, 21.20o, 21.20p, 21.20q | done |
| Findings and reviews list (read only) | 21.20v | done (#440, #441, #443) |
| Owner decision marks (a local record; nothing runs or leaves the laptop) | 21.20u, ADR 0045 | done (#446 to #450) |
| Read-only tool policy view, `/policy` | 21.20s | done (#452, #453) |
| Leader key and which-key hint (terminal) | 21.20t slice A | done (#454) |
| Session import, read-only transcript view (terminal and web) | 21.20r | done (#457 terminal, #481 web) |
| Playwright retry in CI | n/a | done (#451) |
| One Cerberus version, names table and `make version-check` (S1) | 21.21 | done (#458); display (S2) in progress; changelog and release notes draft (S3) in review |

Not in Milestone 1: the external editor (21.20t slice B, a gated function that needs its own decision record), prompt modes (21.20l, waits for the eval), the house
rules file (21.20m: ADR 0046 accepted 2026-12-26; built later on the fake model, #492, #493, #511).

### Done when (ticks for the owner's look)

- [x] All Milestone 1 feature rows above are merged on `main` (2026-12-23).
- [x] `make verify` and the CI checks are green on `main` (verified 2026-12-26: `make verify` passed, 45 steps, run with stdin closed; CI green on every merge today).
- [x] A "run from zero" check on a fresh clone: clone, install, start the investigator server and both clients, open
      each Milestone 1 feature. Write the steps in `docs/` and record the date of the run. done 2026-12-23, see docs/guides/run-from-zero.md (pass with notes)
- [ ] A demo script of about 10 minutes, with the order of features and the points to say. (written 2026-12-23, not rehearsed or recorded yet; `docs/guides/demo-script.md`)
- [ ] A screen recording as a backup in case the live run fails. (written 2026-12-23, not rehearsed or recorded yet; `docs/guides/demo-recording-plan.md`)
- [x] The README status block and the console README describe what is shown and what is not (fake model, no real
      answers). Checked by the end-of-day README pass on 2026-12-26.
- [x] The threat model rows and their tests are current (`make threat-model-check` passes). (done on `main` as of 2026-12-23; passes again 2026-12-26)
- [ ] Owner items that a visitor could see: the failing CI apply of `dev-standing` (the owner's local apply clears it),
      and the model-select flake (retried once in CI, root cause not proven). Optional for the demo.

Size limits to keep in mind: the web JS bundle is 93.16 KB of a 94 KB budget (owner decision 2026-12-26: "Raise to 94 KB and build it", for the web leader key). Any new web
screen needs a budget decision first.

## Milestone 2: real model and the public version

Goal: the console answers with the real model (Bedrock, `ca-central-1` first, else `us-east-1` with a recorded reason,
ADR 0032 amendment of 2026-12-19), on a real E1 engagement, and a public demo for chosen audiences. Reports never claim
Canadian-only inference.

### Gates (all must hold; ADR 0039 D8 as amended by ADR 0041 D6)

| Gate | Status | Next owner step |
|---|---|---|
| The employment-agreement check is recorded (before 20.2) | done 2026-12-25 (owner statement; `docs/lab/README.md`) | None. Done. 20.2 may start (build plans: [the build plans](2026-12-24-milestone-2-build-plans.md)) |
| `cerberus_core` 20.2 merged (Opus security pass) | done 2026-12-25 (20.2a #473, 20.2b #474, prompt v2 #477; Sonnet reviews done). Hardened after: tester hunts and fixes #501 and #503 (2026-12-26); Rust differential oracle, ADR 0049 stage 1 (2026-12-27); F1 ledger header fixed in #525 (2026-12-30) | None. The gate, kill switch, spend ledger and wider masking are on `main`. No real call is possible: see the 21.11e row. |
| 21.11e Bedrock adapter (Sonnet review and an Opus pass) | done offline 2026-12-25 (#479). The real `boto3` runtime package is built offline and stub-tested (#489), with per-call guards (#503). No real call is possible yet: the committed prices and profile id are `null` and both models are `offered: false` (`model_catalog.json`), the money-OK windows are empty (`MONEY_OK_WINDOWS`), and the role is not applied | Send the profile id, Regions and the price-page prices with date, to fill the `null` values (owner decision 2026-12-25 commits the fields; ADR 0039 D5). The requirements are in `docs/plans/2026-12-24-milestone-2-build-plans.md` section 2. |
| The role PR is applied (by the owner; agents run plan only) | not started | Read the profile id and Regions in the Bedrock console and send them; clear the CI apply with the local `make standing-plan` and `make standing-apply`. The agent then drafts the role PR; the owner applies it. |
| A dated money OK from the owner (budget: $20 a month and $0 idle, ADR 0037) | not given | The December exception lapses 2026-12-31. January has no month-table room (the month tables in `ledger.py` end with 2026-12). A January eval needs a new dated money OK, a 2027-01 month-table entry (code PR, Sonnet security review) and an ADR 0048 amendment (through `/decision`). The eval is one day with a $2.00 day cap (ADR 0048). Write the dated money OK in `docs/adr-status.md`; `MONEY_OK_WINDOWS` in `model_catalog.py` is empty, so no model can be offered until it is set. |
| E1 live run and a merged E1 report (18.9 and 18.10) | not started: 18.5 to 18.8 are open | Step 2 (freeze option A or B), then steps 7 to 9 of the owner pack: smoke call, dev run, freeze, sealed run, live run, teardown |
| The ADR 0039 D7 eval for the model (21.11f; includes the E1 report) | ready, not run | Step 10 of the owner pack, after the gates above. The eval tool (`console/eval_inv`, `--live`), the caps (ADR 0048) and the runbook (`docs/guides/first-live-call.md`, Step E) are ready. The live command is not in the Makefile (`make eval-inv` is the fake model only). |
| 19.2 stage 2, the agent chat on the public edge | waiting on the E1 live report | No owner step yet; decide after the 21.11f eval |

### Work that follows the gates

- Prompt modes "triage" and "explain" and `/btw` (21.20l, needs an eval per mode).
- House rules file (21.20m, ADR 0046 accepted 2026-12-26): built on the fake model and off by default (`--house-rules`). The server route (#492, #493), the terminal `/rules` view (#504) and the web `/rules` view (#511) are merged. A real send still waits on the gates.
- External editor (21.20t slice B): deferred by ADR 0047 (accepted 2026-12-26). Not built.
- Read-only MCP packaging for the owner's own Claude Desktop and Claude Code (after E1-Core).
- Container image for the console, per demo (ADR 0038); no always-on live demo (cost and reasons are recorded).
- Public showcase after E1-Core, with an audience plan (security audience as well as data audience).
- Slack read-only mobile bot (after E1-Core and MCP; owner only).

### Done when

- [ ] Every gate above is closed with a date and a link.
- [ ] A live eval on the real model with a measured result is on `main` (pre-registered second model row is optional).
- [ ] A demo run that includes a real model answer, recorded, with the cost of the run noted.
- [ ] `dev-compute` is destroyed to zero after the run (CLAUDE.md safety rule).

## Progress log

| Date | Change |
|---|---|
| 2026-12-23 | File created. Milestone 1: ADR 0045 marks, `/policy`, the Playwright retry and the leader key (#454) are merged; the session import parser is built (not merged) and its terminal slice is next. Run-from-zero check, demo script and recording are not started. Milestone 2: no gate is closed. |
| 2026-12-23 | Session import for the terminal (#457), the versioning core (#458), the shared Terraform cache (#456) and this tracker (#455) are merged. All Milestone 1 feature rows are merged. Left for the owner's look: the run-from-zero check, the demo script, the recording, the README wording check, and the version display (21.21 S2). Release 0.1.0 Acheron is cut after the owner accepts Milestone 1. |
| 2026-12-23 | Run-from-zero check done on a fresh checkout, pass with notes: `docs/guides/run-from-zero.md`. The web JS bundle is 89.80 KB gzip (budget 90 KB) on this tree. The version footer and `--version` are re-verified. The demo script and the recording are still open. |
| 2026-12-23 | Demo script (`docs/guides/demo-script.md`) and recording plan (`docs/guides/demo-recording-plan.md`) written. Not rehearsed or recorded yet, so their rows stay unticked until the owner rehearses and records. |
| 2026-12-24 | Release PR for 0.1.0 Acheron prepared (draft, 2026-12-24); the owner tags after accepting Milestone 1. |
| 2026-12-24 | M1 verification run: web 15 pass 1 not possible, terminal 22 of 22 pass; demo script corrected; bugs B1 to B9 listed in `docs/guides/m1-verification.md` (B1, B2 in the terminal, and B3 fixed in #467). |
| 2026-12-24 | Milestone 2 owner pack written (docs/plans/2026-12-24-milestone-2-owner-steps.md); preparation only: Milestone 2 starts after the owner accepts Milestone 1. |
| 2026-12-25 | The owner recorded the employment-agreement check as done (gate 2). 20.2 `cerberus_core` may start; build plans are in `docs/plans/2026-12-24-milestone-2-build-plans.md`. |
| 2026-12-25 | 20.2a `cerberus_core` (#473), 20.2b wiring (#474), prompt v2 (#477) and the offline Bedrock adapter 21.11e (#479) are merged, each with a Sonnet security review; 21.11e also had the owner-chosen Opus pass. No real call is possible. The real `boto3` runtime, the role PR and the first live call wait for the profile id, Regions, prices and a dated money OK. Owner decision: prices and the profile id are committed (ADR 0039 D5 as written). |
| 2026-12-25 | Frontend sweep: #480 (terminal and docs) and #481 (web session import, B2, B6 and B9 on the web; JS budget 90 to 93 KB, "93 KB OK") are merged. B1 to B4, B6, B7 and B9 are closed; B8 was not reproduced; B5 stays a demo gap. |
| 2026-12-26 | Priority 1 to 3 sweep: B5 failed tool block in the demo (#483), import polish (#484), web leader key with the JS budget at 94 KB, owner decision "Raise to 94 KB and build it" (#485), and the real-runtime groundwork without `boto3` (#486: committed prices and profile id as `null`, first-eval route and run record, live guards, ledger field `source_region`). `make verify` passes on main (45 steps). No real call is possible. Still waiting on the owner: profile id, Regions, prices with date, a dated money OK, the role apply; and the decision on a dated reset line for a deleted ledger. |
| 2026-12-26 | The owner accepted ADR 0046 ("Accept ADR 0046"), ADR 0047 ("Accept ADR 0047") and Milestone 1 ("Accept Milestone 1"). The status rows of both ADRs are updated. Release 0.1.0 (#464) waits for the owner to set the real release date and tag. |
| 2026-12-26 to 2026-12-27 | Tester hunts and fixes: #501 and #503 (`cerberus_core` and gate guards), #507, #508, #512, #514 (TUI, server, wiring tests, TUI render), #515 and #519 (Playwright flake fixes). CI jobs `ops-tests` (#513, 2026-12-26) and `rust-oracle` (#517, 2026-12-27) are on `main`. |
| 2026-12-27 | Rust differential oracle, stage 1: ADR 0049 accepted (#516); the harness and the money and mask oracles (#517, #520 to #523). The architecture page is merged (#518). |
| 2026-12-30 | F1 (ledger header) fixed (#525). Manual weekly oracle run: 13.9 million requests, 0 differences. The first scheduled run is Monday 2027-01-04. |
| 2026-12-30 | Money core benchmark (#526, `observability/runs/core-bench-2026-12-30.json`): no hotspot, so ADR 0049 D2 (b) is NOT met. Owner checklist refreshed (#524). Release draft refreshed in PR #464, not merged on `main`. |
| 2026-12-30 | Read-only `make verify` in the cloud: 46 steps ok, no failing step. The steps the sandbox skips run in CI. Owner decisions of 2026-12-30: F1 fix authorised; ADR 0049 stage 2 and a Playwright flake hunt approved. |

