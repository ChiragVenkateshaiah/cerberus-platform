"""The Rust differential oracle harness (ADR 0049 D3, D5, D6, D7). Needs cargo.

It builds rust/cerberus-core (cargo build --locked --release --offline), runs the binary with
HOME set to a temp directory and no other environment variable, and compares every reply byte
for byte with a Python model of the same protocol. The model uses Python's json module, strict
(duplicate keys, NaN, Infinity and floats refused, integers exact), plus the subset rules of
rust/cerberus-core/src/json.rs. Python wins on any difference (D7). No difference is accepted.

conftest.py skips this file unless CERBERUS_RUST_ORACLE=1. Without cargo the file skips with the
reason. With CERBERUS_REQUIRE_RUST=1 a missing cargo fails the run. The rust-oracle CI job and
the verify.sh rust step set both variables.
"""

# ruff: noqa: TID251, S603, S607, S311
# This test runs cargo and the oracle binary at fixed paths, with no untrusted argument. TID251
# bans subprocess for the console, and this file is a test, not the console. S311: the fuzz
# mutations use seeded test data, never a secret.

from __future__ import annotations

import contextlib
import json
import os
import random
import shutil
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
CRATE = ROOT / "rust" / "cerberus-core"
CORPUS = CRATE / "corpus" / "echo.jsonl"
BINARY = CRATE / "target" / "release" / "cerberus-core-rs"
MAX_LINE = 1024 * 1024
MAX_DEPTH = 64
FIXED_SEEDS = (1, 2, 3)
FIXED_SEED_CASES = 2000
FUZZ_SECONDS = 20.0
FUZZ_BATCH = 500
VERSION_LINE = "cerberus-core-rs 0.0.1\n"
BAD = '{"id": null, "refused": "bad_request"}'
TOO_LONG = '{"id": null, "refused": "line_too_long"}'

# Text the mutations insert. A newline is never used: it would split a request line.
STRUCT_CHARS = list('"{}[]:,\\-+.eE0123456789ntfuNI \t\r\x00\x01')
ESCAPES = [
    "\\u",
    "\\ud800",
    "\\udc00",
    "\\ud83d\\ude00",
    "\\u0000",
    "\\n",
    "\\/",
    "1e3",
    "NaN",
    "-0",
]

BAD_LINES = [
    "",
    "{",
    "not json",
    "[1, 2]",
    '{"id": 1, "op": "echo"}',
    '{"id": 1, "op": "echo", "in": 1, "x": 2}',
    '{"id": "1", "op": "echo", "in": 1}',
    '{"id": 1, "op": 7, "in": 1}',
    '{"id": 1, "op": "echo", "in": 1.5}',
    '{"id": 1, "op": "echo", "in": 1e3}',
    '{"id": 1, "op": "echo", "in": NaN}',
    '{"id": 1, "op": "echo", "in": Infinity}',
    '{"id": 1, "op": "echo", "in": -Infinity}',
    '{"id": 1, "op": "echo", "in": 01}',
    '{"id": 1, "op": "echo", "in": {"a": 1, "a": 2}}',
    '{"id": 1, "op": "echo", "in": "\\ud800"}',
    '{"id": 1, "op": "echo", "in": "\\udc00"}',
    '{"id": 1, "op": "echo", "in": "a\x01b"}',
    '{"id": 1, "op": "echo", "in": [1,]}',
    "﻿[]",
    '{"id": 1, "op": "echo", "in": ' + "[" * 65 + "]" * 65 + "}",
]
UNKNOWN_OP_LINES = [
    '{"id": 9, "op": "mask", "in": "x"}',
    '{"id": 10, "op": "to_micro", "in": "1.5"}',
]


class _Refuse(ValueError):
    """The Python model refuses a line, with the same cases as the Rust parser."""


def _require_cargo() -> None:
    if shutil.which("cargo") is None:
        if os.environ.get("CERBERUS_REQUIRE_RUST") == "1":
            pytest.fail("cargo is not installed, and CERBERUS_REQUIRE_RUST=1 (ADR 0049 D5)")
        pytest.skip("cargo is not installed; set CERBERUS_REQUIRE_RUST=1 to fail instead")


@pytest.fixture(scope="session")
def binary() -> Path:
    _require_cargo()
    build = subprocess.run(
        ["cargo", "build", "--locked", "--release", "--offline"],
        cwd=CRATE,
        capture_output=True,
        text=True,
        check=False,
    )
    if build.returncode != 0:
        pytest.fail("cargo build failed:\n" + "\n".join(build.stderr.splitlines()[-15:]))
    assert BINARY.is_file(), BINARY
    return BINARY


