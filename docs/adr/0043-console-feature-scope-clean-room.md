# 43. Console feature scope: OpenCode-class functions as our own code, then the Cerberus investigator

Date: 2026-12-19

## Status

Accepted (2026-12-23), design stage. The owner answer, 2026-12-23: "Accept ADR 0043 and build 21.20g first" (given to a prompt and relayed by the main session). The acceptance covers the record as written; the Decision text is unchanged. Runtime claims are unverified. The scope switch (D3) is not built, and no gated function is built. No real model call exists.

21.20m: see [ADR 0046](0046-console-house-rules-file.md) (Accepted, 2026-12-26). It amends D6 for 21.20m only: the file may be built on the fake model; any real send waits for the gates and a PRESENT eval row.

Built under this ADR before acceptance (merged on `origin/main`, PR numbers from the parity plan and `git log`):

- 21.20a #385, 21.20b #387, 21.20c #393, 21.20d #392, 21.20e #398.
- 21.20f #424, #428, #429, #430 (evidence refs, Opus security pass).
- 21.20h #402, 21.20i #404, 21.20j #407, #412, #416, 21.20k #411, #415, #422.
- 21.20n #400 and #401 (run view), with the latency sidecar #389 (21.20n-b).
- 21.20o #423, 21.20p #434, #435, #436, 21.20q #438 and #439.

Not built:

- 21.20g (generic ask-first for any live read) is next. The owner chose to build it first.
- 21.20l (prompt modes, `/btw`) waits for the model gate (21.11f). 21.20m (house rules file) waits for its own decision record and the model gate.
- The scope switch of D3 is built with the first gated function, not before.
- 21.20r, 21.20s and 21.20t are queued in the plan and not built.

D6 note. The rule that no gated function gets a decision record before 21.20a to 21.20k are done is in D3. Steps 21.20a to 21.20k are done except 21.20g. The owner chose to build 21.20g first, so the rule holds: no decision record for a gated function opens before 21.20g is merged. The record for the first gated function opens after that. ADR 0039 D8, as amended by ADR 0041 D6, is untouched; no real model call is made.

This ADR amends [ADR 0040](0040-console-frontend-stack.md) by name, for its Decision 2: the no-copy wording is replaced, and the `@opencode/ui` allowance is withdrawn. Decisions 1 and 4 of [ADR 0039](0039-console-investigator.md) are unchanged.
Through [ADR 0040](0040-console-frontend-stack.md) D2, the no-copy rule of ADR 0035 D1, ADR 0037 D1 and ADR 0039 D1 takes the ADR 0043 D2 wording. Their other text is unchanged.
The facts and steps are in [the plan](../plans/2026-12-19-console-feature-scope.md). Marks: (V) verified from a file or public source on 2026-12-19; (U) unverified.

## Context

The owner's words of 2026-12-19, verbatim:

> "Let's keep the goal to implement completely open sourced features and then we will scope it to the incident investigator console as Cerberus. We will only take ideas not code where the license not allows if any. Keeping that gate, let's build features which works as OpenCode console as well. Code is ours and ideas are ours. We are just referring Open Source code base for testing and complimentary."

Facts this ADR relies on.

