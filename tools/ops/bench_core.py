#!/usr/bin/env python3
"""Benchmark the money core (agents/cerberus_core): is it ever a hotspot? (ADR 0049 D2 (b)).

Measures, on this machine and offline:
  - ledger `reserve` + `settle` per call, in one process and in 8 processes;
  - `masking.mask` on a typical (200 B), a large (70 KB) and hostile inputs;
  - `ledger._parse` of a 4,000-row ledger, and one seal write;
  - one simulated console turn (the real investigator loop, fake model, 2 tool calls): the time
    in `mask` inside the real turn, and the gate checks of the money core per model call, against
    the whole turn;
  - with --rust: the Rust oracle binary on the same masking inputs (informational only).

Every run uses a temp folder as HOME and as the AI home. It never reads or writes ~/.cerberus.
Stdlib only. No network, no AWS, no secrets. The shipped code is not changed.
It prints one JSON report. It writes a file only with --write, to
observability/runs/core-bench-<date>.json.

Usage:
    PYTHONPATH=agents:console python3 tools/ops/bench_core.py
    PYTHONPATH=agents:console python3 tools/ops/bench_core.py --rust --write
    PYTHONPATH=agents:console python3 tools/ops/bench_core.py --scale 0.05   # a short run
"""

from __future__ import annotations

import argparse
import datetime
import json
import multiprocessing
import os
import platform
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
RUNS = Path("observability") / "runs"
for _sub in ("agents", "console", "agents/tests"):
    _p = str(ROOT / _sub)
    if _p not in sys.path:
        sys.path.insert(0, _p)

PROCS = 8
NS = 1_000_000_000
US = 1_000


def _quantile(sorted_ns: list[int], q: float) -> float:
    index = min(len(sorted_ns) - 1, max(0, round(q * (len(sorted_ns) - 1))))
    return sorted_ns[index] / US


def stats(latencies_ns: list[int], wall_ns: int | None = None) -> dict[str, Any]:
    """ops per second, p50 and p95 in microseconds. Wall time is the sum unless given."""
    ordered = sorted(latencies_ns)
    wall = wall_ns if wall_ns is not None else sum(ordered)
    return {
        "n": len(ordered),
        "ops_per_second": round(len(ordered) * NS / wall, 1) if wall else 0.0,
        "p50_us": round(_quantile(ordered, 0.5), 1),
        "p95_us": round(_quantile(ordered, 0.95), 1),
    }


def _count(base: int, scale: float, floor: int = 3) -> int:
    return max(floor, int(base * scale))


def _timed(fn, count: int) -> list[int]:
    out = []
    for _ in range(count):
        t0 = time.perf_counter_ns()
        fn()
        out.append(time.perf_counter_ns() - t0)
    return out


# ---- the ledger ------------------------------------------------------------------------------


def _caps(ledger, now: float):
    month = ledger._day(now)[:7]
    big = 10**12
    return ledger.Caps(big, big, big, {month: big})


def _pair_worker(args: tuple[str, str, int]) -> tuple[list[int], list[int]]:
    home, name, count = args
    from cerberus_core import ledger

    now = time.time()
    caps = _caps(ledger, now)
    reserves, settles = [], []
    for turn in range(count):
        t0 = time.perf_counter_ns()
        res = ledger.reserve(
            name, turn, 0.01, now, "bench-model", "us-east-1", "bench", ai_home=home, caps=caps
        )
        t1 = time.perf_counter_ns()
        ledger.settle(res, 0.004)
        t2 = time.perf_counter_ns()
        reserves.append(t1 - t0)
        settles.append(t2 - t1)
    return reserves, settles


def bench_ledger_single(tmp: Path, scale: float) -> dict[str, Any]:
    home = str(tmp / "single")
    count = _count(300, scale)
    started = time.perf_counter_ns()
    reserves, settles = _pair_worker((home, "bench-single", count))
    wall = time.perf_counter_ns() - started
    pairs = [a + b for a, b in zip(reserves, settles, strict=True)]
    return {
        "pair": stats(pairs),
        "reserve": stats(reserves),
        "settle": stats(settles),
        "wall_seconds": round(wall / NS, 3),
        "note": f"the ledger grows to {2 * count} rows during the run; each call parses it all",
    }