@pytest.fixture(scope="session")
def rust_home(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """The HOME of every run of the binary: a temp directory, never the owner's home."""
    return tmp_path_factory.mktemp("rust_home")


def run_lines(binary: Path, home: Path, lines: list[str]) -> list[str]:
    """Send the lines in one run; return one reply per line, without the newline."""
    assert all("\n" not in line for line in lines), "a request line holds a newline"
    data = "".join(line + "\n" for line in lines).encode("utf-8")
    proc = subprocess.run(
        [str(binary)],
        input=data,
        capture_output=True,
        env={"HOME": str(home)},
        timeout=120,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr[-200:]
    assert proc.stdout.isascii(), "the reply holds non-ASCII bytes"
    replies = proc.stdout.decode("ascii").split("\n")
    assert replies.pop() == "", "every reply ends with a newline"
    assert len(replies) == len(lines), f"{len(replies)} replies for {len(lines)} lines"
    return replies


@contextlib.contextmanager
def _unlimited_ints() -> Iterator[None]:
    """Python caps int and str conversion at 4300 digits. The model lifts the cap while it runs."""
    old = sys.get_int_max_str_digits()
    sys.set_int_max_str_digits(0)
    try:
        yield
    finally:
        sys.set_int_max_str_digits(old)


def _no_duplicate_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    keys = [key for key, _ in pairs]
    if len(keys) != len(set(keys)):
        raise _Refuse("duplicate key")
    return dict(pairs)


def _no_constant(name: str) -> object:
    raise _Refuse(f"constant {name}")


def _no_float(text: str) -> object:
    raise _Refuse("float")


def _check_text(text: str) -> None:
    # The Rust parser refuses a lone surrogate on both sides of a \u escape (json.rs).
    if any(0xD800 <= ord(char) <= 0xDFFF for char in text):
        raise _Refuse("lone surrogate")


def _check_subset(value: object, depth: int) -> None:
    if isinstance(value, dict):
        if depth + 1 > MAX_DEPTH:
            raise _Refuse("depth")
        for key, child in value.items():
            _check_text(key)
            _check_subset(child, depth + 1)
    elif isinstance(value, list):
        if depth + 1 > MAX_DEPTH:
            raise _Refuse("depth")
        for child in value:
            _check_subset(child, depth + 1)
    elif isinstance(value, str):
        _check_text(value)
    elif value is None or isinstance(value, bool) or type(value) is int:
        return
    else:
        raise _Refuse("not in the subset")


def strict_load(line: str) -> object:
    value = json.loads(
        line,
        object_pairs_hook=_no_duplicate_keys,
        parse_constant=_no_constant,
        parse_float=_no_float,
    )
    _check_subset(value, 0)
    return value


def _envelope(rid: object, key: str, body: object) -> str:
    return json.dumps({"id": rid, key: body}, sort_keys=True, ensure_ascii=True)


def reference_reply(line: str) -> str:
    """The reply the Python model gives for one request line (ADR 0049 D3)."""
    with _unlimited_ints():
        if len(line.encode("utf-8")) > MAX_LINE:
            return _envelope(None, "refused", "line_too_long")
        try:
            request = strict_load(line)
        except (ValueError, RecursionError):
            # json.loads raises RecursionError on very deep nesting. The Rust parser refuses it too.
            return _envelope(None, "refused", "bad_request")
        if not isinstance(request, dict) or not set(request) <= {"id", "op", "in"}:
            return _envelope(None, "refused", "bad_request")
        rid, op = request.get("id"), request.get("op")
        if type(rid) is not int or not isinstance(op, str):
            return _envelope(None, "refused", "bad_request")
        if op != "echo":
            return _envelope(rid, "refused", "unknown_op")
        if "in" not in request:
            return _envelope(None, "refused", "bad_request")
        return _envelope(rid, "ok", request["in"])


def corpus_lines() -> list[str]:
    return [line for line in CORPUS.read_text(encoding="utf-8").split("\n") if line.strip()]


def _random_char(rng: random.Random) -> str:
    while True:
        code = rng.randrange(0x110000)
        if code != 0x0A and not 0xD800 <= code <= 0xDFFF:
            return chr(code)


def mutate(line: str, rng: random.Random) -> str:
    chars = list(line)
    for _ in range(rng.randint(1, 4)):
        kind = rng.randrange(6)
        pos = rng.randrange(len(chars) + 1)
        if kind == 0:
            chars.insert(pos, rng.choice(STRUCT_CHARS))
        elif kind == 1 and chars:
            del chars[min(pos, len(chars) - 1)]
        elif kind == 2 and chars:
            chars[min(pos, len(chars) - 1)] = rng.choice(STRUCT_CHARS)
        elif kind == 3:
            chars[pos:pos] = list(rng.choice(ESCAPES))
        elif kind == 4:
            chars.insert(pos, _random_char(rng))
        else:
            start = max(0, pos - rng.randint(1, 8))
            chars[pos:pos] = chars[start:pos]
    return "".join(chars)


def _compare(lines: list[str], replies: list[str], label: str) -> None:
    for index, (line, reply) in enumerate(zip(lines, replies, strict=True)):
        expected = reference_reply(line)
        if reply != expected:
            pytest.fail(
                f"{label}, case {index}: rust {reply!r} != python {expected!r} for {line!r}"
            )


def test_version_prints_the_version_and_exits_zero(binary: Path, rust_home: Path) -> None:
    proc = subprocess.run(
        [str(binary), "--version"], capture_output=True, env={"HOME": str(rust_home)}, check=False
    )
    assert proc.returncode == 0
    assert proc.stdout.decode("ascii") == VERSION_LINE


def test_other_argument_exits_two_with_a_fixed_line(binary: Path, rust_home: Path) -> None:
    proc = subprocess.run(
        [str(binary), "--help"], capture_output=True, env={"HOME": str(rust_home)}, check=False
    )
    assert proc.returncode == 2
    assert proc.stdout == b""
    assert proc.stderr.decode("ascii") == "usage: cerberus-core-rs [--version]\n"


def test_corpus_matches_the_python_model(binary: Path, rust_home: Path) -> None:
    lines = corpus_lines()
    assert len(lines) >= 30, "the corpus holds 30 or more lines"
    replies = run_lines(binary, rust_home, lines)
    _compare(lines, replies, "corpus")
    assert all('"refused"' not in reply for reply in replies), "every corpus line is a valid echo"


def test_bad_lines_and_unknown_ops_match_the_python_model(binary: Path, rust_home: Path) -> None:
    lines = BAD_LINES + UNKNOWN_OP_LINES
    replies = run_lines(binary, rust_home, lines)
    _compare(lines, replies, "bad lines")
    assert replies[: len(BAD_LINES)] == [BAD] * len(BAD_LINES)
    assert replies[len(BAD_LINES) :] == [
        '{"id": 9, "refused": "unknown_op"}',
        '{"id": 10, "refused": "unknown_op"}',
    ]


def test_a_line_over_one_mib_is_refused_and_the_next_line_is_answered(
    binary: Path, rust_home: Path
) -> None:
    too_long = '{"id": 1, "op": "echo", "in": "' + "a" * MAX_LINE + '"}'
    lines = [too_long, '{"id": 2, "op": "echo", "in": 1}']
    assert run_lines(binary, rust_home, lines) == [TOO_LONG, '{"id": 2, "ok": 1}']


DEEP_LINE = '{"id": 1, "op": "echo", "in": ' + "[" * 500_000 + "]" * 500_000 + "}"


def test_the_python_model_refuses_a_deep_line_as_bad_request() -> None:
    # Corpus-independent. json.loads raises RecursionError here, and the model must refuse it.
    assert reference_reply(DEEP_LINE) == BAD


def test_a_deep_line_is_refused_as_bad_request(binary: Path, rust_home: Path) -> None:
    assert len(DEEP_LINE.encode("utf-8")) < MAX_LINE
    assert run_lines(binary, rust_home, [DEEP_LINE]) == [BAD]


def test_a_non_utf8_argument_exits_two_with_the_usage_line(binary: Path, rust_home: Path) -> None:
    # A non-UTF-8 argument must take the usage path, not panic (main.rs uses args_os).
    proc = subprocess.run(
        [str(binary), b"\xff"], capture_output=True, env={"HOME": str(rust_home)}, check=False
    )
    assert proc.returncode == 2
    assert proc.stdout == b""
    assert proc.stderr == b"usage: cerberus-core-rs [--version]\n"


def test_a_line_of_exactly_one_mib_is_answered(binary: Path, rust_home: Path) -> None:
    head = '{"id": 3, "op": "echo", "in": "'
    tail = '"}'
    exact = head + "a" * (MAX_LINE - len(head) - len(tail)) + tail
    assert len(exact.encode("utf-8")) == MAX_LINE
    replies = run_lines(binary, rust_home, [exact])
    assert replies == [reference_reply(exact)]
    assert replies[0].startswith('{"id": 3, "ok": "aaa')


def test_fixed_seed_mutations_match_the_python_model(binary: Path, rust_home: Path) -> None:
    base = corpus_lines()
    for seed in FIXED_SEEDS:
        rng = random.Random(seed)
        lines = [mutate(rng.choice(base), rng) for _ in range(FIXED_SEED_CASES)]
        replies = run_lines(binary, rust_home, lines)
        _compare(lines, replies, f"fixed seed {seed}")


def _fuzz_seed(capsys: pytest.CaptureFixture[str]) -> int:
    raw = os.environ.get("CERBERUS_RUST_SEED")
    if raw is None or raw == "":
        return random.SystemRandom().randrange(1, 2**32)
    try:
        return int(raw)
    except ValueError:
        pytest.fail(f"CERBERUS_RUST_SEED is not an integer: {raw!r}")


def test_mutation_fuzz_within_the_budget(
    binary: Path, rust_home: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    seed = _fuzz_seed(capsys)
    rng = random.Random(seed)
    base = corpus_lines()
    with capsys.disabled():
        print(
            f"\nrust fuzz: seed {seed} (set CERBERUS_RUST_SEED={seed} to repeat), "
            f"budget {FUZZ_SECONDS:.0f} s"
        )
    started = time.monotonic()
    cases = 0
    while time.monotonic() - started < FUZZ_SECONDS:
        lines = [mutate(rng.choice(base), rng) for _ in range(FUZZ_BATCH)]
        replies = run_lines(binary, rust_home, lines)
        _compare(lines, replies, f"fuzz seed {seed}, batch from case {cases}")
        cases += len(lines)
    with capsys.disabled():
        print(f"rust fuzz: {cases} cases, zero differences, seed {seed}")
    assert cases > 0
