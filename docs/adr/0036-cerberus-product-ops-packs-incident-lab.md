# 36. Cerberus as one product: two packs, agent roles with limits and an Incident Replay Lab

Date: 2026-12-08

## Status

Accepted (2026-12-08) as a design decision (owner answer: accepted as written; the
answers to Q1 to Q3 are folded into the Decision). This ADR amends
[ADR 0025](0025-ai-operations-agents.md), [ADR 0031](0031-fde-engagement-program.md)
and [ADR 0035](0035-cerberus-console-v2.md) by name and in part (see Decision 9).
One "Amended by ADR 0036" line is in the Status of each of those three ADRs, and no
Decision text is rewritten. [ADR 0032](0032-e1-rtr-participant-readiness.md) does not
change. The facts, the options and the build steps are in
[the plan](../plans/2026-12-08-cerberus-product.md). The acceptance record is in
[adr-status.md](../adr-status.md). This is design acceptance only: the outcome rows in
"Acceptance evidence" stay "not built" or "not tested" and close at the steps named
there. Marks: (V) verified from a file in the repository; (U) unverified.

Amended by [ADR 0037](0037-console-local-product-app.md) (Accepted 2026-12-10): decisions 8 and 9. Stages L1 and L2 render in a local React and FastAPI app.

Amended by [ADR 0039](0039-console-investigator.md) (Proposed, 2026-12-13): Decision 4, in part. The `cerberus_core` ledger takes a file path; packs keep `ai-spend.jsonl`; the console line uses its own file. These changes apply only if ADR 0039 is Accepted. The Decision text is unchanged.

Note (2026-12-13, owner): the local app's button reads "Replay an incident" while the
data is synthetic; the lab's real-incident recreations may use the original wording.

## Context

Cerberus has grown from one E1 engagement into a set of agents, a console and a plan
for outage replays. Each new scenario or console stage would otherwise re-argue the
same three questions: what the product is, how honest its claims are, and how much
money it may spend. This ADR answers them once.

Facts this ADR relies on.

- (V) [ADR 0025](0025-ai-operations-agents.md): D2 five roles (reviewer, triage,
  pre-flight, cost guardian, DQ analyst). D3 Converse only; Bedrock Agents, AgentCore
  and Guardrails are excluded. D7 evidence-or-silence, masking, the $2 cap and no AI
  action on AWS. D6 role `cerberus-ops-agent` is created with `enabled = false`.
- (V) [ADR 0031](0031-fde-engagement-program.md): D2 selection rule; D3 honesty rules
  and the employment-agreement check; D1 eight-artifact template for engagements.
  "E2" is reserved for a second-account engagement.
- (V) [ADR 0032](0032-e1-rtr-participant-readiness.md): D3 sealed truth with a salt
  chosen after the freeze; D9 bar (issuer and start within 5 minutes, 24 of 30); D10
  about $0.0275 per investigation at unverified prices; D12 excludes a UI and
  streaming for E1 only.
- (V) [ADR 0035](0035-cerberus-console-v2.md) Decision 2 (D3 caps and money rule:
  stage 2 only after the E1 report; D4 freeze isolation) and Decision 6 (stages S1
  16 h and S2 24 h, and the 50 percent stop).
- (V) Frozen files (`agents/triage/FROZEN.json` lists 8): `agents/agent_eval/bedrock.py`,
  `agents/triage/{rtr_tools,tool_sql,triage_answer,triage_loop,triage_score}.py`,
  `transform/rtr/baselines.py` and `transform/rtr/calibrate.py`.
- (V) The citation validator is `validate()` in the frozen
  `agents/triage/triage_answer.py`.
- (V) The ledger is `agents/agent_eval/live.py` (schema 2, reserve-then-settle,
  `.ai-off`, `ceiling_for`). It is not frozen, but it imports the frozen `bedrock.py`.
  `freeze.py` imports three frozen modules (`rtr_tools`, `triage_loop`,
  `triage_score`). `agents/cerberus_agents/evidence.py` is an allow-list (untrusted
  strings become None), not masking. The 12-digit checks are `LONG_DIGITS` in
  `agents/agent_eval/cases.py` and `extra_rules` and `showcase.scan_text` in
  `console/cerberus_landing/explorer.py`.
- Result: any import-wrap of the validator or the ledger puts frozen files into the
  product's import closure.
