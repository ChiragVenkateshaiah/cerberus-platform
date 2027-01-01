# ADR status

The running note of ADR status (owner request, 2026-11-25). The full list of
ADRs with dates is generated in [traceability.md](traceability.md); this page
tracks what is open and why each newly Accepted ADR was accepted.

## Current

| ADRs | Status |
|---|---|
| 0001–0030 | Accepted |
| 0031 | Accepted (2026-11-30): the FDE engagement program |
| 0032 | Accepted (2026-12-05), design stage: E1 RTR participant readiness. The outcome rows close at 18.11; amendment Accepted 2026-12-05 (three payload keys) |
| 0032 amendment | Accepted (2026-12-07), design stage: a pre-registered second model row (Amazon Ergo), with the AI ceiling at $3 for 2026-12 only. Build steps follow; outcome evidence closes at 18.11 |
| 0033 | Accepted (2026-12-02): the Phase 17 Well-Architected review |
| 0035 | Accepted (2026-12-08), design stage: Cerberus Console v2, an invite-only agent chat panel on the serverless console, installable as a PWA. Amends 0024, 0025 and 0027, and the ADR 0031 disposition of parked 15.3. Code starts with stage 1; stage 2 stays gated on a merged E1 live report |
| 0036 | Accepted (2026-12-08), design stage: Cerberus as one product (two packs, Data Ops and Platform Ops; agent roles with limits; an Incident Replay Lab of recreated real outages). Amends 0025, 0031 and 0035 (one "Amended by" line in each); 0032 unchanged. Evidence: "Checks run on 2026-12-08" in the ADR, and the record below. Outcome rows close at steps 20.2 to 20.7 |
| 0037 | Accepted (2026-12-10), design stage: Cerberus Console as a local product app (React and FastAPI on 127.0.0.1). Amends 0024, 0035 (D1, D2, D4, D5, D6) and 0036 (D8, D9); one "Amended by" line in each. 0022, 0027, 0031 and 0032 unchanged. Evidence: the record below and "Acceptance evidence" in the ADR. Code starts at 21.1; open items close at 21.1 to 21.3 |
| 0037 amendment | Accepted (2026-12-11), design stage: step 21.9, security evidence and a recorded Security checks screen (a committed `security.json` snapshot, `security.gate`, D13 and D14; amends 0037 D3, D6 and D9). About 15 h. Evidence: the record below and "Acceptance evidence" in the ADR. Code starts at 21.9b; open items close at 21.9b to 21.9h |
| 0038 | Accepted (2026-12-12), design stage: console container image, local and recorded data only (a `--container` flag, no live mode in the image, publish to `127.0.0.1` only; GHCR, SBOM and provenance later). Amends 0037 D3, D5, D6, D9, D11 (and the out-of-scope list of the merged 21.9 amendment, #310); 0024, 0022, 0031 unchanged. Step 21.10, about 13 h. Evidence: the record below and "Acceptance evidence" in the ADR. Code starts at 21.10a; open items close at 21.10a to 21.10f |
| 0039 | Accepted (2026-12-13), design stage: Cerberus Console Investigator, a local headless server with CLI and web clients (sessions, context management, an evaluated-model switch, Bedrock). No investigator or `cerberus_core` code before the E1 live report is merged (gate 1 amended by ADR 0041 D6); the live enable also needs a dated money OK. Amends 0024, 0025, 0035, 0036, 0037 and 0038 (one "Amended by" line in each). Step 21.11, about 39 h plus 20.2. Two open points close at 21.11b and 21.11f. Evidence: the record below and "Acceptance evidence" in the ADR. Nothing is built. Amended by 0052 (Accepted 2026-12-31): D1, through 0045 D1 (the client settings Save) |
| 0040 | Accepted (2026-12-13), design stage: the Cerberus Console front end in SolidJS with our own components (Kobalte for dialogs, menus and lists, each with keyboard tests), a Bun workspace, and the React app frozen until the Solid replay, runs and security screens reach parity. Amends 0035, 0037, 0038 and 0039. Evidence: the record below and "Acceptance evidence" in the ADR. Opus plan ran; the owner waived the Opus review of the written record. Nothing is built; runtime items unverified. Amended by 0050 (Proposed 2026-12-30; the bundle-budget note, D2 and D3) |
| 0041 | Accepted (2026-12-13), design stage: a terminal client first (OpenTUI, with a line-CLI fallback) and a developer mode on Claude Haiku 4.5. Amends 0035, 0037 and 0039, and ADR 0039 D8 gate 2 (owner order, 2026-12-13: 21.11a and the terminal client on the fake adapter may merge before 20.2 and the employment-agreement check; the check is still recorded before 20.2, and 20.2 is merged before developer mode or any real Bedrock call; gate 1 lifted for fake-adapter work). Dated money OK (owner, 2026-12-13): up to $1 for developer mode in December 2026, on top of the $3 E1 ceiling, in the console ledger; it lapses at the end of December and opens no gate. No spend has happened. Evidence: the record below and "Acceptance evidence" in the ADR. Opus plan ran; the owner waived the Opus review of the written record. Nothing is built; runtime items unverified. Amended by 0050 (Proposed 2026-12-30; within D5) |
| 0042 | Accepted (2026-12-13), design stage: no desktop application and no Rust until a named trigger. Amends nothing. Evidence: the record below and "Acceptance evidence" in the ADR. Opus plan ran; the owner waived the Opus review of the written record. Amended by 0049 (D2) |
| 0043 | Accepted (2026-12-23), design stage: console feature scope. OpenCode-class functions are built as our own code (ideas only, clean-room), then the console is scoped to the Cerberus investigator; `cerberus` is the default scope. Amends 0040 D2 by name; one pointer in 0039. Owner answer 2026-12-23: "Accept ADR 0043 and build 21.20g first". 21.20g is next; the scope switch and gated functions are not built. Evidence: the note below and "Acceptance evidence" in the ADR |
| 0044 | Proposed (2026-12-20), design stage: no agent framework now; our own Converse loop stays. Strands Agents SDK first when a D2 trigger is recorded; spike after the E1 report and a dated money OK. Amends nothing. Not Accepted; the owner decides. Evidence: the note below |
| 0045 | Accepted (2026-12-23), design stage: local owner decision marks (approved, rejected, withdrawn) on the findings and reviews list; record only, nothing runs or leaves the laptop; one append-only file under ~/.cerberus/decisions, one route, cerberus scope with a --decisions flag; first gated function of ADR 0043 D3, with the scope switch; amends 0039 D1 by name; owner approval 2026-12-23. Build is next (slice S1 first); nothing is built yet. Amended by 0052 (Accepted 2026-12-31): D1 (the client settings Save) |
| 0046 | Accepted (2026-12-26), design stage: an owner house rules file (`~/.cerberus/house_rules.txt`), guidance only, read at session create, bound by hash; no code reads a key from it; off by default behind `--house-rules`; the text reaches the model in a delimited block; one PROMPT line added; amends 0039 D4 and D7 for the house rules file only, and 0043 D6 for 21.20m only (build on the fake model). Server slice and route built (#492, #493), off by default; views not built |
| 0047 | Accepted (2026-12-26): console long drafts: multi-line composer and /draft; external editor deferred; amends nothing; built: multi-line composer (#491) and /draft (#494); external editor not built |
| 0048 | Accepted (2026-12-26): console eval-window caps. The eval route (`eval_inv --live`) gets its own committed caps (day $2.00, December month $2.00; day amended 2026-12-26 from $0.60 for a one-day eval); console use keeps day $0.30 and month $1.00; one ledger, so the sums count both routes; the session and turn caps and every gate are unchanged. Amends 0039 D6 and D7 for the eval route only. Owner: "Raise caps for one eval window" (2026-12-26). Built in PR #497; no live call yet |
| 0049 | Accepted (2026-12-27), design stage: Rust differential oracle for the money core; std only, zero crates, never shipped; stage 1 is masking and the ledger money and row rules. Amends 0042 D2 by name; amends nothing else. Owner answers of 2026-12-27 recorded in the ADR. Stages 1 and 2 are built; amendment 2 Accepted 2027-01-01 (the CI job runs on a PR only for related files) |
| 0050 | Accepted (2026-12-30), design stage: the console product shell, workspace first, one design language for the terminal and the web; amends 0040 (its bundle-budget note of 2026-12-23, D2 and D3) and adds to 0041 within D5 (its rule is kept). Phase A built and tested 2026-12-30 (T1 to T5 done, #532 to #540; test phase A #541, #544); Review 1 pending the owner. Amendment 1 of 2026-12-30: three phases and three owner reviews. Amendment 2 of 2026-12-31 (Accepted): three layers, the config split cli.json vs cerberus.json(c), CLI slices one feature at a time from the OpenCode CLI docs, shared service, Milestone 1 = local CLI; web phases B and C paused; ADR 0051 (Ollama) reserved. Owner choices O12 to O14 open. Amended by 0052 (Accepted 2026-12-31): Amendment 2 D12, D13 rule c, D15 and D8; D11 of Amendment 2 gains the keys of D1. Nothing built |
| 0051 | Accepted (2026-12-31), design stage: local model provider (Ollama) for tests, in the generic scope behind its own local gate; amends 0039 D5 and D8, 0041 D6, 0043 D3 and 0050 Amendment 2 D11.7. Opus plan ran; Sonnet security review applied (5 blocking and 7 minor findings). The owner said "I accept ADR 0051" on 2026-12-31. S5b1 built (#577); S5b2 not built |
| 0052 | Accepted (2026-12-31), design stage: the client settings panel and the cli.json write path (an owner Save; a comment-preserving edit with strict checks); amends 0050 Amendment 2 D12, D13 rule c and D15, 0050 D8 and 0045 D1 by name; Milestone 1 now includes the panel (21 h (U)). Opus plan ran; Sonnet review applied (5 blocking and 7 minor findings). The owner said "I accept ADR 0052" on 2026-12-31; O-hours: the default applies (21 h accepted). Built: ST0 to ST5 merged (#558 to #566); the owner's look passed 2027-01-01 |
| 0024 amendment 1 | Accepted (2026-12-31), design stage: rule 4 also masks a bare run of 12 digits (finding F-9 from ADR 0050's Phase A); inside ADR 0024, no new number. Owner's dialog answer recorded; the owner said "I accept Amendment 1" on 2026-12-31 for the text as written (option (a), a bare 12-digit run only). Owner choice O1 (also mask the dashed 4-4-4 form) stays open as a later add-on; see the amendment's Summary for the PR. Built in PR #560 (2026-12-31) |
| 0051 amendment 1 | Proposed (2027-01-01): the shared service and `--standalone` start in the cerberus scope and ignore an enabled Ollama provider; the local gate reads the server's effective scope; inside ADR 0051, no new number. The owner chose the option on 2027-01-01, which is not acceptance of the text. Rules 4 to 6 are not built |

0030 accepted 2026-11-28 after Run A (s1127100843-a) passed, by owner answer
of 2026-11-25. 0033 accepted 2026-12-02 in the Phase 17 close-out PR, after the
Tool answers, the read-back and milestone 9 (owner's chosen order).

## Rule from 2026-11-25

- The owner receives status updates. The agents carry the case for acceptance.
- Before an ADR moves to Accepted, its record below states: the design
  decisions, the pros and what was given up, what was tested (with the run,
  test or PR), and what is still unverified. A claim with no evidence is
  marked "not tested".
- The change to Accepted is its own PR with that record in it. The owner's
  "merge #N" is the final gate.
- ADR 0032 has two stages: design acceptance (2026-12-05, before 18.5) and
  outcome evidence at 18.11.
- The 17.10 Well-Architected ADR took 0033 (Accepted 2026-12-02).
- 0001–0029 were accepted before this rule and are not back-filled. Some of
  them (0027, 0028) were accepted as designs before they were built.
- Since 2026-12-13, an Opus security pass named in ADR 0036 and ADR 0039 is done as a Sonnet security review (owner model split). The Decision text is unchanged.

## Goals

An ADR's goal is reached when the ADR is Accepted under this rule.

| ADR | Goal name (proposed) | Well-Architected milestone |
|---|---|---|
| 0030 | Cerberus Launch Day | `phase-17-launch-day-complete` (saved 2026-12-02, milestone 9) |
| 0033 | Phase 17 Well-Architected review | `phase-17-launch-day-complete` (the same milestone) |
| 0032 | E1 RTR participant readiness (design stage only) | not yet; closes at 18.11 |

## Acceptance record: 0030 (Accepted 2026-11-28)

### Design decisions

Each line says what the decision gave up.

- CloudFront edge with signed cookies and no WAF. Gave up: WAF protection.
- One-time Spot k6 viewers. Gave up: one region and one source of load.
- Byte guard plus nftables quota. Gave up: CloudWatch metrics only notify;
  they do not control spend or traffic.
- `dev-launch` root, where the destroy leaves nothing (bronze, silver and gold
  excepted). Gave up: that data persists until 17.10.
- Two-meter Run D (edge Misses against S3 GETs). Gave up: one POP only.

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Admin permissions are sufficient | policy pasted and attached 2026-11-26; all launch applies and destroys succeeded under it | tested |
| Generator deterministic; IDs unique | unit tests #194; EKS/Glue runs `runs/dl-1000000-…` (990,776 events) and `runs/dl-100000000-…` (99,075,017) | tested offline; ran on EKS (cross-run determinism not re-checked) |
| Byte guard refuses over budget | #199 boundary tests; never fired live (357.5 of 390.4 GB used) | tested offline |
| nftables quota stops traffic | quota never reached in bcd | not tested |
| No cookie 403; signed cookie 200 | Run A, `runs/s1127100843-a/curl.txt` | tested |
| Licence 403 before T0, then 200 | Run A k6 step `licence:403`, 144/0 checks, `licence_unexpected` = 0 | tested |
| Signature checks run before the licence Function | — | not tested |
| Destroy leaves nothing; stage 2 time | `runs/s1128094243-bcd/destroy-2026-11-28.txt`: stage 2 11:37:18–11:41:09Z, 22 destroyed, `launch_check` 0 for 21 types; Run A destroy ok (operator log, not in repo) | tested |
| Spot instance terminates itself | Run A rerun, `Client.InstanceInitiatedShutdown` (read-only describe, not in repo); fix #210 | tested |
| Edge collapses a launch-day surge | `run-d-verdict.md`: 8 Miss = 8 S3 GETs, P=1, PASS, collapse 50; Run C the same | tested (one POP) |
| 1M-request load | bcd: 1,005,321 k6 requests (1,000,002 licence), 0 failed checks; 1,005,325 log lines = k6 + 4 curl | tested |
| No client IP or account ID in bronze | collect allowlist; DQ check 10 passes in `dq-rerun.json` (#212, #220) | tested |
| Silver load correct | silver 100,065,793 = the sum of both exercises; dbt PASS=35; DQ 10/10 (`run.json` stage "failed" was false positives; see `dq-rerun.json`) | tested |
| Silver rerun adds nothing | local Spark only (#198) | not tested on EKS/Glue |
| Spend under $25 attributable | `observability/launch/ledger.jsonl` $6.63 (estimates); Cost Explorer read in 17.9, 2026-12-01; $40/$25 reading confirmed by the owner 2026-11-28 | partly tested. The alert is at $40; return it to $20 after the 2026-12-01 read |

## Acceptance record: 0033 (Accepted 2026-12-02)

### Design decisions

Each line says what the decision gave up.

- Answer rule: a Tool answer changes only with merged code and a live record.
  Gave up: answers that are true but have no measured claim stay unwritten.
- Retention B2: delete the re-makeable `downloads_bulk/` prefix; keep
  `downloads_cdn/`, silver, gold and the run records. Gave up: a rebuild needs
  one 100M exercise, and cross-run determinism on EKS is not proven.
- Two untested claims accepted as gaps with a test-first trigger. Gave up: they
  stay unproven until the next `launch_edge` apply.
- Milestone `phase-17-launch-day-complete` saved after 17.7 merged. Gave up:
  nothing moved a bucket, so the milestone repeats milestone 8's counts.
- Order corrected while Proposed: answers (notes only), read-back, milestone,
  then acceptance in this PR (the ADR 0030 pattern).

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Phase 17 under budget | `observability/launch/extracts/cost.json`: $4.17 above the $11.21 baseline (#240) | tested |
| Budget back at $20 | `describe-budgets` 2026-12-02: limit 20.0, 3 notifications | tested |
| Destroy leaves nothing | `runs/s1128094243-bcd/destroy-2026-11-28.txt` | tested |
| Retention delete | `list-object-versions` on `downloads_bulk/`: 2,175 versions (145.28 GiB) and 9,841 delete markers before; 0 and 0 after; 12,016 deletions; owner-approved, permanent; script dry-run by default, one-off, not committed | tested |
| Nothing else lost | `downloads_cdn/` 40, `payments_bulk/` 1,299, `payments/` 287 current objects unchanged; silver `download_events` 100,065,793 rows (Athena count) | tested |
| Size correction | 36.3 GiB (458 objects) was current objects only; all versions were 145.28 GiB; about $3.3 a month at the list price | list price unverified |
| Tool answers written | five answers got an appended note (tracking-change-management, adapt-to-changes, monitor-usage, govern-usage, sus_data); read back: choices and risk unchanged | tested |
| Milestone saved | milestone 9 `phase-17-launch-day-complete`, 2026-12-02 19:06 IST: 18 / 18 / 16 / 5, same as milestone 8 | tested |
| Phase 9 answers never written | before the writes the workload read 18 / 18 / 16 / 5, last update 2026-11-12 | tested |
| 1M-request load test | `runs/s1128094243-bcd/results/c-0.json`: 1,001,681 k6 requests, 0 failed requests, 0 failed checks (3,360 passes) | tested |
| Signature checks run before the licence Function | — | not tested (trigger: the next `launch_edge` apply) |
| nftables quota stops traffic | — | not tested (same trigger) |
| Silver rerun adds nothing on EKS | — | not tested (trigger: the silver job next runs on EKS) |
| Rebuild determinism on EKS | — | not tested |
| Edge collapse beyond one POP | — | not tested |

## Acceptance record: 0032 (Accepted 2026-12-05, design stage)

Design acceptance only. The outcome claims close at 18.11.

### Design decisions

Each line says what the decision gave up.

- `rtr` uses envelope v1 and a dbt incremental Iceberg silver model on Athena in
  `ca-central-1`, with no third Spark job. Gave up: no Spark story in E1; the
  dbt `merge` and the incremental filter are untested until 18.6.
- Customer root `envs/customer-kelvora` in `ca-central-1`, applied locally by the
  owner. Gave up: Terraform state metadata stays in `us-east-1`; CI never applies
  it.
- Sealed truth kept on the laptop, never in AWS. Gave up: the laptop holds the
  generator output and the truth.
- Triage agent identity `cerberus-kelvora-triage-agent` in the customer root, and
  a detachable policy `cerberus-admin-e1`. Gave up: a new role and policy to
  review in 18.5, and the 10th managed policy on the admin user.
- Haiku 4.5 through the `us.` profile. Gave up: inference runs in a Region AWS picks from
  us-east-1, us-east-2, us-west-2 and ca-central-1 (not pinned to Canada), on masked
  aggregates only.
- Eval bar fixed before any live call: 24 of 30, n = 30. Gave up: one miss moves
  the score by 3.3 points; rules and labels share an author.
- December exception (below). Gave up: a higher alert level for 25 days.
- Amendment, Accepted 2026-12-05 as a design before the generator PR, as 0027 and 0028 were: three ISO 20022 payload keys
  (`uetr`, `interbank_settlement_date`, `purpose_code`) in Decision 2. Gave up:
  instruction id, charge bearer, names and acceptance time; the generator and
  `calibration.json` hash change; the RTR usage guide is still unread (U). The
  distribution-realism fixes are a separate pass 5, not part of it.

- Amendment 2, Accepted 2026-12-07 as a design decision (owner answer: "Accept it now"):
  a pre-registered second model row, Amazon Ergo, beside Haiku 4.5, first pass only
  (35 windows), through a `us.` profile, with the AI ceiling at $3 for 2026-12 only.
  Gave up: the same prompt tuned on Haiku biases against Ergo; one more IAM grant for
  the secondary profile; $1 more AI spend; a 10% premium, and the Haiku price is unverified
  (U; the Ergo price is V). Accepted because: the row is pre-registered before the freeze; no model is
  chosen after the scores; it is a second pre-registered comparison, not a
  replacement; routes are US/CA only; the worst-case cost is $2.77, under the $3
  ceiling. Read 2026-12-14 from the AWS model card (V): the `us.amazon.ergo-1.0` profile,
  its valid sources, Converse and tool use, and the Ergo price. Still unproven: the
  routed Regions (a snapshot), determinism, the data terms, the Haiku price, and the IAM grants.

### December exception (Decision 11, as the owner approved it on 2026-12-02)

> December 2026: Budget alert $40 from 2026-12-07 to 2026-12-31; E1-Core
> attributable stop $20 via the 17.6 ledger; AI $3 inside it (owner answer 2026-12-07, amendment of ADR 0025 decision 7 and ADR 0032 Decisions 10 and 11); destroy never
> refused; alert back to $20 after the read that closes December; no carry-over. If
> E1 runs into January, a new dated OK is needed.

This PR does not change the AWS Budgets limit. Budgets is kept out of Terraform
on purpose. The owner changes the limit by hand on 2026-12-07. Until then the
limit is what `describe-budgets` shows.

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Precondition PR #246 merged | `git log origin/main`: merge of #246 (e216301). `aws s3api get-bucket-lifecycle-configuration` on the bronze bucket, 2026-12-05: `expire-noncurrent-downloads-bulk` and `expire-noncurrent-payments-bulk`, each with 7 non-current days and expired-delete-marker removal; `transition-to-ia` unchanged; no rule on `payments/` | tested (read-only) |
| Old versions expired | `list-object-versions --prefix payments_bulk/ --max-items 1000` on 2026-12-05: the first page held 14 non-current versions and 7,803 delete markers, and more pages exist. Cleanup is not complete. Only the first page was read, so this is not a total | not tested (cleanup still running; closes at 18.11) |
| IAM escalation answered | ADR section "IAM answers (2026-12-03)": names, grants, review path | answered (decision recorded); the policy review happens in 18.5 |
| Service Quotas raise (managed policies per user, 10 to 20) | not requested. Not needed for design acceptance; needed before 18.5 | not requested |
| Budgets limit raised to $40 | not changed by this PR; owner does it by hand on 2026-12-07 | not done |
| E1 policy detached at teardown | `list-attached-user-policies` after teardown | not tested |
| No truth in the data | 18.4 test of bronze keys and manifest | tested offline (#251: key-set, manifest, truth-path and leak tests, 71 pass); sealed run not yet done |
| Resident in Canada | `residency_check.py` output | not tested |
| Silver and gold correct | dbt and data-quality runs | not tested |
| Warm server p99 under 50 ms | k6 summary and CloudWatch p99 query | not tested |
| Eval bar | eval report, sealed run | not tested |
| Spend under the stop | the ledger and the Cost Explorer read | not tested |
| Teardown leaves nothing | the teardown proof in 18.9 | not tested |
| Amended keys carry no label signal (amendment Accepted as a design; nothing built yet) | chi-square of `purpose_code` inside each final-amount bucket, fraud against non-fraud and inside against outside incident windows, p = 0.01. The code is picked by the bucket of the final visible amount, so it adds no information beyond the amount | not tested |
| Baseline scores byte-identical after the amendment (amendment Accepted as a design; nothing built yet) | `calibrate.py` re-run for the keys alone | not tested |
| Only the generator hash changes in `calibration.json` (amendment Accepted as a design; nothing built yet) | diff of `calibration.json` | not tested |
| Day-1 `get-inference-profile` from `ca-central-1` | O1 check | documented (model card), live call denied |
| Opus security pass (E1 policy, agent role) | `cerberus-admin-e1` and the agent role reviewed | done 2026-12-05, CHANGES, no BLOCK |
| Opus plan and Opus review of the Ergo amendment | 11 findings applied to the plan and ADR text | tested |
| Cost arithmetic $1.21 + $0.50 + $0.06 + $1.00 = $2.77, under the $3 ceiling | checked by hand from the plan figures (V); the Haiku price (U); the Ergo price and the 10% premium (V, AWS model card, 2026-12-14) | checked by hand; prices not tested |
| Ergo `us.` profile exists (V, AWS model card, 2026-12-14); routed Regions are US-only (snapshot) | smoke run confirms the routing | not tested |
| Ergo Converse tool use works (documented, V, AWS model card, 2026-12-14) | dev smoke before the freeze | not tested |
| IAM grants for the secondary profile | separate Terraform PR with an Opus security pass | not built |
| `live.py` December ceiling $3 | 18.8 PR C step E | not built |
| Two-row report | 18.8 / 18.9 report output | not built |
| dbt-athena `merge` for silver | 18.6 first silver build | not tested |

### Note, 2026-12-19: Bedrock source Region

- Decision (owner): the Bedrock source Region is `ca-central-1` first. A US source Region
  (`us-east-1`, with the `us.` profile) is used only when the account cannot use
  `ca-central-1`, per engagement. The rule is in ADR 0032, "Amendment (2026-12-19, Accepted)".
- The amendment is Accepted by the owner's answer of 2026-12-19: approve by default and
  start the development. ADR 0032 Decision text is not rewritten. ADR 0039 has one pointer line.
- Evidence the acceptance rested on:
  - (V) The first live dev run, 2026-12-19: Converse from `ca-central-1` returned
    `ValidationException: Operation not allowed`, with 0 calls and a settled cost of $0.
  - (V) One `us.` call from `us-east-1` on 2026-11-28 (ADR 0032 Context).
  - (V) ADR 0032 Decision 8 already allowed a `us-east-1` fallback. Its only trigger was the
    day-1 `GetInferenceProfile` check; a refused Converse call was not a named trigger.
- Built: nothing. The Terraform validations, the residency line `inference_region_declared`
  and the adapter Region config come in later PRs.
- Unverified (U): the cause of the refusal. It is probably account-wide (a quota or an
  entitlement), but this is not confirmed.

## Acceptance record: 0035 (Accepted 2026-12-08, design stage)

Design acceptance only (owner answer: "Accept: merge #278"). Code starts with
stage 1. Stage 2 stays gated on a merged E1 live report.

### Design decisions

- A staged build: stage 1 (run explorer and E1 replay, no model cost) first, chat
  later, with hard hour limits. Gave up: owner hours from coding practice (about 51
  hours, 6.4 to 8.5 weeks at 6 to 8 hours a week).
- Chat on the existing serverless console with a server-side ledger and four caps
  (session, day, per-`sub`, month) and two kill switches. Gave up: a second ledger
  to keep in line with the eval ledger.
- Answers come as whole replies, not token streams (the HTTP API cannot stream).
  Gave up: token streaming.
- Money rule (owner answer 2026-12-08: a dated owner OK): the chat spends $0 until
  stage 2 is enabled, and enabling it in a month where the caps sum passes $20
  needs a dated owner OK like the December exception. Caps unchanged. Gave up: a
  $0.20 normal-month overrun ($20.2 against $20), handled by a dated OK.

### Why accepted

- Cost is bounded by four caps and two kill switches, and stage 1 has no model
  cost.
- The chat code is isolated from the frozen E1 files, with a CI test planned.
- Evidence-or-silence is kept: chat answers cite the run data or say nothing.
- Each stage has a hard hour limit.

### What was tested

- Opus plan and Opus review: 11 findings, 3 blocking, all applied.
- Cost arithmetic checked by hand: $0.068 a session; 51 hours is 6.4 to 8.5 weeks.
- `make verify` passes.

### Still unproven (U)

- The Cognito access-token group claim and how the authorizer passes it.
- Converse turn latency against the 25 s timeout.
- The $0.07 session cost (prices U).
- PWA install on the owner's browser.
- The E1 report file path.
- Whether the E1 $20 stop includes the $17.20 standing forecast.

### Evidence

| Claim | Evidence | State |
|---|---|---|
| ADR reviewed by Opus | 11 findings, 3 blocking, applied to the plan and ADR text | tested |
| Cost arithmetic | $0.068 a session and 51 hours checked by hand from the plan figures; the model prices (U) | checked by hand; prices not tested |
| Freeze-isolation test | CI test that chat code touches no frozen E1 file | not built (19.2a) |
| Group claim parse test | test of the `console-chat` claim from the access token | not built (19.2a) |
| Run explorer | stage 1 page on the console | not built (19.1) |
| Chat caps tripped in tests | tests that each cap and kill switch refuses | not built (19.2a) |
| PWA install | install on the owner's browser | not tested (19.3) |

## Acceptance record: 0036 (Accepted 2026-12-08, design stage)

Design acceptance only (owner answer: accepted as written; Q1 to Q3 are in the
Decision). Scenario work starts only after the E1 live report is merged. The checks
run are in the ADR, section "Acceptance evidence", table "Checks run on 2026-12-08".

### Design decisions

- One product core with two packs (Data Ops and Platform Ops) and a new role 6, SRE
  incident triage. Gave up: the engagement template (ADR 0031 D1) for the lab; "E3"
  stays reserved.
- A new `agents/cerberus_core/` with parity tests, not an import-wrap of frozen
  files. Gave up: about 300 duplicated lines, kept in line by tests.
- Read-only connectors with fixed named calls; Docker as captured artefacts only.
  Gave up: live Docker reads (a socket proxy is a later amendment with an Opus
  security pass).
- The lab shares the existing $2 eval line, only in a month with no E1 live calls.
  Gave up: any lab model spend in December 2026.
- Pre-registered replay set (24 investigations) with a published miss. Gave up: any
  claim before a scored run; n is small.

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Frozen list, validator, ledger and import facts | `FROZEN.json` (8 files), `triage_answer.py` line 173, `live.py` lines 101 and 116, `freeze.py` imports | tested (read from files, 2026-12-08) |
| Set arithmetic 15 + 6 + 3 = 24; 73 h; $0.66 and $1.16 | checked by hand and by Python | checked by hand; prices not tested |
| ADR 0032 unchanged | a diff of ADR 0032 against `origin/main` is empty | tested |
| Amend lines in 0025, 0031, 0035 | `grep` for "Amended by [ADR 0036" | tested |
| Opus review and Sonnet APPROVE | reported to the owner before acceptance | not re-checked here (U) |
| Core isolated from the freeze | closure and parity tests (20.2) | not built |
| Connectors read-only | `kubectl auth can-i` matrix (20.3) | not built |
| Injection and masking pass | canary suite (20.6) | not built |
| Replay set scored | pre-registered run and report (20.7) | not built |
| Real-event sources read in full | source pass (20.1) | not tested |
| kind fits the laptop and CI; Bedrock prices; lab spend in the $2 line | not run | not tested |

## Acceptance record: 0037 (Accepted 2026-12-10, design stage)

Design acceptance only (owner answer: "Accept", 2026-12-10, after #293 merged).
Code starts at step 21.1, after the owner's E1 steps, which take priority.

### Design decisions

- A local app (React 19, Vite, TypeScript, Tailwind, shadcn/ui; FastAPI on
  127.0.0.1) for demos and videos; the public serverless edge stays a viewer.
  Gave up: the "no npm" practice (an npm supply chain and a build step), and about
  43 owner hours for steps 21.1 to 21.6.
- Supply-chain controls: lockfile, `npm ci --ignore-scripts`, audit, ESLint
  `no-danger`, a source scan, grouped weekly Dependabot. Gave up: the upkeep of
  Dependabot PRs for a solo owner.
- Recorded data by default; `--live` is opt-in, read-only through `dispatch`, and
  refuses `AKIA` keys (only `ASIA` session keys pass). Gave up: static keys on this
  surface, which ADR 0022 allows for Grafana.
- SSE chat only on the local surface, built last, behind the 19.2 gate and step
  20.2. Chat caps do not change. Gave up: nothing now; the chat is not built.

### Why accepted

- No AWS resource, no Terraform, $0 idle; the $20 line and the chat caps are
  unchanged.
- ADR 0024 rules 1 to 9 apply to the new surface; the CSP and the hostile corpus
  become test failures, not advice.
- The three amended ADRs are amended by name and in part; no Decision text is
  rewritten; ADR 0022, 0027, 0031 and 0032 are untouched.
- The vanilla edge keeps working; the build target changed before any L1 or L2
  code existed.

### What was tested

- Opus review of the ADR (before #293). Findings and the fix for each:
  - The ADR 0022 credentials claim was wrong (0022 mounts static keys): the ASIA-only
    rule is now stated as new and stricter than 0022 (Decision 6).
  - The "no toolchain" wording overstated the CI rule (it is a convention in
    `code-ci.yml`, not an ADR rule): reworded in Decision 11 and the facts.
  - The p21 landing text promised more than is built: it now starts "Planned:".
  - Minor items were applied in #293.
  The review text itself is not re-checked here (U).
- ADR 0022, 0027, 0031 and 0032: a diff against `origin/main` is empty (2026-12-10).
- Amend lines: `grep -n "Amended by \[ADR 0037" docs/adr/0024-*.md docs/adr/0035-*.md docs/adr/0036-*.md` shows one line in each, now "Accepted 2026-12-10".
- Decision 11 names the exact amended decisions (0035 D1, D2, D4, D5, D6; 0036 D8,
  D9; 0024 as a second surface); read against the three amend lines on 2026-12-10.
- `make verify`, `make traceability-check` and the README hygiene checks: results in
  the acceptance PR.

### Still unproven (U)

- React 19 and shadcn/ui versions (closes at 21.1, the scaffold).
- Radix inline styles under the CSP (21.3, the CSP-violation listener).
- Trusted Types with React (21.3, Playwright; the directive is optional).
- The Dependabot `cooldown` option (21.1, when the file is written).
- The bundle budget (300 KB gzip is an example; 21.1 sets it, 21.3 measures it).
- Live Athena read cost (21.6, the owner's one `--live` run).
- CI minutes for the npm job (21.1, the first runs).

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Owner decision | "Accept", 2026-12-10 | done |
| Opus review findings applied | #293 | applied; review text not re-checked (U) |
| ADR 0022, 0027, 0031, 0032 unchanged | diff against `origin/main` | tested |
| Amend lines in 0024, 0035, 0036 | `grep` for "Amended by [ADR 0037" | tested |
| Supply-chain controls, `no-danger` fails CI | test PR with `dangerouslySetInnerHTML` (21.1) | not built |
| CSP, Host and Origin checks, bind test | pytest and `curl -sI` (21.2) | not built |
| Playwright journey, axe, zero CSP violations | 21.3 | not built |
| `--live` refuses `AKIA` keys | tests with fake sources (21.6) | not built |
| Versions, Radix, Trusted Types, cooldown, budget, Athena cost, CI minutes | 21.1 to 21.6 | not tested (U) |

## Acceptance record: 0037 amendment (Accepted 2026-12-11, design stage)

Design acceptance only (owner answer: "Accept", 2026-12-11). PR #310 is not merged:
the owner asked to merge #309 only. Code starts at step 21.9b.

### Design decisions

- A committed `security.json` snapshot, shown on a Security checks screen, with a
  fail-closed `security.gate` and fixed wording ("controls I added and tested"). Gave
  up: the screen can go stale (date and sha show), and a hand-run
  `make security-snapshot` at milestones.
- CodeQL as a workflow file with GitHub default setup OFF, plus `pip-audit`, both
  report-only. Gave up: the upkeep of the workflow, the language list and the Action pin.
- Open findings show as counts only; detail only after a fix or an accepted reason.
  Gave up: a fuller scan view on a public repo.
- 21.9a and 21.9d (SHA pinning of existing workflows) deferred, not approved. Gave up:
  the existing workflows keep their current pins.
- Two decisions against Opus advice: build the screen in parallel with E1 work (Opus
  advised to wait), and merge #309 only now. Gave up: E1 review time.

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Owner decision | "Accept", 2026-12-11 | done |
| Opus plan and amendment review | 3 blocking, 6 minor, all applied in 908dd87 | applied; review text not re-checked (U) |
| `make verify` and `make traceability-check` | run on 2026-12-11, results in the ADR table | tested |
| CI on #310 | `gh pr checks 310`: 13 of 13 pass before this commit | tested |
| Alerts visible to non-writers; CodeQL with default setup OFF | 21.9c | not tested (U) |
| Gate, no path or line, header and CSP test | pytest, 21.9f | not built |
| Banned words and 0-high rule | text-table test, 21.9g | not built |
| Playwright in CI; STRIDE and summary; hours | 21.9b; 21.9h; sub-step records | not built; estimate (U) |


### Note, 2026-12-18: threat model

- The STRIDE threat model of step 21.9h was rewritten from the current code (the first attempt, #312, went
  stale after the React app was removed): `docs/security/console-threat-model.md`, with a rot guard
  (`make threat-model-check`, part of `make verify`) that fails when a cited path or test name does not exist.
  Evidence only; no status change. The CodeQL workflow (#308) is merged; the first run on `main` is the evidence
  for the `codeql` row of the snapshot, which still reads `ran: false` until a new snapshot is made.

## Acceptance record: 0038 (Accepted 2026-12-12, design stage)

Design acceptance only (owner answer: "Accept", 2026-12-12). PR #314 is not merged
at acceptance; the owner merges it after this record. Code starts at step 21.10a.

### Design decisions

- A `--container` flag; no live mode in the image; publish to `127.0.0.1` only; a
  local build first, GHCR later. Gave up: the process-level loopback guarantee (a
  wrong `docker run` still exposes public, recorded data).
- Supply-chain evidence (SBOM, provenance) only at 21.10e, after E1-Core; the image
  scan is report-only until 2027-01-15. Gave up: a blocking scan for about five weeks.
- Agents build 21.10a to 21.10d in the owner's E1 week. Gave up: E1 review time.

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Owner decision | "Accept", 2026-12-12 | done |
| Opus plan review (2026-12-11) and ADR review | 6 blocking, 5 minor, all applied in 4dda06a | applied; review text not re-checked (U) |
| Code claims: bind refusal `return 2`, Guard Host and Origin, `AKIA` refusal | read in `server.py` lines 100, 101, 339 to 341 and `live.py` lines 37, 60 to 74 on 2026-12-12 | tested (read) |
| `make verify`, `make traceability-check` | run on 2026-12-12 on the branch | tested |
| CI on #314 | `gh pr checks 314`: 14 of 14 pass on 4dda06a | tested |
| Docker bridge address and `ufw`, Docker Desktop host mode, Trivy report, `cooldown`, CI minutes | 21.10b to 21.10d | not tested (U) |
| Flag and refusals, image, smoke tests, scan, release, README | 21.10a to 21.10f | not built |

### Note, 2026-12-16: image size

- The image measured 211,714,880 bytes (about 212 MB) with the Bun build stage (`docker image inspect`
  on a local build, 2026-12-16). The 200 MB figure in the ADR was an unverified estimate (U).
- Our layers add about 20 MB (19 MB of pip packages, 0.3 MB of web dist). The rest is `python:3.12-slim`.
- Owner decision, 2026-12-17: the owner accepts an image above 200 MB (about 212 MB measured). The 200 MB
  figure was an estimate, not a rule; ADR 0038's Decision text is not edited. If the image grows past the
  measured size by a large step (for example a second base image or a new runtime), bring it back to the owner.

### Note, 2026-12-17: image switch to the Solid build (21.19)

- The image now builds `console/web` in the Bun stage. It measured 211.7 MB (211,714,880 bytes), the
  same figure as the 2026-12-16 note. Owner acceptance: #356, 2026-12-17. Evidence only; the Decision
  text is not edited.

## Acceptance record: 0039 (Accepted 2026-12-13, design stage)

Design acceptance only (owner answer: "Accept, with both points noted", 2026-12-13). PR
#325 is not merged at acceptance; the owner merges it after this record. No code starts
before the E1 live report is merged (ADR 0039 D8).

### Design decisions

- A local headless server of our own with a CLI and a web panel; only evaluated models
  in the switch. Gave up: token streaming, desktop for now, and about 45 h against 10
  for step 21.7.
- The $1 console line and every ADR 0035 D3 cap stay; the console has its own ledger
  file (ADR 0036 D4 amendment). Gave up: one model's 20-session eval may take two months.
- No code, offline or not, before the E1 live report. Gave up: console progress until
  then.

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Owner decision | "Accept, with both points noted", 2026-12-13 | done |
| Opus plan and ADR review | 3 blocking, 5 minor, all applied in 31ffd15 | applied; review text not re-checked (U) |
| Code claims: `live.py` imports the frozen `bedrock.py`; `Guard` passes a missing `Origin`; the role grants only `InvokeModel` and is `enabled = false` | `live.py` line 55; `server.py` lines 139 to 144 and a probe (200, 403, 400); `ops_agent_role/main.tf` lines 71 to 81; `dev-standing/main.tf` line 208 | tested (read; `Guard` also run) |
| `make verify`, traceability, links | run on 2026-12-13 on `accept-0039` | tested |
| CI on #325 before this record | `gh pr checks 325`: 15 of 15 pass on 31ffd15 | tested |
| Role state in AWS, Bedrock prices, session cost, latency, OpenCode behaviour | see the ADR table for the step that closes each | not tested (U) |
| `cerberus_core`, server, clients, context, harness, eval rows | 20.2, 21.11a to 21.11f | not built |

### Open points

- 21.11b: two full 16 KiB tool results (about 13,100 tokens) exceed the 12,000-token
  input cap, and compaction drops only older outputs. Bound the current turn's outputs.
- 21.11f: sessions near $0.10 use the whole $2 of two months in 20 sessions and leave
  nothing for the injection suite's real calls on the same $1 line. Set the session
  budget or the suite's real-call count before the first paid call.

## Acceptance record: 0040, 0041 and 0042 (Accepted 2026-12-13, design stage)

Design acceptance only. The owner answered "Accept all three" to a prompt on
2026-12-13; the main session relayed it. The same answer allows the acceptance to be
recorded in the PR that adds the three ADRs, not in a separate PR as the rule above
says. The main session merges it when CI is green.

### Design decisions

- SolidJS, our own components with Kobalte primitives and keyboard tests. Gave up:
  React, and Dependabot security updates for JavaScript under a Bun workspace.
- React is retired only at parity of the three screens. Gave up: one front end for a
  time.
- Terminal client first (OpenTUI, line-CLI fallback); a $1 developer mode on an
  unevaluated model. Gave up: "only evaluated models answer", in that mode only.
- The server core may start on the fake model before `cerberus_core` and the E1 report;
  no real model call before 20.2, 21.11b and the other gates. Gave up: the ADR 0039
  order.
- No desktop and no Rust until a trigger. Gave up: both for now.

### Evidence

| Claim | Evidence | State |
|---|---|---|
| Owner decision | "Accept all three", 2026-12-13 (relayed by the main session) | done |
| Opus plan | `docs/plans/2026-12-13-frontend-solid-tui.md`, 2026-12-13 | ran |
| Opus review of the three written records | waived by the owner | not run |
| Plan claims | checked against the repository, npm, and GitHub and Bun docs; corrections are in each ADR's Context | read, not run |
| Solid under Trusted Types, OpenTUI, Bun controls, keyboard tests, prices, role state in AWS, hours | see "Acceptance evidence" in each ADR | not tested (U) |
| Clients, developer mode, parity, removal | 21.11a, 21.13 to 21.19 | not built |

### Note, 2026-12-17: React app retired (21.19)

| Claim | Evidence | State |
|---|---|---|
| Client core, web screens, parity, removal, image switch | PRs #347, #348, #349, #350, #351, #352 and PR C (`console/app` deleted); image 211.7 MB, owner accepted (#356) | done, 2026-12-17; the owner's look at `make app-web` is pending for 21.17 and 21.18 |
| Developer mode | 21.16 | not built |

- Evidence only. The Decision text of ADR 0040 is not edited. Leftovers are listed in `console/web/README.md`.

## Acceptance record: 0043 (Accepted 2026-12-23, design stage)

Design acceptance only. The owner answered "Accept ADR 0043 and build 21.20g first" on 2026-12-23; the main session relayed it. The Decision text is not edited.

Update 2026-12-20: the 21.20 steps are tracked in Phases.md; the landing builder parses them (make verify).

Built under ADR 0043 before acceptance: 21.20a #385, 21.20b #387, 21.20c #393, 21.20d #392, 21.20e #398, 21.20f #424, #428, #429, #430, 21.20h #402, 21.20i #404, 21.20j #407, #412, #416, 21.20k #411, #415, #422, 21.20n #400 and #401 (latency sidecar #389), 21.20o #423, 21.20p #434, #435, #436, 21.20q #438 and #439.

Not built: 21.20g (next), 21.20l and 21.20m (wait for the model gates; 21.20m also needs its own decision record), the scope switch (D3).

| Claim | Evidence | State |
|---|---|---|
| Owner decision | "Accept ADR 0043 and build 21.20g first", 2026-12-23, relayed by the main session | accepted (design) |
| Owner goal and answers 1 to 3 | owner prompts of 2026-12-19; quoted in ADR 0043 | recorded |
| Clean-room idea source | OpenCode, named in the parity plan, "Idea source" (2026-12-21); ideas only | recorded; no code comparison (U) |
| Threat-model rows 28, 32, 33, 34 | `docs/security/console-threat-model.md`, `make threat-model-check` | rows exist; row 35 does not exist (U) |
| No real model call | none in any 21.20 step | no real-model run exists (U) |
| Scope switch and gated functions | not built | not built |

## Proposed record: 0044 (Proposed 2026-12-20, design stage)

Not Accepted. The owner decides acceptance. Nothing is built: no framework, no dependency and no model call. The three owner defaults in ADR 0044 are taken until the owner changes them. No Phases.md row is added.

| Claim | Evidence | State |
|---|---|---|
| Owner question of 2026-12-20: framework now or later, one suited to Bedrock and AWS, planned as an ADR | owner prompt of 2026-12-20, relayed by the main session; quoted in ADR 0044 | recorded |
| Owner approval words: "Plan it and add an ADR in a separate lane" | owner, 2026-12-20 | recorded |
| Three owner defaults: spike cap $0.50 for its month; stage 0 may run before the E1 report; investigator going live is not a trigger | plan, "Owner words and defaults" | defaults; the owner confirms or changes them |
| No LangChain, LangGraph, LangSmith or Strands import in the repository | grep, 2026-12-20 | recorded |
| Strands license, dependency tree, Python versions, Region behaviour | stage 0 | not checked (U) |
| AgentCore idle cost; Observability and Evaluations in ca-central-1 | stage 2 | not checked (U) |
| Web facts on Strands and AgentCore | the plan's web read, 2026-12-20 | not re-read for this ADR |

## Accepted record: 0049 (Accepted 2026-12-27, design stage)

Accepted by the owner ("I accept", 2026-12-27). Nothing is built yet: no Rust code, no toolchain, no CI job and no model call. Amends 0042 D2 by name only.

| Claim | Evidence | State |
|---|---|---|
| Owner words of 2026-12-27: Rust for Cerberus Console, or Rattle; answer "Start 1" | the plan, section 1; quoted in ADR 0049 Context | done 2026-12-27 |
| Owner answers 1 to 4 (amend 0042 D2; strict local verify; zero crates; stage 1 at 1,000,000 cases) | the plan, section 10; ADR 0049 "Owner answers" | done 2026-12-27 |
| Opus plan | [the plan](plans/2026-12-27-rust-core-differential-oracle.md) | done 2026-12-27 |
| 0042 D2 amendment line | `docs/adr/0042-console-desktop-and-rust.md`, Status | done 2026-12-27 (this PR) |
| Rattle facts (research preview, sources) | ADR 0049 Context, F14 | not checked; the source URLs were not checked (U) |
| Rust stable version and rustup on `ubuntu-latest` | a CI run in 20.11b | done 2026-12-27: rustup is preinstalled and the pinned toolchain 1.101.0 installs (the `rust-oracle` job passed, #517) |
| Sonnet review of ADR 0049 | review of the written record | done 2026-12-27 (CHANGES; nine findings applied) |
| Owner acceptance of ADR 0049 | owner word | done 2026-12-27 |
| Amendment 1 (2026-12-30): stage 2 (the seal, the caps, the torn-tail heal); owner words "Start from 1 and go on" | ADR 0049, "Amendment 1" block | recorded 2026-12-30 on the owner's words as a go-ahead ("Start from 1 and go on", after the option list that said an amendment is needed first); there is no separate acceptance of the amendment text, so the owner may still say "I accept" or amend it; the stage 2 evidence is pending until CI shows it |
| Amendment 2 (2027-01-01): the `rust-oracle` job is in `rust-oracle.yml` and runs on a PR only when related files change; owner words "run rust-oracle in CI only when related files change" | ADR 0049, "Amendment 2" block | Accepted by the owner 2027-01-01; the CI run of the new workflow is pending |
| Stage 1 evidence: 1,000,000 cases, zero open differences | CI runs of 20.11b to 20.11e; local report `observability/runs/rust-oracle-2026-12-27.json` | case count met (2026-12-27) and F1, a Python looseness (ledger header with schema 3.0), fixed in this PR with the Rust oracle changed to match ([note](plans/2026-12-27-ledger-header-float-schema.md)); stage 1 done 2026-12-30 (#525 merged, CI report 0 differences, local record `observability/runs/rust-oracle-2026-12-30.json`) |

## Accepted record: 0050 (Accepted 2026-12-30, design stage)

Accepted by the owner ("I accept ADR 0050", 2026-12-30). Phase A is built and tested (T1 to T5, #532 to #540; test phase A, #541 and #544). Review 1 is pending the owner. Phases B and C are not started. The client uses the fake model. Step 21.22 is in Phases.md. Amends 0040 (its bundle-budget note of 2026-12-23, D2 and D3) by name and adds to 0041 within D5. The threat-model rows are planned in the ADR, not in the threat model file.

| Claim | Evidence | State |
|---|---|---|
| Owner words of 2026-12-30: the rejection of the web console; "Go with C, start the design plan" | the plan, section 1; quoted in ADR 0050 Context | done 2026-12-30 |
| Owner answers 1 to 6: answer 1 is the owner's choice of one sign ("Opens on a session"). Answers 3, 4 and 5 were dialog answers: the owner picked the recommended option. Answers 2 and 6 were not asked as dialog questions. They were taken as recommended and the owner did not object. | the plan, section 9; ADR 0050 "Owner answers" | done 2026-12-30 |
| Opus plan | [the plan](plans/2026-12-30-console-product-shell.md) | done 2026-12-30 |
| Status lines in 0040 and 0041 | `docs/adr/0040-console-frontend-stack.md`, `docs/adr/0041-console-terminal-client.md` | done 2026-12-30 (this PR) |
| Target of the 0040 amendment (D2 is "Components" in the file; the bundle budget is a Status note) | the Sonnet review of the record | done 2026-12-30 (the targets were corrected) |
| Sonnet review of this record | review of the written record | done 2026-12-30 (CHANGES; six findings applied) |
| Owner says "I accept" | owner word | done 2026-12-30 ("I accept ADR 0050") |
| Slices T1 to T5 with Review 1; W0 to W2 with Review 2; W3 to W8, and Review 3 | evidence per slice in ADR 0050, "Acceptance evidence" | T1 to T5 done (#532, #535, #534, #540, #539); Review 1 pending the owner. W0 done (#533); W1 to W8, Review 2 and Review 3 pending |
| Owner words of 2026-12-30: three phases and three owner reviews (Amendment 1) | the plan, section 7 "Phases and reviews (Amendment 1)"; ADR 0050 D7 "Amendment 1" | done 2026-12-30 |

## Proposed record: 0024 amendment 1 (Proposed 2026-12-30)

Not Accepted. The owner decides acceptance ("I accept" for this text). Nothing is built. The amendment is inside ADR 0024 (no new ADR number), so ADR 0024's Status carries the one line and no "Amended by" line. The plan stub is [the plan](plans/2026-12-30-mask-bare-account-numbers.md). Finding F-9 comes from the Phase A test phase of ADR 0050.

| Claim | Evidence | State |
|---|---|---|
| Owner dialog answer of 2026-12-30: "Mask bare 12-digit numbers only (recommended)" | ADR 0024 "Amendment 1 (2026-12-30)", Context | recorded 2026-12-30 |
| Rule 4 masks a bare run of exactly 12 digits (no digit on either side); ARN rule unchanged | ADR 0024 "Amendment 1 (2026-12-30)", Decision | proposed |
| Owner choice O1: also mask the dashed 4-4-4 form (open; the review recommends it) | ADR 0024 "Amendment 1 (2026-12-30)", Summary for the PR | open |
| The Rust oracle and its corpus do not change (the `account` rule already matches) | `rust/cerberus-core/src/mask.rs`; the amendment, "Where it applies" | recorded (no code change) |
| Sonnet security review of the amendment text | review record | pending |
| Owner says "I accept" for the amendment text | owner word | pending |
| Slices S1 to S3 (Python, client-core, TUI and web tests) | per-slice evidence | pending |
| Threat model rows 47 and the sanitiser rows updated | `docs/security/console-threat-model.md` | pending |

## Proposed record: 0051 amendment 1 (Proposed 2027-01-01)

Not Accepted. The owner decides acceptance ("I accept" for this text). The choice of the option is not that acceptance. The amendment is inside ADR 0051 (no new ADR number). The plan is [the plan](plans/2027-01-01-adr-0051-amendment-1.md).

| Claim | Evidence | State |
|---|---|---|
| Owner chose the option on 2027-01-01 | ADR 0051 "Amendment 1 (2027-01-01)", Context | done 2027-01-01 |
| The two servers start in the cerberus scope with Ollama enabled | `console/tests/test_service.py`, `console/tests/test_standalone.py`, #577 | done 2027-01-01 |
| Opus plan | [the plan](plans/2027-01-01-adr-0051-amendment-1.md) | done 2027-01-01 |
| Review of the amendment text | review record | pending |
| Owner says "I accept" for the amendment text | owner word | pending |
| Rules 4 to 6 in code and tests | the S5b2 PR | pending |
