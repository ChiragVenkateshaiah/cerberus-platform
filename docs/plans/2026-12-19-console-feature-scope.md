# Plan: ADR 0043, console feature scope (open-source-class features first, clean-room, scope to the investigator later)

Review fixes applied 2026-12-19 (Sonnet review).

Date: 2026-12-19. Planned by the decision agent (Opus). The ADR is written as Proposed; the owner
accepts it with a word.

## Owner words and answers

- 2026-12-19, verbatim: "Let's keep the goal to implement completely open sourced features and then
  we will scope it to the incident investigator console as Cerberus. We will only take ideas not code
  where the license not allows if any. Keeping that gate, let's build features which works as
  OpenCode console as well. Code is ours and ideas are ours. We are just referring Open Source code
  base for testing and complimentary." Then: "Make it an ADR if required and add it to Claude.md file
  if that makes the memory and context engineering file."
- Question 1 (may the `generic` scope ship outside the laptop, in the image or a public demo): No,
  local only. Only the `cerberus` scope ships.
- Question 2 (which conflicting function gets the first decision record, and with it the scope-switch
  build of about 6 h): none until 21.20a to 21.20k are done; then the owner picks hosted share or the
  rules file.
- Question 3 (when phase B starts): when ADR 0041 D6 allows a real model call (20.2 and 21.11b merged,
  the employment-agreement check recorded, the role PR applied, the money OK). The E1 live report
  gates only 21.11f and public demos.

## Facts (sources)

