# 42. Cerberus Console desktop and Rust: later, and only on a trigger

Date: 2026-12-13

## Status

Accepted (2026-12-13) as a design decision (owner answer: "Accept all three", given to a
prompt and relayed by the main session). The acceptance covers
the record as written, including the choices marked "plan" or "proposed by this record".
The owner waived the Opus review of the written record; only the Opus plan ran. Runtime
claims are unverified. Nothing is built.
This ADR amends no earlier ADR:
[ADR 0037](0037-console-local-product-app.md) keeps Electron and Tauri out of scope, and
[ADR 0039](0039-console-investigator.md) D2 says a desktop application needs a later ADR.
This is that record, and it answers "not yet". It sits beside
[ADR 0040](0040-console-frontend-stack.md) and
[ADR 0041](0041-console-terminal-client.md). Plan:
[2026-12-13-frontend-solid-tui.md](../plans/2026-12-13-frontend-solid-tui.md) (an Opus
plan of 2026-12-13, with the owner's answers). Marks: (V) verified from a file or a
public source on 2026-12-13; (U) unverified.
Amended by ADR 0049 (Proposed, 2026-12-27): D2 only, a second Rust trigger (a differential test oracle that is never shipped).

## Context

The owner's wider direction names a desktop application after the web and terminal
clients, and Rust has been raised for speed. The owner has 6 to 8 hours a week, and the
web and terminal work is already about 85 h (ADR 0040 D9).

- (V) OpenCode v2.5.1 ships its desktop with Electron 44.9.1.
- (V) Today's server and data processing are Python.
- (U) No hotspot has been measured in the console server.
- (U) Tauri and Electron size, memory and upkeep for this app.

## Decision

Both choices below are from the Opus plan. The owner asked for separate records; no
separate answer on the content is recorded.

### D1. Desktop

| Option | Gives up |
|---|---|
| **None now (chosen: plan)** | A desktop icon, a native window and OS integration |
| Tauri 2 | Owner hours; a Rust toolchain and WebView differences per platform (U) |
| Electron | Owner hours; a large runtime to patch and ship (U) |

**Trigger.** The web and terminal clients are done **and** there is a named need that the
browser cannot meet. Then an amendment chooses Tauri or Electron. ADR 0037's
out-of-scope line stays until then.

### D2. Rust

| Option | Gives up |
|---|---|
| **Only for a measured hotspot (chosen: plan)** | Early Rust practice on this project |
| Rewrite the server in Rust | The existing Python server, tests and freeze controls; many hours |
| A Rust module now, as practice | Time, and a second toolchain with no need |

A hotspot means a committed benchmark that shows it, for example JSONL or event parsing
in the server. Python stays for data processing. When Rust comes: `Cargo.lock`,
`cargo-deny` or `cargo-audit`, Dependabot `cargo` and a pinned toolchain, in the
amendment that adds it.

### D3. ADR 0031 selection rule

A deferral adds no work. It parks desktop and Rust and replaces nothing. A later
amendment must pass the rule on its own.

## Consequences

**Good**

- No hours, no new toolchain and no new supply chain now.

**Given up**

- A desktop application for now. ADR 0039 D2's "needs a later ADR" becomes "not yet".
- Rust experience from this project for now.

**Risks**

- The trigger is never tested because no benchmark is written. Accepted: no need is
  known.

## Exit

Nothing to remove. An amendment changes the answer when a trigger is met.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Does a new runtime or language widen the attack surface? | Not now: none is added |
| Cost Optimization | What does it cost to build and keep? | Nothing now; hours stay on the clients and E1 |
| Reliability | Does anything existing depend on it? | No. The browser and the terminal cover use |
| Operational Excellence | Can one person keep more toolchains? | Deferring keeps Python and one JavaScript workspace |
| Performance Efficiency | Is there a measured need? | None measured (U). The benchmark is the gate |
| Sustainability | Does anything run while idle? | No |

## Acceptance evidence

Status: **Accepted** (2026-12-13) as a design decision. Nothing built; runtime items are
unverified.

| Claim | Evidence | State on 2026-12-13 |
|---|---|---|
| Owner decision | "Accept all three", 2026-12-13, a prompt answer relayed by the main session | accepted (design only) |
| Opus plan | [the plan](../plans/2026-12-13-frontend-solid-tui.md), 2026-12-13 | ran |
| Opus review of this written record | the owner waived it (2026-12-13) | **not run** |
| Owner answer: separate records | plan, "Owner answers" | recorded |
| OpenCode desktop uses Electron | `packages/desktop/package.json` at v2.5.1 | verified |
| A console hotspot | a committed benchmark | none; not tested (U) |
| Tauri and Electron cost for this app | a spike after the trigger | not tested (U) |
