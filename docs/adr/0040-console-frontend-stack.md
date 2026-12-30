# 40. Cerberus Console front end: SolidJS with our own components

Date: 2026-12-13

## Status

Accepted (2026-12-13) as a design decision (owner answer: "Accept all three", given to a
prompt and relayed by the main session). The acceptance covers
the record as written, including the choices marked "plan" or "proposed by this record".
The owner waived the Opus review of the written record; only the Opus plan ran. Runtime
claims are unverified. Nothing is built.
This ADR amends
[ADR 0035](0035-cerberus-console-v2.md) (Decision 1),
[ADR 0037](0037-console-local-product-app.md) (Decisions 1 to 4, 9 and 10),
[ADR 0038](0038-console-container-image.md) (Decisions 3, 5 and 8) and
[ADR 0039](0039-console-investigator.md) (Decisions 1, 2 and 9) by name and in part.
One "Amended by ADR 0040 (Accepted, 2026-12-13)" note is in the Status of each. No
Decision text is rewritten.

Amended by [ADR 0043](0043-console-feature-scope-clean-room.md) (Proposed 2026-12-19, Accepted 2026-12-23): the no-copy wording of Decision 2 is replaced by the stricter clean-room rule of ADR 0043 D2, and the `@opencode/ui` allowance of Decision 2 is withdrawn. The Decision text is unchanged.

Amended by ADR 0050 (Proposed, 2026-12-30): the bundle-budget note of 2026-12-23 (entry and total budgets, lazy chunks), D2 (new shell components) and D3 (design tokens).

