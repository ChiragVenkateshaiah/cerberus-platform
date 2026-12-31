# Plan: three layers for Cerberus, CLI first (ADR 0050 Amendment 2)

Date: 2026-12-31. Status of the record this plan leads to: Proposed (ADR 0050 Amendment 2). Marks: (U) means unverified.

## 1. Question

Should Cerberus split into three layers: a terminal client, a background server, and extension points? Each layer gets its own config. Should web Phases B and C be replaced by CLI slices, built one feature at a time?

Why now:

- The owner accepted Review 1 on 2026-12-31. Phase A is closed.
- The owner asked to change direction.
- Phase B must not start.

Owner words (2026-12-31, verbatim): "accept Review 1. But I am going to feed the designs and concepts to build on. Let's start with CLI firstly. I mean, I will read the document https://opencode.ai/docs/cli/ and we will implement only the CLI features and functionalities for now. Let's alter the defined plan with PR that we created yesterday to the feature by feature development now, We will focus on building three layers for Cerberus: 1. Terminal Client - It owns Theme, keybinds, input, tabs, alerts, diffs - ~/.config/cerberus/cli.json 2. Background server - it owns Sessions, agents, models, permissions, tools, plugins, MCP - ~/.config/cerberus/cerberus.json(c) and project cerberus.json(c) 3. Extension points - Plugins, SDK, HTTP API, client library - @cerberus/plugin, @cerberus/client, /openapi.json. Let's connect two different clients (TUI and desktop) to the same server. This is why CLI settings live in cli.json and agents, model, and permission settings live in cerberus.json. Let the docs state this split in the CLI intro page."

## 2. Facts