def bench_ledger_multi(tmp: Path, scale: float) -> dict[str, Any]:
    home = str(tmp / "multi")
    count = _count(60, scale)
    ctx = multiprocessing.get_context("fork")
    started = time.perf_counter_ns()
    with ctx.Pool(PROCS) as pool:
        results = pool.map(_pair_worker, [(home, f"bench-p{i}", count) for i in range(PROCS)])
    wall = time.perf_counter_ns() - started
    pairs = [a + b for res, st in results for a, b in zip(res, st, strict=True)]
    out = stats(pairs, wall_ns=wall)
    out["processes"] = PROCS
    out["wall_seconds"] = round(wall / NS, 3)
    out["note"] = "ops_per_second is calls (a pair) per second over the wall time, all processes"
    return out


def _ledger_bytes(ledger, rows: int) -> bytes:
    parts = [(json.dumps(ledger.HEADER, sort_keys=True) + "\n").encode("utf-8")]
    for i in range(rows):
        kind = "reserve" if i % 2 == 0 else "settle"
        parts.append(
            ledger._row_line(
                kind,
                10_000 - (i % 2) * 6_000,
                "2026-12-30",
                f"s{i // 40}",
                i,
                "m",
                "us-east-1",
                "r",
            )
        )
    return b"".join(parts)


def bench_parse_and_seal(tmp: Path, scale: float) -> dict[str, Any]:
    from cerberus_core import ledger

    data = _ledger_bytes(ledger, 4000)
    parse = _timed(lambda: ledger._parse(data), _count(30, scale))
    home = tmp / "seal"
    os.mkdir(home, 0o700)
    tail = "0" * 64
    seal = _timed(lambda: ledger._write_seal(home, 4001, tail, "2026-12-30"), _count(200, scale))
    return {
        "parse_4000_rows": {**stats(parse), "bytes": len(data)},
        "seal_write": {**stats(seal), "note": "temp file, fsync, rename, fsync of the folder"},
    }


# ---- masking ---------------------------------------------------------------------------------

_TYPICAL = (
    "Run 7f3a failed at 03:12 UTC. The loader job read s3://bucket/key and used "
    "arn:aws:iam::123456789012:role/etl. Contact ops@example.com. password=hunter2 was in the "
    "log. Retry took 4.2 s and wrote 1,204 rows."
)
_SENTENCE = "The pipeline read 1,204 rows from the bronze table and wrote them to silver. "


def mask_inputs() -> dict[str, str]:
    typical = (_TYPICAL + " " * 200)[:200]
    large_parts = []
    while sum(map(len, large_parts)) < 70_000:
        large_parts.append(_SENTENCE)
        large_parts.append("token=abc123def456 AKIAIOSFODNN7EXAMPLE ")
    large = "".join(large_parts)[:70_000]
    return {
        "typical_200B": typical,
        "large_70KB": large,
        "hostile_alnum_run_70KB": "a1" * 35_000,
        "hostile_bearer_repeat_70KB": ("Bearer " * 10_000)[:70_000],
        "hostile_label_repeat_70KB": ("password=" * 8_000)[:70_000],
        "hostile_digits_dashes_70KB": ("1234-" * 14_000)[:70_000],
    }


def bench_mask(scale: float) -> dict[str, Any]:
    from cerberus_core import masking

    out = {}
    for name, text in mask_inputs().items():
        base = 2000 if name.startswith("typical") else 12
        latencies = _timed(lambda text=text: masking.mask(text), _count(base, scale))
        out[name] = {**stats(latencies), "bytes": len(text)}
    return out


# ---- the rust oracle, informational ----------------------------------------------------------