It is one of three records: [0041](0041-console-terminal-client.md) (terminal client) and
[0042](0042-console-desktop-and-rust.md) (desktop and Rust). The facts, options and build
steps are in [the plan](../plans/2026-12-13-frontend-solid-tui.md) (an Opus plan of
2026-12-13, with the owner's answers). Where the plan and this ADR differ, this ADR holds.
Marks: (V) verified from a file or a public source on 2026-12-13; (U) unverified.

Note 2026-12-23 (bundle budget): the web JS budget is a gzip size check in `console/web/scripts/check-bundle-size.mjs`. It was set at 63 KB (measured plus 20 percent, 2026-12-15) and has been raised to 79, 81, 84, 85, 88, 90, 93 and 94 KB (90 KB on 2026-12-23 for the owner decision marks dialog, ADR 0045 S4; 93 KB on 2026-12-25 for the session import screen, owner instruction; 94 KB on 2026-12-26 for the web leader key, owner decision) as screens and views were added. Since 2026-12-21 it guards against a large regression and is no longer "measured plus 20 percent". Each raise needs an owner decision, recorded in the pull request and in the history comment of the script. The Decision text is unchanged.

## Context

The owner rejected the look of the React app, chose SolidJS, chose our own timeline and
components (a learning goal), and asked for the terminal client first.

Facts this ADR relies on.

- (V) `console/app` is the React app: 46 files under `src`, 8 Playwright spec files,
  `package-lock.json`, `check-lockfile.mjs`, `source-scan.mjs` and
  `gen_hostile_fixture.py`. The Makefile (`app-install`, `app-test`, `app-build`,
  `app-e2e`), the CI jobs `console-app` and `console-app-e2e`, `.github/dependabot.yml`,
  `console/Dockerfile` and its ignore file use it. `console/docker_smoke.sh` requires
  `"frontend":"dist"`. Dependabot PR #297 is open against it.
- (V) `console/cerberus_app/server.py` serves `console/app/dist`, or a placeholder page
  when it is absent. `create_app` takes a `dist` path; the command line has no flag for it.
- (V) The Security checks snapshot has a fixed tool list, `codeql`, `pip-audit`,
  `npm-audit` and `playwright-csp` (`console/cerberus_landing/security.py`).
- (V) `solid-js` on npm is 2.0.5 (2.0.0 came out 2026-11-17); the 1.x line is 1.9.21.
  `@kobalte/core` 2.1.0 needs Solid 2. `@opentui/solid` 0.9.17 needs Solid `^1.9.12`.
  `@kobalte/core` 0.13.15 needs Solid `^1.9.8`.
- (V) OpenCode v2.5.1 (MIT, `anomalyco/opencode`, 2026-12-09) uses SolidJS 1.9.17,
  Vite 7.3.7, Tailwind 4.1.11, Kobalte 0.13.13, OpenTUI 0.9.13 and Electron 44.9.1.
  `@opencode/ui` 2.5.1 is MIT on npm and depends on `marked` and `katex`.
  `@opencode/session-ui` is private and is not on npm.
- (V) Dependabot has version updates for `bun.lock` (Bun 1.1.39 or later) and **no
  security updates** for Bun. GitHub's dependency graph table does not list Bun, so no
  Dependabot alerts are expected for it (inferred from the table; not tried).
- (V) `bun audit` exists, with `--audit-level` and `--prod`, and exits 1 on a finding.
- (V) Bun runs lifecycle scripts for a built-in list of popular packages when
  `trustedDependencies` is absent. An empty array stops all of them.
- (V) `solid-js` 1.9.17 builds its templates with `template.innerHTML` and calls no
  Trusted Types policy (`web/dist/web.js`, line 208). The React app runs under
  `require-trusted-types-for 'script'` (ADR 0037, step 21.3b).

### Corrections to the plan

The plan is copied as written, with one owner answer added. These points are corrected.

1. It says 7 Playwright specs. There are 8 spec files (and one fixtures file).
2. It says the React app is removed now. The owner's later answer (5) replaces this.
3. It says the CSP is unchanged. Under Trusted Types, Solid 1.9 is expected to fail as
   it ships (Decision 6). This is read from source, not run (U).
4. It says "port the lockfile registry check" and "`bun audit` if it exists". It exists.
   A default-registry entry in `bun.lock` has an empty URL field (V, from OpenCode's
   `bun.lock`), so the check must be written again, not copied.
5. It says Bun security alerts are (U). There are no Bun security updates (V), so the
   alert signal the npm app has today is lost under a Bun lockfile.
6. It does not say that "latest" Solid and Kobalte are a major version that OpenTUI does
   not accept.
7. It does not say that the Security checks snapshot has no tool name for `bun audit`.
8. Its "about 85 h" leaves out ADR 0039 steps 21.11b (context and masking), the web
   panel of 21.11d, the harness part of 21.11e and 21.11f. It is not the total.

## Decision

Each table shows the options and what each gives up. "Owner" means an owner answer of
2026-12-13. "Plan" means the Opus plan chose it and no separate owner answer is recorded.

### D1. Framework

| Option | Gives up |
|---|---|
| **SolidJS 1.9.x, pinned (chosen: owner, "SolidJS")** | React's larger part library and hiring signal; the work already in `console/app`; Solid 2 and Kobalte 2 until OpenTUI accepts them |
| SolidJS 2.x for web, 1.9 for the terminal | One shared logic package; two Solid versions to keep; OpenTUI compatibility |
| Keep React | The owner's wish for a new look; a terminal renderer shared with the web |
| Svelte | A terminal renderer shared with the web |

`solid-js` and `@kobalte/core` major updates are ignored in Dependabot until an amendment.

### D2. Components

| Option | Gives up |
|---|---|
| **Our own timeline and components on Kobalte 0.13 and Tailwind 4 (chosen: owner)** | Speed: more hours than reuse; our own accessibility work |
| `@opencode/ui` as the component base | A distinct look; a small dependency set (it brings markdown and math renderers, against D6) |
| Copy component source | The licence and identity clarity; no upstream updates |

`@opencode/ui` may be used only for a named part that passes a written test: it saves at
least 4 hours and is not visual identity. The default is none. No source is copied.
`@opencode/session-ui` is never used.

**Kobalte and the keyboard (owner, 2026-12-13).** The web uses Kobalte primitives for
dialogs, menus and lists. Our own timeline stays ours. Each dialog, menu and list is
tested with the keyboard, and the tests are part of that component's done criteria:

- open;
- focus is trapped, and returns to where it was on close;
- arrow, Home and End movement;
- Enter and Escape;
- the focus is visible.

A component without these tests is not done. The terminal client has no Kobalte; ADR
0041 D5 gives it the same test cases.

**No-copy rule, new wording** (amends ADR 0035 D1, ADR 0037 D1 and ADR 0039 D1):
"Layout inspiration from OpenCode (MIT) is allowed: the pane arrangement and the
turn-timeline pattern. No source, name, logo, icon, theme file or wording is copied. A
used MIT package keeps its notice in THIRD_PARTY_NOTICES." That file does not exist yet.

### D3. Layout of the code

| Option | Gives up |
|---|---|
| **`console/client-core`, `console/tui`, `console/web`; clients share logic, not components (chosen: plan)** | Each screen is drawn twice |
| One shared component layer for web and terminal | The fit of each surface; the two renderers have different elements |
| Two separate apps, no shared package | One event reducer and one set of types; they would drift |

`client-core` holds types generated from the committed ADR 0039 OpenAPI file (not built),
the SSE event reducer and the Solid stores.

### D4. Package manager and runtime

| Option | Gives up |
|---|---|
| **One Bun workspace (chosen: plan, after the owner chose OpenTUI)** | Dependabot security updates and, as inferred, alerts for JavaScript; `bun audit` in CI is the only advisory signal |
| npm (or pnpm) lockfile and installs, Bun only as the terminal runtime | One tool; two commands to keep. Keeps Dependabot alerts and security updates. Whether OpenTUI runs from an npm-installed tree is (U) |
| npm with OpenTUI on Node 26.4 or later | The Node 24 pin; needs `--experimental-ffi`. Keeps alerts and security updates |
| npm web and a separate Bun terminal project | One lockfile; shared `client-core` gets awkward |

The plan said OpenTUI needs Bun. It declares Bun 1.3.14 or later **or** Node 26.4.0 or
later with an experimental flag (V). The second option keeps the alert
signal; the owner accepted the Bun workspace with this option on record.

### D5. Supply-chain controls

For the chosen Bun workspace:

- Text `bun.lock`; `bun install --frozen-lockfile`; `trustedDependencies` present and
  empty; `install.exact = true`; a pinned Bun version; `oven-sh/setup-bun` pinned by
  commit SHA.
- A lockfile check: every registry field is empty or `https://registry.npmjs.org/`, every
  entry has an integrity hash, and no config file sets another registry.
- `bun audit --audit-level=high` fails CI, on pull requests and on a weekly schedule.
- Dependabot `bun`, weekly, grouped, with a cooldown (the cooldown option for Bun is (U)).
- A test fails on any dependency version that is not exact.

| Option | Gives up |
|---|---|
| **`bun audit` as the gate (chosen)** | A second advisory source |
| OSV-Scanner as well | One more pinned tool to keep (its `bun.lock` support is (U)) |

### D6. Hostile data in the web, and Trusted Types

The ADR 0037 D4 rules are ported to Solid: no `innerHTML` prop, no HTML parsing, no
`<Dynamic>` chosen by data, no `eval` or `new Function`, no markdown renderer. The source
scan stays. The CSP and nonce of ADR 0037 D5 are meant to stay. Solid's own template
code conflicts with Trusted Types, so one option must be chosen at the web scaffold:

| Option | Gives up |
|---|---|
| **A `default` Trusted Types policy that accepts only the compiled template strings, and refuses all else (proposed by this record; no owner answer)** | A small piece of security code of our own, with an Opus security pass |
| Patch `solid-js` to use a named policy | A patch to carry on each Solid update |
| Drop `require-trusted-types-for 'script'` | A control the React app has today |

A `default` policy that passes every string is not allowed: it removes the control while
the header still claims it. A Playwright test proves the choice (U until it runs).
Whether Kobalte injects styles that the nonce does not cover is (U).

### D7. The React app is retired at parity, not before

| Option | Gives up |
|---|---|
| **Freeze `console/app`; remove it in one PR after Solid parity (chosen: owner, later answer)** | Two front ends for a time: CI minutes and Dependabot PRs for code with no new features |
| Remove it now (the owner's earlier answer, replaced) | The local replay, runs and security screens until the rebuild |
| Keep both | One front end; upkeep doubles for good |
| Rebuild only the replay screen | The runs and security screens (the owner chose all three) |

**Frozen** means no new features. Its CI jobs and the Dependabot npm entry stay, so
security fixes still land. PR #297 is handled as a normal dependency update.

**Parity test, the trigger for removal.** All of these hold on `main`:

1. The replay, runs and security screens are rebuilt in `console/web` (owner: all three).
2. Their tests pass in CI: a Solid equivalent of each of the 8 specs (`csp`, `hostile`,
   `journey`, `keyboard`, `reduced-motion`, `runs`, `security`, `theme`), or a written
   reason for each one dropped; the unit tests, the source scan, the lockfile check and
   the audit (this list is this record's reading of "tests passing").

**The removal PR** (one PR) first moves `gen_hostile_fixture.py` to `console/tests`, then
deletes `console/app`, its Make targets, the CI jobs `console-app` and `console-app-e2e`,
the Dependabot npm entry and the image's node stage, switches the server's `dist` path
and the image to the Solid build, and updates the docs that name `console/app`.
`cerberus_app` stays. Until then `console/web` is served by its own Make target (not
built).

### D8. Container image (amends ADR 0038 D3, D5 and D8)

| Option | Gives up |
|---|---|
| **Keep building the React front end until Solid replaces it, then build Solid (chosen: owner)** | The image shows the old look for longer |
| Server and placeholder only, from now | A usable image (the earlier owner answer; it applies only if the React build is removed before the Solid web is ready) |
| Remove the image job | The one-command start and its evidence |

At parity the build stage changes to a Bun image pinned by digest. The smoke test keeps
requiring `"frontend":"dist"`. Only if the React build has to go before Solid is ready
does the image serve the placeholder, with the smoke test changed to `"placeholder"` and
no release until the web returns. The Dependabot docker ignore rule for `node` moves with
the base image.

### D9. Stages (estimates, U; one PR each; terminal first)

| Order | Step | Content | Hours |
|---|---|---|---|
| 1 | 21.12 | ADR 0040 to 0042 and amend notes | 3 |
| 2 | 21.11a | Server core, `FakeAdapter`, token, SSE (Opus security pass) | 10 |
| 3 | 21.13 | Bun workspace and supply-chain CI | 3 |
| 4 | 21.14 | `client-core`: types, reducer, stores | 4 |
| 5 | 21.15 | Terminal client (ADR 0041) | 12 |
| 6 | 20.2 | `cerberus_core`, after the employment check | 6 |
| 7 | 21.16 | Role-enable PR and developer-mode adapter (ADR 0041) | 2 + 5 |
| 8 | 21.17 | Web: our own timeline and components | 25 |
| 9 | 21.18 | Web: rebuild replay, runs and security screens | 12 |
| 10 | 21.19 | Retire the React app at parity, switch the image | 3 |

About 85 h, 11 to 14 weeks at 6 to 8 h a week, without the ADR 0039 steps listed in
correction 8. A step that passes 150 percent of its hours stops for an owner decision.
The E1 owner steps come first in any week. Gates are in ADR 0041 D6, which also puts
step 21.11b (4 h, context and masking) before 21.16.

### D10. ADR 0031 selection rule

FDE-relevant: it is the delivery surface of an engagement. It replaces the React part of
ADR 0037 and parks nothing. AI skill: a client for an agent with cited evidence. Cloud
skill: none added here.

## Consequences

**Good**

- A distinct interface of our own, and one logic package for two surfaces.
- No removed screen: the React app works until its replacement passes.
- No AWS resource and $0 idle.

**Given up**

- React and the ADR 0037 front-end work (about 43 h for steps 21.0 to 21.6 as planned).
- Dependabot security updates for JavaScript under Bun, unless D4's second option is taken.
- Upkeep of two front ends during the freeze.

**Risks**

- The rebuild stalls and both front ends stay. Mitigated by the parity test and the hour
  stop.
- Solid 1.9 becomes a maintenance line while Solid 2 moves on. Reviewed when OpenTUI
  accepts Solid 2.
- Trusted Types cannot be kept without a policy of our own (D6).
- The security snapshot needs a `bun-audit` tool name; a change to the gate's fixed list
  and an Opus security pass, at or before 21.18.
- The open threat-model PR #312 cites `console/app` paths (V); they go stale at removal.

**Reversal triggers.** The Trusted Types control cannot be kept without a pass-all
policy. A `bun audit` finding at high level has no fix. A step passes 150 percent of its
hours.

## Exit

Delete `console/web`, `console/client-core` and the Bun CI. Before parity, the React app
is still there and nothing else is needed. After parity, restore `console/app` from git
history, or serve the placeholder. No AWS cleanup.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Can data or a dependency drive the page? | Text-only rules, CSP, a frozen lockfile and no install scripts. Weaker: no Dependabot alerts under Bun; Trusted Types needs work (D6) |
| Cost Optimization | What does it cost to run and to build? | $0 idle and no AWS. More CI minutes while two front ends exist (U). About 85 h of owner-reviewed work |
| Reliability | Does a demo still work during the change? | Yes. React stays until parity; the public edge replay and explorer do not change |
| Operational Excellence | Can one person keep it? | One PR a step, one workspace; two front ends until 21.19 |
| Performance Efficiency | Is the page fast enough? | A bundle budget test carries over. Solid bundle size for this app is (U) |
| Sustainability | Does anything run or grow while idle? | No. Local only |

The main tension is one JavaScript toolchain (operations) against the advisory signal
(security). The plan takes one toolchain.

## Acceptance evidence

Status: **Accepted** (2026-12-13) as a design decision. Nothing built; runtime items are
unverified.

| Claim | Evidence | State on 2026-12-13 |
|---|---|---|
| Owner decision | "Accept all three", 2026-12-13, a prompt answer relayed by the main session | accepted (design only) |
| Opus plan | [the plan](../plans/2026-12-13-frontend-solid-tui.md), 2026-12-13 | ran |
| Opus review of this written record | the owner waived it (2026-12-13) | **not run** |
| Owner answers: SolidJS, own components, rebuild three screens, keep the image, retire React at parity | plan, "Owner answers" | recorded |
| React app files and references | file listing and `grep` on `origin/main` 70f8878 | verified |
| Versions and peer ranges | registry.npmjs.org; OpenCode `package.json` at v2.5.1 | verified |
| No Bun security updates; Bun not in the dependency graph table | GitHub Docs pages (each read in part) | verified as written there; alerts not tried (U) |
| `bun audit`, empty `trustedDependencies` | bun.com docs | read; not run (U) |
| Solid templates use `innerHTML` with no policy | `solid-js@1.9.17/web/dist/web.js` | read; the failure under the CSP is (U) |
| Trusted Types choice (D6) | Playwright, step 21.17 | not built |
| Keyboard tests for each dialog, menu and list | 21.17, 21.18 | not built |
| Kobalte styles under the nonce; `vite-plugin-solid` with the chosen Vite | 21.17 | not tested (U) |
| Playwright in a Bun workspace (it may still need Node) | 21.13 | not tested (U) |
| OpenTUI with an npm-installed tree (D4 option 2) | a spike, if the owner picks it | not tested (U) |
| Lockfile check, audit job, exact-version test, `setup-bun` pin | 21.13 | not built |
| `client-core`, web screens, parity, removal, image switch | 21.14, 21.17 to 21.19 | not built |
| Hours | the step records | estimate (U) |
