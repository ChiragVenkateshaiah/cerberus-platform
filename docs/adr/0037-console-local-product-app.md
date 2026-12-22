# 37. Cerberus Console as a local product app: React and FastAPI on 127.0.0.1

Date: 2026-12-10

## Status

Accepted (2026-12-10) as a design decision (owner answer: "Accept"). This ADR
amends [ADR 0024](0024-demo-console.md), [ADR 0035](0035-cerberus-console-v2.md)
(Decisions 1, 2, 4, 5 and 6) and [ADR 0036](0036-cerberus-product-ops-packs-incident-lab.md)
(Decisions 8 and 9) by name and in part (see Decision 11). An "Amended by ADR 0037
(Accepted 2026-12-10)" line is in the Status of each of those three ADRs, and
no Decision text is rewritten. [ADR 0022](0022-live-observability-for-a-recorded-run.md),
[ADR 0027](0027-public-showcase.md), [ADR 0031](0031-fde-engagement-program.md) and
[ADR 0032](0032-e1-rtr-participant-readiness.md) do not change. The facts, the options
and the build steps are in [the plan](../plans/2026-12-10-console-local-app.md). The
acceptance record is in [adr-status.md](../adr-status.md). This is design acceptance
only: code starts at step 21.1. Marks: (V) verified from a file in the repository; (U)
unverified.

Amended 2026-12-11 (Accepted 2026-12-11 as a design decision): step 21.9, security evidence and a
recorded Security checks screen, in the Amendment section at the end. It changes
Decisions 3, 6 and 9 and adds Decisions 13 and 14. The earlier Decision text is unchanged.

Amended by [ADR 0038](0038-console-container-image.md) (Accepted, 2026-12-12): Decisions 3, 5, 6, 9 and 11. The app may run in a container, in container mode and with recorded data only. The Decision text below is unchanged.

Amended by [ADR 0039](0039-console-investigator.md) (Accepted, 2026-12-13): Decisions 1, 5, 6, 7 and 9. A local investigator with a token and POST routes, a CLI client, and step 21.11 in place of step 21.7. The Decision text is unchanged.

Amended by [ADR 0040](0040-console-frontend-stack.md) (Accepted, 2026-12-13): Decisions 1, 2, 3, 4, 9 and 10. SolidJS in place of React, a Bun workspace, and `console/app` frozen until the Solid screens reach parity. The Decision text is unchanged.

Amended by [ADR 0041](0041-console-terminal-client.md) (Accepted, 2026-12-13): Decision 6. The existing commands are also read through a token-checked investigator route. The Decision text is unchanged.

## Context

On 2026-12-10 the owner asked for a more professional demo surface. The backend is hard
to explain to a recruiter or in a LinkedIn post. The owner wants a rich, designed
console, built as a product with a production-level frontend framework, that is started
on the laptop before a demo or a video and calls the Python backend.