def bench_rust(scale: float, tmp: Path) -> dict[str, Any]:
    import shutil

    if shutil.which("cargo") is None:
        return {"skipped": "cargo is not installed"}
    try:
        import test_diff_core_rs as harness
    except ImportError as exc:  # pytest missing: the harness imports it
        return {"skipped": f"the harness did not import: {type(exc).__name__}"}
    try:
        binary = harness.build_binary()
    except RuntimeError as exc:
        return {"skipped": str(exc).splitlines()[0]}
    out: dict[str, Any] = {
        "note": "one process, a batch per input, over a pipe; includes JSON in and out",
    }
    for name, text in mask_inputs().items():
        reps = _count(2000 if name.startswith("typical") else 12, scale)
        lines = [
            json.dumps({"id": i, "op": "mask", "in": text}, ensure_ascii=True) for i in range(reps)
        ]
        data = "".join(line + "\n" for line in lines).encode("ascii")
        t0 = time.perf_counter_ns()
        proc = subprocess.run(
            [str(binary)],
            input=data,
            capture_output=True,
            env={"HOME": str(tmp)},
            timeout=300,
            check=False,
        )
        wall = time.perf_counter_ns() - t0
        ok = proc.returncode == 0 and proc.stdout.count(b"\n") == reps
        out[name] = {
            "n": reps,
            "ops_per_second": round(reps * NS / wall, 1) if ok and wall else 0.0,
            "mean_us": round(wall / reps / US, 1) if ok else None,
            "ok": ok,
        }
    return out


# ---- one simulated turn ----------------------------------------------------------------------