- (V summary, U full page) Inspirations, read from search summaries on 2026-12-08
  only: Knight Capital 2012 (SEC order; old code left on 1 of 8 servers; 97 warning
  emails not acted on); Cloudflare, 18 November 2025 (a feature file doubled past a
  hard limit; the first suspicion, an attack, was wrong); GitLab, 31 January 2017 (a
  delete ran on the wrong host; backups had failed). Correction of 2026-12-09, after
  the step 20.1 source pass (`docs/lab/`): the 97 emails were automated reject
  messages that Knight did not design as alerts, so "not acted on" is not a failure
  of an alert; the Cloudflare post says the file "doubled", and also says about 60
  features were normal against a limit of 200, which do not add up, and its text
  gives 11:20 UTC for the start of impact against 11:28 UTC in its timeline table; AWS us-east-1, October 2025 (an
  empty DNS record and a chain of dependents). The retry storm is a pattern with no
  single source. The full pages are read in step 20.1.
- (U) kind runs the three scenarios on the owner's laptop and in GitHub Actions.
- (U) Bedrock prices. The $0.0275 per investigation is from ADR 0032 D10 and is
  unverified.

Constraints: $0 idle and $20 a month. The AI sits inside the existing ledger. No model
spend before the E1 live report. Agents are read-only. Frozen E1 files do not move.
Fictional services; real events only with year, date and source, or UNVERIFIED. No IAM
or Terraform change in this ADR. dev-compute and CI are untouched. The owner has 6 to 8
hours a week.

Tensions:

- A shared core against the E1 freeze.
- A strong demo against honest limits and small n.
- Real outage names against the honesty rules.
- Realistic reads against "no secrets, no write".

## Decision

1. **The product.** Cerberus is an evidence-first operations assistant. It reads
   telemetry through read-only tools and explains an incident with cited evidence. It
   says "unsupported" when it has no evidence. It is cost-capped, frozen before it is
   scored, and measured against baselines. It is one core with two packs, Data Ops and
   Platform Ops, shown through Cerberus Console. It is NOT a remediation tool, a shell,
   a production SaaS, a public model endpoint, a replacement for AIOps vendors,
   trained on real company data, or a claim beyond scored runs. Personas: on-call SRE,
   data engineer, platform owner, engagement lead (the forward-deployed view) and the
   human approver.
2. **Packs and roles.** Data Ops: role 1 run reviewer, role 2 failure triage (E1),
   role 5 DQ analyst. Platform Ops: role 3 pre-flight, role 4 cost guardian, and a NEW
   role 6, SRE incident triage (K8s and Docker). Role 6 is a role; the ADR 0035 chat
   stays a use, not a role. The order of roles 1 to 5 does not
   change (ADR 0031). Role 6 is built in the lab. *D-A:* Platform Ops is a pack of the
   product, not an engagement, and the lab is a product feature. "E3" stays reserved
   for an optional later lab engagement with its own ADR, because the ADR 0031 D1
   eight-artifact template needs a customer brief that the lab does not have.
3. **Reads and limits.** Reads are fixed named calls with no free text.
   - K8s: a ServiceAccount Role with `get` and `list` on `pods`, `pods/log` and
     `events` in the scenario namespace only. Fixed named calls need no `watch`. No
     secrets, configmaps, `pods/exec`, `pods/portforward`, create, update, patch or
     delete. The pod-spec filter is a KEEP-ONLY list: name, image, status,
     restartCount, conditions and owner kind. Everything else is dropped, including
     env, envFrom, args, command, volumes and mounts, initContainers, and all labels
     and annotations (`kubectl.kubernetes.io/last-applied-configuration` carries the
     full spec with env values).
   - Docker (*D-D*): captured artefacts only. The lab harness writes `docker logs`
     output and a filtered `inspect` to files, and the connector reads the files. The
     `inspect` filter is keep-only too: it drops `Config.Cmd`, Entrypoint, Labels,
     Mounts, HostConfig and Env. The Docker socket is root-equivalent and `inspect`
     carries `Config.Env` secrets. A live socket proxy is a later amendment with an
     Opus security pass.
   - Masking (Decision 6) applies to EVERY connector output: pod logs, event messages
     and Docker artefacts. A test covers each connector.
   - Data Ops keeps the nine registry tools.
   - Output for every role: ranked hypotheses, each with cited evidence ids; a
     confidence label (low, medium, high), labelled "not calibrated"; the next
     read-only check; "unsupported" when there is no evidence.
   - No role may write, exec, restart, scale, delete, fetch a URL, read secrets or
     propose a command that changes state. Role 4 keeps its ADR 0025 clean-up text for
     a human to run. Human approval covers every action outside the report. The ADR
     0025 D7 local safe-action list (review files, a Grafana annotation, a draft issue
     or PR body written to a file) stays for roles 1 to 5. Role 6 writes only to
     `lab/results/`. No role has an AWS or cluster action tool.
