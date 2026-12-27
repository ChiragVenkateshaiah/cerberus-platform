# Plan: ADR 0049, a Rust differential oracle for `cerberus_core`

Date: 2026-12-27. Planned by the Opus decision agent. Owner answers are in section 10.
Status of the record this plan leads to: Proposed.

## 1. Question

Do we add a small Rust port of part of `agents/cerberus_core`? It is used only as a differential-test
oracle, and Python stays the shipped code.

It is needed now for two reasons. The owner asked for Rust on 2026-12-27 ("Start 1"). The double agent limits
end on 2027-01-04, which makes the agent hours cheap until then. The CI and upkeep costs stay after that date.

Owner words (2026-12-27, verbatim): "Since we have double limit until Jan 4th 2027. Let's rewrite backend with
rust wherever it is required for Cerberus Console. Or is it a good time to start writing in Rattle? So, we can
say Rattle native console. As and when once Rattle would get concrete." After the advice against a wholesale
rewrite and against Rattle now, the owner answered "Start 1" (this bounded differential port).

## 2. Facts

- F1. ADR 0049 is free. `docs/adr` ends at 0048.
- F2. ADR 0042 D2 (Accepted 2026-12-13) allows Rust "only for a measured hotspot". It rejected the option "A Rust
  module now, as practice". It also says that when Rust comes, the amendment must add `Cargo.lock`, `cargo-deny`
  or `cargo-audit`, Dependabot `cargo` and a pinned toolchain (`docs/adr/0042-console-desktop-and-rust.md`, D2).
  An oracle is not a hotspot, so ADR 0049 must amend 0042 D2 by name.
- F3. Core sizes (`wc -l agents/cerberus_core/*.py`): 1,577 lines. ledger 683, gate 305, ledger_reset 252,
  masking 166, freeze 80, killswitch 38, errors 28, validate 25.
- F4. `masking.py` uses Python `re` on `str`. In Python, `\w`, `\d` and `\b` are Unicode-aware. The patterns are
  `_UUID`, `_ACCOUNT` (`(?<!\d)\d{12}(?!\d)`), `_POOL`, `_PARAM` and `_JWT_BODY`, plus a linear JWT scan
  (`masking.py` lines 28 to 62). `MASK_PASSES = 3` (line 149). Rust std has no regex engine. With zero crates, Rust
  needs hand-written matchers and Unicode classes that match Python's. Python 3.12 `\d` is category Nd, but Rust
  `char::is_numeric` is Nd+Nl+No. Python `isalnum` and Rust `is_alphanumeric` also differ. The Unicode versions of
  Python 3.12 and the Rust std may differ (U). This is the most likely source of differences.
- F5. Money rules in `ledger.py`. `to_micro` (line 94) rounds `Decimal(repr(float))` up (ceiling). `_parse_money`
  (line 125) uses Python `round()`, which rounds half to even. `_format` refuses more than `MAX_WHOLE_DIGITS`.
  `_parse_row` and `_parse` (lines 505 to 541) use `json.loads` with a duplicate-key refusal and a constants
  refusal (`_no_constants`), and a Python int with no size limit for `turn`. `_row_line` (line 569) uses
  `json.dumps(sort_keys=True, allow_nan=False)`, which defaults to `ensure_ascii=True`. Rust std has no JSON. The
  parse and the output must be hand-written to match byte for byte.
- F6. The seal uses `hashlib.sha256` (`ledger.py::_line_hash`, line 340). Rust std has no SHA-256. The ledger and
  seal file I/O uses locks and a torn-tail heal (lines 415 to 562).
- F7. Refusal codes are `CallRefused("ledger_error" | "ledger_missing" | "cap_session" | "cap_turn" | "cap_day" |
  "cap_month")` (`ledger.py` lines 90, 430, 586 to 592; `errors.py`).
- F8. `orchestration/verify.sh` line 14: a skip of a step that CI runs fails the run unless `VERIFY_ALLOW_SKIP=1`.
  Its helper is `skip_ci`. So a skipped cargo step fails `make verify` on the owner's laptop.