Two things make this the right time. Phase 19 stage 1 is live in vanilla JavaScript
(#281, #283, #288). The Phase 20 console stages L1 and L2 (steps 20.8 and 20.9) have no
code yet, so the build target can still change at no cost.

Facts this ADR relies on.

- (V) The console page is vanilla JS: `console/cerberus_landing/static/console.js` has
  1,307 lines, plus `site.js` and `sw.js`.
- (V) CI runs that JS with the runner's own Node. The comment in
  `.github/workflows/code-ci.yml` (lines 273 to 280) says "no setup-node, no npm". The
  repository has no `package.json` and no `.github/dependabot.yml`.
- (V) The local server `console/cerberus_landing/serve.py` binds `127.0.0.1` and sends a
  strict CSP: `default-src 'self'; script-src 'self'; style-src 'self'; ...;
  frame-ancestors 'none'; base-uri 'none'; object-src 'none'`.
- (V) Hostile-data tests exist: `console/tests/hostile.py`, `test_hostile_corpus.py` and
  `test_console_js_scan.py`.
- (V) The ADR 0024 amendment of 2026-11-12 dropped xterm.js. Version 6.0.0 creates
  `<style>` elements at run time, which the CSP blocks. Rule 4 (text only) and the CSP
  stayed (`docs/adr/0024-demo-console.md`, lines 418 to 443). A React UI kit can hit the
  same problem.
- (V) The Python command set has one door: `console/cerberus_console/api.py` `dispatch`.
  It fails closed with fixed SQL (ADR 0024 rules 1 to 6). The tool registry is in
  `agents/cerberus_agents/registry.py`.
- (V) ADR 0035 D1: one POST per turn; token streaming was given up because of API
  Gateway; the console is "not a copy of another product's interface, name, logo or
  wording". D2: a DynamoDB ledger. D3: caps of $0.10 per session, $0.20 per user per
  day, $0.30 global per day and $1 per month. D4: a `console/cerberus_chat` package and a
  freeze-isolation closure test. D5: Cognito group `console-chat`. D6: stages and the S2
  gate on `docs/engagements/e1-rtr/eval-report.md`.
- (V) ADR 0036 D4: masking and the validator for new code live in `agents/cerberus_core/`
  (step 20.2, not built). D8: the first screen is a hero with one button, "Replay a real
  outage". D9 adds L1 (12 h) and L2 (8 h) to ADR 0035 D6.
- (V) Frozen E1 code is listed in `agents/triage/FROZEN.json`. ADR 0032 Decision 8:
  tools return aggregates only.
- (V) ADR 0022 runs local Grafana on `127.0.0.1:3000`, with the admin's static keys
  mounted read-only into a localhost container, and no always-on live demo.
- (U) React 19 is the current major, and shadcn/ui targets React 19 and Tailwind v4. Check
  at scaffold.
- (U) Radix Dialog uses `react-remove-scroll`, which may inject a `<style>` element. This
  is the main CSP risk.

Constraints: $20 a month and $0 idle. The app is a local process with no AWS resource,
and the ADR 0035 D3 chat caps do not change. No Terraform: `dev-compute` and
`dev-standing` are not touched. The ADR must not contradict ADR 0024 rules 1 to 9, ADR
0032 (the freeze, Decisions 8 and 12) or ADR 0027, and the 19.2 gate stays as written.
The owner has 6 to 8 hours a week, and the E1 owner steps come first.

Tensions:

- Product polish against the strict CSP and a small supply chain.
- Live data against a demo that must not fail on the day.
- A local streaming chat against the public edge, which stays one POST per turn.

## Decision

1. **Product and limits.** The local app is the main product. The public serverless edge
   stays a viewer. The app is for the owner only, with no authentication and no write
   path. The ADR 0035 D1 naming and no-copy rule applies: the Claude Code web app is a
   feel reference only, and no layout, wording, name or logo is copied.
2. **Stack.** React 19, Vite, TypeScript, Tailwind, shadcn/ui (Radix), TanStack Query,
   Recharts and Playwright. A FastAPI server lives in `console/cerberus_app/` and the web
   code in `console/app/`. shadcn copies component source into the repository, so each
   part is reviewable and few runtime packages are added. The app has about 12 direct
   runtime dependencies. The exact versions are checked at scaffold (U).
3. **Supply-chain controls.** Commit `package-lock.json`. Install with
   `npm ci --ignore-scripts`. The `.npmrc` sets `ignore-scripts=true`, `save-exact=true`
   and `engine-strict=true`. `.nvmrc` pins the Node LTS version. `actions/setup-node` is
   pinned by commit SHA. CI fails on `npm audit --omit=dev --audit-level=high` and reports
   the full audit. A `jq` check requires that every lockfile `resolved` URL starts with
   `https://registry.npmjs.org/`. Dependabot covers npm, pip and github-actions, weekly
   and grouped, with a cooldown (U: check that the option exists). There is no CDN, and
   the app serves its own fonts. The Python packages (`fastapi` and `uvicorn` without
   extras) are pinned in `console/requirements-app.txt` with `--require-hashes`.
4. **Hostile-data rule.** ESLint `react/no-danger` is an error. A source scan bans
   `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
   `document.write`, `eval` and `new Function` in `console/app/src`. The scan covers
   source only, because react-dom itself contains `innerHTML`. Text reaches the page
   through React children only. There is no markdown renderer, no link built from data and
   no `<img>` from data. The CSP adds `require-trusted-types-for 'script'` if React works
   with it (U: prove it in Playwright).
5. **CSP and loopback hardening.** Keep the `serve.py` CSP and add `font-src 'self'`. If
   Radix injects a `<style>` element, use a per-response nonce on `style-src` (owner
   answer, 2026-12-10). The nonce applies only to the local FastAPI server; the public
   edge CSP stays `style-src 'self'`. `'unsafe-inline'` and `'unsafe-eval'` are never allowed. The Vite
   dev server gets a looser CSP only under `make app-dev`, and the built app is never
   served that way. The server binds `127.0.0.1` only, allows only `127.0.0.1:<port>` and
   `localhost:<port>` in the `Host` header (DNS rebinding), checks `Origin` on POST, uses
   no CORS middleware and returns fixed error bodies as in ADR 0024 rule 3. A CSP
   violation counts as a test failure.
6. **Data modes.** Recorded data is the default: the run-explorer JSON from `explorer.py`
   and the replay JSON of #288, by allowlisted ids. `--live` is opt-in, calls
   `cerberus_console.api.dispatch` (the fixed SQL and commands still apply) and refuses
   long-lived keys: an access key id that starts with `AKIA` is refused, and only `ASIA`
   session keys pass. The `ASIA`-only rule is new in this ADR and is stricter than ADR
   0022, which mounts static keys. Get session keys with `aws sts get-session-token`
   (MFA) or SSO before `make app-live`. There is no new IAM. Live Athena reads cost cents
   (U).
7. **Chat.** The local surface streams with SSE. The public edge stays one POST per turn.
   The chat is built last and keeps the 19.2 gate: the E1 report on `main` plus a dated
   money OK. It needs `agents/cerberus_core` (step 20.2) for masking and the validator.
   The freeze-isolation closure test covers the new server. The chat counts against the
   $1 console line and the ADR 0035 D3 caps through the `cerberus_core` ledger file.
8. **First screen.** The E1 replay is the first screen and takes the ADR 0036 D8 hero. The
   run explorer is second. The ADR 0036 steps 20.8 and 20.9 are built inside this app and
   keep their Phase 20 hours.
9. **Stages and timeboxes.** Phase 21 has steps 21.0 to 21.8, one small PR each. The
   ungated steps 21.0 to 21.6 take about 43 h, and a demo-ready first cut (21.0 to 21.3)
   takes about 25 h. Step 21.7 (chat) is gated and takes 10 h. A step that passes 150
   percent of its hours stops, as in ADR 0035 D6. The steps are in the plan, section 8.
   Code starts after acceptance; the E1 owner steps come first in any week; agents may
   build 21.1 to 21.3 while the E1 terminal steps run.
10. **Exit and rollback.** Delete `console/app`, `console/cerberus_app`, the CI job and
    the Dependabot npm entry. The vanilla edge keeps working, and there is no AWS
    cleanup. Kill rule: if the CSP cannot pass without `'unsafe-inline'` scripts, stop and
    fall back to option C or A of the plan.
11. **Amends, by name.** ADR 0024: a second, local surface is added; rules 1 to 9 apply to
    it, rules 1 to 9 and the 2026-11-12 amendment apply to it, and the no-npm practice in
    `code-ci.yml` (a CI convention, not an ADR rule) does not bind `console/app`. ADR 0035 D1: SSE is allowed on the local surface. D2: the local chat
    uses the `cerberus_core` ledger file under the $1 console line. D4: the closure test
    covers `console/cerberus_app`. D5: "local" means owner only, on loopback. D6: the
    Phase 21 stages are added. ADR 0036 D8 and D9: stages L1 and L2 render in the local
    app. Not changed: ADR 0022, 0027, 0031 and 0032. Nothing is superseded.
12. **ADR 0031 selection rule.** The app is FDE-relevant: it is the delivery surface for an
    engagement. It parks nothing and replaces nothing.

Out of scope: hosting the React app on the public edge (needs its own amendment), Cognito
in the local app, several users, write actions, server-side rendering, the native wrapper
(19.4), Electron or Tauri, analytics, any CDN and any Anthropic branding.

## Consequences

**Good**

- A demo-ready product that people outside engineering can follow.
- Streaming chat later, on the local surface.
- Ready, accessible UI parts that the agents write reliably (U).
- $0 idle and no AWS resource.

**Given up**

- The zero-npm practice: an npm supply chain and a build step.
- The upkeep of Dependabot PRs, a real cost for a solo owner.

**Risks**

- A UI kit that needs inline styles. Mitigated by the style nonce and the CSP test.
- React with Trusted Types (U). Mitigated by a Playwright proof; the directive is
  optional.
- A new npm supply chain. Mitigated by the Decision 3 controls and an Opus security pass
  at steps 21.2, 21.6 and 21.7.
- Hostile data in the UI. Mitigated by Decision 4 and the hostile corpus in Playwright.
- The owner's hours. Mitigated by one small PR per step and the 50 percent stop.

**Reversal triggers.** The CSP needs `'unsafe-inline'` scripts. A step goes 50 percent
over its hours. An audit finding at high level has no fix. A loopback test fails (a wrong
`Host` is accepted).

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | A new npm supply chain, UI kit styles under a strict CSP, loopback attacks | The controls in Decisions 3 to 5, an Opus pass on the server and live mode, CSP violations count as test failures |
| Cost | Idle cost, CI minutes, model spend | $0 idle and no AWS resource. Chat caps do not change. The CI build is a few minutes (U) |
| Reliability | Does the demo fail on the day? | Recorded data works offline. The vanilla edge stays the fallback |
| Performance | Bundle size, replay smoothness | A bundle budget test (for example 300 KB gzip, U). Charts are SVG |
| Operational Excellence | Boot and upkeep for one person | `make app` and `make app-live`. Dependabot grouped weekly. One `make verify` |
| Sustainability | Minor | Local only; follows Cost |

Tensions: security against product polish (solved by the npm controls, the CSP test and
copied shadcn source); reliability against live data (recorded data is the default).

## Alternatives considered

| Option | Idle and per use | Effort | Gives up |
|---|---|---|---|
| A. Keep vanilla JS and grow it | $0 / $0 | Low per screen, high for a polished app | Design speed, ready accessible parts, the "product" look |
| **B. React + Vite + TS + Tailwind + shadcn/ui (Radix), served by a local FastAPI (chosen)** | $0 / $0 (live Athena reads cost cents, U) | About 43 h ungated (55 h with 21.7 and 21.8) | The "no npm" rule: an npm supply chain and a build step |
| C. SvelteKit (static adapter) + FastAPI | $0 / $0 | Like B, smaller bundles | Weaker hiring signal (U); shadcn-svelte is a port; agents write React more reliably (U) |
| D. Python-only UI (NiceGUI, Reflex, Streamlit, Gradio) | $0 / $0 | Lowest | Looks like a tool demo; websocket runtimes may need a looser CSP (U); Reflex builds a Next.js app inside |

Rejected early: Preact (shadcn and Radix need `preact/compat`), Next.js (a Node server
beside FastAPI), Vue and Nuxt (weaker market signal; Nuxt adds a Node server), and HTMX
with Jinja (it swaps server HTML in, which works against the text-only rule).

## Acceptance evidence

For [adr-status.md](../adr-status.md). The owner takes status only. This is design
acceptance, checked on 2026-12-10. Outcome evidence closes at the steps named below.

| Claim | Evidence | State on 2026-12-10 |
|---|---|---|
| Owner decision | Owner answer "Accept" on 2026-12-10, after the merge of #293 | done |
| Design reviewed | An Opus review of this ADR before #293; its findings were applied (record in adr-status.md) | applied in #293; the review text is not re-checked here (U) |
| Amend lines present | One line each in the Status of ADR 0024, 0035 and 0036, now "Accepted 2026-12-10" | done (`grep -n "Amended by \[ADR 0037" docs/adr/0024-*.md docs/adr/0035-*.md docs/adr/0036-*.md`) |
| ADR 0022, 0027, 0031, 0032 unchanged | a diff of those four files against `origin/main` | tested: empty diff |
| `make verify` | run on the acceptance branch | see the record in adr-status.md |
| React 19 and shadcn/ui versions | scaffold (21.1) | not tested (U) |
| Radix inline styles under the CSP | CSP-violation listener in Playwright (21.3) | not tested (U) |
| Trusted Types with React | Playwright proof (21.3); the directive is optional | not tested (U) |
| Dependabot `cooldown` option | check at 21.1 when `.github/dependabot.yml` is written | not tested (U) |
| Bundle budget (300 KB gzip is an example) | bundle budget test in CI (21.1 sets it, 21.3 measures) | not tested (U) |
| Live Athena read cost | the owner's one `--live` run (21.6) | not tested (U) |
| CI minutes for the npm job | first CI runs (21.1) | not tested (U) |
| Server controls: CSP, Host and Origin checks, bind test | pytest and `curl -sI` (21.2) | not built |

Plan: [docs/plans/2026-12-10-console-local-app.md](../plans/2026-12-10-console-local-app.md).

## Amendment (2026-12-11, Accepted): security evidence and a recorded Security checks screen (step 21.9)

Status: Accepted (2026-12-11) as a design decision (owner answer: Accept). Design
acceptance only: the code starts at step 21.9b and the evidence rows below close step by
step. The owner takes status only; the agents carry the case in the table below. It adds step 21.9 to Phase 21 and amends
Decisions 3, 6 and 9 by name. It adds Decisions 13 and 14. The Decision text above stays
as written. The outline comes from an Opus plan review (2026-12-11). Marks: (V) verified
from a file in the repository; (U) unverified.

### Context

- Hiring managers and security engineers need evidence of controls, not claims. No scan
  result is recorded in the repository today. Decision 3 lists controls (lockfile, audit
  in CI, Dependabot), but a reader cannot see a result.
- Owner decisions, 2026-12-11:
  - The audience is both groups: hiring managers and security engineers.
  - Wording is "controls I added and tested". The words "secure", "production" and
    "agent" (for a script) are never used.
  - CodeQL runs as a workflow file. GitHub default setup stays OFF.
  - `SECURITY.md` waits for the owner's email.
  - The owner chose to build the screen before E1-Core, against the Opus advice to wait.
    So this work competes with E1 review time.
  - SHA pinning of the existing workflows (21.9a and 21.9d) is NOT approved now.
- (V) `explorer.gate` in `console/cerberus_landing/explorer.py` is the pattern: a field
  allowlist, then `showcase._scan_doc`, then extra rules, and it fails closed.
  `console/cerberus_app/data.py` loads `explorer.json` and runs that gate.
- (U) Whether code-scanning alerts on a public repository are visible to non-writers.
  The screen does not depend on it, because it shows a recorded snapshot.

### Decision

**D9 amended (stages).** Phase 21 adds step 21.9 with these sub-steps. The hours are
estimates (U).

| Sub-step | Content | Hours |
|---|---|---|
| 21.9b | Playwright in CI (the local-only `make app-e2e` runs in CI) | 2 |
| 21.9c | `security.yml`: a CodeQL workflow plus `pip-audit`, report-only | 2 |
| 21.9e | This amendment | 1.5 |
| 21.9f | Snapshot generator, `security.gate`, `/api/security`, header test; Opus security pass | 4 |
| 21.9g | Security screen and the script summariser | 3.5 |
| 21.9h | STRIDE threat model, plain summary for hiring managers, README line | 2 |

- 21.9a and 21.9d (pin the existing Actions by SHA) are deferred. They are not approved.
- `SECURITY.md` waits for the owner's email.
- SBOM, provenance and ZAP are out of scope until the Docker image exists.
- The total is about 15 h. The 50 percent stop of ADR 0035 D6 applies: a sub-step that
  passes 150 percent of its hours stops for an owner decision.

**D3 amended (supply chain).** New workflows pin Actions by full commit SHA. The scan is
a CodeQL workflow plus `pip-audit`, both report-only (they do not fail the build). The D3 failure gate on
`npm audit --omit=dev --audit-level=high` and the `--require-hashes` pip install stay as
written. Only the new CodeQL and `pip-audit` jobs are report-only. The
existing workflows keep their current pins until the owner approves 21.9a and 21.9d.
Private vulnerability reporting is an owner toggle in the GitHub settings, not code.

**D6 amended (data modes).** A third recorded source: `observability/showcase/security.json`.
It is a committed snapshot, generated by `make security-snapshot` at milestones and
committed by hand. Nothing auto-commits. Fields:

- `schema_version`, `generated_at`, `commit_sha` (40 hex characters).
- `tools[]`: `name` (enum: `codeql`, `pip-audit`, `npm-audit`, `playwright-csp`),
  `version` (at most 32 characters; pattern `^[0-9A-Za-z][0-9A-Za-z.+_~-]*$`), `ran` (bool), `exit_code`.
- `findings[]` (at most 500 items):
  - `id`: HMAC-SHA256 (owner-local key) of tool, rule and location; opaque, not checkable by
    the gate.
  - `tool`, `rule_id` (pattern-checked), `severity` (enum).
  - `state` (enum: `open`, `fixed`, `accepted`).
  - `advisory_id`: GHSA or CVE regex only. Present ONLY when `state` is not `open`; with
    `location`, it appears once the finding is fixed or accepted.
  - `package` (at most 100 characters; pattern `^(@[a-z0-9][a-z0-9._-]*/)?[A-Za-z0-9][A-Za-z0-9._-]*$`).
    Present ONLY when `state` is not `open`; with `location`, it appears once the finding is
    fixed or accepted.
  - `location`: `{repo-relative allowlisted path, line}`, present ONLY when `state` is
    not `open`.
  - `fixed_in_pr` (int) and `accepted_reason` (enum).
- `counts`.
- `summary[]`: `text_key` and `finding_ids[]`.

`security.gate()` has the same shape as `explorer.gate`: the field allowlist, then
`showcase._scan_doc`, then extra rules (no absolute paths, no URLs, no 12-digit ids, length
caps). It fails closed in the generator, in CI and at server load.

**D13 (new). The Security checks screen.**

- Text only. The hostile-data rules of Decision 4 apply. The CSP and Trusted Types
  (Decisions 4 and 5) do not change.
- An open finding shows tool, `rule_id`, severity and counts only. No package, advisory id,
  path or line shows until the finding is fixed or accepted, because the repository is public.
- The wording comes from a fixed text table keyed by `rule_id`. No scanner text reaches
  the page.
- Zero findings read "the tool reported 0". They never read "clean".
- Screenshots (README, LinkedIn, video) come only from a snapshot with 0 open findings at
  high, critical or unknown severity.
- The screen shows the snapshot date and the commit sha.

**D14 (new). The summary and the word "agent".**

- The summary comes from a script. The label reads "Summary written by a script from the
  rows below (no model)". Every sentence cites finding ids.
- The scan jobs are CI jobs, not agents. The honest agent story is the build history: the
  cerberus agents wrote the code, and the PR numbers are the evidence.

**ADR 0031 selection rule.** The work is FDE-relevant: an FDE delivers into customer
security reviews. It parks nothing and replaces nothing. ADR 0024 rules 1 to 9 still
apply to the new screen and endpoint.

Out of scope and not decided here:

- A model-written reporting agent. It needs its own decision after the E1 live report and
  a dated money OK. That decision would amend ADR 0025 D2 and D7 and ADR 0035 D2 and D3.
  The 19.2 and 21.7 gate logic is unchanged.
- SBOM, provenance and the Docker image.
- ZAP.

### Consequences

**Good.** A reader sees dated, recorded results and a threat model, not claims. The
wording rules keep the claims small and true.

**Given up.**

- More report-only triage upkeep: every new finding needs a decision (fix or accept).
- Snapshots go stale between milestones. The screen shows the date and the sha.
- The owner's review time is shared with E1, against the Opus advice to wait.
- The existing workflows keep their tag pins until 21.9a and 21.9d are approved.
- CodeQL runs as a workflow, not GitHub default setup (owner choice, 2026-12-11, against
  the Opus advice). The owner maintains the workflow file, the language list and the
  CodeQL Action version and pin. Default setup would do these automatically.
- The owner keeps a local key for the finding ids (`~/.config/cerberus/security-id.key`, mode
  0600, never committed). Owner upkeep: create it once and back it up. If it is lost, the ids
  change and `security-states.json` no longer matches.

**Risks.** A scanner field that the gate cannot express leaks a path or text. Mitigated by
the allowlist, the fixed text table and the Opus security pass at 21.9f.

**Reversal.** If the gate cannot express a tool's output safely, drop that tool from the
screen. Other reversal triggers of the main ADR apply.

### Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Can a public repo show scan results without leaking detail? | Evidence of controls on a public repo. No open path or line. Fixed wording. Gate fails closed |
| Cost | Idle cost, CI minutes, model spend | $0 AWS. CI minutes for CodeQL, `pip-audit` and Playwright (U). No model cost |
| Reliability | Does the screen fail on the day? | The snapshot is a committed file, so the screen works offline. It can go stale; date and sha show |
| Performance | Load time, payload size | Small JSON, no live scan. Minor |
| Operational Excellence | Upkeep for one person | One `make security-snapshot` at milestones. Triage upkeep is the cost |
| Sustainability | Minor | Follows Cost |

Tension: showing results (a portfolio signal) against leaking detail on a public repo.
The rule is counts for open findings, and detail only after a fix or an accepted reason.

### Correction (2026-12-12), from the Opus security review of PR #313

The Opus security review of the 21.9f build (PR #313) found that the text above let an open
finding show its package and advisory id, and that a plain sha256 id can confirm a guess. This
Accepted amendment is not rewritten. These points are corrected, with the owner's decision (taken
in a prompt, 2026-12-11): `advisory_id` and `package` exist only when a finding is fixed or
accepted; `id` is an HMAC-SHA256 under an owner-local key; the screenshot rule counts open
`unknown` severity as high. The bullets in D6 and D13 and the Consequences above carry the
corrected text.

### Acceptance evidence (Accepted 2026-12-11, design stage)

Design acceptance only. Checks run on 2026-12-11 on the branch `accept-amendment-310`.

| Claim | Evidence | State on 2026-12-11 |
|---|---|---|
| Owner decision | Owner answer "Accept", 2026-12-11, taken in a prompt. Two decisions went against Opus advice: build the screen in parallel with E1 (Opus advised to wait), and merge only #309 now, not #310 | done |
| Opus plan review | `docs/plans/2026-12-11-console-security-evidence.md` | (V) |
| Opus amendment review applied | 3 blocking and 6 minor findings (D3 gate scope, CodeQL upkeep, plan file, D6 caps, evidence rows, WA table, Phases 21.9), all applied in commit 908dd87. The review text is not re-checked here | applied; review text not re-checked (U) |
| `make verify` | run 2026-12-11: first run failed only on the stale traceability files (my Phases.md edit); after `make traceability`, the rerun printed "verify: all checks passed" | tested |
| `make traceability-check` | run after `make traceability`: exit 0, 171 subtasks, 37 ADRs, no dangling link | tested |
| Links in the edited files | covered by `make traceability-check` (dangling links fail it) | tested |
| CI on PR #310 | `gh pr checks 310` before this commit: 13 checks, all pass (alert-rules, console-app, console-app-tests, console-tests, customer-root, dbt-validate, exporter-tests, grafana-console-tests, launch-edge, python-lint, status-e2e, status-tests, traceability). Re-read after this push in the PR | tested (before this commit) |
| Code-scanning alerts visible to non-writers on a public repo | a check from a logged-out browser (21.9c) | not tested (U) |
| CodeQL workflow with default setup OFF | repository settings and the workflow run (21.9c) | not built (U) |
| Playwright in CI | 21.9b | not built |
| `security.gate` fails closed | pytest with a hostile corpus (21.9f) | not built |
| No path, line, package or advisory id for open findings | gate test (21.9f) | not built |
| An open finding with `unknown` severity counts as high for the screenshot rule | text-table test (21.9g) | not built |
| Header and CSP test on `/api/security` | pytest (21.9f) | not built |
| Banned words ('secure', 'production', 'clean', 'agent' for a script) and the 0-high screenshot rule | text-table test (21.9g) | not built |
| STRIDE model and plain summary | 21.9h | not built |
| Hours (about 15 h) | the sub-step records | estimate (U) |

Plan: [docs/plans/2026-12-11-console-security-evidence.md](../plans/2026-12-11-console-security-evidence.md).
