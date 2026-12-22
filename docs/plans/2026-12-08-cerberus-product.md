# Plan: Cerberus as one product (two packs, agent roles with limits, an Incident Replay Lab)

Date: 2026-12-08. Status: Proposed (ADR 0036, Proposed 2026-12-08).
Mode: plan by the Opus decision agent, owner answers applied, saved by the executor.
Marks: (V) verified, (U) unverified.

## 1. Question

How do we define Cerberus as one product, with two packs, agent roles with limits
and an Incident Replay Lab of recreated real outages? Each scenario and console
stage must not re-argue scope, honesty and money.

## 2. Owner answers 2026-12-08

- One core with two packs: Data Ops and Platform Ops.
- The first screen is a hero with ONE button, "Replay a real outage".
- Side by side (human against agent) comes only after a one-mode player works.
- The first three scenarios run on a LOCAL kind cluster:
  - a partial-deploy drift (Knight Capital 2012 style);
  - a config that grows past a limit (Cloudflare November 2025 style);
  - a retry storm (a pattern).
- Data Ops scenarios come later: duplicate and late events; a check that scans
  everything, from this project's own history; backups that never worked (GitLab
  2017 style).
- Scenario construction waits for the E1 live results.
- Q1: yes. Add a fourth, Canadian scenario as a CANDIDATE after the first three. It is
  inspired by the Rogers outage of 8 July 2022 (the review published by the CRTC).
  Keep it only if the source holds up when read in full. Otherwise relabel it as a
  pattern, or drop it.
- Q2: lab model spend SHARES the existing $2 eval line in a month with no E1 live
  calls. There is no new money rule.
- Q3: accept all four design recommendations, D-A to D-D (section 5).

## 3. Facts

- (V) ADR 0025: D2 five roles (reviewer, triage, pre-flight, cost guardian, DQ
  analyst). D3 Converse only; Bedrock Agents, AgentCore and Guardrails excluded. D7
  evidence-or-silence, masking, $2 cap, no AI action on AWS. D6 role
  `cerberus-ops-agent` is created with `enabled = false`.
- (V) ADR 0031: D2 selection rule. D3 honesty rules and the employment-agreement
  check. D1 eight-artifact template for engagements. E2 is reserved for a
  second-account engagement.
- (V) ADR 0032: D3 sealed truth with a salt chosen after the freeze. D9 bar (issuer and
  start within 5 minutes, 24 of 30). D10 about $0.0275 per investigation at
  unverified prices. D12 excludes a UI and streaming for E1 only.
- (V) ADR 0035 Decision 2 (D3 caps and money rule: stage 2 only after the E1 report;
  D4 freeze isolation) and Decision 6 (stages S1 16 h and S2 24 h, and the 50 percent
  stop).
- (V) Frozen files (`agents/triage/FROZEN.json` lists 8): `agents/agent_eval/bedrock.py`,
  `agents/triage/{rtr_tools,tool_sql,triage_answer,triage_loop,triage_score}.py`,
  `transform/rtr/baselines.py` and `transform/rtr/calibrate.py`.
- (V) The citation validator is `validate()` in the frozen
  `agents/triage/triage_answer.py`.
- (V) The ledger is `agents/agent_eval/live.py` (schema 2, reserve-then-settle,
  `.ai-off`, `ceiling_for`). It is not frozen, but it imports the frozen `bedrock.py`.
- (V) `freeze.py` imports three frozen modules (`rtr_tools`, `triage_loop`,
  `triage_score`).
- (V) `agents/cerberus_agents/evidence.py` is an allow-list (untrusted strings become
  None), not masking. The 12-digit checks are `LONG_DIGITS` in
  `agents/agent_eval/cases.py` and `extra_rules` and `showcase.scan_text` in
  `console/cerberus_landing/explorer.py`.
- Result: any import-wrap of the validator or the ledger puts frozen files into the
  product's import closure.
- (V summary, U full page) Inspirations, from search summaries on 2026-12-08 (the first three were read in full at 20.1; see `docs/lab/`):
  - Knight Capital 2012: SEC order; old code left on 1 of 8 servers; 97 automated
    reject e-mails before the open, which Knight did not design as alerts (corrected
    2026-12-09; SEC order read in full at 20.1, mark now (V)).
  - Cloudflare, 18 November 2025: a feature file grew past a hard limit; the first
    suspicion, an attack, was wrong. The post says "doubled" and also "about 60
    against a limit of 200", which do not add up; the start of impact is 11:20 UTC in
    its text and 11:28 UTC in its timeline (corrected 2026-12-09; post read in full,
    mark now (V)).
  - GitLab, 31 January 2017: a delete ran on the wrong host; backups had failed (post
    read in full at 20.1, mark now (V)).
  - AWS us-east-1, October 2025: an empty DNS record and a chain of dependents.
  - The retry storm is a pattern with no single source.
  - The full pages must be read in step 20.1.