- F1. ADR 0050 is Accepted on 2026-12-30. Amendment 1 (D7) sets Phases A, B and C, with an owner review after each. Review 3 is tied to Milestone 1.
- F2. ADR 0050 D8 (desktop wrapper): ADR 0042 D1 stands ("None now").
- F3. ADR 0043 D3 gates these functions. Each needs its own record and a Sonnet security review: the shell, file edit and write, plugins and custom tools, client-side MCP, more than one provider, a rules file or user agents, hosted share, and cookie pairing. The generic scope never leaves the laptop.
- F4. `SCOPES = ("cerberus","generic")` in `console/cerberus_investigator/scope.py`.
- F5. Model gate: ADR 0039 D8, as amended by ADR 0041 D6. The fake model is the only model until 20.2 and 21.11b merge.
- F6. Client settings today: `~/.cerberus/console.json`. Only `theme`, `keys` and `keys.leader` are read. The limit is 4096 bytes. Unknown keys are ignored. Any problem gives the defaults. The file holds no secret. Source: `console/client-core/src/console-config.ts` and `console/tui/src/config.ts`.
- F7. The server is Python (`console/cerberus_investigator`). The state home `~/.cerberus` is written with mode 0600 and `O_NOFOLLOW`. It holds the sessions, `console.token`, the decision marks (ADR 0045 D1) and `house_rules.txt` (ADR 0046).
- F8. The terminal finds the token at `~/.cerberus/console.token`.
- F9. The server binds 127.0.0.1 only. It uses the fake model only.
- F10. `openapi.json` is committed at `console/cerberus_investigator/openapi.json`, with 13 `/api/inv/*` paths. No `/openapi.json` route was found (U).
- F11. `console/client-core` has a CLI entry at `src/cli/run-cli.ts`. What it does is (U).
- F12. `Phases.md` step 21.22: sub-step A is done. Sub-steps 21.22h to 21.22n are open. Release PR #464 is a draft.
- F13. The next free ADR number is 0051.
- F14. The OpenCode CLI command list in D14 comes from memory (U). The owner confirms it from the page https://opencode.ai/docs/cli/.
- N1. ADR 0051 decides whether the real-model gate (ADR 0039 D8, ADR 0041 D6) applies to a local model. Step 20.2 is ticked (`Phases.md:682`). Step 21.11b is merged as #331 (`Phases.md:780`). The owner proposed O9 (to confirm). The Bedrock-only conditions (the role PR applied, and dated money OK in `docs/adr-status.md`) stay Bedrock-only.
- N2. A gated-function record may open now. ADR 0043 D3 waited for steps 21.20a to 21.20k. Step 21.20g merged on 2026-12-22 (#444, #445). The scope switch is built with the first gated function (ADR 0043 D3).
- N3. `ModelAdapter` exists at `console/cerberus_investigator/adapter.py:29`. `bedrock_adapter.py` implements it. An Ollama adapter fits this interface (U).
- N4. Ollama is in no ADR.

## 3. Constraints

- Cost is $0. All work is local code.
- Do not contradict ADR 0039 D1 and D3, as amended by ADR 0045 D1. The only write is the decision marks, and they stay local.
- Keep ADR 0043 D2 (clean room) and D3.
- Keep ADR 0039 D8 and ADR 0041 D6, except where ADR 0051 will amend them.
- Keep ADR 0042 D1.
- Keep ADR 0024 masking. F-9 is a separate item.

## 4. Options

- **A. Amendment 2 in ADR 0050.** Adds D10 to D16. Pauses Phases B and C in D7. About 2 h (U). It gives up: ADR 0050 gets long.
- **B. A new record for the layers and config.** About 2.5 h (U). One more record. The owner said "alter the plan". This would be a new record; if chosen, the Ollama record moves to 0052.
- **C. Docs and rename only.** About 0.5 h (U). It has no project-config trust rule and no two-client contract.

Config location sub-choice:

- **A1 (chosen).** Config goes in `~/.config/cerberus/`. State (token, sessions, decisions, house rules) stays in `~/.cerberus/`. No path fixed by ADR 0045 or ADR 0046 changes.
- **A2 (not chosen).** Move everything to XDG. This amends three ADRs and moves the secret files.

## 5. Recommendation

Option A with A1. Ollama goes in its own record, ADR 0051.

## 6. ADR outline

Amendment 2 to ADR 0050. Status: Proposed, 2026-12-31. The record itself stays Accepted.

- D7 change: web Phases B and C are paused, not cancelled. Reviews 2 and 3 move with them. Phase B must not start.
- D10. Three layers: terminal client, background server, extension points. Config owners for each layer.
- D11. Config split: file names, location, precedence, JSONC, project trust, bad-file rules, reserved keys, size limits.
- D12. Migration and state: the old file fallback, and the state that stays in `~/.cerberus/`.
- D13. One server, many clients: the HTTP API is the only contract. Loopback bind. Busy rule for a second run.
- D14. CLI slices, one feature at a time: the loop, and the classes (open, needs a card check or a record, gated by ADR 0039 D8 or 0041 D6, gated by ADR 0043 D3, and out of scope).
- D15. Milestone 1 and the web: Milestone 1 becomes "local CLI". The web moves to a later milestone.
- D16. Ollama pointer: ADR 0051 (not written here) and the rules it must meet.
- Consequences, and the "How to review" block.

## 7. Build steps

After the owner accepts the amendment. One small PR per step. Hours are (U).

| Step | Work | Hours (U) | Check |
|---|---|---|---|
| S0 | Amendment 2 record, plus `Phases.md` (new step 21.23 "CLI slices"; Milestone 1 = local CLI; 21.22h to 21.22n paused) and `checkpoint.md` | 2 | Sonnet review |
| S1 | CLI intro page `docs/guides/cli.md`: three layers; the `cli.json` and `cerberus.json` split; why (two clients on one server); precedence; project trust; migration copy command | 1.5 | Sonnet review; links exist |
| S2 | `cli.json(c)` loader in client-core: XDG path, JSONC, old-file fallback and notice | 2.5 | Unit tests, including hostile JSONC; `make tui` runs with no file |
| S3 | `cerberus.json(c)` loader in the server: global plus project, deep merge, strict-only project rule, reserved-key rejection, file-mode check | 4 | pytest with hostile project files; Sonnet security review |
| S4 | `serve` and `attach`: two TUIs on one server; a second run gets "busy". S4 keeps or changes the ADR 0050 D13 rule, and the card says which | 3 | tmux capture; busy test |
| S5a | ADR 0051 Ollama: Opus plan through `/decision` | 2 | May run beside S2 to S4 |
| S5b | Ollama adapter, scope switch, loopback URL check, "local test model" label. Ollama is a generic-scope function (ADR 0043 D3: more than one provider is scope-gated); the generic scope never ships outside the laptop | 4 | Tests: non-loopback URL, redirect, hostile output, masking, cap hit; no network in CI (stub server); one owner run; Sonnet security review; only after ADR 0051 is accepted |
| S6 | Run on the fake model and on Ollama | 2 | Owner run |
| S7 | `session list` | 1.5 | Tests |
| S8+ | Commands the owner picks | 1 to 3 each | Tests; D14 classes are the stop line; `import` and `stats` need the D14 card check first |
| M1 | Milestone 1 review (local CLI), and the F-9 fix | 2 | Owner says accept; PR #464 updated |

Order: S0, then S1. Then S2 and S3 in parallel. Then S4, with S5a beside it. Then S5b. Then S6, S7 and S8+. Then M1.

## 8. Owner choices

Defaults are applied. The owner may change them.

- O1. JSONC for both files: yes.
- O2. Web Phases B and C are paused. The web returns later on AWS, as a third client under its own record.
- O3. Desktop client kind (Tauri, Electron, or web in a window) stays open. A later record amends ADR 0042 D1.
- O4. The Phase A fix buffer is closed by the acceptance.
- O5. F-9 is separate, but it must be fixed before Milestone 1 closes.
- O6. The old-file fallback is removed one release after 0.1.0.
- O7. `$XDG_CONFIG_HOME` is honoured: yes.
- O8. Release #464 keeps the name "Acheron" and version 0.1.0. Its scope becomes "local CLI".
- O9. (to confirm) The real-model gate counts as met for Ollama. The Bedrock conditions do not apply. The owner confirms this when accepting.
- O10. Ollama gets synthetic and replay data only. Real incident data needs a yes from the owner for each session.
- O11. The owner picks the Ollama model and writes it in the global allowlist. The record names no model.

## 9. Security note

- Neither config file may hold a secret. Loaders reject keys named `token`, `key`, `secret`, `password` and `apiKey`.
- No `{env:...}` or `{file:...}` substitution in v1.
- The token stays in `~/.cerberus/console.token` (mode 0600, owner check).
- The server refuses a global or project config file that is group-writable, world-writable, or owned by another user. The check follows the style of `house_rules.py:93`.
- A cloned repository is not trusted (D11.5).
- Bind host is not a config key.
- Config errors print the file path and the key name. They never print the value.
- Ollama: loopback URL only, and no redirects. If Ollama listens on 0.0.0.0, other machines can reach it. The CLI intro page tells the owner to bind it to 127.0.0.1. Cerberus cannot enforce this (U).
- A local model is as untrusted as a cloud model. Model weights come from outside. The model name comes from an owner-written allowlist. No file can make Cerberus pull a model.
- Only the global file can turn the provider on.
- A project file is read with an allowlist. Any key not on the allowlist is an error. The allowlist holds only the strict-only keys.
- The project file search stops at the git root. With no git root, it stops at the start folder.
- A project file picks a model only from the entries that the global file allows.

## 10. Risks, reversal and consequences

Good:

- One config contract per layer.
- A safe default for project files.
- A working CLI after every slice.
- Desktop and web can join later, at no cost to the server.

Given up:

- The web workspace, for now. Review 3, and Milestone 1 as first defined.
- Automatic migration.

Risks:

- Scope creep through "one more command". The D14 classes are the stop line.
- Project-file trust bugs. A Sonnet security review in S3 checks them.
- Two JSONC parsers that disagree. Shared test fixtures prevent this.
- Ollama output injection. Masking and no write tool limit it.
- The busy behaviour is not yet checked. S4 proves it.

Reversal triggers: a project file can loosen a setting; a client reads `cerberus.json`.

Well-Architected:

- Security: project trust, secrets, file modes.
- Operational excellence: clear config errors.
- Cost: $0.

## 11. Owner answers (2026-12-31)

- Q1. Milestone 1 is "just CLI local". The owner says: "We will add a small local ollama LLM to make the calls and check the functionalities even though the model capabilities are limited". The owner plans to build the web app on AWS Cloud later.
- Q2. First commands: `serve` and `attach`.

Open questions: none. Q1 and Q2 are answered.

Simply put: the server is a kitchen. The TUI and the desktop are two waiters at the same window (the HTTP API). Each waiter keeps a notebook (`cli.json`). The kitchen keeps one recipe book (`cerberus.json`). A guest note may say "less salt" (a project file). It may never say "use the knives".
