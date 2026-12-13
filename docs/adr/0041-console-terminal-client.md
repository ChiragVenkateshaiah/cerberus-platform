# 41. Cerberus Console terminal client first, with a developer mode on Bedrock

Date: 2026-12-13

## Status

Accepted (2026-12-13) as a design decision (owner answer: "Accept all three", given to a
prompt and relayed by the main session). The acceptance covers the record as written,
including the choices marked "plan" or "proposed by this record". The owner waived the
Opus review of the written record; only the Opus plan ran. Runtime claims are
unverified. Nothing is built, no role is enabled and no model call is made. This ADR
amends [ADR 0035](0035-cerberus-console-v2.md) (Decision 3, the money rule), [ADR
0037](0037-console-local-product-app.md) (Decision 6) and [ADR
0039](0039-console-investigator.md) (Decisions 2, 5, 8 and 9) by name and in part. One
"Amended by ADR 0041 (Accepted, 2026-12-13)" note is in the Status of each. No Decision
text is rewritten.

It builds on [ADR 0040](0040-console-frontend-stack.md); see also
[ADR 0042](0042-console-desktop-and-rust.md). The facts, options and build steps are in
[the plan](../plans/2026-12-13-frontend-solid-tui.md) (an Opus plan of 2026-12-13, with
the owner's answers). Where the plan and this ADR differ, this ADR holds. Marks: (V)
verified from a file or a public source on 2026-12-13; (U) unverified.

## Context

The owner asked for the terminal client first, with a way to try it against a real model
in December (developer mode, Claude Haiku 4.5, at most $1), and with AWS reads through
the existing commands.

Facts this ADR relies on.

- (V) The command grammar has `status`, `runs` and `cost`
  (`console/cerberus_console/grammar.py`). Only `status` reads AWS (Prometheus, Step
  Functions, Athena). `runs` and `cost` read the committed run records; `cost` makes no
  Cost Explorer call. The app's live mode wires only `status` and `run <id>`
  (`console/cerberus_app/live.py`).
- (V) `console/cerberus_console/sanitize.py` keeps printable ASCII and newline. A tab
  becomes a space and every other character becomes `?`. It is Python.
- (V) The role `cerberus-ops-agent` is disabled (`enabled = false`, empty profile id in
  `envs/dev-standing`). Its policy grants `bedrock:InvokeModel` only. CI applies
  `dev-standing` on a push to `main` that changes it.
- (V) `agents/agent_eval/live.py` keeps `~/.cerberus/ai-spend.jsonl`, has a $3 ceiling
  for 2026-12 and imports the frozen `bedrock.py`.
- (V) ADR 0039 D8: gate 1, no investigator or `cerberus_core` code before the E1 live
  report; gate 2, the employment-agreement check before 20.2, and 20.2 merged before
  21.11a; gate 3, gates 1 and 2, the role PR merged and applied, and a dated money OK.
- (V) `@opentui/core` 0.9.17 is MIT and pre-1.0. It declares Bun 1.3.14 or later, or Node
  26.4.0 or later (experimental FFI). Its native library comes as one optional package
  per platform, and the package has no install script. OpenCode v2.5.1 uses 0.9.13.
- (U) The Haiku 4.5 `us.` profile id, its routed Regions and all Bedrock prices.

### Corrections to the plan

The plan is copied as written, with one owner answer added. These points are corrected.

1. It treats `status`, `runs` and `cost` as AWS reads. Only `status` is one.
2. Its hostile test asserts that no `0x1b` byte reaches the terminal writer. A terminal
   interface writes escape sequences itself for colour and cursor, so that test cannot
   pass. The test is on the data (Decision 5).
3. It says the TUI sanitizes with `sanitize.py`. That is Python; the TUI needs its own
   port, with a parity test.
4. It starts the server core now, but leaves ADR 0039's rule "20.2 merged before 21.11a"
   and the masking that lives in `cerberus_core` unsaid. Decision 6 settles both.
5. It asks to change the Phase 19.2 gate text. The 19.2 public edge chat keeps its gate;
   nothing here changes it.
6. Its hours put developer mode after about 49 h of work (32 h to a terminal on fake
   data, then 6, 2, 5 and the 4 h of 21.11b). At 6 to 8 h a week that is 6 to 8 weeks,
   so **the December $1 OK is likely to lapse unused**.

## Decision

"Owner" means an owner answer of 2026-12-13. "Plan" means the Opus plan chose it and no
separate owner answer is recorded.

### D1. Terminal runtime

| Option | Gives up |
|---|---|
| **OpenTUI 0.9.x with Solid on Bun, with the fallback rule (chosen: owner)** | Stability: a pre-1.0 library with a native part; a second runtime beside Python |
| Textual (Python) | Shared client logic with the web; the SolidJS learning goal |
| A plain line CLI | A timeline, panes and live status; it is the fallback |

**Kill rule.** If OpenTUI cannot meet the ADR 0040 D5 controls, or 21.15 passes 150
percent of its hours, fall back to the line CLI (`make inv`, ADR 0039 step 21.11c).
OpenTUI is pinned to an exact version.

This replaces ADR 0039's CLI step 21.11c with 21.15 (`make tui`), unless the kill rule
fires.

### D2. Transport and credentials

| Option | Gives up |
|---|---|
| **The TUI is only a client of the local server, with the ADR 0039 D3 token and SSE (chosen: plan)** | A second process to start |
| The TUI calls Bedrock and AWS itself | One place for caps, masking, sanitizing and credentials |
| A compiled release of the TUI | Upkeep of a release and its supply chain |

The TUI never holds AWS or Bedrock credentials. It runs from source with `make tui`. No
compiled release. The server is started with `--investigator` (ADR 0039 D2).

### D3. AWS reads

| Option | Gives up |
|---|---|
| **The existing `status`, `runs` and `cost` commands through a server GET route (chosen: owner)** | Any new question; `runs` and `cost` show recorded data, not the live account |
| A new live reader, such as Cost Explorer | $0.01 a call (U), a new IAM grant and new code |
| No AWS view | The owner's request |

The route is under `/api/inv/`, so it needs the token. `status` runs only in the ADR 0037
D6 `--live` mode with `ASIA` session keys, and it asks before each call (ADR 0039 D4),
since its Athena read costs cents (U). `runs` and `cost` need no AWS. Results pass the
live gate, are shown to the owner only and **never enter a model prompt**: a test makes
the prompt builder reject `source=live` events.

| Option (live mode with developer mode) | Gives up |
|---|---|
| **Both flags together, with the prompt-builder test (chosen: plan)** | One process holds two credential sets; the rule rests on code and a test |
| `--live` and `--dev-model` refuse each other | The AWS view while testing a model; a simpler boundary |

### D4. Developer mode (amends ADR 0039 D5, ADR 0035 D3)

| Option | Gives up |
|---|---|
| **A flag, `--dev-model`, that calls one unevaluated model under a $1 cap (chosen: owner, Haiku, $1, December)** | The rule that only an evaluated model answers; real money before the injection suite has run |
| Fake model only until the eval passes | Any real-model feel until 21.11f |
| Use the eval harness for trials | A trial through the real client |

Rules, all required:

- Owner only, loopback only. Synthetic, recorded data only.
- Claude Haiku 4.5 only, marked `eval_status: not-evaluated`. Every turn and every
  session file says "not evaluated".
- Refused in container mode. The web client offers no developer mode, and the server
  refuses a developer turn that carries an `Origin` header (a browser sends one on a
  POST). This is a guard, not proof of which client called (U).
- The cap is $1 for 2026-12, in `~/.cerberus/console-spend.jsonl`, through the
  `cerberus_core` ledger: reserve the worst case before each call, settle from returned
  usage, stop hard. The ADR 0035 D3 session, turn and day caps also hold. A model switch
  resets no cap. January needs a new dated owner OK.
- The kill switch and the eval lock are checked first.
- One-hour `cerberus-ops-agent` credentials, obtained from `cerberus-admin`.
- One log line a turn: ids, tokens, cost, cap state. No text.
- It imports neither `live.py` nor `bedrock.py`.
- The ADR 0039 D7 evaluation bar still applies before any demo, screenshot or post.

**Money.** This $1 is the console line itself, not money on top of it. It is on top of
the $3 E1 ceiling, so AI spend in December can reach $4 (owner answer). The $20 monthly
guardrail and the December exception (adr-status.md) are not changed. Whatever developer
mode spends in December is not there for the 21.11f eval rows in that month.

**Role.** Enabling `cerberus-ops-agent` is its own `dev-standing` PR with the profile id
and routed Regions and an Opus security pass. The owner applies it locally as
`cerberus-admin` (module README); merging it also starts the CI apply. This ADR changes
no Terraform.

### D5. Hostile data in the terminal

| Option | Gives up |
|---|---|
| **Sanitize on the server before SSE and again in the TUI before render (chosen: plan)** | Non-ASCII text (names, accents) shows as `?`; one rule written twice |
| Server only | A second layer against a server bug |
| Render markdown to ANSI | Safety: model text could write terminal controls |

The server sanitizes all text, model output included, with the `sanitize.py` rule. The
TUI applies the same rule to every string before it reaches a text element: no ESC, CSI,
OSC (8 links, 52 clipboard, title set), DCS, C0 or C1, bidi or zero-width characters.
Long lines are wrapped or cut. Model text is plain: no markdown to ANSI, no link from
data. The test feeds a hostile fixture and asserts that no string handed to the renderer
holds a byte outside printable ASCII and newline, and that the rendered output holds no
escape sequence that came from the fixture. It runs on both the TypeScript and Python
forms of the rule.

**Keyboard behaviour (owner, 2026-12-13).** The terminal has no Kobalte, so its dialogs,
menus and lists are our own. Each gets the same keyboard test cases as the web (ADR 0040
D2), run in the terminal: open; focus is trapped and returns on close; arrow, Home and End
movement; Enter and Escape; visible focus. They are part of the component's done criteria.
The timeline is our own. Whether OpenTUI's test renderer can drive these cases is (U).

### D6. Gates (amends ADR 0039 D8 and D9)

| Option | What may start now | Gives up |
|---|---|---|
| **A. Server and client on the `FakeAdapter` start now; `cerberus_core`, the role PR and developer mode still wait (chosen: plan, follows the owner's "CLI first")** | 21.11a, 21.13 to 21.15 | Some owner hours before E1-Core; developer mode still waits for the E1 report |
| B. Also start 20.2, the role PR and developer mode before the E1 report | All of it | The E1 focus that gate 1 protects, and more review time in E1 week |
| C. Keep ADR 0039 D8 | Documents only | The owner's "CLI first" now |

**Owner order (2026-12-13, by prompt).** This amends ADR 0039 D8 gate 2. 21.11a (the server)
and the terminal client on the `FakeAdapter` may start and merge before step 20.2 and before
the employment-agreement check. They spend nothing and have no ledger need. The check must
still be recorded before 20.2 (ADR 0036 D10, unchanged). 20.2 must be merged before developer
mode or any real Bedrock call. Gate 1 is lifted for fake-adapter work, as below.

Under A, gate 1 is lifted only for the investigator server and its clients (the terminal
client, `client-core` and the workspace) on the `FakeAdapter`. Conditions:

- ADR 0039's "20.2 merged before 21.11a" no longer holds. Instead, **20.2 and the context
  and masking step 21.11b are merged before any real model call**, and until then the
  server takes synthetic text only.
- Gate 2's employment-agreement check before 20.2 stays.
- Gate 3 stays for 21.11f. Developer mode needs the same: the E1 report on `main`
  (gate 1), 20.2 and the check (gate 2), 21.11b, the role PR merged and applied, and the
  money OK.
- The dated money OK for December developer mode is recorded in
  [adr-status.md](../adr-status.md) (owner, 2026-12-13). It does not open a gate.

The owner answered on money and order, not on whether developer mode waits for the E1
report. This record takes the stricter reading. The owner accepted this record with option A;
option B would need an amendment.

### D7. ADR 0031 selection rule

FDE-relevant: the terminal is how an engineer works an incident on a customer laptop. AI
skill: an agent client with cost control and hostile-output handling. Cloud skill: IAM
short-lived credentials and Bedrock. Canada-relevant only with the ADR 0035 D9 limits:
model inference is in US Regions. It replaces nothing on the ADR 0031 roadmap.

## Consequences

**Good**

- A usable console early, testable at $0 on the `FakeAdapter`.
- One server holds the caps, masking and credentials.
- $0 idle.

**Given up**

- The "only evaluated models answer" rule, in developer mode only.
- A simple order: the server core now comes before `cerberus_core`.
- Non-ASCII text in the terminal.

**Risks**

- OpenTUI pre-1.0 and its native library. Kill rule in D1.
- Developer-mode output leaks into a post. The "not evaluated" label and the D7 bar of
  ADR 0039; both rest partly on the owner.
- Injection against an unevaluated model. Read-only tools, synthetic data, no shell, the
  caps.
- A server core written before masking exists. Synthetic text only until 21.11b.
- Hours slip against E1.

**Reversal triggers.** A request without the token starts a turn. A cap fails open.
Developer spend passes $1. A `source=live` event reaches a prompt. An escape sequence
from data reaches the terminal. A step passes 150 percent of its hours.

## Exit

Delete `console/tui`, the AWS route and the `--dev-model` flag; set the role back to
disabled. Ledger rows stay. `make app` keeps working.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Can text drive the terminal, or live data reach a model? | Sanitize twice, token on every route, no credentials in the client, a test that rejects live events in a prompt. Weaker: an unevaluated model |
| Cost Optimization | Can developer mode pass $1? | Reserve before each call, hard stop, kill switch, $0 idle. Prices are (U) |
| Reliability | What happens when Bedrock or the server fails in a turn? | Fail closed, keep the reserve, the session file holds the earlier turns |
| Operational Excellence | Can one person run and test it? | `make tui` on the `FakeAdapter`; one PR a step |
| Performance Efficiency | Does a turn feel responsive? | Turns arrive whole; events show progress. Latency is (U) |
| Sustainability | Does anything run while idle? | No |

The main tension is an early real-model trial against the evaluation rule. The trial is
kept small, marked, synthetic and capped.

## Acceptance evidence

Status: **Accepted** (2026-12-13) as a design decision. Nothing built; runtime items are
unverified.

| Claim | Evidence | State on 2026-12-13 |
|---|---|---|
| Owner decision | "Accept all three", 2026-12-13, a prompt answer relayed by the main session | accepted (design only) |
| Opus plan | [the plan](../plans/2026-12-13-frontend-solid-tui.md), 2026-12-13 | ran |
| Opus review of this written record | the owner waived it (2026-12-13) | **not run** |
| Owner answers: OpenTUI with fallback; $1 developer line on top of $3; CLI first; AWS reads by the existing commands | plan, "Owner answers" | recorded |
| Which commands read AWS | `console/cerberus_console/commands.py`, `cerberus_app/live.py` | read |
| `sanitize.py` behaviour | `console/cerberus_console/sanitize.py` | read |
| Role disabled; CI applies `dev-standing` | `envs/dev-standing/main.tf`, `terraform-apply.yml` | read; state in AWS is (U) |
| OpenTUI runtimes and packaging | package README and registry.npmjs.org | read; not installed (U) |
| Profile id, routed Regions, prices | the Bedrock console (role PR) | not tested (U) |
| Token route, live ask, prompt rejects live events | pytest (21.11a, 21.16) | not built |
| Terminal hostile test and parity of the two sanitizers | 21.15 | not built |
| Ledger, kill switch, caps | 20.2 | not built |
| Developer-mode flag, labels, Origin refusal, log line | pytest (21.16) | not built |
| Keyboard tests for each terminal dialog, menu and list | 21.15 | not built |
| Terminal client | 21.15 | not built |
| Hours | the step records | estimate (U) |
