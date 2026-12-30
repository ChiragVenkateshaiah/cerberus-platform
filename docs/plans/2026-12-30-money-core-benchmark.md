# Money core benchmark (ADR 0049 D2 (b), ADR 0042 D2 trigger)

Date: 2026-12-30. Status: done. This note is not a decision record.

Question: is `agents/cerberus_core` ever a hotspot, so that a faster language is justified for shipped code?

Tool: `tools/ops/bench_core.py` (stdlib only, offline, temp HOME, never `~/.cerberus`). Record: `observability/runs/core-bench-2026-12-30.json` (Python 3.12.14, 4 CPUs, ext4 disk (`stat` reports it as ext2/ext3), commit `f0efd44`, tree clean except the new files). Re-run: `PYTHONPATH=agents:console python3 tools/ops/bench_core.py --rust --write`.

## Numbers (p50 / p95 in microseconds)

| Path | ops per second | p50 | p95 |
|---|---|---|---|
| ledger `reserve` + `settle`, 1 process, disk | 29.4 | 34,100 | 44,214 |
| of that: `reserve` alone | 57.9 | 17,230 | 23,211 |
| of that: `settle` alone | 59.9 | 16,822 | 21,912 |
| same pair, 8 processes (flock contention), disk | 21.5 (all processes) | 398,011 | 486,534 |
| same pair, 1 process, tmpfs (no real fsync) | 170.8 | 5,992 | 10,639 |
| `_parse` of 4,000 rows (653 KB) | 29.8 | 33,021 | 35,829 |
| seal write, disk (tmpfs run: 65 us) | 146.4 | 6,521 | 9,712 |
| `mask`, typical 200 B | 5,025 | 188 | 241 |
| `mask`, large 70 KB | 15.6 | 64,187 | 64,884 |
| `mask`, hostile 70 KB (worst: repeated `Bearer `) | 13.7 | 72,981 | 73,636 |
| `mask`, hostile 70 KB (best: repeated `password=`) | 85.5 | 11,701 | 11,843 |

The ledger run grows to 600 rows, and each call parses the whole file under the flock. A real ledger holds far fewer rows, because the month cap is small.

## One turn

The real investigator loop, fake model, its default script: 2 tool calls and 3 model completions. The fake model does not call the gate, so the gate part (kill switch check, eval lock check, `reserve`, `settle`) is the measured per-call cost times 3. That part is a model of the live path, not a direct measurement.

| Part | Time |
|---|---|
| whole turn on the fake model (loop, tools, store) | 12.2 ms |
| `mask` inside that turn (16 calls) | 3.0 ms |
| gate checks and ledger, 3 model calls | 102.4 ms (34.1 ms each) |
| core total (mask + gate) | 105.4 ms |
| core share of the fake-model turn plus gate | 92 percent |
| core share if each model call takes 1 s | 3.4 percent |
| core share if each model call takes 3 s | about 1.2 percent |

The fake model answers in microseconds, so the 92 percent says only that the core is most of our own code's time. It does not say users wait on it. A real model call takes seconds. That is a known property of such calls, not a measurement made here. The 1 s and 3 s rows are what-if values with that assumption.

## Where the time goes

- The ledger cost is mostly `fsync`. The tmpfs run, with no real disk sync, needs 6.0 ms for a pair. The disk run needs 34.1 ms. The seal write alone needs 6.5 ms on disk and 65 us on tmpfs. A durable ledger needs these syncs by the ledger's own design (`agents/cerberus_core/ledger.py`). A faster language does not make an `fsync` shorter.
- The CPU part of one model call is the tmpfs pair (6.0 ms with a 600-row ledger) plus about 1 ms of masking. For three calls at 1 s each this is about 0.7 percent of the turn. Rust would cut part of that, not all.
- Masking a typical input takes 0.19 ms. Masking a 70 KB hostile input takes up to 73 ms. Tool output is cut to 16 KB before it is masked (`loop.bounded`), and a user message is at most 4 KB, so the 70 KB case is a bound test, not a normal load.

## Rust oracle speed (informational)

Same inputs, one Rust process, a batch per input over a pipe (JSON in and out included).

| Input | Python ops per second | Rust ops per second | Ratio |
|---|---|---|---|
| typical 200 B | 5,025 | 10,813 | 2.2 |
| large 70 KB | 15.6 | 34.5 | 2.2 |
| hostile, repeated `Bearer ` | 13.7 | 31.2 | 2.3 |
| hostile, alnum run | 38.2 | 62.9 | 1.6 |
| hostile, repeated `password=` | 85.5 | 113.4 | 1.3 |

The oracle is about 1.3 to 2.3 times faster on masking. It is not tuned for speed. The ratio shows what a port could give on this one path: about 0.1 ms on a typical input.

## Conclusion

ADR 0049 D2 (b), the ADR 0042 D2 "measured hotspot" condition, is **NOT met**.

- No CPU hotspot exists in the money core. The CPU part is a few milliseconds per model call, against a call that takes seconds. A 2x speed-up of that part saves about 0.3 percent of a turn at 1 s per call.
- The total core cost per model call is 34 ms on disk. At 1 s per call it is 3.4 percent, which is above 1 percent. That cost is `fsync` and lock waits, and Rust does not reduce them. It is a durability cost the ADRs chose on purpose.
- The 8-process case (p50 0.4 s per pair) is lock queuing on one ledger file. The console is a local, owner-only, loopback app (ADR 0037), so one ledger user per machine is the expected use. This is a stress figure, not a normal load.

Recommendation: do not start a shipped-Rust ADR for performance. Keep Rust as a test oracle (ADR 0049 D2). Condition (a), the three weekly runs, is still pending (`.github/workflows/rust-oracle-weekly.yml`), and condition (c) is an owner decision. Run the benchmark again if a live eval or a real model changes the load, or if a ledger design change adds more syncs per call.

Limits of this measurement: one machine (4 CPUs, one ext4 disk); the real model latency is assumed, not measured; the gate part of the turn is a model built from measured per-call costs, not a live run (a live run needs AWS and is out of scope).