- F9. The CI job pattern is `ops-tests` in `.github/workflows/code-ci.yml`: `permissions: contents: read`, with
  checkout and setup-python pinned by SHA. `tools/ops/check_test_wiring.py` fails when no CI step runs a test file.
- F10. `make core-test` runs nine `test_core_*` files. There are seven `test_hunt_*` files in `agents/tests`.
- F11. Phases.md 20.2 is done. Phase 20 runs from 20.0 to 20.10, with no free slot for this work.
- F12. No Rust toolchain on the laptop (checked 2026-12-27). It is unverified that `ubuntu-latest` has rustup
  preinstalled, and which Rust stable version is current on 2026-12-27.
- F13. The threat-model STRIDE table needs real file::symbol paths and test names. `make threat-model-check` fails
  on a missing path. Threat-model rows can only land in the PR that creates those files.
- F14. Rattle (Anthropic research preview, 2026): Rust-like dependently typed language; x86-64 Linux without glibc
  only; Bazel monorepo; no package registry; not maintained or security audited; its first compiler needs Cargo;
  proofs stop at a tested model of x86 and Linux. Out of scope. Sources: linuxiac.com "Anthropic Open Sources
  Rattle, a Rust-Like Systems Programming Language"; hackernoon.com "Rattle vs Rust"; mezha.net "Anthropic's
  Rattle language draws a skeptical response from programmers".

## 3. Constraints

- Budget: $20 a month and $0 idle (ADR 0037). The oracle uses no AWS, and a CI minute costs $0 on a public repo.
- `dev-compute` destroy contract and CI applying only `dev-standing`: not touched. No Terraform.
- ADR 0042 D2: amended by name (F2).
- ADR 0044: a supply-chain review before any new dependency. The toolchain counts as one.
- ADR 0043 D2: clean room. A port of our own Python is our code.
- ADR 0039 D9: a slice past 150 percent of its hours stops for an owner decision.
- ADR 0039 D8 as amended by ADR 0041 D6: not touched. The oracle never calls a model.
- `make verify` semantics (F8).

## 4. Options

- **A. No Rust; more Python property fuzzing.** $0, about 6 h. Finds crashes and failed properties, but cannot find
  a wrong answer that is the same each time.
- **B. A Rust oracle, std only, through a JSON-lines CLI (chosen).** Stage 1: masking and the ledger money, row
  parse and row format rules. Idle cost $0. About 21 h. Finds wrong answers where two independent implementations
  are most likely to disagree (F4, F5). Given up: more work per line, a permanent second toolchain in CI.
- **C. Option B with crates (`regex`, `serde_json`).** About 12 h. Gives up the zero-supply-chain property; each
  crate needs an ADR 0044 review; tests crate semantics more than our rules.
- **D. A shipped PyO3 module or CLI binary.** Needs ADR 0042 D2 fully reversed, an image build, FFI risk and wheel
  builds. Contradicts "Python stays shipped". Rejected for now.

## 5. Recommendation

Option B.

## 6. ADR outline

**Title:** "49. Rust differential oracle for the money core: std only, never shipped, stage 1"

**Status:** Proposed (2026-12-27). This ADR amends ADR 0042 D2 (the Rust trigger) by name. It amends nothing else.

**Context.** Quote the owner's words. Record Rattle as out of scope, with its facts and sources. List F2, F4, F5,
F6, F8 and F12. Explain why an oracle is not a hotspot.

**Decision.**

