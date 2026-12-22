# Plan: Cerberus Console as a local product app (React + FastAPI)

_Planned 2026-12-10 by the Opus decision agent. Marks: (V) checked in the repo, (U) unverified._

## 1. Question

Should the owner's demo surface be a local React + FastAPI app, run on 127.0.0.1 before a demo or a video, and how does it fit ADR 0024, 0035 and 0036? It is needed now for two reasons. Phase 19 stage 1 is live in vanilla JS (#281, #283, #288). ADR 0036 console stages L1 and L2 (20.8, 20.9) have no code yet, so the build target can still change at no cost.

Owner's words (2026-12-10): "I want the product as professional as possible. It is a bit difficult to explain the backend to an HR or LinkedIn post. But if we have a rich and very designed console like the Claude Code web app, I will boot it up before the demo or before making a video of the console. So let's build the console as a product using a production-level UI/UX framework dedicated to frontend, then call the backend. Which frontend framework works well with Python as a backend for Cerberus?"

## 2. Facts

- The console page is vanilla JS: `console/cerberus_landing/static/console.js` has 1,307 lines, plus `site.js` and `sw.js` (V).
- CI runs that JS with the runner's own Node. The comment says "no setup-node, no npm" (`.github/workflows/code-ci.yml` lines 273-280) (V). The repo has no `package.json` and no `.github/dependabot.yml` (V).
- The local server `console/cerberus_landing/serve.py` binds `127.0.0.1` and sends a strict CSP: `default-src 'self'; script-src 'self'; style-src 'self'; ...; frame-ancestors 'none'; base-uri 'none'; object-src 'none'` (V).
- Hostile-data tests exist: `console/tests/hostile.py`, `test_hostile_corpus.py` and `test_console_js_scan.py` (V).
- The ADR 0024 amendment of 2026-11-12 dropped xterm.js. xterm.js 6.0.0 creates `<style>` elements at run time, which the CSP blocks. Rule 4 (text only) and the CSP stayed (`docs/adr/0024-demo-console.md` lines 418-443) (V). A React UI kit can hit the same problem.
- The Python command set has one door: `console/cerberus_console/api.py` `dispatch`. It fails closed with fixed SQL (ADR 0024 rules 1-6) (V). The tool registry is in `agents/cerberus_agents/registry.py` (V).
- ADR 0035 D1: one POST per turn, token streaming given up because of API Gateway. D2: a DynamoDB ledger. D3: caps of $0.10 per session, $0.20 per user per day, $0.30 global per day and $1 per month. D4: a new `console/cerberus_chat` package and a freeze-isolation closure test. D5: Cognito group `console-chat`. D6: stages and the S2 gate on `docs/engagements/e1-rtr/eval-report.md`. D1 also says the console is "not a copy of another product's interface, name, logo or wording" (V).
- ADR 0036 D4: masking and the validator for new code live in `agents/cerberus_core/` (20.2, not built). D8: the first screen is a hero with one button, "Replay a real outage". D9 adds L1 (12 h) and L2 (8 h) to ADR 0035 D6 (V).
- Frozen E1 code is listed in `agents/triage/FROZEN.json` (V). ADR 0032 Decision 8: tools return aggregates only (V).
- ADR 0022 runs local Grafana on `127.0.0.1:3000`, with the admin's static keys mounted read-only into a localhost container, and no always-on live demo (V).
- The next free ADR number is **0037** (V).
- React 19 is the current major and shadcn/ui targets React 19 and Tailwind v4 (U; check at scaffold). Radix Dialog uses `react-remove-scroll`, which may inject a `<style>` element (U); this is the main CSP risk.

## 3. Constraints

- Cost: $20/month guardrail and $0 idle. The app is a local process with no AWS resource. The ADR 0035 D3 chat caps do not change.
- No Terraform in this plan: `dev-compute` and `dev-standing` are not touched.
- Must not contradict ADR 0024 rules 1-9, ADR 0032 (freeze, Decision 8, Decision 12) or ADR 0027. The 19.2 gate stays as written.
- Amends by name: ADR 0024, ADR 0035 D1, D2, D4, D5 and D6, and ADR 0036 D8 and D9.
- Owner time: 6 to 8 hours a week. The E1 owner steps come first.

## 4. Options

| Option | Idle and per use | Effort | Gives up |
|---|---|---|---|
| A. Keep vanilla JS and grow it | $0 / $0 | Low per screen, high for a polished app | Design speed, ready accessible parts, the "product" look |
| **B. React + Vite + TS + Tailwind + shadcn/ui (Radix), served by a local FastAPI** | $0 / $0 (live Athena reads cost cents, U) | About 43 h ungated (55 h with 21.7 and 21.8) | The "no npm" rule: an npm supply chain and a build step |
| C. SvelteKit (static adapter) + FastAPI | $0 / $0 | Like B, smaller bundles | Weaker hiring signal (U); shadcn-svelte is a port; agents write React more reliably (U) |
| D. Python-only UI (NiceGUI, Reflex, Streamlit, Gradio) | $0 / $0 | Lowest | Looks like a tool demo; websocket runtimes may need a looser CSP (U); Reflex builds a Next.js app inside |

