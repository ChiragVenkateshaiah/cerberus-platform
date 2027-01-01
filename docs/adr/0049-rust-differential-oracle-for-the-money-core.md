# 49. Rust differential oracle for the money core: std only, never shipped, stage 1

Date: 2026-12-27

## Status

Accepted (2026-12-27), design stage. The owner answered "I accept" on 2026-12-27, after the Opus plan and a Sonnet review of the record (CHANGES, all nine findings applied). Amends ADR 0042 D2 (the Rust trigger) by name; amends nothing else. Amendment 2 (Accepted 2027-01-01) moves the D5 CI job to its own path-filtered workflow. The build slices 20.11b to 20.11e are built (20.11e in its PR). Stage 1 is NOT done: the case target is reached, but the finding F1 is open (see Acceptance evidence); the owner decides whether to close it.

Plan: [docs/plans/2026-12-27-rust-core-differential-oracle.md](../plans/2026-12-27-rust-core-differential-oracle.md) (an Opus plan of 2026-12-27). Marks: (V) verified from a file on 2026-12-27; (U) unverified.

## Context

The owner asked for Rust on 2026-12-27. The owner's words, verbatim:

> "Since we have double limit until Jan 4th 2027. Let's rewrite backend with rust wherever it is required for Cerberus Console. Or is it a good time to start writing in Rattle? So, we can say Rattle native console. As and when once Rattle would get concrete."

The plan advised against a wholesale rewrite and against Rattle now. The owner answered "Start 1": a bounded differential port of part of `agents/cerberus_core`. Python stays the shipped code.

The double agent limits end on 2027-01-04 (U, owner statement). The CI and upkeep costs stay after that date.

Facts this record relies on (plan facts F2, F4, F5, F6, F8, F12 and F14):