- **D1 Scope.** Stage 1: `masking.mask` (both steps and `MASK_PASSES`) and the ledger rules `to_micro` (Rust input
  is the float's `repr` string), `_format`, `_parse_money`, `_parse_row`, `_parse` and `_row_line`. Stage 2, by
  amendment: the seal (hand-written SHA-256), `_check_caps` and `_heal_torn_tail` against a temp directory.
  Stage 3: gate and `ledger_reset`. Out of scope: the server, the clients, the model path, freeze, killswitch,
  Rattle, and any rewrite of Python.
- **D2 Role.** Rust is a test oracle only. It is never imported, spawned or packaged by shipped code. Moving it to a
  shipped role needs a new ADR, and the criteria to start that ADR are: (a) zero open differences over 1,000,000
  fuzz cases across 3 consecutive weekly CI runs; (b) a committed benchmark that shows a hotspot (the ADR 0042 trigger);
  (c) an owner decision.
- **D3 Interface.** `cerberus-core-rs` reads JSON-lines requests on stdin and writes JSON-lines replies on stdout.
  No arguments other than `--version`, no environment reads, no file I/O, no network and no FFI in stage 1. A
  request is `{"id":N,"op":"mask"|"to_micro"|"format"|"parse_money"|"parse_row"|"parse"|"row_line","in":...}`.
  Bytes travel as base64 or as a JSON string with `\u` escapes; the build PR picks one. A reply is
  `{"id":N,"ok":<value>}` or `{"id":N,"refused":"<code>"}`. The corpus lives in
  `rust/cerberus-core/corpus/*.jsonl`: fixed cases, with each past hunt bug as a named seed, plus a generator seed
  list.
- **D4 Layout and dependencies.** A workspace at `rust/cerberus-core/`, with `rust-toolchain.toml` pinned to an
  exact stable version and the clippy and rustfmt components. `Cargo.lock` is committed. Edition per the pinned
  toolchain (U). Zero crates. A check fails if `Cargo.lock` holds any package with a `source` line
  (`tools/ops/check_rust_deps.py`). The amendment to ADR 0042 D2 says this check stands in for `cargo-deny` or
  `cargo-audit` and Dependabot `cargo` while the crate count is zero. The first crate restores those tools and
  gets its own ADR 0044 review. A grep check fails if `src/` uses `std::fs`, `std::net`, `std::env`,
  `std::process` or `unsafe`.
- **D5 CI.** A new job `rust-oracle` in `code-ci.yml`: `permissions: contents: read`, checkout pinned by SHA, no
  third-party Rust action. It uses the preinstalled rustup, which installs the pinned toolchain from
  `rust-toolchain.toml` and checks the downloads against the published SHA-256 hashes (U; if rustup is not
  preinstalled, the rustup script with a pinned checksum from the same host is an accepted CI-only exception to the ADR 0044 no-install-script rule. It is not independent verification. The 20.11b PR decides it, with a Sonnet security review). The job runs, in order: `cargo fmt
  --check`; `cargo clippy --locked -- -D warnings`; `cargo test --locked`; `cargo build --locked --release`; the
  Python harness `agents/tests/test_diff_core_rs.py`, which runs all fixed seeds plus random cases with a 60 s
  budget and a logged seed. The job runs offline after the toolchain install, with `CARGO_NET_OFFLINE=true` from
  the build steps on. In `verify.sh` it is a `skip_ci` step when `cargo` is missing, so it fails locally unless
  `VERIFY_ALLOW_SKIP=1` (F8). The job fails closed (no skip) if rustup is missing and the pinned toolchain cannot be installed. The harness test `agents/tests/test_diff_core_rs.py` needs cargo, so it is excluded from the generic agents pytest run and from `make core-test`; it runs only in the `rust-oracle` job and the verify.sh cargo step. Slice 20.11b teaches `check_test_wiring.py` about it (cargo marker or explicit exception with a reason).
- **D6 Equality.** These must match byte for byte: masked text; micro-dollar integers; the refusal code or its
  absence; and the `_row_line` output. For `_parse` and `_parse_row` the parsed row must match. By default, no
  difference is accepted. Each difference is classed as either a Python bug (fix it with a test, the hunt-file
  pattern) or a Rust bug (fix Rust). A difference from Unicode table versions is recorded and pinned to Python's
  behaviour, because Python is shipped. A Python input that raises a non-`CallRefused` exception counts as a
  Python bug.
- **D7 Python wins.** On any difference, the shipped behaviour is Python's until the fix PR. The harness never
  changes Python's output to match Rust.
- **D8 Hours and stop rule.** As in section 7, with the 150 percent stop per slice (ADR 0039 D9).
- **D9 Not decided.** Rattle adoption, shipping Rust, a rewrite of any other Python, the server and the clients.
  Rattle trigger (any one): a package registry, a stable release, a security audit, or a named component that
  needs its proofs, recorded in `docs/adr-status.md`. Shipping-Rust trigger: D2 (a) to (c).

**Consequences.** Good: an independent check of the money and masking rules, and honest Rust evidence ("a std-only
differential oracle", not "a Rust backend"). Given up: about 21 h, a second toolchain in CI, and a local verify
that fails without cargo. Risks: the oracle copies Python's bugs if it is ported line by line (port from the
docstrings and the tests first, and read the code only to settle a difference); hand-written Unicode classes drift
from CPython; the CI job is slow.

**Exit.** Delete `rust/`, the CI job, the verify step and the harness test. Python is unchanged.

**Well-Architected.** Security (supply chain, which side wins), Reliability (a second implementation), Operational
Excellence (one person, two toolchains), Cost ($0 idle). Performance and Sustainability: nothing.

**Acceptance evidence.** A table of claim, evidence and state: owner words; this plan; the Sonnet review; the 0042
D2 amendment text; for each later stage: CI run URL, case count, open differences = 0, and findings with PR
numbers.

**Status table.** Add the row `0049 | Proposed (2026-12-27): Rust differential oracle, std only, never shipped;
stage 1 masking and ledger money and row rules. Amends 0042 D2. Nothing built`. Add "Amended by 0049 (D2)" to the
0042 row, and an "Amended by" line in ADR 0042's Status (one line; no Decision text rewritten).

## 7. Build steps (after acceptance)

A new Phase 20 step: **20.11 Rust differential oracle (21 h)**. It does not gate any console milestone.

1. **20.11a, the ADR PR (2 h).** ADR 0049, the 0042 amendment line and the status rows.
2. **20.11b, skeleton (4 h).** Workspace, toolchain pin, JSON-lines framing with a hand-written strict JSON subset,
   the dependency and grep checks, the CI job, and the `skip_ci` verify step. Verify: green CI on a `--version`
   round trip and an echo op.
3. **20.11c, masking (6 h).** The Rust `mask` and the harness with fixed seeds, including the T2 BUG-7 and BUG-8
   idempotence cases and Unicode digit and word cases. Verify: CI shows zero differences. Findings get their own
   fix PRs.
4. **20.11d, money and rows (6 h).** `to_micro`, `_format`, `_parse_money` (half to even), `_parse_row`, `_parse`
   and `_row_line` (`ensure_ascii`). Verify the same way, with float-overflow and big-int `turn` seeds.
5. **20.11e, hostile generators and threat-model rows (3 h).** Generators for random, mutated-from-corpus and hostile
   inputs (surrogates, NUL, 70 KB lines). Add the threat-model rows (section 8). Verify with
   `make threat-model-check` and a CI run with no differences.

Each slice stops at 150 percent of its hours for an owner decision. Stage 1 is done at 1,000,000 cases over the
fixed seeds plus the random runs, with zero open differences (owner answer, section 10).

## 8. Security review (Sonnet, in each build PR)

Threat-model rows added in 20.11e (F13):

- **Tampering, "two implementations disagree".** Control: D7 (Python wins), plus a grep check that no file under
  `agents/` or `console/` outside `agents/tests/` names `cerberus-core-rs`. The test is that check.
- **Supply chain, toolchain.** Control: exact pin, rustup checksums, zero crates (`check_rust_deps.py`), no
  third-party action.
- **Information disclosure, oracle reads real data.** Control: no `std::fs` or `std::env` in Rust (the grep check).
  The harness runs with `HOME` set to a tmp directory, and inputs come only from the corpus. Never read
  `~/.cerberus`.
- **Build reproducibility.** `--locked` and the pinned toolchain. A bit-for-bit build is not claimed.

## 9. Open questions

(Asked on 2026-12-27; answers in section 10.)

## 10. Owner answers (2026-12-27)

1. Amend ADR 0042 D2 by name (a second trigger: a differential test oracle that is never shipped): **accepted**
   (recommended option).
2. Local verify without cargo (F8): **install rustup on the laptop and keep the local verify strict**; until it is
   installed, use `VERIFY_ALLOW_SKIP=1` locally and let CI be the gate (recommended option).
3. **Zero crates, std only**, accepting about 9 more hours than option C (recommended option).
4. Stage 1 is done at **1,000,000 cases with zero open differences**; stage 2 then needs a short amendment to
   ADR 0049 (recommended option).
