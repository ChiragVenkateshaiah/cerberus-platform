# Changelog

All notable changes to Cerberus are listed here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/) with a codename per minor version (see docs/releases/README.md).

## [Unreleased]

Nothing yet.

## [0.1.0] Acheron, 2026-12-24 (alpha)

### Added

**Investigator server and clients**

- Local investigator server that answers questions about recorded runs. The model is a scripted fake for now (#325, #329).
- Context limits, compaction (shortening of old turns) and masking of sensitive values (#331).
- Shared client core: typed API, live event stream (SSE), state and text cleaning for both clients (#333, #335).
- Terminal client: slash command menu, dialogs, session and AWS views (#336, #337).
- Web client: token entry, chat view, dialogs, model switch, sessions, AWS views and keyboard tests (#341, #344, #345).
- Web client: bundle size and theme checks, reduced-motion checks (less animation), and a shell with replay,
  runs, security and parity screens (#346, #347, #348, #349, #350).

**Sessions, tabs, compare and run views**

- Session list with a filter, a title, a `--last` start flag, and the model shown in the status line (#385).
- Run timeline: each step of one recorded run, on the server and in both clients (#400, #401).
- Compare view for two recorded runs: `/compare` in the terminal and a panel in the web client (#407, #412, #416).
- Tabs for several sessions, in the shared core, the terminal client and the web client (#411, #415, #422).

**Commands, palette and tool blocks**

- Command palette on the web (Ctrl+K), argument hints, and an `/export` stub (#387).
- Local `/export` writes masked text with no network, and `/retry` sends the last message again (#393).
- Tool blocks that fold and expand, with run time, and a `/tools` command (#392).

**Evidence refs**

- Evidence refs (`@run:<id>`): attach one recorded run to a question. The server checks each reference (#424, #428, #429, #430).

**Saved templates and headless run**

- Built-in saved prompt templates, in the shared core and both clients (#434, #435, #436).
- Headless `cerberus run`: ask one question from a script or the command line, with text or JSON output (#438, #439).

**Findings and reviews list**

- Read-only list of findings and reviews: server route, terminal screen and web screen (#440, #441, #443).

**Owner decision marks (ADR 0045)**

- Local owner decision marks on findings and reviews. The record stays on the laptop (#446, #447, #448, #449, #450).

**Read-only policy view**

- `/policy`: a read-only table of each tool and its limits, in the terminal and the web client (#452, #453).

**Leader key**

- Leader key and which-key hint (a menu of the keys that come next) in the terminal client and the web client (#454, #485).

**Session import**

- `/import` in the terminal and the web client: read a masked export file back as a read-only session. The web client reads the file in the browser and sends nothing (#457, #481).

**Live reads**

- Ask-first for live reads: one shared policy used by the web and terminal clients (#444, #445).

**API, config and meters**

- API reference from the server's OpenAPI file, with an example client (#402).
- Config file `~/.cerberus/console.json` with two themes (#398).
- Keymap setting for the terminal and web clients (#404).
- Cost and context meters in the status line (#423).

**Model gate groundwork (off: no real model call is possible)**

- `cerberus_core`: a kill switch, a local spend ledger with caps, wider masking of secrets, and a gate that lets only the fake model run until every check passes (#473, #474).
- The system prompt names the tool-output markers, and the eval corpus plants key and password canaries (#477).
- Bedrock adapter, built offline against a stub, with an owner config outside the repo, an eval-row gate and a money-OK check. No runtime exists and no model is offered (#479).
- Groundwork for the real runtime, still off: prices and the profile id are committed fields (empty today), a route and a run record for the first live eval, a lock for that eval, checks on the AI home and on the retry and timeout settings, and a ledger field named `source_region` (#486).

**Releases**

- One Cerberus version for the whole product, a codename for each minor version, a names table and a `make version-check` that keeps every version number in step (#458).
- The Cerberus version is shown in the terminal, the CLI and the OpenAPI document (#460).
- The Cerberus version is shown in the web footer (#461).

**Guides**

- Run-from-zero guide: a fresh-checkout walk-through with its run log and screenshots (#462).
- Demo script (10 minutes, with a 5-minute cut) and the recording plan, for the Milestone 1 demo (#463).
- Milestone 1 verification run: the features marked not verified were driven for real, with screenshots and terminal captures (#466).
- README wording check: stale claims fixed, and the one local record (the owner decision marks) stated (#465).
- Owner runbook for the first live call, updated for the eval caps, the ledger seal, the house rules, `/draft` and the lazy credential chain (#496, #498). These are docs only.
- Demo video pipeline: one scenes file drives the narration, subtitles and actions. No video, audio or voice model is in the repo (#499).
- Console architecture page and GIF in `docs/architecture/`, with the Opus review findings applied (#518).

**Fake model only (this release)**

- The console still answers with the scripted fake model. No real model answer is shown, and the console makes no AWS call.

**House rules file (ADR 0046, accepted 2026-12-26)**

- Optional house rules file for the console. It is off by default and turned on with `--house-rules` (#492, #493).
- The file is guidance only. It is bound by hash to the session, and it is used with the fake model only.
- The read-only route `GET /api/inv/rules` returns the rules. The client core can call it (#504).
- The `/rules` view in the terminal and the web client shows the rules, read-only (#511).

**Long drafts: multi-line composer and `/draft` (ADR 0047, accepted 2026-12-26)**

- Terminal client: a paste keeps its line breaks, and Alt+Enter adds a new line (#491).
- `/draft <name>` loads a file that the owner wrote into the draft (#494).
- The external editor stays deferred.

**Spend ledger seal and reset (#495)**

- A missing or rolled-back spend ledger no longer reopens the month cap. The refusal is named `ledger_missing`.
- The owner runs the reset.

**Eval-window caps (ADR 0048, accepted 2026-12-26)**

- The caps apply to the eval route only. The eval is one day long.
- The day cap is $2.00. The December month cap is $2.00. The session cap and the turn cap do not change.
- The ledger is hardened, and a first-start race in the ledger seal is fixed (#497, #501).

**Real model runtime, built offline (#489)**

- A Bedrock runtime package, tested with a stub. It is converse only, with one attempt and an assume-role helper.
- The runtime is not used yet. No model is called.

**Development tools (#500)**

- Work-in-progress branch push script, with a secret scan (`tools/ops/wip_push.sh`).
- A development handoff guide, so a new session can resume from the repository (`docs/guides/dev-handoff.md`).

### Changed

**Dependencies**

- Dependency update groups for bun, pip and GitHub Actions (#475, #476, #478).

**Web client**

- Web bundle size budget raised from 81 KB to 84 KB, by owner decision (#425). Later raises to 85, 88, 90, 93 and 94 KB were also owner decisions, recorded in ADR 0040 and the budget script (#440, #450).
- The old React app is retired. The container builds the Solid client (a web UI library) by default (#351, #352, #357).
- Container image may be above 200 MB, by owner decision under ADR 0038 (#356).
- Bun (a JavaScript runtime) pins moved together to 1.4.5 and 1.5.0, and TypeScript to 7.0.2 (#361, #370, #371).

**Tests and tools**

- Playwright (a browser test tool) retries a failed test once in CI (#451).
- One shared Terraform provider cache, and `make clean-worktree` (#456).
- `make verify` runs one check at a time, shows step timing and does not skip silently (#383).
- Console milestone tracker added, for Milestone 1 and Milestone 2 (#455).
- CI runs two architecture-level jobs: `ops-tests` (#513) and `rust-oracle` (#517).
- Owner intake kit (#509): scripts under `tools/ops/` that check the Bedrock facts, a dated money OK and the role PR edit before anything is written, and a one-page owner checklist. They hold no real value and call no AWS service.
- Rust oracle slices 20.11b to 20.11e (#517, #520 to #523): skeleton, masking and money differentials, findings and run record. The local record shows 6.2 million requests (about half are the framing echo; 3.1 million without it) and 0 differences. Stage 1 is not done: finding F1 is open. The Rust code is a test oracle and is never shipped.

**Decisions**

- ADR 0040 to 0042 accepted: the console front end is SolidJS, terminal first (#328).
- ADR 0043 (console feature scope and clean-room rule) proposed, then accepted on 2026-12-23 (#382, #442).
- ADR 0044 proposed: our own agent loop now, a Bedrock-native framework (AWS model service) later (#391).
- ADR 0049 accepted by the owner on 2026-12-27 (#516): a Rust differential test oracle for the money core. It is std only, has zero crates, and is never shipped. It does not gate any console feature.

### Fixed

**Test hunts and their fixes (found before the release)**

- Money core fixes from the first hunt, with the one-day eval cap (#501).
- Real-model path guards from the third hunt: the per-call money window, the eval lock, the bearer refusal and the hangs (#503).
- Export and import round-trip fixes from the fourth hunt (#502).
- Terminal client: stream events are batched per tick, and signal exit codes are fixed (#507).

**Quality**

- Test order and race fixes (#512, #519), a terminal fix for huge tool events (#514), and a launch-stub flake fix (#515).

**Frontend**

- The demo question `demo: failed tool` shows a real failed tool block with the scripted fake model (#483). The import screens show a loading text (#484).
- A click on a row in the web Sessions list opens the session. Success notes show as `note:` and not `error:` on the web. The context line says `context: no turn yet` before the first turn on both clients (#480, #481).

**Web end-to-end test races**

- The model select test waits for the list to take focus (#388).
- Each web test run uses a free port and a throwaway home folder (#399).
- Read option highlights are checked live in the keyboard tests (#413).
- Home and End are pressed until the model list takes the key (#427).
- A duplicate RunView import is removed. It broke the typecheck on main (#421).

**Console messages found by the verification run**

- The command-line timeout message says "1 second", not "1 seconds" (#467).
- Terminal notices that are not errors (an export done, a theme change) no longer show under "error:" (#467).
- `/status` without a live read says "not read (no live data returned)" in the terminal and the web client, not "Source: live" (#467).

**Other**

- Launch tests: the signal tests no longer time out under load (#390).
- Security snapshot: the npm-audit row reads `ran:false`, by owner decision (#360).

### Security

- Evidence refs went through an Opus security pass (a review by the Opus model) before merge (#424).
- The console accepts only the literal 127.0.0.1 address (#380).
- Investigator hardening: list bounds, a run lock and a serial gate (#405).
- Run route and run view follow-ups from the Opus security review (#408).
- Console threat model rewritten from the current code, with a check that stops it going stale (#366).
- Threat model tests for rows 7, 10, 21 and 27 (#375, #397), rows 5 and 26 (FIFO session names, HEAD
  framing) (#414), and rows 25 and 27 (busy port) (#403).
- Docs fixes after the Opus reviews of the console ADR chain (#395, #406).
- GitHub Actions pinned by commit SHA (#365, #410).
- Safe Python dependency update group (#409), and a pip group bump across 2 directories (#432).
- parse5 (an HTML parser) overridden to 8.1.1, for a known advisory (#433).
- bun-audit row replaces the npm-audit row in the security snapshot (#381).

### Known issues

- The web model-select end-to-end test is flaky. CI retries it once. The root cause in the Kobalte
  component library is not proven (#388, #427, #451).
- The CI apply of `dev-standing` fails. The owner's local apply clears it.
- The model is a scripted fake. It gives no real answers (#329).
- The web import screen is not built. Session import works in the terminal only (#457).
- The external editor is not built. It needs its own decision record first (#454).

Earlier history (data platform phases 0 to 20, Launch Day) is in Phases.md and the README.