- The owner asked on 2026-12-15 for "exactly the same functionalities as that of OpenCode"
  (Phases.md, 21.15). The parity plan (PR #376, `docs/plans/2026-12-19-console-opencode-parity.md`)
  has 24 gap rows and steps 21.20a to 21.20m. Its section 5 lists the functions that conflict with
  accepted ADRs: shell, file edit or write, plugins and custom tools, client-side MCP, many
  providers, a rules file and user agents, hosted share, cookie pairing, LSP.
- OpenCode is MIT (the LICENSE file was read on 2026-12-19; ADR 0040 Context records the same).
- ADR 0039 D1: the console is not a coding agent (no shell, no file write, no free-text query, no
  URL fetch, no write path); D4: sessions are local and masked; ADR 0036: aggregates only.
- ADR 0040 D2 has a no-copy rule: layout inspiration from OpenCode (MIT) is allowed; copying source,
  names, logos, icons, theme files or wording is not.
- The model gates are ADR 0039 D8 as amended by ADR 0041 D6. Fake-model work is allowed now.
- The stop rule: a step that passes 150 percent of its hours stops for an owner decision (ADR 0039
  D9; Phases.md calls it the 50% stop).
- The repo has no root `CLAUDE.md`. `.claude/agents/cerberus-*.md` and `.claude/commands/*.md` are
  tracked, so they are public.

## Recommendation

Accept a two-phase goal and a strict clean-room rule. Leave the ADR 0039 read-only and aggregates-only
rules intact (do not amend them). Name the scope switch in the ADR, default `cerberus`, and build it
together with the first feature that has its own accepted record, not before.

## ADR outline (docs/adr/0043-console-feature-scope-clean-room.md; status Proposed, 2026-12-19)

Format of ADR 0040 and 0041: Status, Context (with (V)/(U) marks), Decision D1 to D6, Consequences,
Exit, Well-Architected, Acceptance evidence. Quote the owner's words once, verbatim.

- D1 Goal. Phase A builds OpenCode-class console functions as our own code, on the fake model, within
  ADR 0039, 0040 and 0041 as they stand; the function list is the #376 gap table, rows marked build or
  defer. Phase B scopes the console to the Cerberus Console Investigator and starts when a real model
  call is allowed under ADR 0041 D6. What narrows in phase B: only allowlisted models that passed the
  ADR 0039 D7 eval are offered; prompt modes are incident modes (triage, explain), each with an eval;
  context references are evidence ids (`@run:`, `@finding:`) that resolve to one recorded aggregate
  row, never files; screens, help text and docs use incident terms and the Cerberus Console name only;
  functions with no incident value (LSP, editor plugins) are not carried over; the container image and
  every public demo run in the `cerberus` scope only.
- D2 Clean-room rule (replaces the ADR 0040 D2 no-copy wording; stricter). We take ideas, not code. No
  code, text, name, logo, icon, theme file or wording is copied from OpenCode or any other open-source
  project, even where its license allows reuse. A reference project is studied through its public docs
  and observed behaviour and used to compare our behaviour in tests; it is never imported as code or
  as a dependency. The license of each reference project is read from its LICENSE file and recorded
  with the date in this ADR (OpenCode: MIT, read 2026-12-19). Where a license does not allow reuse, the
  rule is the same: ideas only. Each PR that implements a referenced function states its idea source (a
  public URL) and that the code is ours. Libraries chosen by an accepted ADR (SolidJS, Kobalte, OpenTUI,
  Bun) are dependencies, not reference projects, and keep their notices in THIRD_PARTY_NOTICES. Layout
  inspiration (pane arrangement, turn timeline) stays allowed, as in ADR 0040 D2.
- D3 Scope switch. A setting `scope = cerberus | generic`, default `cerberus`, gates any function that
  conflicts with an accepted ADR (shell, file edit or write, plugins and custom tools, client-side MCP,
  more than one provider, a rules file or user agents, hosted share, cookie pairing). Each such function
  needs its own accepted decision record and a Sonnet security review, is off by default and is off in
  the container image. That record amends the ADR it conflicts with, by name, for that function only.
  The switch is built in the same step as the first such function, not before. Raw HTML or markdown
  rendering of model text, and row-level data views, stay off in both scopes. The `generic` scope
  never ships outside the laptop (owner answer 1).
- D4 ADR 0039 is not loosened. This ADR does not amend ADR 0039 D1, D4 or the ADR 0036 aggregates-only
  rule. Phase A builds only functions that keep them.
- D5 Gates unchanged. The gates of ADR 0039 D8 as amended by ADR 0041 D6 hold in both phases and both
  scopes. The hostile-text, keyboard-test, Trusted Types and token-in-closure rules hold (ADR 0040 D2
  and D6, ADR 0041 D5). No real model call happens in a 21.20 step before those gates are met.
- D6 Hours. 21.20a to 21.20e are about 26 h, on the fake model, now. 21.20f to 21.20k are about 31 h.
  21.20l and 21.20m (18 h) wait for gates and, for 21.20m, a decision record. The scope switch is about
  6 h, counted in the first gated function's step. A step that passes 150 percent of its hours stops
  for an owner decision. The E1 owner steps come first in any week.

Consequences: a clear end state, a code base that is clean for a public portfolio, and an ADR trail
per risky function. Cost: each function is written twice (TUI and web). Gives up: fast reuse of MIT
code and "exactly the same" functions. Risk: scope creep, with D3 as the stop line.
Exit: set the scope to `cerberus`, delete the `generic` code paths and their tests.

## Amends by name

- ADR 0040 D2, the no-copy wording: replaced by D2 of this ADR (add one "Amended by ADR 0043" line to
  the ADR 0040 Status).
- ADR 0039: one pointer line in its Status ("ADR 0043 sets the feature scope; D1 and D4 unchanged").
  No D-text is rewritten.
- Not amended: ADR 0035, 0036, 0037, 0038, 0041, 0042.

## Files to touch (this PR)

1. `docs/adr/0043-console-feature-scope-clean-room.md` (new, Proposed).
2. `docs/adr/0040-console-frontend-stack.md` and `docs/adr/0039-console-investigator.md`: one Status
   line each.
3. `docs/adr-status.md`: a row and a dated note for 0043 (Proposed 2026-12-19).
4. `Phases.md` under 21.15: replace "no step is planned for it yet" with "planned as 21.20 (ADR 0043;
   plan #376)". Do not add 21.20a to 21.20m rows until the owner accepts the ADR.
5. `README.md`: one sentence in the Phase 21 paragraph that says the console grows towards the
   functions of open-source coding-agent consoles as our own code (ideas only), then is scoped to the
   Cerberus incident investigator, and that the read-only and aggregates-only rules stay (link to the
   ADR).

## Separate small item: root CLAUDE.md (its own PR, after this one)

A public-safe file under 60 lines. It belongs in the file (pointers, not copies): purpose in one line;
the model split (project agents `.claude/agents/cerberus-*` and `/decision`; Opus plans decisions only,
Sonnet reviews and tests, Haiku writes files and runs git); where things live (`checkpoint.md`,
`Phases.md`, `docs/adr/` and `docs/adr-status.md`, `docs/plans/`, `docs/security/console-threat-model.md`);
the clean-room rule in two lines linking ADR 0043 D2; the console gates (fake model only until the ADR
0039 D8 and ADR 0041 D6 gates are met; read-only and aggregates only; hostile text renders as text
only; keyboard tests for each dialog, menu and list; Trusted Types; tokens stay in closures, never in
files or the URL; the `cerberus` scope is the default); the inference Region rule from the ADR 0032
amendment (add this line only after PR #378 merges); safety rules (never print secrets, keys, tokens,
ARNs or account ids; the owner runs `terraform apply`, agents run plan only, CI applies `dev-standing`
only; never delete bucket data; no merge without the owner's word; `dev-compute` is destroyed to zero
after each session; budget $20 a month and $0 idle; the 150 percent hours stop); style (one PR per
step; plain technical English in files). It stays private (memory or ADRs, not the file): the owner's
name, email, employer, career goals and the employment-agreement details; AWS account ids, profiles,
ARNs and local paths; the LinkedIn schedule and strategy notes. Checks: `wc -l CLAUDE.md` is below 60;
a grep for `@`, `/home/`, 12-digit numbers and `arn:` returns nothing; a Sonnet review.

## Risks

- The clean-room rule could be read as banning ordinary dependencies: the library sentence in D2
  closes this.
- "Exactly the same" has no end: D3 is the stop line.
- A `generic` scope in a public image or demo could expose shell or write paths: D3 and owner answer 1
  keep it local.
- An idea-source line can still copy wording (help text): reviewers check new user-visible strings
  against the reference docs.
- CLAUDE.md is public: a later edit could leak private data; the grep check guards it.