Rejected early: Preact (shadcn and Radix need `preact/compat`), Next.js (a Node server beside FastAPI), Vue/Nuxt (weaker market signal, Nuxt adds a Node server), HTMX + Jinja (swaps server HTML in, which works against the text-only rule).

## 5. Recommendation

Option B, with React 19 (owner answer 2026-12-10). shadcn copies component source into the repo, so every part can be reviewed and few runtime packages are added. The security tensions are solved with controls, not by giving up the stack:

- **Supply chain:** commit `package-lock.json`; install with `npm ci --ignore-scripts`; `.npmrc` with `ignore-scripts=true`, `save-exact=true`, `engine-strict=true`; `.nvmrc` pins Node LTS; `actions/setup-node` pinned by commit SHA; CI fails on `npm audit --omit=dev --audit-level=high` and reports the full audit; a `jq` check that every lockfile `resolved` URL starts with `https://registry.npmjs.org/`; Dependabot for npm, pip and github-actions, weekly, grouped, with a cooldown (U, check the option); about 12 direct runtime dependencies, stated in the ADR; no CDN, fonts served by the app; Python packages (`fastapi`, `uvicorn` without extras) pinned in `console/requirements-app.txt` with `--require-hashes`.
- **Hostile data:** ESLint `react/no-danger` is an error; a source scan bans `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` and `new Function` in `console/app/src` (source only: react-dom itself contains `innerHTML`); text through React children only; no markdown renderer, no links built from data, no `<img>` from data; `require-trusted-types-for 'script'` in the CSP if React works with it (U; prove it in Playwright).
- **CSP:** keep the `serve.py` CSP and add `font-src 'self'`. If Radix injects a `<style>`, use a per-response nonce on `style-src` (owner answer 2026-12-10). The nonce applies only to the local FastAPI server; the public edge CSP stays `style-src 'self'`. Never `'unsafe-inline'` or `'unsafe-eval'`. The Vite dev server gets a looser CSP only under `make app-dev`; the built app is never served that way.
- **Loopback server:** bind `127.0.0.1` only; allow only `127.0.0.1:<port>` and `localhost:<port>` in `Host` (DNS rebinding); check `Origin` on POST; no CORS middleware; fixed error bodies as in ADR 0024 rule 3.
- **Data:** recorded data by default (the run-explorer JSON from `explorer.py` and the replay JSON of #288, by allowlisted ids); `--live` is opt-in, calls `cerberus_console.api.dispatch` (fixed SQL and commands still apply), and refuses long-lived keys (an access key id starting `AKIA` is refused; only `ASIA` session keys); the `ASIA`-only rule is new and stricter than ADR 0022, which mounts static keys; get session keys with `aws sts get-session-token` (MFA) or SSO before `make app-live`; no new IAM.
- **Chat:** SSE on the local surface only; the public edge stays one POST per turn. Built last and keeps the 19.2 gate (the E1 report on main plus a dated money OK). Needs `agents/cerberus_core` (20.2) for masking and the validator. The freeze-isolation closure test covers the new server. Counts against the $1 console line and the D3 caps through the `cerberus_core` ledger file.
- **Phase:** a new **Phase 21**; Phase 19 is the serverless edge with its own gates and 19.5 review. 20.8 and 20.9 are built inside the app and keep their Phase 20 hours.
- **Design:** the Claude Code web app is a feel reference only. Copy no layout, wording, name or logo (ADR 0035 D1).

## 6. Well-Architected pillar table

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | A new npm supply chain, UI kit styles under a strict CSP, loopback attacks | The controls in section 5, an Opus pass on the server and live mode, CSP violations count as test failures |
| Cost | Idle cost, CI minutes, model spend | $0 idle and no AWS resource. Chat caps do not change. CI build is a few minutes (U) |
| Reliability | Does the demo fail on the day? | Recorded data works offline. The vanilla edge stays the fallback |
| Performance | Bundle size, replay smoothness | A bundle budget test (for example 300 KB gzip, U). Charts are SVG |
| Ops Excellence | Boot and upkeep for one person | `make app` and `make app-live`. Dependabot grouped weekly. One `make verify` |
| Sustainability | Minor | Local only; follows Cost |

Tensions: security against product polish (solved by the npm controls, the CSP test and copied shadcn source); reliability against live data (recorded data is the default).

## 7. ADR outline

**ADR 0037. Cerberus Console as a local product app: React + FastAPI on 127.0.0.1.** Status: Proposed.

- **Context:** the facts in section 2; the owner's need for a polished product for demos and videos that people outside engineering can follow; the xterm.js precedent; the "no npm" CI comment; ADR 0035 D1 gave up streaming only because of API Gateway; the owner's answers of 2026-12-10.
- **Decision:**
  1. Product and limits: the local app is the main product, the public edge stays a viewer. Owner only, no auth, no write path. ADR 0035 D1 naming and no-copy rule applies.
  2. Stack: React 19, Vite, TS, Tailwind, shadcn/ui (Radix), TanStack Query, Recharts, Playwright. A FastAPI server in `console/cerberus_app/`, web code in `console/app/`.
  3. Supply chain controls (section 5).
  4. Hostile-data rule (section 5).
  5. CSP and loopback hardening (section 5), with the per-response style nonce.
  6. Data modes: recorded by default, `--live` on session credentials with fixed commands.
  7. Chat: SSE local only, the 19.2 gate, `cerberus_core`, the D3 caps and the $1 line.
  8. First screen: the E1 replay (takes the ADR 0036 D8 hero); the run explorer is second.
  9. Stages and timeboxes, with a 50% stop.
  10. Exit and rollback.
  11. Amends by name: ADR 0024 (adds a second, local surface; rules 1 to 9 and the 2026-11-12 amendment apply to it; the no-npm practice in `code-ci.yml` (a CI convention, not an ADR rule) does not bind `console/app`); ADR 0035 D1 (SSE allowed on the local surface), D2 (the local chat uses the `cerberus_core` ledger file under the $1 console line), D4 (the closure test covers `console/cerberus_app`), D5 (local means owner only on loopback), D6 (adds the Phase 21 stages); ADR 0036 D8 and D9 (L1 and L2 render in the local app). Not changed: ADR 0022, 0027, 0031, 0032. No supersede.
  12. ADR 0031 selection rule: FDE-relevant, the delivery surface for an engagement; it parks nothing and replaces nothing.
- **Consequences:** Good: a demo-ready product, streaming chat later, ready accessible parts. Given up: zero npm dependencies, and the upkeep of Dependabot PRs (a real cost to a solo owner). Risks: a UI kit that needs inline styles; React with Trusted Types (U). Rollback: delete `console/app`, `console/cerberus_app`, the CI job and the Dependabot npm entry; the vanilla edge keeps working; no AWS cleanup. Kill rule: if the CSP cannot pass without `'unsafe-inline'` scripts, stop and fall back to option C or A. Out of scope: hosting the React app on the public edge (needs its own amendment), Cognito in the local app, multiple users, write actions, SSR, the native wrapper (19.4), Electron or Tauri, analytics, any CDN, any Anthropic branding.

## 8. Build steps (Phase 21, one small PR each)

| Step | Work | Verify | Hours |
|---|---|---|---|
| 21.0 | ADR 0037 and plan, Phases.md Phase 21, "Amended by" lines in ADR 0024, 0035 and 0036, adr-status record | Review APPROVE | 3 |
| 21.1 | Scaffold `console/app`: lockfile, `.npmrc`, `.nvmrc`, ESLint `no-danger`, source scan, Vitest, a CI job (`npm ci --ignore-scripts`, audit, lockfile check, typecheck, lint, test, build, bundle budget), `.github/dependabot.yml` | CI green. A test PR that adds `dangerouslySetInnerHTML` fails | 6 |
| 21.2 | `console/cerberus_app` FastAPI: serves `dist/`, read-only recorded endpoints, CSP, Host and Origin checks, bind test, hostile corpus over TestClient, `make app` (Opus security pass) | pytest passes. `curl -sI` shows the CSP. A wrong Host gets 400 | 6 |
| 21.3 | App shell and the E1 replay screen, same behaviour as #288. Playwright: journey, axe (zero serious or critical), keyboard only, a CSP-violation listener, the hostile corpus, reduced motion | Playwright green on the built app | 10 |
| 21.4 | Run explorer screen | Playwright journey, axe | 6 |
| 21.5 | Design pass: dark and light themes, empty and error states, a layout ready for video | Owner looks at it, Playwright screenshots | 6 |
| 21.6 | `--live` read-only mode through `dispatch`, the `ASIA`-only check, `make app-live` (Opus security pass; get session keys with `aws sts get-session-token` (MFA) or SSO first) | Tests with fake sources. The owner runs it once with session credentials | 6 |
| 21.7 | Chat panel with SSE. **Gated**: the 19.2 gate plus 20.2 `cerberus_core` (Opus security pass) | Same exit as 19.2: caps trip, the injection suite passes, logs hold no text | 10 |
| 21.8 | Well-Architected pass and ADR | Review | 2 |

The ungated steps 21.0-21.6 take about 43 h, about 6 weeks at 7 h a week. A demo-ready first cut (21.0-21.3, about 25 h) takes about 3.5 weeks. 20.8 and 20.9 build in this app and keep their Phase 20 hours.

## 9. Owner answers (2026-12-10)

1. Code start: after ADR 0037 is Accepted, with the E1 owner steps first in any week. Agents may build 21.1 to 21.3 while the E1 terminal steps run.
2. React 19, not 18 (the agent checks exact versions at scaffold).
3. If Radix needs inline styles under the CSP: a per-response style nonce; `'unsafe-inline'` stays banned.
4. Earlier answers: the local console is the main product; recorded data by default with an optional live read-only switch; the first screen is the E1 incident replay; no reference screenshots yet.