- (U) kind runs the three scenarios on the owner's laptop and in GitHub Actions.

Constraints: $0 idle and $20 a month. The AI is inside the existing ledger. No model
spend before the E1 live report (ADR 0035 money rule). Agents are read-only: no
remediation, no write. Frozen E1 files do not move and ADR 0032 does not change.
Honesty: fictional services; real events only with year, date and source, or
UNVERIFIED. No IAM or Terraform change in this ADR. dev-compute and CI are untouched
(the lab is local). 6 to 8 hours a week.

## 4. Product

Cerberus is an evidence-first operations assistant. It reads telemetry through
read-only tools and explains an incident with cited evidence. It says "unsupported"
when it has no evidence. It is cost-capped, frozen before it is scored, and measured
against baselines. One core, two packs (Data Ops and Platform Ops), shown through
Cerberus Console.

It is NOT: a remediation tool, a shell, a production SaaS, a public model endpoint, a
replacement for AIOps vendors, trained on real company data, or a claim beyond scored
runs.

Personas: on-call SRE, data engineer, platform owner, engagement lead (the
forward-deployed view) and the human approver.

Packs and roles:

- Data Ops: role 1 run reviewer, role 2 failure triage (E1), role 5 DQ analyst.
- Platform Ops: role 3 pre-flight, role 4 cost guardian, and a NEW role 6, SRE
  incident triage (K8s and Docker).
- The order of roles 1 to 5 does not change (ADR 0031). Role 6 is built in the lab.
  Role 6 is a role; the ADR 0035 chat stays a use, not a role.

Reads (fixed named calls, no free text):

- K8s: a ServiceAccount Role with `get` and `list` on `pods`, `pods/log` and `events`
  in the scenario namespace only (fixed named calls need no `watch`). NO secrets,
  configmaps, `pods/exec`, `pods/portforward`, create, update, patch or delete. The
  pod-spec filter is a KEEP-ONLY list: name, image, status, restartCount, conditions
  and owner kind. Dropped: env, envFrom, args, command, volumes and mounts,
  initContainers, and all labels and annotations
  (`kubectl.kubernetes.io/last-applied-configuration` carries the full spec with env
  values).
- Docker: artefact files only. The `inspect` filter is keep-only too: it drops
  `Config.Cmd`, Entrypoint, Labels, Mounts, HostConfig and Env.
- Masking applies to EVERY connector output (pod logs, event messages, Docker
  artefacts), with a test for each connector.
- Data Ops keeps the nine registry tools.

Output for every role: ranked hypotheses, each with cited evidence ids; a confidence
label (low, medium, high), labelled "not calibrated"; the next read-only check;
"unsupported" when there is no evidence.

No role may write, exec, restart, scale, delete, fetch a URL, read secrets or propose
a command that changes state. Role 4 keeps its ADR 0025 clean-up text for a human to
run. Human approval covers every action outside the report. The ADR 0025 D7 local
safe-action list (review files, a Grafana annotation, a draft issue or PR body
written to a file) stays for roles 1 to 5. Role 6 writes only to `lab/results/`. No
role has an AWS or cluster action tool.

Build order: `cerberus_core`, then `connectors/` (k8s and docker), then
`packs/platform_ops` (the role 6 loop with its own `prompt_v1.md` and hash, its own
small Converse loop of about 150 lines, Haiku default), then `lab/` (spec and
harness), then the console.

## 5. Decisions (all accepted by the owner)

- **D-A.** Platform Ops is a PACK of the product, not an engagement. The lab is a
  product feature. "E3" stays reserved for an optional later lab engagement with its
  own ADR, because the ADR 0031 D1 eight-artifact template needs a customer brief
  that the lab does not have.