def bench_turn(
    tmp: Path, scale: float, gate_pair_us: float, gate_checks_us: float
) -> dict[str, Any]:
    """Run the real investigator loop on the fake model, with 2 tool calls, and time `mask`."""
    from cerberus_core import masking
    from cerberus_investigator import loop, prompt
    from cerberus_investigator.adapter import FakeAdapter
    from cerberus_investigator.store import Store

    store = Store(tmp / "state")
    real_mask = masking.mask
    spent = {"ns": 0, "calls": 0}

    def timed_mask(text):
        t0 = time.perf_counter_ns()
        try:
            return real_mask(text)
        finally:
            spent["ns"] += time.perf_counter_ns() - t0
            spent["calls"] += 1

    turn_ns: list[int] = []
    mask_ns: list[int] = []
    mask_calls: list[int] = []
    model_calls = 0
    count = _count(40, scale)
    masking.mask = timed_mask
    try:
        for _ in range(count):
            sid = store.create("fake", prompt.PROMPT_SHA256)
            store.append(sid, {"t": "user", "turn": 1, "text": "Which runs failed?", "refs": []})
            spent["ns"], spent["calls"] = 0, 0
            t0 = time.perf_counter_ns()
            outcome = loop.run_turn(store, sid, 1, FakeAdapter(), lambda event: None)
            elapsed = time.perf_counter_ns() - t0
            if outcome.get("type") != "turn_done":
                raise RuntimeError("the simulated turn failed: " + str(outcome.get("reason")))
            model_calls = int(outcome["model_calls"])
            turn_ns.append(elapsed)
            mask_ns.append(spent["ns"])
            mask_calls.append(spent["calls"])
    finally:
        masking.mask = real_mask
    turn_ns.sort()
    mid = len(turn_ns) // 2
    turn_us = turn_ns[mid] / US
    mask_us = sorted(mask_ns)[len(mask_ns) // 2] / US
    # The fake model does not call the gate. A live turn books one reserve and one settle for
    # each model call, plus the kill switch and eval lock checks. That part is added by the
    # measured per-call numbers, so it is a model of the live path, not a direct measurement.
    gate_us = model_calls * (gate_pair_us + gate_checks_us)
    core_us = mask_us + gate_us
    whole_fake_us = turn_us + gate_us
    return {
        "turn_definition": (
            "the real investigator loop on the fake model and its default script: 2 tool calls "
            f"(runs, review) and {model_calls} model completions (each tool call and the final "
            "answer need one); a store in a temp folder; no network"
        ),
        "turns": count,
        "model_calls": model_calls,
        "mask_calls_per_turn": sorted(mask_calls)[len(mask_calls) // 2],
        "turn_us_p50_fake_model": round(turn_us, 1),
        "mask_us_in_turn_p50": round(mask_us, 1),
        "gate_us_per_model_call": round(gate_pair_us + gate_checks_us, 1),
        "gate_us_per_turn_modeled": round(gate_us, 1),
        "core_us_per_turn": round(core_us, 1),
        "core_share_of_fake_turn_percent": round(100 * core_us / whole_fake_us, 2),
        "assumption_model_call_seconds": 1.0,
        "core_share_of_turn_with_1s_model_call_percent": round(
            100 * core_us / (whole_fake_us + model_calls * 1_000_000), 3
        ),
        "note": (
            "the fake model answers in microseconds, so the first share only says how the core "
            "compares with the rest of our code. A real model call takes seconds (a known "
            "property, not measured here); the second share assumes 1 s per call, the low end"
        ),
    }


def gate_checks_us(tmp: Path, scale: float) -> float:
    """The kill switch and eval lock checks that the gate makes before each reserve."""
    from cerberus_core import killswitch, ledger

    home = tmp / "single"
    lat = _timed(
        lambda: (killswitch.off(ai_home=home), ledger.eval_lock_held(home)), _count(500, scale)
    )
    return sorted(lat)[len(lat) // 2] / US


# ---- the report ------------------------------------------------------------------------------


def _git(args: list[str]) -> str:
    try:
        done = subprocess.run(
            ["git", *args], cwd=ROOT, capture_output=True, text=True, check=False, timeout=30
        )
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    return done.stdout.strip() if done.returncode == 0 else "unknown"


def build_report(
    scale: float = 1.0, rust: bool = False, tmpdir: str | None = None
) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="bench_core_", dir=tmpdir) as raw:
        tmp = Path(raw)
        # The core reads HOME and CERBERUS_AI_HOME only through default_home. Point both away.
        saved = {k: os.environ.get(k) for k in ("HOME", "CERBERUS_AI_HOME")}
        os.environ["HOME"] = str(tmp)
        os.environ["CERBERUS_AI_HOME"] = str(tmp / "ai")
        try:
            single = bench_ledger_single(tmp, scale)
            multi = bench_ledger_multi(tmp, scale)
            parse_seal = bench_parse_and_seal(tmp, scale)
            masks = bench_mask(scale)
            checks = gate_checks_us(tmp, scale)
            turn = bench_turn(tmp, scale, single["pair"]["p50_us"], checks)
            rust_part = bench_rust(scale, tmp) if rust else {"skipped": "not requested"}
        finally:
            for key, value in saved.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value
        fs = subprocess.run(
            ["stat", "-f", "-c", "%T", str(tmp)], capture_output=True, text=True, check=False
        ).stdout.strip()
    return {
        "report": "money-core-benchmark",
        "adr": "docs/adr/0049-rust-differential-oracle-for-the-money-core.md",
        "date": datetime.datetime.now(datetime.UTC).date().isoformat(),
        "git_commit": _git(["rev-parse", "HEAD"]),
        "python": platform.python_version(),
        "cpu_count": os.cpu_count(),
        "platform": platform.platform(),
        "scale": scale,
        "temp_filesystem": fs or "unknown",
        "ledger_single_process": single,
        "ledger_8_processes": multi,
        "ledger_parse_and_seal": parse_seal,
        "mask": masks,
        "gate_checks_us_p50": round(checks, 1),
        "turn": turn,
        "rust_mask_informational": rust_part,
    }


def report_path(report: dict[str, Any], runs_dir: Path | None = None) -> Path:
    return (runs_dir or ROOT / RUNS) / f"core-bench-{report['date']}.json"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--scale", type=float, default=1.0, help="multiplier for the counts")
    ap.add_argument("--rust", action="store_true", help="also run the Rust oracle on mask")
    ap.add_argument("--tmpdir", default=None, help="parent folder of the temp HOME")
    ap.add_argument(
        "--write", action="store_true", help=f"also write {RUNS}/core-bench-<date>.json"
    )
    ap.add_argument("--runs-dir", default=None, help="folder for --write (default: the repo's)")
    args = ap.parse_args(argv)
    if args.scale <= 0:
        print("bench_core: --scale must be positive", file=sys.stderr)
        return 2
    report = build_report(args.scale, args.rust, args.tmpdir)
    text = json.dumps(report, indent=2, sort_keys=True) + "\n"
    print(text, end="")
    if args.write:
        path = report_path(report, Path(args.runs_dir) if args.runs_dir else None)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        print(f"bench_core: wrote {path}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