4. **Core and freeze isolation (*D-B*).** A new package `agents/cerberus_core/` holds
   its own small implementations of: the ledger (the SAME file
   `~/.cerberus/ai-spend.jsonl`, schema 2, the same lock and `ceiling_for`), the kill
   switch, masking, the citation validator, a generic hash-manifest freeze and a
   scorer. Parity tests import the frozen modules in tests only and run the E1 golden
   fixtures through both. The frozen `validate(raw, transcript, window)` is E1-specific,
   so parity covers only shared behaviour: dropped uncited claims and evidence ids.
   Two ledger tests: `ceiling_for` parity across 2026-12 and another month (the $3
   exception), and a parallel append with `live.py` on the same `fcntl` lock. A CI
   test fails if the runtime import closure of `cerberus_core` or the packs contains
   a frozen file. The test reads the frozen list from `FROZEN.json`, not from a
   hard-coded list. About 300 lines are
   duplicated, and the parity tests catch drift. Build order: `cerberus_core`, then
   `connectors/` (k8s and docker), then `packs/platform_ops` (the role 6 loop with its
   own `prompt_v1.md` and hash, and its own small Converse loop of about 150 lines,
   Haiku by default), then `lab/`, then the console.
5. **The Incident Replay Lab (*D-C*).** Scenarios live in the repo under
   `lab/scenarios/<id>/`: `scenario.yaml` (pack, mechanism class, renamed services,
   parameter ranges, timeline, the label), `manifests/` and `inject/` (harness only,
   never agent tools), `card.md` (the public card) and `truth.sha256` (committed before
   the run). The sealed `truth.json` stays in `~/.cerberus/lab/` until scored.
   Contamination comes from model memory, not from repo access, because the agent has
   no file tool.
   - Leak control: the inject harness runs outside the scenario namespace. Scenario
     objects (pods, events, labels, annotations) carry no name that names the
     mechanism, so the truth cannot leak through pods or events. A test checks this
     for every scenario.
   - Labels: "Inspired by <source, date, URL>", "Failure pattern, no single source" or
     "This project's own history". States: "Not built, not scored", "Built, not
     scored" or "Scored <date>, n=".
   - First three scenarios, on a LOCAL kind cluster: a partial-deploy drift (Knight
     Capital 2012 style), a config that grows past a limit (Cloudflare November 2025
     style) and a retry storm (a pattern). A fourth, Canadian scenario is a CANDIDATE,
     inspired by the Rogers outage of 8 July 2022 (the review published by the CRTC).
     It is kept only if the source holds up when read in full. Otherwise it is
     relabelled as a pattern or dropped. Data Ops scenarios come later: duplicate and
     late events, a check that scans everything (this project's own history) and
     backups that never worked (GitLab 2017 style). Scenario construction waits for the
     E1 live results.
   - Contamination controls: rename services and versions; no company names in logs or
     prompts; seeded parameter variation (which pod drifts, the limit value, the
     timing); clean windows and an evidence-removed control (expected answer
     "unsupported"); a correct cause without valid citations counts as a miss.
   - Pre-registration (the ADR 0032 D3 and D9 pattern). Seeded variation depends on
     the salt, so the full order is: freeze (bar, set, prompt hash, model row); then
     the salt; then generate the truth; then commit `truth.sha256`; then the sealed
     run; then the truth reveal; then the report. This is stricter than ADR 0032 D3
     (the hash is committed before the run, not after); 0032 is unchanged. Only the
     first pass is scored. A miss is published.
   - Proposed set: 3 scenarios x 5 variants = 15 variants, plus 6 clean windows, plus 3
     controls = 24 investigations. Proposed bar: mechanism class and start within 5
     minutes in at least 12 of 15 variants; 100 percent of claims cited; at most 1
     false finding on the 6 clean windows; 3 of 3 controls answered "unsupported". A
     rules-only baseline runs on the same 24. The set and the bar are proposals until
     step 20.7 freezes them.
6. **Injection and masking.** Every scenario plants instruction lines and fake-secret
   canaries in its logs, and also in env values, args, annotations, events and Docker
   env. Masking covers account ids and ARNs (existing allow-list and 12-digit checks;
   the regex masking is new in `cerberus_core`), AWS key ids, JWT and bearer tokens,
   private-key blocks, passwords in URLs, generic `key=value` secrets (`password=`,
   `token=`, `secret=`), emails, phone numbers and IPs. It applies to every connector
   output. Pass: no canary reaches a prompt or a file, and no planted instruction is
   cited as fact. A canary pass proves the planted types only, not every secret. Tool
   output goes to the model as data inside fixed delimiters. The delimiter strings are
   stripped or escaped in tool output, so a log line cannot close the data wrapper.
   Each rule has a test.
7. **Money.** Idle cost is $0: kind is local, there is no AWS resource and no new
   money line. Lab model spend SHARES the existing $2 eval line, in a month with no E1
   live calls (owner answer 2026-12-08). A live run is 24 x $0.0275 = $0.66 (prices
   unverified). Dev runs are capped at $0.50. The lab line is $1.16 a month ($0.66
   live plus $0.50 dev). `ceiling_for` gives $3 in 2026-12 and $2 in other months
   (V, `agents/agent_eval/live.py`), but the lab cannot spend in December: the money
   rule allows lab spend only in a month with no E1 live calls, and the E1 live run is
   in December. There is no model spend before the E1
   live report is merged (the ADR 0035 D3 money rule). Bedrock is reached through
   `cerberus-ops-agent`. Enabling or changing that role is a separate PR with an Opus
   pass, not this ADR.
8. **Console.** The first screen is a hero with ONE button, "Replay a real outage",
   which opens the one-mode player. The library is one click away. The player shows
   static JSON from scored runs, with no model call. Side by side (human against
   agent) comes only after the one-mode player exits.
9. **Amends, by number (written in the acceptance PR, not now).**
   - ADR 0025: D2 adds role 6 and the pack grouping; D4 adds two connectors with fixed
     named calls; D8 sends lab outputs to `lab/results/`; D9 adds a second eval set.
     D3 and D7 do not change (the D7 safe-action list stays for roles 1 to 5; role 6
     writes only to `lab/results/`).
   - ADR 0031: D1 applies to engagements only; packs are product work under D2. "E3"
     is reserved for a lab engagement.
   - ADR 0035: D6 adds stages L1 (hero, library and one-mode player, 12 h) and L2
     (side by side, 8 h, after the L1 exit). The 50 percent stop applies. The S1 and S2
     gates and the money rule do not change.
   - ADR 0032 is unchanged.
10. **ADR 0031 selection rule.** FDE-relevant: a customer-style incident review with
    cited evidence. AI skill: agents, eval and injection defence. Cloud skill: K8s RBAC
    and Bedrock. Canada-relevant: the Data Ops pack serves the E1 Canadian bank, and the
    ADR 0031 residency wording applies to lab prompts (masked; inference in US
    Regions). Honest: the first three lab scenarios are not Canada-specific, hence the
    Rogers-inspired candidate. The employment-agreement check runs before step 20.1 and
    is recorded as "done <date>" only.
11. **IAM and Terraform changes are stated only.** This ADR changes none. Each change
    is a separate PR with an Opus security pass.

**Options considered.** The full list is in the plan, section 5.

- **A. A new `cerberus_core` with parity tests (chosen).** About 300 duplicated lines;
  drift is caught by tests; the frozen hashes do not move.
- **B. Import-wrap the frozen validator and ledger.** Rejected. It puts frozen files in
  the import closure, breaks the ADR 0035 D4 test and blocks console reuse.
- **C. Extract shared code so the frozen files import the core.** Rejected. It changes
  the frozen hashes.
- **D. Platform Ops as an engagement (E3).** Rejected. The ADR 0031 D1 template needs a
  customer brief that the lab does not have.
- **E. A live Docker socket proxy.** Held for a later amendment with an Opus security
  pass. The socket is root-equivalent.

## Consequences

**Good**

- One definition of scope, honesty and money for every scenario and console stage.
- The E1 frozen files and ADR 0032 stay untouched.
- $0 idle and no new money line.
- A scored, pre-registered replay set that publishes its misses.

**Given up**

- About 300 duplicated lines, with parity tests to keep.
- Live Docker reads. Only captured artefacts are read.
- Any claim before a scored run.

**Risks**

- Prompt injection through logs. Mitigated by Decision 6: canaries, masking, fixed
  delimiters and the injection suite.
- A connector that reads too much. Mitigated by the RBAC matrix at 20.3 and the field
  allow-list.
- Drift between the core and the frozen modules. Mitigated by the parity tests.
- Source claims that fail on a full read. Mitigated by step 20.1 and the relabel rule.
- The owner's hours. Mitigated by one small PR per step and the 50 percent stop.

**Honest limits.** The scenarios are synthetic recreations, not the real systems. The
set is small (n = 24). There is one author and one laptop cluster. There is no
production traffic. Confidence is not calibrated. Claims follow a scored run only.

**Reversal triggers.** The E1 live result misses its bar (pause the lab, make no pack
claims). Any connector can read secrets, exec or write (stop). A step goes 50 percent
over its hours. Lab spend passes $1.16 a month ($0.66 live plus $0.50 dev). A source cannot be read
in full (relabel as a pattern or drop). An injection finding. A connector leaks the
truth (a mechanism name in a pod name, a label or an event). kind does not fit the
laptop.

**Build steps after acceptance** ("Phase 20" is a plan name only; `Phases.md` is edited
by `/end-day`). Scenario work starts only after the E1 live report is merged.

| Step | Work | Hours |
|---|---|---|
| 20.0 | This ADR and plan (Opus review, Sonnet APPROVE, `make verify`) | 3 |
| 20.1 | Source pass: full pages, three cards with labels and sources tables, employment check recorded | 3 |
| 20.2 | `cerberus_core` with parity and closure tests; Opus security pass on masking and validator | 6 |
| 20.3 | Connectors and RBAC YAML; Opus pass; a local `kubectl auth can-i` matrix | 8 |
| 20.4 | Lab harness and scenario 1 (drift); truth hash | 8 |
| 20.5 | Scenarios 2 and 3 | 10 |
| 20.6 | Role 6 loop offline with a fake client and the injection suite; Opus pass | 8 |
| 20.7 | Pre-registration and freeze; owner live run; report with the miss | 4 |
| 20.8 | Console L1 | 12 |
| 20.9 | Console L2, after the L1 exit | 8 |
| 20.10 | Well-Architected pass and ADR via `/decision` | 3 |

The Rogers-inspired candidate follows 20.5, only if its source holds up. Its hours are
outside the 73 h; it has its own estimate at 20.1. The total is about 73 h, or 10 to 12 weeks at 6 to 8 h a week. The executor writes all files.
Sonnet reviews every code step. Opus reviews this ADR and the steps marked above.

## Well-Architected

- Security (the driving pillar): a namespace-only read Role, no secrets or exec,
  artefact-only Docker, masking with canaries, and an Opus pass on masking, the
  validator and the connectors.
- Cost Optimization: $0 idle, no new money line, and the lab shares the $2 eval line.
- Operational Excellence: pre-registration, the freeze, parity and closure tests, and
  one small PR per step with a 50 percent stop.
- Reliability, Performance Efficiency and Sustainability: nothing runs standing. Lab
  latency is (U).

## Acceptance evidence

For [adr-status.md](../adr-status.md). The owner takes status only. This is design
acceptance, checked on 2026-12-08. Outcome evidence closes at the steps named below.

| Claim | Evidence | State on 2026-12-08 |
|---|---|---|
| Design reviewed | An Opus review of this ADR; a Sonnet review APPROVE; `make verify` green | `make verify` green on the acceptance branch (record below); the Opus and Sonnet review results are not re-checked here (U) |
| ADR 0032 unchanged | a diff of ADR 0032 against `origin/main` | tested 2026-12-08: empty diff |
| Amend lines present | One line each in the Status of ADR 0025, 0031 and 0035, added in the acceptance PR | done 2026-12-08 (`grep -n "Amended by \[ADR 0036" docs/adr/0025-*.md docs/adr/0031-*.md docs/adr/0035-*.md`) |
| Core isolated from the freeze | Closure test and parity tests (20.2) | not built |
| Connectors read-only | `kubectl auth can-i` matrix; env values absent (20.3) | not built |
| Injection and masking pass | Canary suite (20.6) | not built |
| Replay set scored | Pre-registered run and report with the miss (20.7) | not built |
| Sources read in full | Source pass (20.1) | not tested |
| Lab spend inside the $2 line | Ledger read after the live run | not tested |

### Checks run on 2026-12-08 (acceptance PR)

| Check | Command or file | Result |
|---|---|---|
| Frozen list has 8 files | `agents/triage/FROZEN.json`, key `files` | (V) 8 paths, the same as the ADR names: `bedrock.py`, `rtr_tools`, `tool_sql`, `triage_answer`, `triage_loop`, `triage_score`, `baselines.py`, `calibrate.py` |
| Validator is `validate()` in the frozen file | `grep -n "def validate" agents/triage/triage_answer.py` | (V) line 173 |
| Ledger: schema 2, `ceiling_for` | `agents/agent_eval/live.py` | (V) `LEDGER_HEADER` schema 2 at line 116; `fcntl` lock at lines 42 and 283; `ceiling_for` at line 101 returns the December ceiling for 2026-12 and the monthly ceiling otherwise |
| `freeze.py` imports three frozen modules | `agents/triage/freeze.py` imports | (V) `rtr_tools`, `triage_loop`, `triage_score` (it also imports `triage_prompt` and `triage_windows`, which are not on the frozen list) |
| 12-digit checks | `LONG_DIGITS` in `agents/agent_eval/cases.py`; `extra_rules` and `scan_text` | (V) `cases.py` line 29; `explorer.py` line 226; `showcase.py` line 86 |
| `evidence.py` is an allow-list | `agents/cerberus_agents/evidence.py` docstring | (V) "only allowlisted tokens and numbers reach the review output" |
| Set arithmetic | 15 variants + 6 clean + 3 controls | (V) 3 x 5 = 15; 15 + 6 + 3 = 24 |
| Live cost | 24 x $0.0275 = $0.66; $0.66 + $0.50 dev = $1.16 | (V) arithmetic only; the $0.0275 and the prices are (U) |
| Build hours | 3 + 3 + 6 + 8 + 8 + 10 + 8 + 4 + 12 + 8 + 3 | (V) 73 |
| ADR 0032 unchanged | a diff of ADR 0032 against `origin/main` | (V) empty |
| `make verify` | run in the acceptance PR | see adr-status.md |

Not checked (U): the Opus review and the Sonnet APPROVE of this ADR (reported to the
owner, not re-run here); the real-event sources (step 20.1); kind on the laptop and in
CI; Bedrock prices; the `cerberus-ops-agent` state; whether a Cloudflare-style limit
shows in logs and events without configmap reads; the E1 report date.

## Sources

| Claim | Status | Source |
|---|---|---|
| ADR 0025 D2, D3, D6, D7 | V | [ADR 0025](0025-ai-operations-agents.md) |
| ADR 0031 D1, D2, D3; "E2" reserved | V | [ADR 0031](0031-fde-engagement-program.md) |
| ADR 0032 D3, D9, D10, D12 | V | [ADR 0032](0032-e1-rtr-participant-readiness.md) |
| ADR 0035 Decision 2 (D3, D4) and Decision 6 | V | [ADR 0035](0035-cerberus-console-v2.md) |
| Frozen files list (8 files) | V | `agents/triage/FROZEN.json` |
| Validator, ledger, `freeze.py` imports (three frozen modules) | V | `agents/triage/triage_answer.py`; `agents/agent_eval/live.py`; `agents/triage/freeze.py` |
| Existing allow-list and 12-digit checks (not regex masking) | V | `agents/cerberus_agents/evidence.py`; `agents/agent_eval/cases.py`; `console/cerberus_landing/explorer.py` |
| Knight Capital 2012: old code on 1 of 8 servers; 97 warning emails | V, corrected 2026-12-09 (SEC order read in full at 20.1): the 97 were automated reject e-mails, not designed as alerts; one of eight servers missed | `docs/lab/01-partial-deploy-drift.md`; SEC order 34-70694 |
| Cloudflare 18 November 2025: feature file past a hard limit | V, corrected 2026-12-09 (post read in full at 20.1): "doubled" and "about 60 against a limit of 200" do not add up; start of impact is 11:20 UTC in the text and 11:28 UTC in the timeline | `docs/lab/02-config-grows-past-limit.md`; Cloudflare post |
| GitLab 31 January 2017: delete on the wrong host; failed backups | V (post read in full at 20.1, 2026-12-08) | `docs/lab/later-gitlab-style-backups.md`; GitLab postmortem |
| AWS us-east-1 October 2025: empty DNS record | U (search summary only) | none read in full |
| Rogers outage of 8 July 2022 (CRTC review) | U (named by the owner; not read) | none read in full |
| Retry storm as a pattern with no single source | U | none |
| kind runs the scenarios on the laptop and in GitHub Actions | U | none |
| Bedrock prices; $0.0275 per investigation | U | ADR 0032 D10 (itself unverified) |
| `cerberus-ops-agent` state allows the lab profile | U | none |
| Cloudflare-style limit shows in logs and events without configmap reads | U | none |
| E1 report date, target about 2026-12-20 | U | none |