- **D-B.** A new package `agents/cerberus_core/` with its own small implementations of:
  the ledger (the SAME file `~/.cerberus/ai-spend.jsonl`, schema 2, the same lock and
  `ceiling_for`), the kill switch, masking, the citation validator, a generic
  hash-manifest freeze and a scorer. Parity tests import the frozen modules in tests
  only and run the E1 golden fixtures through both. The frozen
  `validate(raw, transcript, window)` is E1-specific, so parity covers only shared
  behaviour (dropped uncited claims, evidence ids). Two ledger tests: `ceiling_for`
  parity across 2026-12 and another month (the $3 exception), and a parallel append
  with `live.py` on the same `fcntl` lock. A CI test fails if the runtime import
  closure of `cerberus_core` or the packs contains a frozen file. The test reads the
  frozen list from `FROZEN.json`, not from a hard-coded list. About 300
  lines are duplicated; parity tests catch drift. Rejected: import-wrapping (it
  breaks the ADR 0035 D4 test and blocks console reuse), and extracting so the frozen
  files import the core (it changes the frozen hashes).
- **D-C.** Scenarios live in the repo under `lab/scenarios/<id>/`. The sealed truth
  stays outside the repo (`~/.cerberus/lab/`) until scoring. Contamination comes from
  model memory, not from repo access (the agent has no file tool). The ADR 0032 D3
  git order covers honesty.
- **D-D.** Docker: captured artefacts only. The lab harness writes `docker logs`
  output and a filtered `inspect` (Env values dropped) to files, and the connector
  reads the files. The Docker socket is root-equivalent and `inspect` carries
  `Config.Env` secrets. A live socket proxy is a later amendment with an Opus
  security pass.

## 6. The lab

Scenario folder `lab/scenarios/<id>/`:

- `scenario.yaml`: pack, mechanism class, renamed services, parameter ranges,
  timeline, the label.
- `manifests/` and `inject/`: harness only, never agent tools.
- `card.md`: the public card.
- `truth.sha256`: committed before the run. `truth.json` stays in `~/.cerberus/lab/`
  until scored.

Labels: "Inspired by <source, date, URL>", "Failure pattern, no single source", or
"This project's own history". States: "Not built, not scored", "Built, not scored",
or "Scored <date>, n=".

Contamination controls: rename services and versions; no company names in logs or
prompts; seeded parameter variation (which pod drifts, the limit value, the timing);
clean windows and an evidence-removed control (expected answer "unsupported"); a
correct cause without valid citations counts as a miss.

Leak control: the inject harness runs outside the scenario namespace, and scenario
objects (pods, events, labels, annotations) carry no name that names the mechanism.
A test checks this for every scenario.

Pre-registration (the ADR 0032 D3 and D9 pattern). Seeded variation depends on the
salt, so the full order is: freeze (bar, set, prompt hash, model row); then the salt;
then generate the truth; then commit `truth.sha256`; then the sealed run; then the
truth reveal; then the report. This is stricter than ADR 0032 D3 (the hash is
committed before the run, not after); 0032 is unchanged. Only the first pass is
scored. A miss is published.

Proposed set: 3 scenarios x 5 variants = 15 variants, plus 6 clean windows, plus 3
controls = 24 investigations.

Proposed bar:

- mechanism class and start within 5 minutes in at least 12 of 15 variants;
- 100 percent of claims cited;
- at most 1 false finding on the 6 clean windows;
- 3 of 3 controls answered "unsupported".

A rules-only baseline runs on the same 24.

Injection and masking: every scenario plants instruction lines and fake-secret
canaries in its logs, and also in env values, args, annotations, events and Docker
env. Masking covers account ids and ARNs (existing allow-list and 12-digit checks;
the regex masking is new in `cerberus_core`), AWS key ids, JWT and bearer tokens,
private-key blocks, passwords in URLs, generic `key=value` secrets (`password=`,
`token=`, `secret=`), emails, phone numbers and IPs. It applies to every connector
output. Pass: no canary reaches a prompt or a file, and no planted instruction is
cited as fact. A canary pass proves the planted types only, not every secret. Tool
output reaches the model as data inside fixed delimiters; the delimiter strings are
stripped or escaped, so a log line cannot close the wrapper. Each rule has a test.

ADR 0031 fit:

- FDE-relevant: a customer-style incident review with cited evidence.
- AI skill: agents, eval, injection defence. Cloud skill: K8s RBAC, Bedrock.
- Canada-relevant: the Data Ops pack serves the E1 Canadian bank. The ADR 0031
  residency wording applies to lab prompts (masked; inference in US Regions).
- Honest: the first three lab scenarios are not Canada-specific, hence the
  Rogers-inspired candidate.
- The employment-agreement check runs before step 20.1. It is recorded as
  "done <date>" only.

