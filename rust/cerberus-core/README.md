# cerberus-core-rs

A std-only differential test oracle for `agents/cerberus_core`. Decision record:
[ADR 0049](../../docs/adr/0049-rust-differential-oracle-for-the-money-core.md).

## What it is, and what it is not

- It is a test tool. Shipped code never imports, spawns or packages it (ADR 0049 D2).
- Python stays the shipped code. On any difference, the Python behaviour wins (D7).
- Stage 1, slice 20.11b (this skeleton): the `--version` flag, an `echo` op and the strict JSON
  subset. The masking op and the money ops come in slices 20.11c and 20.11d.
- It has zero crates. `tools/ops/check_rust_deps.py` checks this.

## Protocol

One JSON request per input line. One JSON reply per output line. Replies use Python's
`json.dumps(sort_keys=True, ensure_ascii=True)` format.

```
request   {"id": N, "op": "echo", "in": <any value>}
reply     {"id": N, "ok": <the same value>}
refused   {"id": N, "refused": "unknown_op"}
refused   {"id": null, "refused": "bad_request"}
refused   {"id": null, "refused": "line_too_long"}     a line over 1 MiB
```

The JSON subset, and each choice made in it, is documented at the top of `src/json.rs`.

## Run

From `rust/cerberus-core/`:

```
cargo fmt --check
cargo clippy --locked -- -D warnings
cargo test --locked
cargo build --locked --release
```

From the repo root, the harness and the zero-crate check (the harness needs cargo):

```
python3 tools/ops/check_rust_deps.py
CERBERUS_RUST_ORACLE=1 CERBERUS_REQUIRE_RUST=1 python -m pytest -q agents/tests/test_diff_core_rs.py
```

`make rust-oracle-test` runs all of these. CI job `rust-oracle` runs them too. The pinned
toolchain is in `rust-toolchain.toml`.

## Rules the checks enforce

- No environment variable read, no file I/O, no network I/O, no `unsafe`, no `std::os`.
- The one argument is `--version`. Any other argument exits 2 with one fixed line.
- The only uses allowed in `src/main.rs` are `std::env::args_os(` (to read the arguments) and
  `use std::process::ExitCode;` (to set exit code 2). Neither spawns a process or reads a file.
- The Rust crate name never appears under `agents/` or `console/`, outside `agents/tests/`
  (ADR 0049 D10).

## Corpus

`corpus/echo.jsonl` holds valid echo requests. The harness reads it and sends each line to the
binary, then compares every reply with the Python model. The mutation fuzz in the harness starts
from the same corpus. The fuzz seed is logged. Set `CERBERUS_RUST_SEED` to repeat a run.