- (V) F2. ADR 0042 D2 (Accepted 2026-12-13) allows Rust "only for a measured hotspot". It rejected "A Rust module now, as practice". It also says that when Rust comes, the amendment must add `Cargo.lock`, `cargo-deny` or `cargo-audit`, Dependabot `cargo` and a pinned toolchain. An oracle is not a hotspot, so this record amends ADR 0042 D2 by name.
- (V) F4. `masking.py` uses Python `re` on `str`. In Python, `\w`, `\d` and `\b` are Unicode-aware. Rust std has no regex engine. A port with zero crates needs hand-written matchers and Unicode classes that match Python. Python `\d` is category Nd. Rust `char::is_numeric` also covers Nl and No. Python `isalnum` and Rust `is_alphanumeric` also differ. The Unicode table versions of Python 3.12 and the Rust std may differ (U). This is the most likely source of differences.
- (V) F5. The money rules are in `ledger.py`. `to_micro` rounds `Decimal(repr(float))` up. `_parse_money` uses Python `round()`, which rounds half to even. `_parse_row` and `_parse` use `json.loads` with a duplicate-key refusal and a constants refusal, and an unbounded Python `int` for `turn`. `_row_line` uses `json.dumps(sort_keys=True, allow_nan=False)`, which defaults to `ensure_ascii=True`. Rust std has no JSON. The parser and the output must be hand-written to match byte for byte.
- (V) F6. The seal uses `hashlib.sha256`. Rust std has no SHA-256. The ledger and seal file I/O use locks and a torn-tail heal.
- (V) F8. `orchestration/verify.sh` fails a run when it skips a step that CI runs, unless `VERIFY_ALLOW_SKIP=1` is set. The helper is `skip_ci`. A skipped cargo step therefore fails `make verify` on the owner's laptop.
- (U) F12. No Rust toolchain is on the laptop (checked 2026-12-27). It is unverified that `ubuntu-latest` has rustup preinstalled, and which Rust stable version is current on 2026-12-27.
- (U) F14. Rattle is an Anthropic research preview from 2026. It is a Rust-like, dependently typed language. It targets x86-64 Linux without glibc only. It uses a Bazel monorepo and has no package registry. It is not maintained or security audited. Its first compiler needs Cargo. Its proofs stop at a tested model of x86 and Linux. Sources, as titles and sites (the URLs were not checked on 2026-12-27, so no link is given):
  - [linuxiac.com, "Anthropic Open Sources Rattle, a Rust-Like Systems Programming Language"](https://linuxiac.com/anthropic-open-sources-rattle-a-rust-like-systems-programming-language/) (read 2026-12-27);
  - [hackernoon.com, "Rattle vs Rust: Anthropic's new programming language proves code correct down to the x86 bytes"](https://hackernoon.com/rattle-vs-rust-anthropics-new-programming-language-proves-code-correct-down-to-the-x86-bytes) (search result, 2026-12-27);
  - [mezha.net, "Anthropic's Rattle language draws a skeptical response from programmers"](https://mezha.net/eng/news/mezha-a52993081b12c5598ce1f71f_anthropic-s_rattle_language/) (search result, 2026-12-27).

An oracle is not a hotspot. A hotspot is a measured speed need in code that runs for users (ADR 0042 D2). A differential oracle runs only in tests and CI, and it finds wrong answers. It does not make anything faster. This record therefore adds a second Rust trigger, and that trigger is named in the amendment.

Constraints:

- Budget is $20 a month and $0 idle (ADR 0037). The oracle uses no AWS, and a CI minute costs $0 on a public repository (U, GitHub free tier for public repositories).
- The `dev-compute` destroy contract and the CI apply of `dev-standing` are not touched. No Terraform.
- ADR 0044 requires a supply-chain review before any new dependency. The toolchain counts as one.
- ADR 0043 D2 requires a clean room. A port of our own Python is our code.
- ADR 0039 D9 stops a slice at 150 percent of its hours for an owner decision.
- ADR 0039 D8, as amended by ADR 0041 D6, is not touched. The oracle never calls a model.

## Decision

### D1. Scope

Stage 1 covers:

- `masking.mask`, both steps and `MASK_PASSES`;
- the ledger rules `to_micro`, `_format`, `_parse_money`, `_parse_row`, `_parse` and `_row_line`.

For `to_micro`, the Rust input is the float's `repr` string, not the float. Python's `to_micro` takes `Decimal(repr(float))`, so the input string defines the float differential test.

Stage 2 needs an amendment to this record. It covers the seal (a hand-written SHA-256), `_check_caps` and `_heal_torn_tail`, run against a temporary directory.

Stage 3 covers the gate and `ledger_reset`.

Out of scope: the server, the clients, the model path, freeze, the kill switch, Rattle, and any rewrite of Python.

### D2. Role

Rust is a test oracle only. Shipped code never imports, spawns or packages it.

Moving Rust to a shipped role needs a new ADR. The criteria to start that ADR are:

- (a) zero open differences over 1,000,000 fuzz cases across 3 consecutive weekly CI runs;
- (b) a committed benchmark that shows a hotspot (the ADR 0042 trigger);
- (c) an owner decision.

### D3. Interface

`cerberus-core-rs` reads JSON-lines requests on stdin and writes JSON-lines replies on stdout. In stage 1 it takes no arguments except `--version`. It reads no environment variables and does no file I/O, network I/O or FFI.

A request has this form:

`{"id":N,"op":"mask"|"to_micro"|"format"|"parse_money"|"parse_row"|"parse"|"row_line","in":...}`

Bytes travel as base64 or as a JSON string with `\u` escapes. The build PR picks one.

A reply has one of two forms:

- `{"id":N,"ok":<value>}`;
- `{"id":N,"refused":"<code>"}`.

For `to_micro`, `in` is the float's `repr` string (D1), so the float differential test is defined on strings.

The corpus lives in `rust/cerberus-core/corpus/*.jsonl`. It holds fixed cases, with each past hunt bug as a named seed, and a list of generator seeds.

### D4. Layout and dependencies

- The workspace is `rust/cerberus-core/`.
- `rust-toolchain.toml` pins an exact stable version, with the clippy and rustfmt components.
- `Cargo.lock` is committed.
- The edition follows the pinned toolchain (U).
- The crate count is zero.
- `tools/ops/check_rust_deps.py` fails if `Cargo.lock` holds any package with a `source` line.
- A grep check fails if `src/` uses `std::fs`, `std::net`, `std::env`, `std::process` or `unsafe`.

Two exact exceptions to the std ban live in `src/main.rs`: `std::env::args_os(` (argv only, not the environment) and `use std::process::ExitCode;` (an exit code; it cannot spawn). The checker also rejects `std::os`, `include!`, `#[path`, `extern crate` and grouped `std::{}` imports; it is a tripwire, not a sandbox.

While the crate count is zero, `check_rust_deps.py` stands in for `cargo-deny`, `cargo-audit` and Dependabot `cargo`. The first crate restores those tools and gets its own ADR 0044 review.

This is a reasoned variation from the list in ADR 0042 D2: while the crate count is zero, a Cargo.lock check stands in for cargo-deny or cargo-audit and for Dependabot cargo; the first crate restores them.

The controls for this layout are in D10.

### D5. CI

A new job, `rust-oracle`, goes in `.github/workflows/code-ci.yml`. It has `permissions: contents: read`, and its checkout action is pinned by SHA. It uses no third-party Rust action.

The job uses the preinstalled rustup. Rustup installs the pinned toolchain from `rust-toolchain.toml` and checks the downloads against the published SHA-256 hashes (U). If rustup is not preinstalled, the job installs it with the rustup script and a pinned checksum.

The job runs these steps in order:

1. `cargo fmt --check`;
2. `cargo clippy --locked -- -D warnings`;
3. `cargo test --locked`;
4. `cargo build --locked --release`;
5. the Python harness `agents/tests/test_diff_core_rs.py`. It runs all fixed seeds and random cases, with a 20 second budget and a logged seed.

After the toolchain install, the job runs offline, with `CARGO_NET_OFFLINE=true` set for the build steps.

The job fails closed. If rustup is missing and the pinned toolchain cannot be installed, the job fails; it does not skip.

If the build PR needs the rustup install script, that is an accepted and documented exception to the ADR 0044 "no install scripts" rule, for CI only. It uses a pinned checksum from the same host. This is not independent verification: the checksum and the script come from one host. The exception is decided in the 20.11b PR, with a Sonnet security review.

In `verify.sh` the job is a `skip_ci` step, used when `cargo` is missing. It therefore fails on the laptop unless `VERIFY_ALLOW_SKIP=1` is set (plan F8).

`agents/tests/test_diff_core_rs.py` needs the cargo binary. It is excluded from the generic agents pytest run and from `make core-test`. It runs only in the `rust-oracle` job, and in the cargo step of `verify.sh`. Slice 20.11b must teach `tools/ops/check_test_wiring.py` about it, either with a cargo marker or with an explicit exception that gives a reason, because a skip is not a pass.

### D6. Equality

These outputs must match byte for byte:

- the masked text;
- the micro-dollar integers;
- the refusal code, or its absence;
- the `_row_line` output.

For `_parse` and `_parse_row`, the parsed row must match.

By default, no difference is accepted. Each difference is classed as one of these:

- a Python bug: fix Python, with a test, in the pattern of the hunt files;
- a Rust bug: fix Rust;
- a Unicode table difference: record it and pin the behaviour to Python, because Python is the shipped code.

A Python input that raises an exception other than `CallRefused` counts as a Python bug.

### D7. Python wins

On any difference, the shipped behaviour is Python's until the fix PR lands. The harness never changes Python output to match Rust.

### D8. Hours and stop rule

Stage 1 is planned at 21 h (estimate, U). The slices are in the plan, section 7, and each slice stops at 150 percent of its hours (ADR 0039 D9).

Decision: stage 1 is done at 1,000,000 cases over the fixed seeds plus the random runs, with zero open differences. Stage 2 then needs a short amendment to this record.

Step 20.11 is added to `Phases.md` and to the README on acceptance of this record. Slice 20.11a is this PR. Phase 20 has no free slot (plan F11).

### D9. Not decided here

- Rattle adoption.
- Shipping Rust.
- A rewrite of any other Python.
- The server and the clients.

Rattle trigger (any one of these): a package registry, a stable release, a security audit, or a named component that needs its proofs. A trigger is recorded in `docs/adr-status.md`. The shipping-Rust trigger is D2 (a) to (c).

### D10. Controls

These controls come from section 8 of the plan. Sonnet checks them in each build PR.

- Tampering, "two implementations disagree": D7 (Python wins). A check fails if any file under `agents/` or `console/`, outside `agents/tests/`, names `cerberus-core-rs`.
- Supply chain, toolchain: an exact pin, rustup checksums, zero crates (D4), and no third-party action (D5).
- Information disclosure, the oracle reads real data: the harness runs with `HOME` set to a tmp directory. It takes inputs only from the corpus and never reads `~/.cerberus`. The grep check in D4 blocks `std::fs` and `std::env` in `src/`.
- Build reproducibility: `--locked` and the pinned toolchain. This record does not claim a bit-for-bit build.

The threat-model rows land in slice 20.11e, in the PR that creates their files. `make threat-model-check` fails on a missing path (plan F13).

## Amendment 1 (2026-12-30): stage 2

The owner chose stage 2 on 2026-12-30. The agent listed the options and said stage 2 needs a short amendment to D1 first. The owner's words, verbatim:

> "Start from 1 and go on"

Option 1 of that list was "Rust oracle stage 2: the seal, the caps and the torn-tail heal". This block is that amendment. It changes D1 only and keeps D2 to D10 as they are.

Scope of stage 2:

- The seal. A hand-written SHA-256 in Rust, compared with Python `hashlib.sha256`. The seal text format and the seal check (`_read_seal` and `_check_seal`): the Rust side gets the ledger bytes, the seal bytes (or none) and the day, and returns a refusal or the seal text to write.
- The caps check (`_check_caps`). The Rust side gets a ledger, a reserve request (session, turn, micro-dollars), a day, a month and a caps tuple (the console set `CONSOLE_CAPS` and the eval set `EVAL_CAPS` are two cases of it). It returns a refusal code (`cap_session`, `cap_turn`, `cap_day`, `cap_month`, `ledger_error`) or the new totals. Integer micro-dollar arithmetic only.
- The torn-tail heal (`_heal_torn_tail`) as a pure function. The ledger bytes and the seal bytes go in. The healed bytes, or the unchanged bytes, come out. The Python harness calls the real function on a temp file in a temp home and compares the returned bytes.
- The `ledger_missing` refusal (a seal with no ledger file). The harness reports to the Rust side only whether the ledger file exists. The Rust side then decides `ledger_missing`, a first start, or the seal check. The harness compares this with the real `_locked` call on a temp home.

Out of scope for this amendment:

- The gate arithmetic and `ledger_reset`. They are stage 3 and need another amendment.
- File locking (`flock`), `fsync`, file modes, owners, symlinks, FIFOs and atomic rename. A pure oracle cannot test these. The existing Python tests cover them. This record claims no Rust evidence for them.

Rules that do not change: the equality rule is D6, Python wins (D7), the interface is D3 with new ops (`sha256`, `seal_check`, `caps_check`, `heal`; bytes travel as base64), and the layout, zero-crate and std-only rules of D4 and D10 hold. The Rust code does no file I/O: the Python harness does it in a temp directory, with `HOME` set to a temp directory, and never touches `~/.cerberus`. A Python raise other than `CallRefused` is a Python bug (D6). Python code is not edited by this slice; a difference is classed as in D6 first.

Done for stage 2 means: the hand-written SHA-256 equals `hashlib.sha256` on the standard vectors and on random bytes, and the three ops show zero open differences over a long run on several seeds, with named seeds for each hunt bug about the seal, the torn tail, a missing or rolled-back ledger, and the cap edges. The case count for stage 2 is reported by the same evidence report as stage 1, per phase (`seal`, `caps`, `heal`, `sha256`).

## Amendment 2 (2027-01-01): the CI job runs only for related changes

Status: Accepted by the owner (2027-01-01). The owner's words, verbatim:

> "run rust-oracle in CI only when related files change"

This block changes the CI placement in D5. The D5 job now lives in `.github/workflows/rust-oracle.yml`. It runs on a pull request only when a file in the path list of that workflow changes. It can also be started by hand (`workflow_dispatch`). The job steps do not change. The weekly run and D2(a) do not change.

The path list leaves out the rest of `agents/` and `console/`, although `tools/ops/check_rust_deps.py` searches them for the crate name. `tools/ops/test_check_rust_deps.py::test_real_repo_passes` runs the same check in the `ops-tests` job of `code-ci.yml`.

Reason: Rust work is paused until the console product exists (owner, 2027-01-01).

Exit now also means deleting `rust-oracle.yml` and `rust-oracle-weekly.yml`, and the wiring-check entry.

Risk: a change outside the path list that affects the oracle gets no oracle run on its pull request. The weekly run may find it up to a week later, but it runs only the fuzz report. It does not run the harness tests, clippy, `cargo test` or the dependency check. Those run on the next related pull request, by `workflow_dispatch`, or in `make verify` with cargo installed. The weekly schedule has not fired yet (one manual green run, 2026-12-30).

## Consequences

Good:

- An independent check of the money and masking rules.
- Honest Rust evidence. The accurate label is "a std-only differential oracle", not "a Rust backend".

Given up:

- About 21 h (estimate, U).
- A second toolchain in CI.
- A local `make verify` that fails without cargo, until rustup is on the laptop.

Risks:

- The oracle copies Python bugs if it is ported line by line. Port from the docstrings and the tests first. Read the code only to settle a difference.
- Hand-written Unicode classes drift from CPython.
- The CI job is slow.

## Exit

Delete `rust/`, the `rust-oracle` CI job, the `verify` step and the harness test. Python is unchanged.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | Does a new toolchain widen the supply chain, and which side wins when two implementations disagree? | Zero crates, an exact toolchain pin, checksums, no third-party action; Python wins (D7) |
| Cost Optimization | What does it cost to build and keep? | $0 idle; about 21 h of build (estimate, U) |
| Reliability | Does shipped code depend on the oracle? | No. It is a test oracle only (D2) |
| Operational Excellence | Can one person keep two toolchains? | Possible but costly; the Exit section removes it in one PR |
| Performance Efficiency | Is there a measured need? | Nothing. No benchmark is planned for stage 1 |
| Sustainability | Does anything run while idle? | No |

## Owner answers

Owner answers of 2026-12-27, recorded from section 10 of the plan:

1. Amend ADR 0042 D2 by name, with a second trigger: a differential test oracle that is never shipped. **Accepted** (the recommended option).
2. Local `make verify` without cargo (plan F8): install rustup on the laptop and keep the local verify strict. Until rustup is installed, use `VERIFY_ALLOW_SKIP=1` locally and let CI be the gate. **Recommended option chosen.**
3. Zero crates and std only, which costs about 9 more hours than option C of the plan. **Recommended option chosen.**
4. Stage 1 is done at 1,000,000 cases with zero open differences. Stage 2 then needs a short amendment to this record. **Recommended option chosen.**

## Acceptance evidence

Status: **Accepted** (2026-12-27), design stage. Stage 1 is built. Stage 1 is done (2026-12-30): F1 was fixed in #525 and the CI report and the local record show 0 differences (D8: zero open differences). Stage 2 is built in this PR (Amendment 1).

| Claim | Evidence | State on 2026-12-27 |
|---|---|---|
| Owner words, verbatim (Rust, Rattle, and "Start 1") | the owner's words in the plan, section 1, and in Context | done 2026-12-27 (quoted) |
| Opus plan | [the plan](../plans/2026-12-27-rust-core-differential-oracle.md), 2026-12-27 | done 2026-12-27 |
| Owner answers 1 to 4 | "Owner answers" in this record, from plan section 10 | done 2026-12-27 |
| 0042 D2 amendment line | `docs/adr/0042-console-desktop-and-rust.md`, Status (one line) | done 2026-12-27 (this PR) |
| Sonnet review of this record | review of the written record | done 2026-12-27 (CHANGES; nine findings applied in the same PR) |
| Phases.md and README entry for step 20.11 (added when the owner accepts the record) | `Phases.md`; README | done 2026-12-27 (this PR) |
| Owner says "I accept" | owner word | done 2026-12-27 |
| Slice 20.11b, skeleton: CI run URL, case count, open differences = 0, finding PRs; `check_test_wiring.py` knows the harness (cargo marker or explicit exception with a reason) | CI run of the `rust-oracle` job; harness output; the wiring check | done 2026-12-27: PR #517, the `rust-oracle` job passed ([run](https://github.com/ChiragVenkateshaiah/cerberus-platform/actions/runs/52064847006/job/160985984107)); the echo harness ran about 900,000 fuzz cases per run with zero differences; the Sonnet security review found no blocking issue and its findings were applied; the wiring check knows the harness |
| Slice 20.11c, masking: CI run URL, case count, open differences = 0, finding PRs | CI run; harness output | done 2026-12-27: PR #521; 943,200 fuzz cases (masking texts through 3 ops each; one case is one request answered by Rust and checked against Python); further lane-run counts (code-point texts) were reported in the PR, no record committed; 0 Rust or masking differences; no finding PR. The CI run URL is on PR #521 (not copied here) |
| Slice 20.11d, money and rows: CI run URL, case count, open differences = 0, finding PRs | CI run; harness output | done 2026-12-27: PR #522; lane-run case counts were reported in the PR, no record committed; 0 Rust differences; one Python looseness, F1 (a ledger header with schema 3.0 was accepted; five tests in `agents/tests/test_hunt_money_oracle.py`; fixed by a type-strict header check after the owner's decision of 2026-12-30 and a Sonnet security review, see [the triage note](../plans/2026-12-27-ledger-header-float-schema.md)). The CI run URL is on PR #522 (not copied here) |
| Slice 20.11e, hostile generators and threat-model rows: CI run URL, case count, open differences = 0, finding PRs | CI run; `make threat-model-check` | done 2026-12-27 (this PR): hostile mode in the harness (surrogates, NUL, 70 KB lines, nesting to 100,000, 100,000-key objects, 1 MiB boundary lines, invalid UTF-8, BOM, CRLF, mutated corpus, masking with hostile separators); 0 hostile differences, panics or hangs; peak child memory under 512 MB; threat-model rows 62 to 65; `make threat-model-check` ok; local report `observability/runs/rust-oracle-2026-12-27.json`, produced at the parent commit of the record commit (a record cannot name its own commit; its `git_commit` is c87ea6a, `git_tree` clean). A case is one request answered by Rust and checked by Python. Of 6,221,672 requests over seeds 101, 202, 303, 404 in 363 s, echo is 3,113,000; mask is 144,400 texts sent through 3 ops (433,200 requests); money and rows are 2,670,000; hostile cases are 5,472. Without echo the total is about 3.1 million (3,108,672). 0 differences, no Python raise, peak child memory 104 MB. The record sets `case_target_met` true (1,000,000 reached) and `stage1_done` false, with `open_findings` F1: stage 1 is not done until the owner decides F1. The CI run URL (the `rust-oracle` job log, with the 120 s report) is added when the PR's run finishes |
| Stage 1 evidence, D8 (1,000,000 cases, zero open differences) | the local report above; the CI report in the job log | done 2026-12-30: F1 fixed (#525); the CI report of #525 showed 0 differences; the manual weekly run of 2026-12-30 showed 13,884,964 requests and 0 differences; the local record `observability/runs/rust-oracle-2026-12-30.json`: 4,076,952 requests in 305 s over seeds 101, 202, 303 and 404 (echo 1,764,000; money 1,738,000; mask 280,800 requests; seal 122,000; heal 77,000; caps 72,000; sha256 20,200; hostile 2,952; about 2.3 million without echo), 0 differences, no Python raise, peak child memory 104 MB, clean tree |
| Weekly oracle runs (D2 a) | `.github/workflows/rust-oracle-weekly.yml`: Mondays 03:17 UTC, 600 s budget, last log line `WEEKLY ORACLE: week=<ISO week> requests=<n> differences=<n>` | pending: the first scheduled run is the first Monday after the workflow merges to main; 3 consecutive green runs with 1,000,000 requests or more and 0 differences are needed |
| Benchmark (D2 b) | [the benchmark note](../plans/2026-12-30-money-core-benchmark.md); `observability/runs/core-bench-2026-12-30.json`; `tools/ops/bench_core.py` | done 2026-12-30: the benchmark ran and shows no hotspot, so condition (b) is NOT met. No CPU hotspot in the money core. The ledger cost per model call is mostly fsync, which Rust does not speed up (see the note) |
| Amendment 1: stage 2 (the seal, the caps, the torn-tail heal) | the owner's words of 2026-12-30 ("Start from 1 and go on"); the "Amendment 1" block in this record | recorded 2026-12-30 on the owner's words as a go-ahead; the owner gave no separate acceptance of the amendment text, so the owner may still accept or amend it |
| Stage 2 slice, SHA-256, seal check, caps check and heal: CI run URL, case count per phase, open differences = 0, finding PRs | CI run of the `rust-oracle` job; harness output; the evidence report (`seal`, `caps`, `heal`, `sha256` phases) | built 2026-12-30 (this PR): sha256, seal_check, caps_check and heal ops, 65 Rust tests, harness with corpora `seal.jsonl` (342 cases) and `caps.jsonl` (55 cases), two deliberately planted bugs (a day cap off by one, a wrong SHA-256 constant) were each caught by the harness; the local record `observability/runs/rust-oracle-2026-12-30.json` counts the new phases with 0 differences; the CI run URL is added when this PR runs |