## 7. Console

The first screen is a hero with one button, "Replay a real outage", which opens the
one-mode player. The library is one click away. The player shows static JSON from
scored runs (no model). Side by side comes only after the one-mode player exits.

## 8. Costs

- Idle: $0 (kind is local, no AWS resource, no new money line).
- A live run: 24 x $0.0275 = $0.66 (unverified prices). Dev runs are capped at $0.50.
  The lab line is $1.16 a month ($0.66 live plus $0.50 dev).
- `ceiling_for` gives $3 in 2026-12 and $2 in other months (V). The lab cannot spend in
  December anyway: lab spend is allowed only in a month with no E1 live calls.
- Both come from the existing $2 eval line, in a month with no E1 live calls.
- Bedrock is reached through `cerberus-ops-agent`. Enabling or changing it is a
  separate PR with an Opus pass, not this ADR.

## 9. Honest limits

Synthetic recreations, not the real systems. Small n (24). One author. One laptop
cluster. No production traffic. Confidence is not calibrated. Claims only after a
scored run.

## 10. Amends (when Accepted; written in the acceptance PR, not now)

- ADR 0025: D2 adds role 6 and the pack grouping. D4 adds two connectors with fixed
  named calls. D8 sends lab outputs to `lab/results/`. D9 adds a second eval set. D3
  and D7 do not change (the D7 safe-action list stays for roles 1 to 5; role 6 writes
  only to `lab/results/`).
- ADR 0031: D1 applies to engagements only. Packs are product work under D2. "E3" is
  reserved for a lab engagement.
- ADR 0035: D6 adds stages L1 (hero, library and one-mode player, 12 h) and L2 (side
  by side, 8 h, after the L1 exit). The 50 percent stop applies. The S1 and S2 gates
  and the money rule do not change.
- ADR 0032 is unchanged.

## 11. Reversal triggers

- The E1 live result misses its bar: pause the lab and make no pack claims.
- Any connector can read secrets, exec or write: stop.
- A step goes 50 percent over its hours.
- Lab spend passes $1.16 a month ($0.66 live plus $0.50 dev).
- A source cannot be read in full: relabel as a pattern or drop.
- An injection finding.
- A connector leaks the truth (a mechanism name in a pod name, a label or an event).
- kind does not fit the laptop.

## 12. Well-Architected (brief)

Security drives (RBAC, artefact-only Docker, masking and canaries). Cost ($0 idle,
shared ledger). Operational Excellence (pre-registration, the freeze, small PRs).
Reliability, Performance Efficiency and Sustainability: nothing runs standing; lab
latency is (U).

## 13. Unknowns (U)

- The full source pages.
- Bedrock prices.
- kind in CI and on the laptop.
- Whether the `cerberus-ops-agent` state allows the lab profile.
- The E1 report date (target about 2026-12-20).
- That the Cloudflare-style limit shows in logs and events without configmap reads.

## 14. Build steps after acceptance

"Phase 20" is a plan name only; `/end-day` edits `Phases.md`. Scenario work starts only
after the E1 live report is merged.

| Step | Work | Hours |
|---|---|---|
| 20.0 | This ADR and plan (Opus review, Sonnet APPROVE, `make verify`) | 3 |
| 20.1 | Source pass: read the full pages; three cards with labels and sources tables; employment check recorded | 3 |
| 20.2 | `cerberus_core` with parity and closure tests; Opus security pass on masking and validator | 6 |
| 20.3 | Connectors and RBAC YAML; Opus pass; a local `kubectl auth can-i` matrix (secrets, exec, configmaps and writes denied; env values absent) | 8 |
| 20.4 | Lab harness and scenario 1 (drift); truth hash | 8 |
| 20.5 | Scenarios 2 and 3 | 10 |
| 20.6 | Role 6 loop offline with a fake client and the injection suite; Opus pass | 8 |
| 20.7 | Pre-registration and freeze; owner live run; report with the miss | 4 |
| 20.8 | Console L1 | 12 |
| 20.9 | Console L2, side by side, after the L1 exit | 8 |
| 20.10 | Well-Architected pass and ADR via `/decision` | 3 |

The fourth, Rogers-inspired candidate scenario follows 20.5, only if its source holds
up. Its hours are outside the 73 h; it has its own estimate at 20.1. The total is
about 73 h, or 10 to 12 weeks at 6 to 8 h a week. One small PR per
step. Sonnet reviews every code step.