- (V) Owner answer 1: the `generic` scope stays on the laptop. Only `cerberus` ships.
- (V) Owner answer 2: no conflicting function gets a record until 21.20a to 21.20k are done.
- (V) Owner answer 3: phase B starts when ADR 0041 D6 allows a real model call.
- (V) OpenCode is MIT, per the parity plan (PR #376), read from the public repository LICENSE on 2026-12-19; not re-read for this ADR (idea only; nothing copied).
- (V) ADR 0040 D2 allows layout inspiration; no code, names, logos, icons, themes or wording.
- (V) ADR 0039 D1 and D4, and ADR 0032 Decision 8, carried into the console by ADR 0037 (Context): no shell, no file write, aggregates only, local sessions.
- (V) PR #376 has 24 gap rows and steps 21.20a to 21.20m.

## Decision

### D1. Goal

Phase A builds OpenCode-class console functions as our own code, on the fake model, within ADR 0039, 0040 and 0041 as they stand. The function list is the PR #376 gap table. Phase B scopes the console to the Cerberus Console Investigator, and starts when ADR 0041 D6 allows a real model call (owner). Phase B narrows the console to: allowlisted models that passed the ADR 0039 D7 eval; incident prompt modes (triage, explain), each with an eval; evidence ids (`@run:`, `@finding:`) that resolve to one recorded aggregate row, never to files; incident terms and the Cerberus Console name in screens, help and docs; no LSP or editor plugins; and the `cerberus` scope only in the container image and in every public demo.

### D2. Clean-room rule (replaces the ADR 0040 D2 no-copy wording; stricter)

We take ideas, not code. No code, text, name, logo, icon, theme file or wording is copied from OpenCode or any other open-source project, even where its license allows reuse. A reference project is studied through its public docs and observed behaviour, and is used only to compare our behaviour in tests. It is never imported as code or as a dependency. Where a license does not allow reuse, the rule is the same: ideas only. Each reference project's license is read from its LICENSE file and recorded here with the date (OpenCode: MIT, per the parity plan (PR #376), read from the public repository LICENSE on 2026-12-19; not re-read for this ADR). Each PR that implements a referenced function states its idea source (a public URL) and that the code is ours.

The allowance in ADR 0040 D2 to use `@opencode/ui` for a named part that saves at least 4 h is withdrawn by this ADR (owner: code is ours). It is the only part of ADR 0040 D2 replaced, besides the no-copy wording. Libraries chosen by an accepted ADR (SolidJS in ADR 0040 D1, Kobalte in ADR 0040 D2, Bun in ADR 0040 D4, OpenTUI in ADR 0041 D1) are dependencies, not reference projects. A used MIT package keeps its notice in THIRD_PARTY_NOTICES, which does not exist yet (ADR 0040 D2). Layout inspiration stays allowed, as in ADR 0040 D2.

### D3. Scope switch

A setting `scope = cerberus | generic`, default `cerberus`, gates any function that conflicts with an accepted ADR: shell, file edit or write, plugins and custom tools, client-side MCP, more than one provider, a rules file or user agents, hosted share, and cookie pairing. Each such function needs its own accepted decision record and a Sonnet security review. It is off by default and off in the container image. Its record amends the ADR it conflicts with, by name, for that function only. The switch is built with the first such function, not before. Raw HTML or markdown rendering of model text, and row-level data views, stay off in both scopes.

The `generic` scope never ships outside the laptop: not in the container image and not in a public demo (owner answer 1). No gated function gets a decision record before 21.20a to 21.20k are done; the owner then picks the first (hosted share or the rules file) (owner answer 2).

### D4. ADR 0039 is not loosened

This ADR does not amend ADR 0039 D1 or D4, or the aggregates-only rule of ADR 0032 Decision 8 (carried into the console by ADR 0037). Phase A builds only functions that keep them.

Aggregate means a tool result with a fixed key allowlist and no data-plane record (no transaction, uetr or remittance text). Telemetry of our own agent (model calls, tool calls, tokens, cost, latency, stop reason) is not row-level data. It may be shown masked.

### D5. Gates unchanged

The gates of ADR 0039 D8, as amended by ADR 0041 D6, hold in both phases and scopes, with the hostile-text, keyboard, Trusted Types and token rules (ADR 0040 D2 and D6; ADR 0041 D5). No real model call happens in a 21.20 step before those gates are met.

### D6. Hours

21.20a to 21.20e are about 26 h, on the fake model, now. 21.20f to 21.20k are about 31 h. 21.20l and 21.20m (18 h) wait for the model gates; only 21.20m also needs a decision record. 21.20n (9 h) is on the fake model and has no gate. The scope switch (about 6 h) is counted in the first gated function's step. A step at 150 percent of its hours stops for an owner decision (ADR 0039 D9). The E1 owner steps come first in any week.

## Consequences

Good: a clear end state, a clean code base for a public portfolio, and an ADR trail for each risky function. Given up: fast reuse of MIT code, "exactly the same" functions, and one write per function (each is written twice, TUI and web). Risks: scope creep (D3 is the stop line); a `generic` build in a public image (D3 and owner answer 1 keep it local); copied help text. Reversal: a PR copies reference code or wording, or `generic` reaches the image or a demo.

## Exit

Set the scope to `cerberus`. Delete the `generic` code paths and their tests.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Can a copied or unreviewed function reach a shell or a write path? | D2 and D3, and a Sonnet review per risky function. Weaker: copied wording needs a manual check |
| Cost Optimization | Can the work grow without a limit? | Hours per step and the 150 percent stop (D6). $0 idle |
| Reliability | Does the console still fail closed? | D4 and D5 keep the read-only and gate rules |
| Operational Excellence | Can one person run and test it? | One PR a step; fake-model tests in phase A |
| Sustainability | Does anything run while idle? | No |

## Acceptance evidence

Status: **Accepted** (2026-12-23), design stage. The steps listed under Status are built. 21.20g and the scope switch are not built.

| Claim | Evidence | State on 2026-12-23 |
|---|---|---|
| Owner goal (quoted above) | owner prompt of 2026-12-19, relayed by the main session | recorded |
| Owner answers 1 to 3 | plan, "Owner words and answers" | recorded |
| Owner decision | "Accept ADR 0043 and build 21.20g first", 2026-12-23, relayed by the main session | accepted (design) |
| Clean-room idea source | OpenCode (public repository and docs), named in the parity plan, "Idea source" (2026-12-21); ideas only | recorded; each PR names it; no code comparison done (U) |
| OpenCode is MIT | per the parity plan (PR #376), read from the public repository LICENSE on 2026-12-19 | not re-read for this ADR |
| Threat-model rows 28 (model prompt), 32 (evidence refs), 33 (saved templates), 34 (headless client) | `docs/security/console-threat-model.md`; `make threat-model-check` on 2026-12-23 | rows exist with paths and named tests; the named tests are not re-run for this record (U) |
| Threat-model row 35 | named in the owner card; the file ends at row 34 | **does not exist** (U) |
| Tests of the built steps | each step's PR; `make verify` on 2026-12-23 for this docs-only change | the steps' tests ran in their PRs; this record adds no code |
| Real model call | none in any 21.20 step; ADR 0039 D8 as amended by ADR 0041 D6 untouched | no real-model run exists (U) |
| Scope switch and generic scope | not built (D3) | not built |
| First gated function | first gated function: ADR 0045 (Accepted 2026-12-23) | accepted; build not started |
| Gated functions (shell, file write, plugins, client MCP, providers, rules file, hosted share, cookie pairing) | none built; each needs its own decision record and a Sonnet security review | first record accepted (ADR 0045); no gated function built |
| Hours | the parity plan, section 6 | estimate (U) |
