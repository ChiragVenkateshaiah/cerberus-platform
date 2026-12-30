"""The Rust differential oracle harness (ADR 0049 D3, D5, D6, D7). Needs cargo.

It builds rust/cerberus-core (cargo build --locked --release --offline), runs the binary with
HOME set to a temp directory and no other environment variable, and compares every reply byte
for byte with a Python model of the same protocol. The model uses Python's json module, strict
(duplicate keys, NaN, Infinity and floats refused, integers exact), plus the subset rules of
rust/cerberus-core/src/json.rs. Python wins on any difference (D7). No difference is accepted.

Stage 1 slice 20.11c adds the masking ops (mask, mask_step_one, mask_step_two): the Python side is
cerberus_core.masking, and the harness never lets it raise. The corpus is corpus/mask.jsonl, the
named hunt seeds, the masking test tables and a random and hostile generator with a logged seed.
The Rust Unicode tables are generated from this Python by tools/ops/gen_unicode_tables.py; the
masking tests need the same Unicode version (CI runs Python 3.12). Set CERBERUS_RUST_MASK_SECONDS
to change the budget of the masking fuzz (default 30).

Stage 2 (ADR 0049 amendment 1) adds the ops sha256, seal_check, caps_check and heal. The Python
side calls the real ledger functions (_check_seal, _check_caps, _heal_torn_tail) on files in a
temp directory; the Rust side gets bytes. Corpora: corpus/seal.jsonl and corpus/caps.jsonl. Set
CERBERUS_RUST_STAGE2_SECONDS to change the budget of the stage 2 fuzz (default 30).

conftest.py skips this file unless CERBERUS_RUST_ORACLE=1. Without cargo the file skips with the
reason. With CERBERUS_REQUIRE_RUST=1 a missing cargo fails the run. The rust-oracle CI job and
the verify.sh rust step set both variables.
"""

# ruff: noqa: TID251, S603, S607, S311, SLF001
# This test runs cargo and the oracle binary at fixed paths, with no untrusted argument. TID251
# bans subprocess for the console, and this file is a test, not the console. S311: the fuzz
# mutations use seeded test data, never a secret.

from __future__ import annotations

import base64
import contextlib
import dataclasses
import json
import math
import os
import random
import shutil
import struct
import subprocess
import sys
import threading
import time
import unicodedata
from collections.abc import Callable, Iterator
from pathlib import Path
from types import MappingProxyType
from typing import Any, NamedTuple

import pytest
from test_core_masking import ALL_SAMPLES
from test_hunt_masking import ADVERSARIAL

from cerberus_core import ledger, masking
from cerberus_core.errors import CallRefused

ROOT = Path(__file__).resolve().parents[2]
CRATE = ROOT / "rust" / "cerberus-core"
CORPUS = CRATE / "corpus" / "echo.jsonl"
MASK_CORPUS = CRATE / "corpus" / "mask.jsonl"
GENERATOR = ROOT / "tools" / "ops" / "gen_unicode_tables.py"
TABLES = CRATE / "src" / "unicode_tables.rs"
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
    '{"id": 9, "op": "seal", "in": "x"}',
    '{"id": 10, "op": "gate", "in": "1.5"}',
]


MASK_OPS: dict[str, Callable[[str], str]] = {
    "mask": masking.mask,
    "mask_step_one": masking._step_one,
    "mask_step_two": masking._step_two,
}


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
    try:
        return build_binary()
    except RuntimeError as exc:
        pytest.fail(str(exc))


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
        if op != "echo" and op not in MASK_OPS:
            return _envelope(rid, "refused", "unknown_op")
        if "in" not in request:
            return _envelope(None, "refused", "bad_request")
        if op in MASK_OPS:
            if not isinstance(request["in"], str):
                return _envelope(rid, "refused", "bad_input")
            # The Python side must never raise on a str. A raise is a Python bug: let it fail.
            return _envelope(rid, "ok", MASK_OPS[op](request["in"]))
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


# ---- masking (ADR 0049 D1, slice 20.11c) -------------------------------------------------------

MASK_SECONDS = 30.0
MASK_BATCH = 400
MAX_MASK_CHARS = 70_000  # 70 KB of text; with escapes it stays under the 1 MiB line limit
LONG_CASE_RATE = 0.004

ARABIC_12 = "".join(chr(0x660 + k) for k in (1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2))
FULLWIDTH_12 = "".join(chr(0xFF10 + k) for k in (1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2))
# The named hunt bugs, as seeds. Each name says where the case comes from.
NAMED_SEEDS: dict[str, str] = {
    "T1 BUG-6 non-idempotent: glued emails": "alice@example.com-bob@example.com",
    "T1 BUG-6 non-idempotent: account then pool": "111111111111us-east-1_AbC123",
    "T1 BUG-6 non-idempotent: base64 then arn": "Zm9v" * 10 + "arn:aws:s3:::b",
    "T1 BUG-7 glued ids: account glued to pool": "123456789012us-east-1_AbC123xyz",
    "T1 BUG-7 glued ids: email glued to account": "bob@example.com123456789012",
    "T1 BUG-7 glued ids: uuid glued to account": "123e4567-e89b-12d3-a456-426614174000123456789012",
    "T2 BUG-7 plain email": "alice@example.com",
    "T2 BUG-7 plain account": "123456789012",
    "T2 BUG-7 plain aws key": "AKIA" + "IOSFODNN7EXAMPLE",
    "T2 BUG-7 plain arn": "arn:aws:s3:::bucket",
    "T2 BUG-7 plain long run": "w" * 100,
    "T2 BUG-8 email chain": "alice@example.com-bob@example.com-carol@example.com",
    "T2 BUG-8 double space after scheme": "Authorization: Basic  <redacted>",
    "T2 BUG-8 tab after scheme": "Authorization: Digest\t\t<redacted>",
    "T2 BUG-8 labelled scheme placeholder": "token=Basic  <TOKEN>",
    "arabic-indic account": f"account {ARABIC_12} end",
    "full-width account": f"id {FULLWIDTH_12}.",
    "superscript digits are not Nd": "\u00b2\u00b3\u00b9" * 4,
    "roman numerals are not Nd": "\u2160" * 12,
    "circled digits are not Nd": "\u2460" * 12,
    "cjk numerals are word characters": "\u4e00\u4e8c\u4e09\u56db\u4e94" * 2 + "\u3007\u4e00",
    "no-category digit next to account": "\u00b2123456789012",
    "mixed-script account": "123456\u0667\u0668\u0669\u0660\u0661\u0662x",
    "twelve digits inside thirteen": f"1234567890123 and {ARABIC_12}\u0663",
    "uuid upper": "ABCDEF01-2345-6789-ABCD-EF0123456789",
    "uuid fullwidth lookalike": "123e4567-e89b-12d3-a456-42661417400\uff10",
    "uuid after word char": "x123e4567-e89b-12d3-a456-426614174000",
    "uuid after unicode letter": "\u00e9123e4567-e89b-12d3-a456-426614174000",
    "pool unicode digit": "us-east-\u0661_AbC123",
    "pool tail unicode letter": "us-east-1_AbC123\u00e9",
    "jwt plain": "eyJhbGciOi.eyJzdWIi.sig_-x9",
    "jwt unicode run": "eyJh\u00e9llo.w\u00f6rld.\u0661\u0662",
    "jwt no third part": "eyJabc.def",
    "jwt nested starts": "eyJeyJeyJ.eyJ.eyJ",
    "kelvin in label": "TO\u212aEN=secret1",
    "long s in scheme": "Authorization: Ba\u017fic abc",
    "dotted I in bearer": "BEARER abc",
    "dotless i in label": "api_key=1 aP\u0131_key=2 pa\u017f\u017fword=3",
    "unicode space after bearer": "Bearer\u00a0abc.def",
    "ideographic space bearer": "Bearer\u3000abc",
    "nel after label": "password=\u0085value",
    "line separator after label": "password=a\u2028b",
    "arn with unicode run": "arn:aws\u00e9\u00e8:s3:::b",
    "arn nbsp stop": "arn:aws:s3:::b\u00a0after",
    "email unicode local": "\u00e9a@example.com",
    "email trailing dot": "a@b.co.",
    "email many dots": "a@b.c.d.ee.f",
    "pem no end": "-----BEGIN PRIVATE KEY-----\nAAAA",
    "pem lower case": "-----BEGIN rsa PRIVATE KEY-----\nA\n-----END rsa PRIVATE KEY-----",
    "nul inside": "pass\x00word=abc token=\x00x",
    "astral": "token=\U0001f600\U0001f600 a@b.co \U00010400" * 3,
}
BAD_MASK_LINES = [
    '{"id": 1, "op": "mask", "in": 5}',
    '{"id": 2, "op": "mask", "in": null}',
    '{"id": 3, "op": "mask", "in": ["a"]}',
    '{"id": 4, "op": "mask_step_one", "in": {"a": "b"}}',
    '{"id": 5, "op": "mask_step_two", "in": true}',
    '{"id": 6, "op": "mask"}',
    '{"id": 7, "op": "mask", "in": "\\ud800"}',
    '{"id": 8, "op": "mask", "in": "a", "x": 1}',
]

SEPARATORS = [
    "",
    "",
    " ",
    "  ",
    "\t",
    "\n",
    "\r\n",
    ",",
    ";",
    "&",
    "=",
    ":",
    '"',
    "'",
    "-",
    "_",
    "/",
    ".",
    "@",
    "(",
    ")",
    "`",
    "<",
    ">",
    "\x00",
    "\x85",
    "\u2028",
    "\u00a0",
    "\u3000",
    "\u200b",
    "\u0301",
    "\U0001f600",
    "\u202e",
    "x",
    "9",
]
PLACEHOLDERS = [
    "<TOKEN>",
    "<UUID>",
    "<POOL_ID>",
    "<ACCOUNT_ID>",
    "<AWS_KEY_ID>",
    "<SECRET>",
    "<redacted>",
    "<ARN>",
    "<PRIVATE_KEY>",
    "<EMAIL>",
]
LABELS = [
    "password",
    "passwd",
    "pwd",
    "secret_key",
    "secret-key",
    "secret",
    "token",
    "api_key",
    "api-key",
    "apikey",
    "access_key",
    "access-key",
    "proxy-authorization",
    "authorization",
    "aws_secret_access_key",
    "bearer",
    "client_secret",
    "passwords",
]
SCHEMES = ["Basic", "Digest", "Token", "Negotiate", "Bearer", "basic", "NEGOTIATE", "Other"]
FOLD = {"k": "\u212a", "s": "\u017f", "i": "\u0131"}
WEIRD = [
    "\u0661",
    "\uff11",
    "\U0001d7d9",
    "\u00b2",
    "\u2460",
    "\u216b",
    "\u00e9",
    "\u0301",
    "\u212a",
    "\u017f",
    "\u0130",
    "\u0131",
    "\u00a0",
    "\u3000",
    "\u2003",
    "\u0085",
    "\u200b",
    "\ufeff",
    "\u2028",
    "\u00b5",
    "\u03bc",
    "\u1e9e",
    "\uff21",
    "\uff41",
    "\u4e00",
    "\u3007",
    "\u0903",
    "\u0e50",
    "\x00",
    "\x1f",
    "\x7f",
    "\U0001f600",
    "\U00010400",
    "\U0010ffff",
    "\u0345",
    "\u1fbe",
]
_ND: list[str] = []
_WORDY: list[str] = []


def _unicode_pools() -> None:
    if _ND:
        return
    for code in range(0x110000):
        ch = chr(code)
        if unicodedata.category(ch) == "Nd":
            _ND.append(ch)
        elif code > 127 and ch.isalnum() and code % 37 == 0:
            _WORDY.append(ch)


ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
B64 = ALNUM + "+/"
HEX = "0123456789abcdefABCDEF"
SECRET_TAIL = ALNUM + "._~+/=-_"


def _chars(rng: random.Random, alphabet: str, low: int, high: int) -> str:
    return "".join(rng.choice(alphabet) for _ in range(rng.randint(low, high)))


def _digit(rng: random.Random) -> str:
    return rng.choice("0123456789") if rng.random() < 0.75 else rng.choice(_ND)


def _cased(rng: random.Random, word: str) -> str:
    out = []
    for ch in word:
        roll = rng.random()
        if ch.lower() in FOLD and roll < 0.08:
            out.append(FOLD[ch.lower()] if rng.random() < 0.7 else "\u0130")
        elif roll < 0.4:
            out.append(ch.upper())
        else:
            out.append(ch)
    return "".join(out)


def _space(rng: random.Random) -> str:
    return rng.choice(["", " ", " ", "  ", "\t", "\u00a0", "\u3000", "\n", " \t "])


def _value(rng: random.Random) -> str:
    roll = rng.random()
    if roll < 0.15:
        return rng.choice(PLACEHOLDERS)
    if roll < 0.25:
        return ""
    if roll < 0.35:
        return _chars(rng, ALNUM + "\u00e9\u0661 \"'", 1, 8)
    return _chars(rng, SECRET_TAIL, 1, 30)


def s_uuid(rng: random.Random) -> str:
    sizes = [8, 4, 4, 4, 12] if rng.random() < 0.85 else [rng.randint(7, 9), 4, 5, 4, 12]
    text = "-".join(_chars(rng, HEX, n, n) for n in sizes)
    return text.upper() if rng.random() < 0.2 else text


def s_account(rng: random.Random) -> str:
    return "".join(_digit(rng) for _ in range(rng.choice([11, 12, 12, 12, 12, 13, 24])))


def s_pool(rng: random.Random) -> str:
    return (
        f"{_chars(rng, 'abcxyz', 2, 2)}-{_chars(rng, 'abcdefg', 1, 6)}-{_digit(rng)}_"
        f"{_chars(rng, ALNUM, 0, 20)}"
    )


def s_param(rng: random.Random) -> str:
    name = rng.choice(["code", "state", "client_id", "redirect_uri", "codes", "decode"])
    return (
        name
        + rng.choice(["=", "=", ":"])
        + rng.choice(["abc", "<redacted>", "", "x&y", "a b", '"q"', "(z)", "<a>"])
    )


def s_jwt(rng: random.Random) -> str:
    def part() -> str:
        return _chars(rng, ALNUM + "_-\u00e9\u0661", 0, 12)

    parts = ["eyJ" + part(), part(), part()]
    return ".".join(parts[: rng.choice([2, 3, 3, 3, 4])])


def s_aws(rng: random.Random) -> str:
    key = rng.choice(["AKIA", "ASIA", "AKIB", "akia"]) + _chars(
        rng, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 15, 17
    )
    return key.replace("Z", "z", 1) if rng.random() < 0.1 else key


def s_secret_label(rng: random.Random) -> str:
    quote = rng.choice(["", "", '"', "'"])
    return (
        _cased(rng, "aws_secret_access_key")
        + quote
        + _space(rng)
        + rng.choice(["=", ":", " ", "=="])
        + _space(rng)
        + rng.choice(["", "", '"', "'"])
        + _value(rng)
    )


def s_bare40(rng: random.Random) -> str:
    kind = rng.randrange(5)
    if kind == 0:
        return _chars(rng, HEX, 40, 40)
    if kind == 1:
        return _chars(rng, "abcdefghijklmnopqrstuvwxyz0123456789", 40, 40)
    size = rng.choice([39, 40, 40, 40, 41])
    return _chars(rng, B64, size, size)


def s_bearer(rng: random.Random) -> str:
    return (
        _cased(rng, "bearer")
        + rng.choice([" ", "  ", "\t", "\u00a0", "\u3000", "", "\n "])
        + _chars(rng, SECRET_TAIL + "\u0131\u017f\u212a", 0, 20)
    )


def s_auth(rng: random.Random) -> str:
    return (
        _cased(rng, rng.choice(["authorization", "proxy-authorization"]))
        + rng.choice(["", "", '"', "'"])
        + rng.choice(["", " ", "\t", "  "])
        + rng.choice([":", "=", ": ", "="])
        + rng.choice(["", " ", "\t"])
        + rng.choice(["", "", '"', "'"])
        + _cased(rng, rng.choice(SCHEMES))
        + rng.choice([" ", "  ", "\t", " \t ", "   ", "", "\u00a0"])
        + rng.choice(["", "", "x", "<redacted>", "<TOKEN>", "<a>", "<>", "a b, c=d"])
        + rng.choice(["", "", "\n", "\nfoo"])
    )


def s_labelled(rng: random.Random) -> str:
    out = _cased(rng, rng.choice(LABELS)) + rng.choice(["", "", '"', "'"]) + _space(rng)
    out += (
        rng.choice(["=", ":", "=", ":", " ", "=="]) + _space(rng) + rng.choice(["", "", '"', "'"])
    )
    if rng.random() < 0.3:
        out += _cased(rng, rng.choice(SCHEMES)) + rng.choice([" ", "  ", "\t", "", "\u00a0"])
    return out + _value(rng) + rng.choice(["", "", '"', "'", "\n", ",", " tail"])


def s_url(rng: random.Random) -> str:
    return (
        _chars(rng, "abcxyzHTTP+.-0", 1, 6)
        + rng.choice(["://", "://", ":/", "//"])
        + _chars(rng, "ab:@/ \u00e9" + ALNUM, 0, 5)
        + rng.choice([":", ":", ""])
        + _chars(rng, "pw:@/ \u0661" + ALNUM, 0, 6)
        + rng.choice(["@", "@", ""])
        + "host.example.com"
    )


def s_dashed(rng: random.Random) -> str:
    return "-".join(
        _chars(rng, "0123456789", n, n)
        for n in rng.choice([(4, 4, 4), (4, 4, 4), (4, 4, 5), (3, 4, 4)])
    )


def s_arn(rng: random.Random) -> str:
    return (
        "arn:aws"
        + rng.choice(["", "", "-cn", "-us-gov", "\u00e9", "_x", "-"])
        + rng.choice([":", ":", ""])
        + _chars(rng, ALNUM + ":/-_\u00a0\"'`,;()", 0, 14)
    )


def s_pem(rng: random.Random) -> str:
    kind = rng.choice(["", "RSA ", "EC ", "OPENSSH ", "rsa ", "A1 ", "  "])
    out = (
        "-----BEGIN "
        + kind
        + rng.choice(["PRIVATE KEY", "PRIVATE KEY", "PRIVATE KE", "PUBLIC KEY"])
        + "-----"
    )
    out += rng.choice(["", "\n", "\nAAAA\n", "AB"])
    if rng.random() < 0.6:
        out += "-----END " + rng.choice(["", "RSA ", "x "]) + "PRIVATE KEY-----"
    return out


def s_email(rng: random.Random) -> str:
    return (
        _chars(rng, ALNUM + "._%+-\u00e9", 0, 8)
        + rng.choice(["@", "@", "@@"])
        + _chars(rng, ALNUM + ".-", 0, 10)
        + rng.choice([".", ".", ""])
        + _chars(rng, "abcXYZ1-", 0, 4)
    )


def s_long(rng: random.Random) -> str:
    return _chars(rng, B64 + "_-", 94, 106) + "=" * rng.choice([0, 0, 1, 2, 3])


def s_vendor(rng: random.Random) -> str:
    return rng.choice(["ghp_", "sk-", "xoxb-", "xoxa-", "xoxp-", "xoxc-", "gh_"]) + _chars(
        rng, ALNUM + "_-", 7, 14
    )


def s_placeholder(rng: random.Random) -> str:
    return rng.choice(PLACEHOLDERS)


def s_filler(rng: random.Random) -> str:
    _unicode_pools()
    pool = [ALNUM, " \t\n.,:;=-_/@()<>\"'`&", "".join(WEIRD)]
    text = _chars(rng, rng.choice(pool), 0, 12)
    if rng.random() < 0.2:
        text += rng.choice(_ND) + rng.choice(_WORDY)
    return text


SHAPES = [
    s_uuid, s_account, s_account, s_pool, s_param, s_jwt, s_aws, s_secret_label, s_bare40,
    s_bearer, s_auth, s_auth, s_labelled, s_labelled, s_labelled, s_url, s_dashed, s_arn, s_pem,
    s_email, s_email, s_long, s_vendor, s_placeholder, s_filler,
]  # fmt: skip
REPEATS = [
    "eyJ", "eyJa.", "eyJa.b.", "token=", "token=Basic ", "a@", "a.", "1234-", "1234-5678-",
    "-----BEGIN ", "-----BEGIN PRIVATE KEY-----", "-----END ", "authorization: Basic ",
    "authorization:", " \t", "\u0301", "\u0663", "9", "a", "A1b2", "Ab1", "a/", "arn:aws:",
    "a://", "a://u:p", "a://b:", "sk-", "ghp_", "<redacted>", "<TOKEN>", "\n", "=", "\u00e9",
    "code=", "us-east-1_", "AKIA", "Bearer ", "Bearer a ", "password=\"", "password='", "\u212a",
]  # fmt: skip


def _mutate_text(rng: random.Random, text: str) -> str:
    chars = list(text)
    for _ in range(rng.randint(1, 3)):
        pos = rng.randrange(len(chars) + 1)
        kind = rng.randrange(4)
        if kind == 0 and chars:
            del chars[min(pos, len(chars) - 1)]
        elif kind == 1:
            chars.insert(pos, rng.choice(WEIRD + SEPARATORS + list("abcAB19=:@.-_/ ")))
        elif kind == 2 and chars:
            chars[min(pos, len(chars) - 1)] = rng.choice(WEIRD + SEPARATORS + list("aZ0-"))
        else:
            chars[pos:pos] = list(rng.choice(PLACEHOLDERS))
    return "".join(chars)


def make_case(rng: random.Random) -> str:
    """One random or hostile masking input: shapes joined by separators, then edited."""
    _unicode_pools()
    if rng.random() < LONG_CASE_RATE:
        unit = rng.choice(REPEATS) if rng.random() < 0.6 else rng.choice(SHAPES)(rng)
        count = max(1, min(rng.randint(1, 70_000), MAX_MASK_CHARS // max(1, len(unit))))
        head = rng.choice(SHAPES)(rng) if rng.random() < 0.5 else ""
        tail = rng.choice(SHAPES)(rng) if rng.random() < 0.5 else ""
        return (head + unit * count + tail)[:MAX_MASK_CHARS]
    parts: list[str] = []
    for _ in range(rng.choice([1, 1, 2, 2, 3, 4, 6])):
        parts.append(rng.choice(SHAPES)(rng))
        parts.append(rng.choice(SEPARATORS))
    text = "".join(parts)
    if rng.random() < 0.35:
        text = _mutate_text(rng, text)
    return text


def mask_requests(texts: list[str], first_id: int = 0) -> list[str]:
    """Three request lines per text: mask, mask_step_one and mask_step_two."""
    lines = []
    for index, text in enumerate(texts):
        for op_index, op in enumerate(MASK_OPS):
            rid = (first_id + index) * 3 + op_index
            line = json.dumps({"id": rid, "op": op, "in": text}, ensure_ascii=True)
            assert len(line.encode("ascii")) < MAX_LINE, "a masking case is over the line limit"
            lines.append(line)
    return lines


def _require_same_unicode() -> None:
    have = TABLES.read_text(encoding="utf-8")[:300]
    if f"Unicode {unicodedata.unidata_version}." not in have:
        pytest.fail(
            f"this Python has Unicode {unicodedata.unidata_version}, and the Rust tables are "
            "from another version: run the masking differential with the CI Python (3.12)"
        )


def _mask_diffs(binary: Path, home: Path, texts: list[str], label: str) -> list[str]:
    """Run the texts through all three ops; return one line per difference."""
    lines = mask_requests(texts)
    replies = run_lines(binary, home, lines)
    out = []
    for index, (line, reply) in enumerate(zip(lines, replies, strict=True)):
        expected = reference_reply(line)
        if reply != expected:
            text = texts[index // 3]
            out.append(f"{label}: op {json.loads(line)['op']}, text {_brief(text)}")
    return out


def _brief(text: str) -> str:
    return repr(text) if len(text) <= 300 else f"len {len(text)} {text[:150]!r}...{text[-100:]!r}"


def _shrink(binary: Path, home: Path, text: str, op: str) -> str:
    """Delete chunks of the text while Rust and Python still differ. For a failure message."""

    def differs(candidate: str) -> bool:
        line = json.dumps({"id": 1, "op": op, "in": candidate}, ensure_ascii=True)
        return run_lines(binary, home, [line])[0] != reference_reply(line)

    size = max(1, len(text) // 2)
    while size >= 1:
        pos = 0
        while pos < len(text):
            candidate = text[:pos] + text[pos + size :]
            if candidate != text and differs(candidate):
                text = candidate
            else:
                pos += size
        size //= 2
    return text


def _fail_with(binary: Path, home: Path, diffs: list[str], texts: list[str]) -> None:
    detail = [f"{len(diffs)} difference(s):"] + diffs[:5]
    for text in texts[:1]:
        detail.append(f"smallest case of the first text: {_shrink(binary, home, text, 'mask')!r}")
    pytest.fail("\n".join(detail))


def _first_diff_texts(binary: Path, home: Path, texts: list[str]) -> list[str]:
    bad = []
    for text in texts:
        line = json.dumps({"id": 1, "op": "mask", "in": text}, ensure_ascii=True)
        if run_lines(binary, home, [line])[0] != reference_reply(line):
            bad.append(text)
    return bad


def test_the_unicode_tables_match_the_generator() -> None:
    proc = subprocess.run(
        [sys.executable, "-I", str(GENERATOR), "--check"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_mask_bad_lines_match_the_python_model(binary: Path, rust_home: Path) -> None:
    replies = run_lines(binary, rust_home, BAD_MASK_LINES)
    _compare(BAD_MASK_LINES, replies, "bad mask lines")
    assert replies[:5] == [f'{{"id": {i}, "refused": "bad_input"}}' for i in range(1, 6)]
    assert replies[5] == BAD
    assert replies[6] == BAD
    assert replies[7] == BAD


def test_the_named_hunt_seeds_are_in_the_corpus() -> None:
    corpus = {json.loads(line)["in"] for line in MASK_CORPUS.read_text("utf-8").splitlines()}
    missing = [name for name, text in NAMED_SEEDS.items() if text not in corpus]
    assert not missing, f"the corpus lacks: {missing}"
    assert len(corpus) >= 150


def test_the_mask_corpus_matches_the_python_model(binary: Path, rust_home: Path) -> None:
    _require_same_unicode()
    texts = [json.loads(line)["in"] for line in MASK_CORPUS.read_text("utf-8").splitlines()]
    texts += list(NAMED_SEEDS.values()) + ALL_SAMPLES
    diffs = _mask_diffs(binary, rust_home, texts, "corpus")
    if diffs:
        _fail_with(binary, rust_home, diffs, _first_diff_texts(binary, rust_home, texts))


def test_the_hunt_adversarial_texts_match_the_python_model(binary: Path, rust_home: Path) -> None:
    _require_same_unicode()
    for name in sorted(ADVERSARIAL):
        diffs = _mask_diffs(binary, rust_home, [ADVERSARIAL[name]], f"adversarial {name}")
        assert not diffs, diffs


def test_mask_fixed_seeds_match_the_python_model(binary: Path, rust_home: Path) -> None:
    _require_same_unicode()
    for seed in FIXED_SEEDS:
        rng = random.Random(seed)
        texts = [make_case(rng) for _ in range(FIXED_SEED_CASES)]
        diffs = _mask_diffs(binary, rust_home, texts, f"mask fixed seed {seed}")
        if diffs:
            _fail_with(binary, rust_home, diffs, _first_diff_texts(binary, rust_home, texts))


def test_mask_fuzz_within_the_budget(
    binary: Path, rust_home: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _require_same_unicode()
    seed = _fuzz_seed(capsys)
    budget = float(os.environ.get("CERBERUS_RUST_MASK_SECONDS", MASK_SECONDS))
    rng = random.Random(seed)
    with capsys.disabled():
        print(
            f"\nmask fuzz: seed {seed} (set CERBERUS_RUST_SEED={seed} to repeat), "
            f"budget {budget:.0f} s"
        )
    started = time.monotonic()
    cases = 0
    all_diffs: list[str] = []
    bad_texts: list[str] = []
    while time.monotonic() - started < budget:
        texts = [make_case(rng) for _ in range(MASK_BATCH)]
        diffs = _mask_diffs(binary, rust_home, texts, f"mask fuzz seed {seed}, from case {cases}")
        cases += len(texts)
        if diffs:
            all_diffs += diffs
            bad_texts += _first_diff_texts(binary, rust_home, texts)
    with capsys.disabled():
        print(f"mask fuzz: {cases} cases, {len(all_diffs)} differences, seed {seed}")
    if all_diffs:
        _fail_with(binary, rust_home, all_diffs, sorted(bad_texts, key=len))
    assert cases > 0


CP_STRIDE = 1999
_U = "123e4567-e89b-12d3-a456-426614174000"
_JWT_L = "abc"
_BASE40 = "Ab1" + "xy" * 18 + "z"
# Each template puts one code point in a context where a Unicode class decides the match.
CP_TEMPLATES: list[Callable[[str], str]] = [
    lambda x: x * 12,
    lambda x: "1234567890" + x + "1",
    lambda x: x + "12345678901",
    lambda x: "12345678901" + x,
    lambda x: f"us-east-{x}_Ab",
    lambda x: f"us-east-1_Ab{x}",
    lambda x: f"{x}us-east-1_Ab",
    lambda x: x + _U,
    lambda x: _U + x,
    lambda x: f"{_U[:10]}{x}{_U[11:]}",
    lambda x: f"{x}code=a{x}b",
    lambda x: f"code={x}b&state=a{x}",
    lambda x: f"arn:aws{x}:s3:::b",
    lambda x: f"arn:aws:s3{x}b c",
    lambda x: f"Bearer{x}abc.d{x}e",
    lambda x: f"Bearer  {x}abc",
    lambda x: f"password={x}abc{x}",
    lambda x: f"password{x}=abc",
    lambda x: f"password= {x}abc",
    lambda x: f"pass{x}ord=abc token={x}",
    lambda x: f"Authorization:{x}Basic{x}abc{x}",
    lambda x: f"authorization: Ba{x}ic abc",
    lambda x: f"TO{x}EN=abc a{x}i_key=1 secret{x}key=2",
    lambda x: f"aws_secret_access_key{x}=abc{x}",
    lambda x: f"aws_s{x}cret_access_key=abc",
    lambda x: f"{x}@b.co a@{x}b.co a@b.{x}o a@b.c{x}",
    lambda x: f"a{x}@b.co",
    lambda x: f"-----BEGIN {x}PRIVATE KEY-----",
    lambda x: f"-----BEGIN PRIVATE KEY-----{x}-----END PRIVATE KEY-----{x}",
    lambda x: f"eyJ{x}.a.b eyJa.{x}.b eyJa.b.{x}",
    lambda x: f"ghp_{x}aaaaaaaaaa {x}ghp_aaaaaaaaaaa xox{x}-aaaaaaaaaa",
    lambda x: "a" * 50 + x + "a" * 50,
    lambda x: f"a://u{x}:pw@h a://u:p{x}w@h",
    lambda x: _BASE40[:20] + x + _BASE40[21:],
    lambda x: f"1234-5678-{x}234",
]


def _sensitive_code_points() -> list[int]:
    """Code points where a Unicode class changes, their neighbours, the case folds, and a stride."""
    keys = []
    for code in range(0x110000):
        ch = chr(code)
        keys.append(
            (ch.isdecimal(), ch.isalnum(), ch.isspace(), ch.isalpha(), ch.lower() != ch)
            if not 0xD800 <= code <= 0xDFFF
            else None
        )
    pick = set(range(0, 0x180)) | set(range(0, 0x110000, CP_STRIDE))
    for code in range(1, 0x110000):
        if keys[code] != keys[code - 1]:
            pick |= {code - 1, code}
        low = chr(code).lower() if keys[code] is not None else ""
        if len(low) == 1 and low.isascii() and low.isalpha() and chr(code).isascii() is False:
            pick.add(code)
    pick |= {0x110000 - 1, 0xFFFF, 0x10000}
    return sorted(c for c in pick if c < 0x110000 and not 0xD800 <= c <= 0xDFFF)


def test_mask_every_sensitive_code_point_in_context(binary: Path, rust_home: Path) -> None:
    """Each template, with each sensitive code point. CERBERUS_RUST_CP_STRIDE=1 is exhaustive."""
    _require_same_unicode()
    global CP_STRIDE  # noqa: PLW0603
    CP_STRIDE = int(os.environ.get("CERBERUS_RUST_CP_STRIDE", CP_STRIDE))
    points = _sensitive_code_points()
    bad: list[str] = []
    batch: list[str] = []
    checked = 0
    for code in points:
        batch += [template(chr(code)) for template in CP_TEMPLATES]
        if len(batch) >= 4000:
            bad += _mask_diffs(binary, rust_home, batch, f"code point near U+{code:04X}")
            checked += len(batch)
            batch = []
    bad += _mask_diffs(binary, rust_home, batch, "code point, last batch")
    checked += len(batch)
    print(f"code point test: {len(points)} code points, {checked} texts, {len(bad)} differences")
    assert not bad, bad[:10]


# ---- ledger money and rows (ADR 0049 D1, slice 20.11d) -----------------------------------------
# The Python side is the real cerberus_core.ledger. Python wins (D7). A Python raise that is not a
# CallRefused is a Python bug: the harness records it as "pybug" and does not compare that case.
# Each Python bug the oracle found has a test in test_hunt_money_oracle.py (F1 is fixed).

MONEY_CORPUS = CRATE / "corpus" / "money.jsonl"
MONEY_OPS = ("to_micro", "format", "parse_money", "parse_row", "parse", "row_line")
MONEY_SECONDS = 30.0
MONEY_BATCH = 2000
MONEY_FIXED_CASES = 6000
# Python raises that are known (each would have a test in test_hunt_money_oracle.py). A new kind
# of raise fails the harness.
KNOWN_PYTHON_RAISES: frozenset[str] = frozenset()


class Case(NamedTuple):
    op: str
    arg: Any  # to_micro: float|int; format: int; parse_money: (kind, value); parse_row: str;
    # parse: bytes; row_line: tuple of eight


def _dumps(value: object) -> str:
    with _unlimited_ints():
        return json.dumps(value, sort_keys=True, ensure_ascii=True)


def request_line(case: Case, rid: int) -> str:
    op, arg = case
    if op == "to_micro":
        body: object = repr(arg)
    elif op == "parse_money":
        kind, value = arg
        if kind == "f":
            return f'{{"id": {rid}, "in": {value}, "op": "parse_money"}}'
        body = value
    elif op == "parse":
        body = base64.b64encode(arg).decode("ascii")
    elif op == "row_line":
        names = (
            "kind",
            "micro",
            "day",
            "session",
            "turn",
            "model",
            "source_region",
            "region_reason",
        )
        body = dict(zip(names, arg, strict=True))
    else:
        body = arg
    return _dumps({"id": rid, "op": op, "in": body})


def python_outcome(case: Case) -> tuple[str, object]:
    """('ok', value) | ('refused', code) | ('pybug', exception name).

    The call runs with the default int digit limit (4300): that is the shipped behaviour.
    """
    op, arg = case
    try:
        if op == "to_micro":
            return "ok", ledger.to_micro(arg)
        if op == "format":
            return "ok", ledger._format(arg)
        if op == "parse_money":
            kind, value = arg
            return "ok", ledger._parse_money(float(value) if kind == "f" else value)
        if op == "parse_row":
            try:
                return "ok", dataclasses.asdict(ledger._parse_row(arg))
            except (ValueError, TypeError, IndexError, RecursionError):
                # _parse_row has one caller, _parse, which turns these into ledger_error.
                return "refused", "ledger_error"
        if op == "parse":
            return "ok", [dataclasses.asdict(r) for r in ledger._parse(arg)]
        return "ok", ledger._row_line(*arg).decode("ascii")
    except CallRefused as refused:
        return "refused", refused.reason
    except BaseException as exc:  # a Python bug: record it, never hide it
        return "pybug", type(exc).__name__


def expected_reply(rid: int, outcome: tuple[str, object]) -> str:
    kind, value = outcome
    return _envelope(rid, "ok", value) if kind == "ok" else _envelope(rid, "refused", value)


def money_diffs(
    binary: Path, home: Path, cases: list[Case], label: str
) -> tuple[list[str], dict[str, int]]:
    """Run the cases; return the differences and a count of Python raises by name."""
    lines = [request_line(case, index) for index, case in enumerate(cases)]
    replies = run_lines(binary, home, lines)
    diffs: list[str] = []
    raises: dict[str, int] = {}
    for index, (case, reply) in enumerate(zip(cases, replies, strict=True)):
        outcome = python_outcome(case)
        if outcome[0] == "pybug":
            name = f"{case.op}:{outcome[1]}"
            raises[name] = raises.get(name, 0) + 1
            if name not in KNOWN_PYTHON_RAISES:
                diffs.append(f"{label}: PYTHON RAISED {name} for {_brief(repr(case.arg))}")
            continue
        with _unlimited_ints():
            expected = expected_reply(index, outcome)
        if reply != expected:
            diffs.append(
                f"{label}: {case.op} {_brief(repr(case.arg))}: rust {_brief(reply)} "
                f"!= python {_brief(expected)}"
            )
    return diffs, raises


# -- generators


def _bits_float(rng: random.Random) -> float:
    return struct.unpack("<d", rng.getrandbits(64).to_bytes(8, "little"))[0]


_FLOAT_SPECIALS = [
    0.0,
    -0.0,
    1.0,
    -1.0,
    1e-7,
    1e-6,
    5e-7,
    4e-7,
    2.5e-06,
    1.5e-06,
    0.5e-6,
    0.0000005,
    0.0000001,
    0.018832,
    1e12,
    1e11,
    999999999999.9999,
    999999999999.999999,
    1e13,
    1e15,
    1e16,
    1.5e16,
    1e17,
    1e18,
    1e22,
    1e23,
    1e100,
    1e308,
    -1e308,
    1.7976931348623157e308,
    5e-324,
    2.2250738585072014e-308,
    1e-300,
    1e-323,
    0.1,
    0.2,
    0.3,
    0.07,
    1.1,
    2.675,
    0.015,
    0.045,
    math.inf,
    -math.inf,
    math.nan,
    9007199254740993.0,
    4503599627370496.5,
    0.4 / 1e6,
    4e-7,
]


def gen_float(rng: random.Random) -> float:
    pick = rng.random()
    if pick < 0.25:
        return _bits_float(rng)
    if pick < 0.35:
        return rng.choice(_FLOAT_SPECIALS)
    if pick < 0.5:
        return rng.random() * 10 ** rng.randint(-9, 4)
    if pick < 0.65:
        digits = rng.randint(1, 17)
        return float(f"{rng.randint(0, 10**digits)}e{rng.randint(-30, 30)}")
    if pick < 0.8:
        k = rng.randint(0, 10 ** rng.randint(1, 13))
        return (k + rng.choice([0, 0.5, 0.25, 0.75, 0.4999999, 0.5000001])) / 1e6
    if pick < 0.9:
        base = rng.choice([1e12, 1e18 / 1e6, 999999999999.9999, 1e-6, 5e-7, 1.5e-6, 2.5e-6, 1e-7])
        value = base
        for _ in range(rng.randint(0, 4)):
            value = math.nextafter(value, rng.choice([math.inf, -math.inf]))
        return value * rng.choice([1, 1, -1])
    return float(f"{rng.randint(1, 9)}.{rng.randint(0, 10**8)}e{rng.randint(-330, 310)}")


def gen_int(rng: random.Random) -> int:
    pick = rng.random()
    if pick < 0.3:
        return rng.randint(-5, 10**6)
    if pick < 0.6:
        return rng.randint(0, 10 ** rng.randint(1, 40)) * rng.choice([1, 1, -1])
    edge = rng.choice([10**17, 10**18, 10**12, 10**24, 10**30, 999999999999999999])
    return edge + rng.randint(-2, 2)


def gen_to_micro(rng: random.Random) -> Case:
    return Case("to_micro", gen_int(rng) if rng.random() < 0.2 else gen_float(rng))


def gen_format(rng: random.Random) -> Case:
    value = gen_int(rng)
    if rng.random() < 0.3:
        value = rng.choice([10**18, 10**18 - 1, 10**17, 10**6, 10**6 - 1, 0, 1]) * rng.choice(
            [1, -1]
        )
        value += rng.randint(-1, 1)
    return Case("format", value)


def gen_money_text(rng: random.Random) -> str:
    pick = rng.random()
    sign = rng.choice(["", "", "", "-"])
    if pick < 0.5:
        whole = "".join(rng.choice("0123456789") for _ in range(rng.randint(1, 12)))
        frac = (
            ""
            if rng.random() < 0.3
            else "." + "".join(rng.choice("0123456789") for _ in range(rng.randint(1, 6)))
        )
        return sign + whole + frac
    near = [
        "1" * 13,
        "1" * 12 + ".5",
        "0.1234567",
        "1.",
        ".5",
        "-",
        "",
        "+1",
        " 1",
        "1 ",
        "1\n",
        "\n1",
        "1\n\n",
        "1e3",
        "1E3",
        "1_0",
        "0x10",
        "١٢٣",
        "1.٥",
        "１２３",
        "-0",
        "-0.000000",
        "00001.5",
        "0" * 12,
        "0" * 13,
        "999999999999.999999",
        "999999999999.9999999",
        "1000000000000",
        "-999999999999.999999",
        "--1",
        "1.2.3",
        "1,5",
        "NaN",
        "Infinity",
        "inf",
        "1.0e0",
        "9" * 12 + "." + "9" * 6,
        "\t1",
        "1\r",
        "1\x00",
        "1 ",
    ]
    return rng.choice(near)


def _long_number(rng: random.Random) -> str:
    """A float text with a very long mantissa or a very long exponent."""
    whole = str(rng.randint(0, 9)) + "".join(
        rng.choice("0123456789") for _ in range(rng.randint(0, 600))
    )
    whole = whole.lstrip("0") or "0"
    frac = "".join(rng.choice("0123456789") for _ in range(rng.randint(1, 600)))
    mantissa = whole + "." + frac if rng.random() < 0.7 else whole
    if rng.random() < 0.5:
        exp = rng.choice(["", "+", "-"]) + "0" * rng.randint(0, 400) + str(rng.randint(0, 400))
        mantissa += rng.choice(["e", "E"]) + exp
    elif "." not in mantissa:
        mantissa += ".0"
    return rng.choice(["", "-"]) + mantissa


def float_text(rng: random.Random) -> str:
    """The text of a JSON number with a fraction or an exponent."""
    pick = rng.random()
    if pick < 0.08:
        return _long_number(rng)
    if pick < 0.5:
        value = gen_float(rng)
        if not math.isfinite(value):
            return rng.choice(["1e999", "-1e999", "1E400", "1e+4000"])
        return repr(value)
    forms = [
        "1.0",
        "-0.0",
        "0e0",
        "0E0",
        "1E5",
        "1e+5",
        "1e-5",
        "1.5E+3",
        "0.0000005",
        "2.5e-6",
        "5e-7",
        "1e999",
        "-1e999",
        "1e-999",
        "1e+0012",
        "0e999999",
        "1e-0000007",
        "123456789.123456789",
        "999999999999.9999994",
        "999999999999.9999995",
        "999999999999.9999996",
        "1e12",
        "1.0e12",
        "999999999999.999999",
        "1e18",
        "9.99999999999e11",
        "0.000000499999999999",
        "0.00000050000000001",
        "123456789012345678901234567890.5",
        "4.9e-324",
        "1.7976931348623157e308",
        "1.7976931348623159e308",
        "1e309",
        "2.5e-324",
        "-5e-7",
        "-1.5e-6",
        "-2.5e-6",
        "0.5e-6",
    ]
    return rng.choice(forms)


def gen_parse_money(rng: random.Random) -> Case:
    pick = rng.random()
    if pick < 0.35:
        return Case("parse_money", ("s", gen_money_text(rng)))
    if pick < 0.8:
        return Case("parse_money", ("f", float_text(rng)))
    value = rng.choice(
        [True, False, None, 0, 1, -1, 5, 10**30, [], {}, [1], {"a": 1}, "", "0", 7, 10**18]
    )
    return Case("parse_money", ("j", value))


_STR_POOL = [
    "s",
    "",
    "session-1",
    "a" * 63,
    "a" * 64,
    "a" * 65,
    "a" * 200,
    "café",
    "١٢",
    "\U0001f600",
    "x y",
    "x\x85y",
    "x\x0by",
    "x\x0cy",
    "x\x1cy",
    "tab\there",
    'q"uote',
    "back\\slash",
    "\x7f",
    " ",
    "﻿",
    "a/b",
    "ab\x00c",
]


def _json_str_text(rng: random.Random, value: str) -> str:
    """One JSON string literal; may use escapes, raw non-ASCII or a lone surrogate escape."""
    pick = rng.random()
    if pick < 0.08:
        return rng.choice(
            [
                '"\\ud800"',
                '"\\udc00"',
                '"a\\ud800b"',
                '"\\ud83d\\ude00"',
                '"\\ude00\\ud83d"',
                '"\\ud83d"',
                '"\\ud83d\\u0041"',
                '"\\u00e9"',
                '"\\u00E9"',
                '"\\/"',
                '"\\x41"',
                '"\\u12"',
                '"\\uzzzz"',
                '"\\U0041"',
                '"\\ud800\\ud800"',
                '"\\ud83d\\ude00\\ude00"',
            ]
        )
    if pick < 0.5:
        return json.dumps(value, ensure_ascii=True)
    if pick < 0.7:
        return json.dumps(value, ensure_ascii=False)
    # raw control character, which JSON refuses
    if pick < 0.74:
        return '"' + value + rng.choice(["\x01", "\n", "\t", "\x1f", "\x00"]) + '"'
    return json.dumps(value, ensure_ascii=rng.random() < 0.5)


def _any_value_text(rng: random.Random) -> str:
    return rng.choice(
        [
            "null",
            "true",
            "false",
            "0",
            "1",
            "-1",
            "1.5",
            "[]",
            "{}",
            '"x"',
            "[1]",
            '{"a":1}',
            "NaN",
            "Infinity",
            "-Infinity",
            "1e400",
            "-0",
            "-0.0",
            '""',
        ]
    )


def _turn_text(rng: random.Random) -> str:
    pick = rng.random()
    if pick < 0.4:
        return str(rng.randint(0, 50))
    if pick < 0.6:
        return rng.choice(["0", "-0", "-1", "00", "01", "+1", "1.0", "1e2", "1E0", "-0.0", "0e0"])
    if pick < 0.75:
        return str(rng.randint(10**18, 10 ** rng.randint(19, 60)))
    if pick < 0.8:
        return "1" + "0" * (rng.choice([4298, 4299, 4300, 4301, 5000, 20000]) - 1)
    if pick < 0.9:
        return rng.choice(["true", "false", "null", '"1"', "[]", "{}", "NaN"])
    return str(-rng.randint(1, 10 ** rng.randint(1, 30)))


def _cost_text(rng: random.Random) -> str:
    pick = rng.random()
    if pick < 0.45:
        return json.dumps(f"{rng.randint(0, 99999)}.{rng.randint(0, 999999):06d}")
    if pick < 0.6:
        return json.dumps(gen_money_text(rng), ensure_ascii=rng.random() < 0.5)
    if pick < 0.8:
        return float_text(rng)
    return rng.choice(["null", "true", "5", "0", '""', "[]", "-0", "1e999", "NaN", "Infinity"])


_DATES = [
    "2026-12-10",
    "2026-12-31",
    "0000-00-00",
    "9999-99-99",
    "2026-1-1",
    "2026-12-100",
    "2026-12-1",
    "26-12-10",
    "2026/12/10",
    " 2026-12-10",
    "2026-12-10 ",
    "2026-12-10\n",
    "٢٠٢٦-12-10",
    "2026-12-１0",
    "",
    "2026-02-30",
    "x",
]


def _date_text(rng: random.Random) -> str:
    if rng.random() < 0.6:
        return '"2026-12-10"'
    if rng.random() < 0.15:
        return _any_value_text(rng)
    return json.dumps(rng.choice(_DATES), ensure_ascii=rng.random() < 0.5)


def row_text(rng: random.Random, newline_ok: bool = False) -> str:
    """A ledger row text; mostly valid, with random wrong types, keys and spacing."""
    fields: dict[str, str] = {
        "kind": json.dumps(rng.choice(["reserve", "settle"])),
        "cost_usd": _cost_text(rng),
        "date": _date_text(rng),
        "session": _json_str_text(rng, rng.choice(_STR_POOL)),
        "turn": _turn_text(rng),
        "model": _json_str_text(rng, rng.choice(_STR_POOL)),
        "source_region": _json_str_text(rng, rng.choice(_STR_POOL)),
        "region_reason": _json_str_text(rng, rng.choice(_STR_POOL)),
    }
    if rng.random() < 0.15:
        fields["kind"] = (
            rng.choice(
                [
                    '"Reserve"',
                    '"RESERVE"',
                    '"other"',
                    '""',
                    "null",
                    "1",
                    '"reserve "',
                    '"re\\u0073erve"',
                ]
            )
            if rng.random() < 0.7
            else _any_value_text(rng)
        )
    for key in list(fields):
        if rng.random() < 0.04:
            fields[key] = _any_value_text(rng)
    items = list(fields.items())
    if rng.random() < 0.06:
        items.pop(rng.randrange(len(items)))
    if rng.random() < 0.05:
        items.append(
            rng.choice(
                [
                    ("region", '"r"'),
                    ("extra", "0"),
                    ("kind", '"settle"'),
                    ("cost_usd", '"0.000001"'),
                    ("turn", "1"),
                    ("\\u006bind", '"x"'),
                ]
            )
        )
    if rng.random() < 0.05:
        i = rng.randrange(len(items))
        items[i] = (rng.choice(["Kind", "kind ", "", "turn\x00", "tUrn", "region"]), items[i][1])
    if rng.random() < 0.4:
        rng.shuffle(items)
    ws = rng.choice(["", "", " ", "  ", "\t", "\r", "\n" if newline_ok else " ", " \r"])
    sep = rng.choice([", ", ", ", ",", " , ", ",\t"])
    colon = rng.choice([": ", ": ", ":", " : "])
    body = sep.join(
        f'"{k}"{colon}{v}' if not k.startswith("\\") else f'"{k}"{colon}{v}' for k, v in items
    )
    text = ws + "{" + ws + body + ws + "}" + ws
    if rng.random() < 0.06:
        text = (
            rng.choice(["[", "", "null", "[]", "1", '"x"', "{}", "NaN", "{,}"])
            if rng.random() < 0.5
            else text + rng.choice([" x", "}", "{}", ",", "0"])
        )
    return text


_EDIT_CHARS = list(',:"\\{}[]0123456789eE.-+ntfNI \t\r\x00\x01\x7f') + [
    "é",
    " ",
    "\x85",
    "\x0b",
    "\x0c",
    "\U0001f600",
    "١",
    "﻿",
    " ",
]


def edit_text(rng: random.Random, text: str, newline_ok: bool = False) -> str:
    for _ in range(rng.randint(1, 3)):
        pos = rng.randint(0, len(text))
        kind = rng.randrange(3)
        char = rng.choice(_EDIT_CHARS)
        if kind == 0:
            text = text[:pos] + char + text[pos:]
        elif kind == 1:
            text = text[:pos] + text[pos + 1 :]
        else:
            text = text[:pos] + char + text[pos + 1 :]
    return text


def gen_parse_row(rng: random.Random) -> Case:
    text = row_text(rng, newline_ok=True)
    if rng.random() < 0.25:
        text = edit_text(rng, text)
    return Case("parse_row", text)


_HEADER_TEXTS = [
    '{"ledger_header": "cerberus-ai-spend", "schema": 3}',
    '{"schema": 3, "ledger_header": "cerberus-ai-spend"}',
    '{"ledger_header":"cerberus-ai-spend","schema":3}',
    '{"ledger_header": "cerberus-ai-spend", "schema": 3.0}',
    '{"ledger_header": "cerberus-ai-spend", "schema": 3e0}',
    '{"ledger_header": "cerberus-ai-spend", "schema": 30e-1}',
    '{"ledger_header": "cerberus-ai-spend", "schema": true}',
    '{"ledger_header": "cerberus-ai-spend", "schema": "3"}',
    '{"ledger_header": "cerberus-ai-spend", "schema": 2}',
    '{"ledger_header": "cerberus-ai-spend", "schema": 4}',
    '{"ledger_header": "cerberus-ai-spend", "schema": -3}',
    '{"ledger_header": "cerberus-ai-spend"}',
    '{"schema": 3}',
    '{"ledger_header": "other", "schema": 3}',
    '{"ledger_header": "cerberus-ai-spend", "schema": 3, "extra": 1}',
    '{"ledger_header": "cerberus-ai-spend", "schema": 3, "schema": 3}',
    '{"ledger_header": "cerberus-ai-spend", "schema": 03}',
    '{"ledger_header": "cerberus\\u002dai-spend", "schema": 3}',
    ' {"ledger_header": "cerberus-ai-spend", "schema": 3} ',
    "[]",
    "",
    "null",
    "not json",
    '{"ledger_header": "cerberus-ai-spend", "schema": NaN}',
    '{"ledger_header": "cerberus-ai-spend", "schema": 3',
    '﻿{"ledger_header": "cerberus-ai-spend", "schema": 3}',
]


def ledger_bytes(rng: random.Random) -> bytes:
    pick = rng.random()
    header = _HEADER_TEXTS[0] if pick < 0.7 else rng.choice(_HEADER_TEXTS)
    rows = []
    for _ in range(rng.choice([0, 0, 1, 1, 2, 3, 5])):
        text = row_text(rng)
        if rng.random() < 0.6:
            # Make a clean row now and then so valid files are common.
            text = json.dumps(
                {
                    "kind": rng.choice(["reserve", "settle"]),
                    "cost_usd": f"{rng.randint(0, 99):d}.{rng.randint(0, 999999):06d}",
                    "date": "2026-12-10",
                    "session": rng.choice(_STR_POOL[:12]),
                    "turn": rng.randint(0, 9),
                    "model": "m",
                    "source_region": "ca-central-1",
                    "region_reason": "ok",
                },
                sort_keys=True,
            )
        rows.append(text)
    lines = [header, *rows]
    eol = rng.choice(["\n"] * 12 + ["\r\n", "\n\n", "\r"])
    data = eol.join(lines).encode("utf-8")
    tail = rng.choice(
        ["\n"] * 14 + ["", "\n\n", "\r\n", " ", "\n ", '\n{"kind": "reserve", "cost_', "\n\n\n"]
    )
    data += tail.encode("utf-8")
    mut = rng.random()
    if mut < 0.15 and data:
        pos = rng.randrange(len(data))
        data = (
            data[:pos]
            + bytes([rng.choice([0, 1, 0x80, 0xC0, 0xC3, 0xED, 0xEF, 0xF0, 0xFF, 0x0A, 0x22])])
            + data[pos + 1 :]
        )
    elif mut < 0.22:
        data = data[: rng.randint(0, len(data))]
    elif mut < 0.27:
        data = (
            rng.choice([b"\xef\xbb\xbf", b"\xed\xa0\x80", b"\xf4\x90\x80\x80", b"\xc0\x80"]) + data
        )
    elif mut < 0.32:
        text = data.decode("utf-8", "replace")
        data = edit_text(rng, text).encode("utf-8", "surrogatepass")
    return data


def gen_parse(rng: random.Random) -> Case:
    return Case("parse", ledger_bytes(rng))


def gen_row_line(rng: random.Random) -> Case:
    def text() -> str:
        return rng.choice(_STR_POOL)

    micro = gen_int(rng) if rng.random() < 0.8 else rng.randint(0, 10**9)
    if rng.random() < 0.1:
        micro = rng.choice([10**18 - 1, -(10**18 - 1), 10**18, -(10**18), 0])
    turn: object = rng.choice([0, 1, 7, -1, 10**30, rng.randint(0, 10**6)])
    if rng.random() < 0.1:
        turn = rng.choice(["1", "", None, True, [1, 2], {"a": 1}, "xé"])
    kind = rng.choice(["reserve", "settle", "carry", "", "xé", "\U0001f600"])
    return Case(
        "row_line",
        (
            kind,
            micro,
            text() if rng.random() < 0.3 else "2026-12-10",
            text(),
            turn,
            text(),
            text(),
            text(),
        ),
    )


GENERATORS: dict[str, Callable[[random.Random], Case]] = {
    "to_micro": gen_to_micro,
    "format": gen_format,
    "parse_money": gen_parse_money,
    "parse_row": gen_parse_row,
    "parse": gen_parse,
    "row_line": gen_row_line,
}


def money_cases(rng: random.Random, count: int) -> list[Case]:
    ops = list(GENERATORS)
    return [GENERATORS[ops[i % len(ops)]](rng) for i in range(count)]


# -- the corpus and the named hunt seeds


def corpus_case(entry: dict[str, Any]) -> Case:
    op = entry["op"]
    if op == "to_micro":
        return Case(op, float(entry["float"]) if "float" in entry else entry["int"])
    if op == "parse_money":
        if "float_text" in entry:
            return Case(op, ("f", entry["float_text"]))
        return Case(op, ("j" if "json" in entry else "s", entry.get("json", entry.get("str"))))
    if op == "parse":
        return Case(
            op, entry["text"].encode("utf-8") if "text" in entry else base64.b64decode(entry["b64"])
        )
    if op == "row_line":
        return Case(op, tuple(entry["args"]))
    return Case(op, entry["in"])


def corpus_cases() -> list[tuple[str, Case]]:
    out = []
    for line in MONEY_CORPUS.read_text("utf-8").splitlines():
        if line.strip():
            entry = json.loads(line)
            out.append((entry["name"], corpus_case(entry)))
    return out


def _fail_money(diffs: list[str], raises: dict[str, int]) -> None:
    detail = [f"{len(diffs)} difference(s); Python raises {raises}"] + diffs[:8]
    pytest.fail("\n".join(detail))


def test_money_ops_refuse_a_wrong_type_of_input(binary: Path, rust_home: Path) -> None:
    lines = [
        '{"id": 1, "op": "to_micro", "in": 5}',
        '{"id": 2, "op": "format", "in": "5"}',
        '{"id": 3, "op": "format", "in": 5.5}',
        '{"id": 4, "op": "parse_row", "in": 5}',
        '{"id": 5, "op": "parse", "in": "not base64!"}',
        '{"id": 6, "op": "row_line", "in": {"kind": "x"}}',
        '{"id": 7, "op": "echo", "in": 1.5}',
        '{"id": 8, "op": "to_micro", "in": 1.5}',
        '{"id": 9, "op": "parse_money", "in": [1.5]}',
        '{"id": 10, "op": "parse_money", "in": {"a": 1.5}}',
        '{"id": 11, "op": "mask", "in": 1.5}',
        '{"id": 12, "in": 1.5, "op": "parse_money", "x": 1}',
        '{"id": 13, "op": "parse_money"}',
        '{"id": 14, "op": "parse_money", "in": NaN}',
        '{"id": 15, "op": "parse_money", "in": 1.}',
        '{"id": 16, "op": "parse_money", "in": 1e}',
        '{"id": 17, "op": "parse_money", "in": .5}',
        '{"id": 18, "op": "parse_money", "in": 01.5}',
    ]
    replies = run_lines(binary, rust_home, lines)
    assert replies[0] == '{"id": 1, "refused": "bad_input"}'
    assert replies[1] == '{"id": 2, "refused": "bad_input"}'
    assert replies[2] == BAD
    assert replies[3] == '{"id": 4, "refused": "bad_input"}'
    assert replies[4] == '{"id": 5, "refused": "bad_input"}'
    assert replies[5] == '{"id": 6, "refused": "bad_input"}'
    assert replies[6:12] == [BAD] * 6
    assert replies[12] == BAD
    assert replies[13:] == [BAD] * 5


def test_the_money_corpus_matches_python(binary: Path, rust_home: Path) -> None:
    named = corpus_cases()
    assert len(named) >= 150, "the money corpus holds 150 or more cases"
    diffs, raises = money_diffs(binary, rust_home, [case for _, case in named], "corpus")
    if diffs:
        _fail_money(diffs, raises)


def test_the_named_hunt_seeds_are_in_the_money_corpus() -> None:
    names = {name for name, _ in corpus_cases()}
    needed = {
        "T1 BUG-1 float 1e308 overflow",
        "T1 BUG-1 float -1e308 overflow",
        "1e12 edge, 13 whole digits",
        "half to even 0.0000005",
        "half to even 2.5e-06",
        "to_micro 1e-07",
        "to_micro ceiling 0.0000001",
        "duplicate key in a row",
        "NaN constant in a row",
        "Infinity constant in a row",
        "-Infinity constant in a row",
        "big int for turn",
        "torn tail",
        "negative zero float",
        "string with 12 whole digits",
        "string with 13 whole digits",
        "exponent form 1.5e+16",
        "header only ledger",
        "empty file",
        "schema 2 header",
        "old region field",
    }
    assert needed <= names, f"the corpus lacks: {sorted(needed - names)}"


def test_money_fixed_seeds_match_python(binary: Path, rust_home: Path) -> None:
    total: dict[str, int] = {}
    for seed in FIXED_SEEDS:
        rng = random.Random(seed)
        cases = money_cases(rng, MONEY_FIXED_CASES)
        diffs, raises = money_diffs(binary, rust_home, cases, f"money fixed seed {seed}")
        for name, count in raises.items():
            total[name] = total.get(name, 0) + count
        if diffs:
            _fail_money(diffs, raises)


def test_money_fuzz_within_the_budget(
    binary: Path, rust_home: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    seed = _fuzz_seed(capsys)
    rng = random.Random(seed)
    seconds = float(os.environ.get("CERBERUS_RUST_MONEY_SECONDS", MONEY_SECONDS))
    with capsys.disabled():
        print(
            f"\nrust money fuzz: seed {seed} (set CERBERUS_RUST_SEED={seed} to repeat), "
            f"budget {seconds:.0f} s"
        )
    started = time.monotonic()
    cases = 0
    raises: dict[str, int] = {}
    while time.monotonic() - started < seconds:
        batch = money_cases(rng, MONEY_BATCH)
        diffs, found = money_diffs(binary, rust_home, batch, f"money fuzz seed {seed}")
        for name, count in found.items():
            raises[name] = raises.get(name, 0) + count
        if diffs:
            _fail_money(diffs, raises)
        cases += len(batch)
    with capsys.disabled():
        print(
            f"rust money fuzz: {cases} cases, zero differences, seed {seed}, python raises {raises}"
        )
    assert cases > 0


# ---- stage 2: the seal, the caps check and the torn-tail heal (ADR 0049 amendment 1) ----------
#
# Four ops: sha256, seal_check, caps_check and heal. The Rust side is pure: bytes in, a decision
# out. The Python side runs the REAL functions of cerberus_core.ledger on files in a temp
# directory (mode 0700, never the owner's ~/.cerberus; HOME is a temp directory too):
#   sha256      hashlib.sha256 (what _line_hash calls)
#   seal_check  ledger._check_seal (and ledger._locked for the missing ledger rules)
#   caps_check  ledger._parse and ledger._check_caps
#   heal        ledger._heal_torn_tail on a file; the file size after must equal the reply size
# File locks, fsync, modes, owners, links and rename are not modelled by a pure oracle. A Python
# raise other than CallRefused is a Python bug and fails the run.

SEAL_CORPUS = CRATE / "corpus" / "seal.jsonl"
CAPS_CORPUS = CRATE / "corpus" / "caps.jsonl"
STAGE2_OPS = ("sha256", "seal_check", "caps_check", "heal")
STAGE2_SECONDS = 30.0
STAGE2_BATCH = 1000
STAGE2_FIXED_CASES = 4000
STAGE2_WEIGHTS = {"seal_check": 0.4, "caps_check": 0.3, "heal": 0.25, "sha256": 0.05}
HEADER_LINE = json.dumps(ledger.HEADER, sort_keys=True).encode("utf-8")
KNOWN_STAGE2_RAISES: frozenset[str] = frozenset()


class S2Case(NamedTuple):
    op: str
    arg: Any
    # sha256: (data, repeat); seal_check: (ledger|None, seal|None, day);
    # caps_check: (ledger, session, turn, micro, day, month, (session, turn, day, {month: cap}));
    # heal: (ledger, seal|None)


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _opt64(data: bytes | None) -> str | None:
    return None if data is None else _b64(data)


def s2_request_line(case: S2Case, rid: int) -> str:
    op, arg = case
    if op == "sha256":
        data, repeat = arg
        body: object = _b64(data) if repeat == 1 else {"b64": _b64(data), "repeat": repeat}
    elif op == "seal_check":
        body = {"ledger": _opt64(arg[0]), "seal": _opt64(arg[1]), "day": arg[2]}
    elif op == "heal":
        body = {"ledger": _b64(arg[0]), "seal": _opt64(arg[1])}
    else:
        data, session, turn, micro, day, month, caps = arg
        body = {
            "ledger": _b64(data),
            "session": session,
            "turn": turn,
            "micro": micro,
            "day": day,
            "month": month,
            "caps": {"session": caps[0], "turn": caps[1], "day": caps[2], "month": dict(caps[3])},
        }
    return _dumps({"id": rid, "op": op, "in": body})


def _put_file(path: Path, data: bytes | None) -> None:
    if data is None:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(path)
        return
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.fchmod(fd, 0o600)
        view = memoryview(data)
        while view:
            view = view[os.write(fd, view) :]
    finally:
        os.close(fd)


def _put_ledger_and_seal(work: Path, data: bytes | None, seal: bytes | None) -> None:
    _put_file(work / ledger.LEDGER_NAME, data)
    _put_file(work / ledger.SEAL_NAME, seal)


def s2_python_outcome(case: S2Case, work: Path) -> tuple[str, object]:
    """('ok', value) | ('refused', code) | ('pybug', name). The REAL ledger code runs on files."""
    op, arg = case
    try:
        if op == "sha256":
            data, repeat = arg
            import hashlib  # noqa: PLC0415 - the hash of _line_hash

            return "ok", hashlib.sha256(data * repeat).hexdigest()
        if op == "seal_check":
            data, seal, day = arg
            _put_ledger_and_seal(work, data, seal)
            if data is None:
                with ledger._locked(work):  # the ledger_missing rule and the first start
                    pass
                return "ok", {"action": "first_start"}
            ledger._check_seal(work, data, day)
            after = (work / ledger.SEAL_NAME).read_bytes()
            if after == seal:
                return "ok", {"action": "keep"}
            return "ok", {"action": "write", "seal": after.decode("ascii")}
        if op == "heal":
            data, seal = arg
            _put_ledger_and_seal(work, data, seal)
            fd = os.open(work / ledger.LEDGER_NAME, os.O_RDWR)
            try:
                healed = ledger._heal_torn_tail(fd, work, data)
                size = os.fstat(fd).st_size
            finally:
                os.close(fd)
            if size != len(healed):
                return "pybug", "heal_size_mismatch"
            return "ok", _b64(healed)
        data, session, turn, micro, day, month, caps = arg
        rows = ledger._parse(data)
        table = MappingProxyType(dict(caps[3]))
        ledger._check_caps(
            rows, session, turn, micro, day, month, ledger.Caps(caps[0], caps[1], caps[2], table)
        )
        # Only the refusal above comes from the real code. These totals are the harness's own
        # reading of the spec (the rows are real parsed rows): they test Rust against that reading.
        return "ok", {
            "session": sum(r.micro for r in rows if r.session == session) + micro,
            "turn": sum(r.micro for r in rows if r.session == session and r.turn == turn) + micro,
            "day": sum(r.micro for r in rows if r.date == day) + micro,
            "month": sum(r.micro for r in rows if r.date[:7] == month) + micro,
        }
    except CallRefused as refused:
        return "refused", refused.reason
    except BaseException as exc:  # a Python bug: record it, never hide it
        return "pybug", type(exc).__name__


def s2_diffs(
    binary: Path, home: Path, work: Path, cases: list[S2Case], label: str
) -> tuple[list[str], dict[str, int]]:
    """Run the cases on Rust and on the real Python; return the differences and Python raises."""
    lines = [s2_request_line(case, index) for index, case in enumerate(cases)]
    assert all(len(line) < MAX_LINE for line in lines), "a stage 2 request is over the line limit"
    replies = run_lines(binary, home, lines)
    diffs: list[str] = []
    raises: dict[str, int] = {}
    for index, (case, reply) in enumerate(zip(cases, replies, strict=True)):
        outcome = s2_python_outcome(case, work)
        if outcome[0] == "pybug":
            name = f"{case.op}:{outcome[1]}"
            raises[name] = raises.get(name, 0) + 1
            if name not in KNOWN_STAGE2_RAISES:
                diffs.append(f"{label}: PYTHON RAISED {name} for {_brief(repr(case.arg))}")
            continue
        with _unlimited_ints():
            expected = expected_reply(index, outcome)
        if reply != expected:
            diffs.append(
                f"{label}: {case.op} {_brief(repr(case.arg))}: rust {_brief(reply)} "
                f"!= python {_brief(expected)}"
            )
    return diffs, raises


# -- stage 2 generators

S2_SESSIONS = ["s1", "s2", "a", "b", "session-three", "é", "日本", "x" * 64, 'q"q']
S2_DAYS = [
    "2026-11-30",
    "2026-12-01",
    "2026-12-15",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-02-28",
]
S2_ODD_DAYS = ["", "x", "2026-12-0", "2026-12-30 ", "é", '2026-12-"1', "2026-12-30\n", "\x7f"]
S2_EDIT_CHARS = list('0123456789abcdef{}[]:," \t\r\\') + ["é", "€", "\U0001f600", "\x00"]


def s2_row_line(rng: random.Random, kind: str | None = None, day: str | None = None) -> bytes:
    kind = kind or rng.choice(["reserve", "reserve", "settle"])
    if kind == "reserve":
        micro = rng.choice([0, 1, 1000, 6000, 60_000, rng.randint(0, 120_000)])
    else:
        micro = rng.choice([0, -1, -500, 700, rng.randint(-60_000, 60_000)])
    line = ledger._row_line(
        kind,
        micro,
        day or rng.choice(S2_DAYS),
        rng.choice(S2_SESSIONS),
        rng.choice([0, 1, 2, 3, 7, rng.randint(0, 10**6)]),
        rng.choice(["m", "anthropic.claude", "é"]),
        rng.choice(["ca-central-1", "us-east-1"]),
        rng.choice(["r", "ok", "fallback"]),
    )
    return line[:-1]


def s2_lines(rng: random.Random, rows: int | None = None) -> list[bytes]:
    """The header and `rows` valid row lines, each without its newline."""
    count = rng.choice([0, 1, 1, 2, 3, 4, 6, 10, 25]) if rows is None else rows
    return [HEADER_LINE, *(s2_row_line(rng) for _ in range(count))]


def s2_join(lines: list[bytes], eol: bytes = b"\n") -> bytes:
    return eol.join(lines) + eol


def s2_line_hash(line: bytes) -> str:
    return ledger._line_hash(line)


def s2_seal_bytes(rows: object, tail: object, opened: object = "2026-12-01", **extra: Any) -> bytes:
    body = {"seal": 1, "rows": rows, "tail_sha256": tail, "opened": opened, **extra}
    return (json.dumps(body, sort_keys=True) + "\n").encode("utf-8")


def _hex64(rng: random.Random) -> str:
    return "".join(rng.choice("0123456789abcdef") for _ in range(64))


def s2_mutate_seal(rng: random.Random, seal: bytes) -> bytes:
    """A flipped bit, a cut, a duplicate key, an extra key, a wrong type, spacing or an escape."""
    kind = rng.randrange(14)
    if kind == 0 and seal:
        pos = rng.randrange(len(seal))
        return seal[:pos] + bytes([seal[pos] ^ (1 << rng.randrange(8))]) + seal[pos + 1 :]
    if kind == 1:
        return seal[: rng.randint(0, len(seal))]
    if kind == 2:
        return seal.replace(b'"rows"', b'"rows": 0, "rows"', 1)
    if kind == 3:
        return seal.rstrip()[:-1] + b', "extra": 0}\n'
    if kind == 4:
        return seal.replace(
            b'"seal": 1', rng.choice([b'"seal": true', b'"seal": 1.0', b'"seal": 2'])
        )
    if kind == 5:
        return seal.replace(
            b'"rows": ',
            rng.choice([b'"rows": true, "x": ', b'"rows": -', b'"rows": 1e0, "x": ']),
            1,
        )
    if kind == 6:
        return rng.choice([b" ", b"\t", b"\r\n", b"\n\n", b"\xef\xbb\xbf"]) + seal
    if kind == 7:
        return seal.replace(b"\n", rng.choice([b"\r\n", b"  \n", b"\n\n", b""]))
    if kind == 8:
        return seal.replace(b'"opened"', b'"\\u006fpened"')
    if kind == 9:
        return seal.replace(b"0", b"\\u0030", 1) if b"0" in seal else seal
    if kind == 10:
        return seal.rstrip() + b" garbage\n"
    if kind == 11:
        return seal.replace(b"-12-", rng.choice([b"-1-", b"-12/", b"-123-"]), 1)
    if kind == 12:
        text = seal.decode("utf-8", "replace")
        pos = rng.randrange(len(text) + 1)
        return (text[:pos] + rng.choice(S2_EDIT_CHARS) + text[pos:]).encode("utf-8")
    return seal.upper() if rng.random() < 0.5 else seal + b"\x00"


def s2_seal_for(rng: random.Random, lines: list[bytes]) -> bytes | None:
    """A seal for the ledger: mostly true, often off by one, sometimes hostile."""
    count = len(lines) - 1
    opened = rng.choice(S2_DAYS)
    pick = rng.random()
    if pick < 0.10:
        return None
    if pick < 0.40:
        return s2_seal_bytes(count, s2_line_hash(lines[count]), opened)
    if pick < 0.52 and count >= 1:  # a crash between the append and the seal write
        return s2_seal_bytes(count - 1, s2_line_hash(lines[count - 1]), opened)
    if pick < 0.57 and count >= 2:
        back = rng.randint(2, count)
        return s2_seal_bytes(count - back, s2_line_hash(lines[count - back]), opened)
    if pick < 0.65:  # a rolled back ledger: the seal counts more rows
        return s2_seal_bytes(count + rng.randint(1, 4), s2_line_hash(rng.choice(lines)), opened)
    if pick < 0.73:  # the right count with another tail
        other = rng.choice([_hex64(rng), s2_line_hash(rng.choice(lines)), s2_line_hash(b"")])
        return s2_seal_bytes(count, other, opened)
    if pick < 0.76:
        return s2_seal_bytes(count, s2_line_hash(lines[count] + b"\r"), opened)
    if pick < 0.80:
        return s2_seal_bytes(rng.choice([10**30, 2**64, 2**63, 4_300 * 10**5]), _hex64(rng), opened)
    if pick < 0.83:
        return rng.choice([b"", b"{}\n", b"[]\n", b"null", b"\xff\xfe", b" " * 4097, b"x" * 5000])
    base = s2_seal_bytes(count, s2_line_hash(lines[count]), opened)
    return s2_mutate_seal(rng, base)


def s2_mutate_ledger(rng: random.Random, data: bytes) -> bytes:
    """An edit that keeps the bytes valid UTF-8 and ending with a newline."""
    text = data.decode("utf-8")[:-1]
    pos = rng.randrange(len(text) + 1)
    kind = rng.randrange(5)
    if kind == 0:
        text = text[:pos] + rng.choice(S2_EDIT_CHARS) + text[pos:]
    elif kind == 1 and text:
        text = text[:pos] + text[pos + 1 :]
    elif kind == 2:
        text = text + "\n"  # a blank last line
    elif kind == 3:
        text = text.replace("\n", "\r\n")
    else:
        parts = text.split("\n")
        if len(parts) > 2:
            del parts[rng.randrange(1, len(parts))]
        text = "\n".join(parts)
    return (text + "\n").encode("utf-8")


def gen_seal_check(rng: random.Random) -> S2Case:
    day = rng.choice(S2_DAYS) if rng.random() < 0.95 else rng.choice(S2_ODD_DAYS)
    if rng.random() < 0.04:  # the ledger file is missing
        seal = rng.choice([None, s2_seal_bytes(0, _hex64(rng)), b"junk"])
        return S2Case("seal_check", (None, seal, day))
    lines = s2_lines(rng)
    seal = s2_seal_for(rng, lines)
    data = s2_join(lines)
    if rng.random() < 0.12:
        data = s2_mutate_ledger(rng, data)
    return S2Case("seal_check", (data, seal, day))


def gen_torn(rng: random.Random) -> tuple[bytes, bytes | None]:
    lines = s2_lines(rng)
    nxt = s2_row_line(rng) if rng.random() < 0.8 else _hex64(rng).encode()
    complete = s2_join(lines)
    cut = rng.choice([0, 1, len(nxt) // 2, len(nxt) - 1, rng.randrange(len(nxt))])
    torn = nxt[:cut]
    if rng.random() < 0.1:
        torn = rng.choice([b"\xc3", b"\xe2\x82", b"\xf0\x9f\x98", b"\xff", b"\x00", b" ", b"\r"])
    data = complete + torn
    seal = s2_seal_for(rng, lines)
    return data, seal


def gen_heal(rng: random.Random) -> S2Case:
    pick = rng.random()
    if pick < 0.06:  # not a ledger at all
        data = bytes(rng.randrange(256) for _ in range(rng.randrange(0, 40)))
        seal = rng.choice([None, s2_seal_bytes(0, _hex64(rng)), b"junk"])
        return S2Case("heal", (data, seal))
    data, seal = gen_torn(rng)
    if rng.random() < 0.08 and data:
        pos = rng.randrange(len(data))
        data = data[:pos] + bytes([rng.choice([0xFF, 0x80, 0xC0, 0x0A, 0x22])]) + data[pos + 1 :]
    return S2Case("heal", (data, seal))


def _caps_set(rng: random.Random) -> tuple[int, int, int, dict[str, int]]:
    pick = rng.random()
    if pick < 0.3:
        c = ledger.CONSOLE_CAPS
        return c.session, c.turn, c.day, dict(c.month)
    if pick < 0.5:
        c = ledger.EVAL_CAPS
        return c.session, c.turn, c.day, dict(c.month)
    months = {
        m: rng.choice([0, 1, 10_000, 300_000, 1_000_000, 2_000_000])
        for m in ("2026-11", "2026-12", "2027-01", "2027-02")
        if rng.random() < 0.6
    }
    return (
        rng.choice([0, 1, 50_000, 100_000, 100_001, 10**9]),
        rng.choice([0, 1, 30_000, 60_000, 10**9]),
        rng.choice([0, 1, 100_000, 300_000, 2_000_000, 10**9]),
        months,
    )


def gen_caps_check(rng: random.Random) -> S2Case:
    lines = s2_lines(rng)
    data = s2_join(lines)
    if rng.random() < 0.05:
        data = s2_mutate_ledger(rng, data)
    rows = []
    with contextlib.suppress(CallRefused):
        rows = ledger._parse(data)
    caps = _caps_set(rng)
    day = rng.choice(S2_DAYS)
    month = day[:7] if rng.random() < 0.9 else rng.choice(["2026-12", "2027-03", "", "2026-1"])
    session = rng.choice(S2_SESSIONS)
    turn = rng.choice([0, 1, 2, 3, 7])
    sums = {
        "session": sum(r.micro for r in rows if r.session == session),
        "turn": sum(r.micro for r in rows if r.session == session and r.turn == turn),
        "day": sum(r.micro for r in rows if r.date == day),
        "month": sum(r.micro for r in rows if r.date[:7] == month),
    }
    target = rng.choice(list(sums))
    if rng.random() < 0.55:  # only the target cap is tight: the edge of one cap, not of the first
        loose = 10**9
        months = dict(caps[3])
        if target != "month" and month in months:
            months[month] = loose
        caps = (
            caps[0] if target == "session" else loose,
            caps[1] if target == "turn" else loose,
            caps[2] if target == "day" else loose,
            months,
        )
    cap_of = {"session": caps[0], "turn": caps[1], "day": caps[2], "month": caps[3].get(month, 0)}
    micro = cap_of[target] - sums[target] + rng.choice([-1, 0, 0, 1, 1, 2, -1000])
    if rng.random() < 0.15:
        micro = rng.choice([0, 1, 6000, 60_000, 60_001, 100_000, 300_000, rng.randint(0, 10**6)])
    return S2Case("caps_check", (data, session, turn, micro, day, month, caps))


_SHA_EDGES = [0, 1, 3, 54, 55, 56, 57, 63, 64, 65, 111, 112, 119, 120, 127, 128, 129, 191, 192]


def gen_sha256(rng: random.Random) -> S2Case:
    pick = rng.random()
    if pick < 0.002:  # up to about 1.3 MiB in all, in one request line under 1 MiB
        chunk = rng.randbytes(rng.randint(50_000, 100_000))
        return S2Case("sha256", (chunk, rng.randint(1, 14)))
    if pick < 0.01:
        return S2Case("sha256", (rng.randbytes(rng.randint(1000, 700_000)), 1))
    if pick < 0.03:
        return S2Case("sha256", (rng.randbytes(rng.randint(1, 8)), rng.randint(2, 40_000)))
    size = rng.choice(_SHA_EDGES) if rng.random() < 0.4 else rng.randint(0, 300)
    return S2Case("sha256", (rng.randbytes(size), 1))


GEN_STAGE2 = {
    "seal_check": gen_seal_check,
    "caps_check": gen_caps_check,
    "heal": gen_heal,
    "sha256": gen_sha256,
}


def stage2_cases(rng: random.Random, op: str, count: int) -> list[S2Case]:
    return [GEN_STAGE2[op](rng) for _ in range(count)]


def _s2_text(entry: dict[str, Any], key: str) -> bytes | None:
    value = entry[key]
    if value is None:
        return None
    return value["text"].encode("utf-8") if "text" in value else base64.b64decode(value["b64"])


def s2_corpus_case(entry: dict[str, Any]) -> S2Case:
    op = entry["op"]
    if op == "sha256":
        data = entry["text"].encode("utf-8") if "text" in entry else base64.b64decode(entry["b64"])
        return S2Case(op, (data, entry.get("repeat", 1)))
    if op == "seal_check":
        return S2Case(op, (_s2_text(entry, "ledger"), _s2_text(entry, "seal"), entry["day"]))
    if op == "heal":
        data = _s2_text(entry, "ledger")
        assert data is not None
        return S2Case(op, (data, _s2_text(entry, "seal")))
    data = _s2_text(entry, "ledger")
    assert data is not None
    if entry["caps"] in ("console", "eval"):
        c = ledger.CONSOLE_CAPS if entry["caps"] == "console" else ledger.EVAL_CAPS
        caps = (c.session, c.turn, c.day, dict(c.month))
    else:
        raw = entry["caps"]
        caps = (raw["session"], raw["turn"], raw["day"], dict(raw["month"]))
    return S2Case(
        op,
        (data, entry["session"], entry["turn"], entry["micro"], entry["day"], entry["month"], caps),
    )


def s2_corpus(path: Path) -> list[tuple[str, S2Case]]:
    out = []
    for line in path.read_text("utf-8").splitlines():
        if line.strip():
            entry = json.loads(line)
            out.append((entry["name"], s2_corpus_case(entry)))
    return out


@contextlib.contextmanager
def s2_work_dir() -> Iterator[Path]:
    """A temp AI home (mode 0700) and a temp HOME. The real ~/.cerberus is never touched."""
    import tempfile  # noqa: PLC0415

    old_home = os.environ.get("HOME")
    with tempfile.TemporaryDirectory(prefix="oracle_s2_") as base:
        work = Path(base) / "ai_home"
        work.mkdir(mode=0o700)
        os.chmod(work, 0o700)
        os.environ["HOME"] = base
        try:
            yield work
        finally:
            if old_home is None:
                os.environ.pop("HOME", None)
            else:
                os.environ["HOME"] = old_home


def _fail_stage2(diffs: list[str], raises: dict[str, int]) -> None:
    pytest.fail("\n".join([f"{len(diffs)} difference(s); Python raises {raises}", *diffs[:8]]))


def run_stage2_fuzz(op: str) -> Callable[[Path, Path, int, float], FuzzResult]:
    def runner(binary: Path, home: Path, seed: int, seconds: float) -> FuzzResult:
        rng = random.Random(seed)
        result = FuzzResult()
        started = time.monotonic()
        with s2_work_dir() as work:
            while time.monotonic() - started < seconds:
                batch = stage2_cases(rng, op, STAGE2_BATCH if op != "sha256" else 200)
                diffs, found = s2_diffs(binary, home, work, batch, f"{op} fuzz seed {seed}")
                result.diffs += diffs
                for name, how_many in found.items():
                    result.raises[name] = result.raises.get(name, 0) + how_many
                result.count(op, len(batch))
                if len(result.diffs) > 20:
                    break
        return result

    return runner


# ---- plain fuzz entry points and hostile mode (ADR 0049 D6, slice 20.11e) ---------------------
#
# The entry points below take a seed and a time budget and return a FuzzResult. They never call
# pytest, so tools/ops/oracle_report.py can run them and count the cases. The tests that follow
# use them with a short budget. Hostile mode runs the binary with a per-batch timeout of 10 s (a
# hang is a Rust bug), checks the exit code (a panic is a Rust bug), and records the peak memory
# of the child. The Python side must never raise except CallRefused: a raise is a Python bug.

HOSTILE_SECONDS = 20.0
HOSTILE_TIMEOUT = 10.0
HOSTILE_RSS_KB = 512 * 1024  # a generous bound: the oracle holds a few MiB
HOSTILE_CHUNK_LINES = 100
HOSTILE_CHUNK_BYTES = 3 * 1024 * 1024
BOM = b"\xef\xbb\xbf"


class HostileError(AssertionError):
    """The Rust binary hung or exited with a failure code: a Rust bug (ADR 0049 D6)."""


@dataclasses.dataclass
class FuzzResult:
    cases: dict[str, int] = dataclasses.field(default_factory=dict)  # requests compared, by op
    diffs: list[str] = dataclasses.field(default_factory=list)
    raises: dict[str, int] = dataclasses.field(default_factory=dict)  # Python raises, by name
    kinds: dict[str, int] = dataclasses.field(default_factory=dict)  # hostile cases, by kind
    peak_rss_kb: int = 0

    def count(self, op: str, how_many: int = 1) -> None:
        self.cases[op] = self.cases.get(op, 0) + how_many

    def merge(self, other: FuzzResult) -> None:
        for name, how_many in other.cases.items():
            self.count(name, how_many)
        for name, how_many in other.raises.items():
            self.raises[name] = self.raises.get(name, 0) + how_many
        for name, how_many in other.kinds.items():
            self.kinds[name] = self.kinds.get(name, 0) + how_many
        self.diffs += other.diffs
        self.peak_rss_kb = max(self.peak_rss_kb, other.peak_rss_kb)

    @property
    def total(self) -> int:
        return sum(self.cases.values())


def build_binary() -> Path:
    """Build the release binary offline and locked. Raises RuntimeError on a failure."""
    if shutil.which("cargo") is None:
        raise RuntimeError("cargo is not installed")
    build = subprocess.run(
        ["cargo", "build", "--locked", "--release", "--offline"],
        cwd=CRATE,
        capture_output=True,
        text=True,
        check=False,
    )
    if build.returncode != 0:
        raise RuntimeError("cargo build failed:\n" + "\n".join(build.stderr.splitlines()[-15:]))
    if not BINARY.is_file():
        raise RuntimeError(f"the binary is missing: {BINARY}")
    return BINARY


_PEAK = {"rss_kb": 0}


def run_hostile(
    command: list[str], home: Path, raw_lines: list[bytes], timeout: float = HOSTILE_TIMEOUT
) -> list[str]:
    """Send raw request lines in one run, with a timeout and a clean environment.

    Raises HostileError on a hang (the child is killed) or a non-zero exit. The peak memory of the
    child is read with wait4 and kept in _PEAK.
    """
    assert all(b"\n" not in line for line in raw_lines), "a request line holds a newline"
    data = b"".join(line + b"\n" for line in raw_lines)
    proc = subprocess.Popen(  # noqa: S603 - the command is the binary under test
        command,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env={"HOME": str(home)},
    )
    assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
    expired = threading.Event()
    done = threading.Event()  # set right after wait4: the pid may be reused after that

    def expire() -> None:
        if done.is_set():
            return
        expired.set()
        with contextlib.suppress(OSError):
            proc.kill()

    timer = threading.Timer(timeout, expire)
    timer.start()
    stderr_chunks: list[bytes] = []

    def feed() -> None:
        with contextlib.suppress(OSError):
            proc.stdin.write(data)  # type: ignore[union-attr]
        with contextlib.suppress(OSError):
            proc.stdin.close()  # type: ignore[union-attr]

    def drain() -> None:
        stderr_chunks.append(proc.stderr.read())  # type: ignore[union-attr]

    workers = [threading.Thread(target=feed), threading.Thread(target=drain)]
    for worker in workers:
        worker.start()
    out = proc.stdout.read()
    for worker in workers:
        worker.join()
    _, status, usage = os.wait4(proc.pid, 0)
    done.set()
    timer.cancel()
    proc.returncode = os.waitstatus_to_exitcode(status)
    proc.stdout.close()
    proc.stderr.close()
    _PEAK["rss_kb"] = max(_PEAK["rss_kb"], usage.ru_maxrss)
    if expired.is_set():
        raise HostileError(f"HANG: no exit in {timeout:.0f} s for {len(raw_lines)} line(s)")
    if proc.returncode != 0:
        tail = b"".join(stderr_chunks)[-200:]
        raise HostileError(f"PANIC or failure: exit code {proc.returncode}, stderr {tail!r}")
    assert out.isascii(), "the reply holds non-ASCII bytes"
    replies = out.decode("ascii").split("\n")
    assert replies.pop() == "", "every reply ends with a newline"
    assert len(replies) == len(raw_lines), f"{len(replies)} replies for {len(raw_lines)} lines"
    return replies


def _brief_bytes(raw: bytes) -> str:
    if len(raw) <= 300:
        return repr(raw)
    return f"len {len(raw)} {raw[:150]!r}...{raw[-100:]!r}"


class HCase(NamedTuple):
    kind: str  # the hostile generator that made it
    op: str
    raw: bytes  # one request line, without the newline
    expected: str | None  # the Python model reply; None means "only check the reply is valid"
    pyraise: str | None  # the name of a Python raise (a Python bug), or None


def reference_reply_bytes(raw: bytes) -> str:
    """The Python model reply for one raw line (ADR 0049 D3): a UTF-8 check comes first."""
    if len(raw) > MAX_LINE:
        return _envelope(None, "refused", "line_too_long")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return BAD
    return reference_reply(text)


def _echo_case(kind: str, op: str, raw: bytes, check: bool = True) -> HCase:
    if not check:
        return HCase(kind, op, raw, None, None)
    try:
        return HCase(kind, op, raw, reference_reply_bytes(raw), None)
    except Exception as exc:  # a Python raise is a Python bug: record it, never hide it
        return HCase(kind, op, raw, None, f"{op}:{type(exc).__name__}")


def _money_case(kind: str, case: Case, rid: int) -> HCase:
    raw = request_line(case, rid).encode("utf-8")
    outcome = python_outcome(case)
    if outcome[0] == "pybug":
        return HCase(kind, case.op, raw, None, f"{case.op}:{outcome[1]}")
    if len(raw) > MAX_LINE:
        return HCase(kind, case.op, raw, TOO_LONG, None)
    with _unlimited_ints():
        return HCase(kind, case.op, raw, expected_reply(rid, outcome), None)


_B36 = "0123456789abcdefghijklmnopqrstuvwxyz"


def _key4(number: int) -> str:
    chars = []
    for _ in range(4):
        number, digit = divmod(number, 36)
        chars.append(_B36[digit])
    return "".join(chars)


def _many_keys(rng: random.Random, count: int, value: str | None = None) -> str:
    """The body of an object with `count` distinct four-character keys, without braces."""
    numbers = rng.sample(range(36**4), count)
    values = ["0", "1"]
    return ",".join(
        f'"{_key4(n)}":{value if value is not None else rng.choice(values)}' for n in numbers
    )


_ESC_PIECES = [
    r"\ud800",
    r"\udbff",
    r"\udc00",
    r"\udfff",
    r"😀",
    r"\ud83d",
    r"\ude00\ud83d",
    r"\ud83dA",
    r"😀",
    r"\ud800\ud800",
    r"\udc00\udc00",
    r"\u0000",
    r"\u0001",
    r"\u001f",
    r"\u007f",
    r"\u0080",
    r"￿",
    r"﻿",
    r" ",
    r"\"",
    r"\\",
    r"\/",
    r"\b\f\n\r\t",
    r"\x41",
    r"\u12",
    r"\uzzzz",
    "\\",
    "é",
    "\U0001f600",
    "a",
    "AKIAIOSFODNN7EXAMPLE",
    "Bearer abc.def",
    "password=",
]


def _escape_text(rng: random.Random) -> str:
    """The inside of a JSON string, built from escape pieces (valid and broken)."""
    return "".join(rng.choice(_ESC_PIECES) for _ in range(rng.randint(1, 12)))


def _line_text(rid: int, op: str, body: str) -> bytes:
    return f'{{"id": {rid}, "op": "{op}", "in": {body}}}'.encode("utf-8", "surrogatepass")


def _hostile_surrogate(rng: random.Random, rid: int) -> HCase:
    text = _escape_text(rng)
    pick = rng.randrange(6)
    if pick == 0:
        raw = _line_text(rid, "echo", f'"{text}"')
    elif pick == 1:
        raw = _line_text(rid, "echo", f'{{"{text}": 1}}')
    elif pick == 2:
        raw = _line_text(rid, rng.choice(list(MASK_OPS)), f'"{text}"')
    elif pick == 3:
        raw = _line_text(rid, "echo", f'["{text}", {{"{text}": "{_escape_text(rng)}"}}]')
    elif pick == 4:
        # an escaped key that equals another key after unescaping: a duplicate
        raw = f'{{"id": {rid}, "\\u0069d": 2, "op": "echo", "in": 1}}'.encode()
    else:
        raw = _line_text(rid, "echo", f'{{"a{text}": 1, "a{text}": 2}}')
    return _echo_case("surrogate", "echo", raw)


def _hostile_nul(rng: random.Random, rid: int) -> HCase:
    pick = rng.randrange(5)
    if pick == 0:
        raw = _line_text(rid, "echo", '"a\x00b"')  # a raw NUL in a string
    elif pick == 1:
        raw = _line_text(rid, rng.choice(list(MASK_OPS)), '"password=\x00abc \\u0000 token=x"')
    elif pick == 2:
        raw = f'{{"id": {rid},\x00 "op": "echo", "in": 1}}'.encode()
    elif pick == 3:
        raw = _line_text(rid, "echo", '{"k\\u0000": "\\u0000\\u0000"}')
    else:
        raw = (_line_text(rid, "echo", '"x"') + b"\x00") if rng.random() < 0.5 else b"\x00"
    return _echo_case("nul", "echo", raw)


def _hostile_text_chars(rng: random.Random, count: int) -> str:
    pool = ["a", "é", "€", "\U0001f600", "\x00", "\r", "\x0b", "\x1f", " ", "﻿", " "]
    return "".join(rng.choice(pool) for _ in range(count))


def _hostile_big(rng: random.Random, rid: int) -> HCase:
    count = rng.choice([70_000, 70_000, 66_000, 100_000, 140_000])
    text = _hostile_text_chars(rng, count) if rng.random() < 0.5 else "x" * count
    ensure_ascii = rng.random() < 0.7
    op = rng.choice(["echo", "echo", *MASK_OPS])
    raw = json.dumps({"id": rid, "op": op, "in": text}, ensure_ascii=ensure_ascii).encode("utf-8")
    while len(raw) > MAX_LINE - 100:
        text = text[: len(text) // 2]
        raw = json.dumps({"id": rid, "op": op, "in": text}, ensure_ascii=ensure_ascii).encode()
    return _echo_case("big_line", op, raw)


def _nest(rng: random.Random, depth: int) -> str:
    opens, closes = [], []
    for _ in range(depth):
        if rng.random() < 0.5:
            opens.append("[")
            closes.append("]")
        else:
            opens.append('{"a": ')
            closes.append("}")
    inner = rng.choice(["1", "", '"s"', "null"])
    return "".join(opens) + inner + "".join(reversed(closes))


_DEPTHS = [1, 2, 5, 10, 30, 62, 63, 64, 65, 66, 100, 200, 999, 1000, 1001, 5000, 100_000]


def _hostile_deep(rng: random.Random, rid: int) -> HCase:
    depth = rng.choice(_DEPTHS) if rng.random() < 0.8 else rng.randint(1, 120)
    text = _nest(rng, depth)
    if text.endswith(("]", "}")) and rng.random() < 0.08:
        text = text[:-1]  # one closing bracket short
    elif rng.random() < 0.04:
        text += "]"
    op = "echo" if rng.random() < 0.85 else rng.choice(list(MASK_OPS))
    return _echo_case("deep", op, _line_text(rid, op, text))


def _hostile_keys(rng: random.Random, rid: int) -> HCase:
    count = rng.choice([1000, 5000, 100_000, 100_000])
    body = _many_keys(rng, count)
    if rng.random() < 0.15:
        body += ',"0000":9,"0000":8'  # a duplicate key makes the line a bad request
    elif rng.random() < 0.1:
        body += f',"{_escape_text(rng)}":2'
    raw = _line_text(rid, "echo", "{" + body + "}")
    return _echo_case("keys", "echo", raw)


_FILLS = ["a", "é", "€", "\U0001f600"]


def _boundary_line(rid: int, op: str, target: int, fill: str, tail: bytes) -> bytes:
    head = f'{{"id": {rid}, "op": "{op}", "in": "'.encode()
    closing = b'"}' + tail
    avail = target - len(head) - len(closing)
    unit = fill.encode()
    count = avail // len(unit)
    body = unit * count + b"a" * (avail - count * len(unit))
    raw = head + body + closing
    assert len(raw) == target, (len(raw), target)
    return raw


def _hostile_boundary(rng: random.Random, rid: int) -> HCase:
    target = MAX_LINE + rng.choice([-2, -1, 0, 0, 1, 1, 2])
    op = rng.choice(["echo", "echo", "mask"])
    raw = _boundary_line(rid, op, target, rng.choice(_FILLS), rng.choice([b"", b"", b"\r"]))
    return _echo_case("boundary", op, raw)


INVALID_UTF8 = [
    b"\xff",
    b"\xc0\x80",
    b"\xc1\xbf",
    b"\xed\xa0\x80",
    b"\xed\xbf\xbf",
    b"\xf4\x90\x80\x80",
    b"\xf8\x88\x80\x80\x80",
    b"\xe2\x82",
    b"\x80",
    b"\xef\xbb",
    b"\xf0\x9f\x98",
]


def mutate_bytes(rng: random.Random, data: bytes, other: bytes | None = None) -> bytes:
    """Flip a byte or a bit, splice two lines, insert bad UTF-8, add a BOM or a CR, or cut."""
    for _ in range(rng.randint(1, 3)):
        kind = rng.randrange(8)
        pos = rng.randint(0, len(data))
        if kind == 0 and data:
            pos = min(pos, len(data) - 1)
            data = (
                data[:pos]
                + bytes([rng.choice([b for b in range(256) if b != 10])])
                + data[pos + 1 :]
            )
        elif kind == 1 and data:
            pos = min(pos, len(data) - 1)
            flipped = data[pos] ^ (1 << rng.randrange(8))
            if flipped != 10:
                data = data[:pos] + bytes([flipped]) + data[pos + 1 :]
        elif kind == 2 and other is not None:
            data = data[:pos] + other[rng.randint(0, len(other)) :]
        elif kind == 3:
            data = data[:pos] + rng.choice(INVALID_UTF8) + data[pos:]
        elif kind == 4:
            data = BOM + data
        elif kind == 5:
            data = data + b"\r" if rng.random() < 0.5 else data[:pos] + b"\r" + data[pos:]
        elif kind == 6:
            data = data[:pos]
        elif data:
            end = min(len(data), pos + rng.randint(1, 8))
            data = data[:end] + data[pos:end] + data[end:]
    return data.replace(b"\n", b" ")


_BASE_LINES: list[bytes] = []


def _base_lines() -> list[bytes]:
    if not _BASE_LINES:
        for path in (CORPUS, MASK_CORPUS):
            _BASE_LINES.extend(
                line.encode("utf-8")
                for line in path.read_text(encoding="utf-8").split("\n")
                if line.strip()
            )
    return _BASE_LINES


def _hostile_mutated(rng: random.Random, rid: int) -> HCase:
    base = _base_lines()
    raw = mutate_bytes(rng, rng.choice(base), rng.choice(base))
    return _echo_case("mutated", "mutated", raw)


def _hostile_money_mutated_line(rng: random.Random, rid: int) -> HCase:
    """A mutated money request line. There is no model for it: the reply must only be valid."""
    named = corpus_cases()
    _, case = rng.choice(named)
    _, other = rng.choice(named)
    raw = mutate_bytes(rng, request_line(case, rid).encode(), request_line(other, rid).encode())
    return _echo_case("money_line_mutated", "mutated", raw, check=False)


def _hostile_separator(rng: random.Random) -> str:
    return rng.choice(
        [
            "\x00",
            "\r",
            "\r\n",
            "\n",
            "\x0b",
            "\x0c",
            "\x1c",
            "\x1f",
            "\x85",
            " ",
            " ",
            " ",
            " ",
            "‮",
            "​",
            "‍",
            "﻿",
            "　",
            "\U0001f600",
            "́",
            "�",
            "\t",
            " " * 40,
            "\x00" * 5,
            "\ud800",
            "\udc00",
        ]
    )


def _hostile_mask_text(rng: random.Random) -> str:
    _unicode_pools()
    parts: list[str] = []
    for _ in range(rng.choice([1, 2, 3, 4, 6, 10])):
        parts.append(rng.choice(SHAPES)(rng))
        parts.append(_hostile_separator(rng))
    text = "".join(parts)
    if rng.random() < 0.3:
        unit = text or "a"
        text = unit * max(1, min(70_000 // max(1, len(unit)), rng.randint(2, 4000)))
    if rng.random() < 0.3:
        text = _mutate_text(rng, text)
    return text


def _hostile_mask(rng: random.Random, rid: int) -> list[HCase]:
    text = _hostile_mask_text(rng)
    out = []
    for op_index, op in enumerate(MASK_OPS):
        ensure_ascii = rng.random() < 0.7
        raw = json.dumps(
            {"id": rid * 3 + op_index, "op": op, "in": text}, ensure_ascii=ensure_ascii
        )
        data = raw.encode("utf-8", "surrogatepass")
        while len(data) > MAX_LINE - 100:
            text = text[: len(text) // 2]
            raw = json.dumps({"id": rid * 3 + op_index, "op": op, "in": text}, ensure_ascii=True)
            data = raw.encode("utf-8", "surrogatepass")
        out.append(_echo_case("mask_hostile", op, data))
    return out


# -- hostile money cases

_ROW_BASE = {
    "kind": '"reserve"',
    "cost_usd": '"0.001000"',
    "date": '"2026-12-10"',
    "session": '"s1"',
    "turn": "1",
    "model": '"m"',
    "source_region": '"ca-central-1"',
    "region_reason": '"ok"',
}
_HEADER_OK = _HEADER_TEXTS[0]


def _row_raw(field: str | None = None, raw: str | None = None) -> str:
    fields = dict(_ROW_BASE)
    if field is not None and raw is not None:
        fields[field] = raw
    return "{" + ", ".join(f'"{key}": {value}' for key, value in fields.items()) + "}"


def _hostile_value(rng: random.Random) -> str:
    """The raw JSON text of one hostile value for a row field or a header key."""
    pick = rng.randrange(8)
    if pick == 0:
        return f'"{_escape_text(rng)}"'
    if pick == 1:
        return rng.choice(['"\\u0000"', '"\x00"', '"a\\u0000b"', '"\\ud800"', '"\\udc00x"'])
    if pick == 2:
        return '"' + rng.choice(["a", "é", "\U0001f600"]) * rng.randint(60_000, 70_000) + '"'
    if pick == 3:
        return _nest(rng, rng.choice([10, 63, 64, 65, 66, 100, 900, 1100, 5000, 100_000]))
    if pick == 4:
        return "{" + _many_keys(rng, rng.choice([1000, 20_000, 40_000])) + "}"
    if pick == 5:
        return "[" + ",".join(["0"] * rng.randint(1000, 60_000)) + "]"
    if pick == 6:
        return rng.choice(["1e999", "-1e999", "12345678901234567890", "-0", "0.5e1", "1E2"])
    return _any_value_text(rng)


def _hostile_row_text(rng: random.Random) -> str:
    field = rng.choice(list(_ROW_BASE))
    text = _row_raw(field, _hostile_value(rng))
    if rng.random() < 0.15:
        text = text[:-1] + ', "extra": ' + _hostile_value(rng) + "}"
    if rng.random() < 0.15:
        text = text[:-1] + ', "model": "dup"}'  # a duplicate key
    return text


def _hostile_parse_row(rng: random.Random, rid: int) -> HCase:
    return _money_case("row_hostile", Case("parse_row", _hostile_row_text(rng)), rid)


def _hostile_ledger(rng: random.Random) -> bytes:
    pick = rng.randrange(8)
    header = _HEADER_OK
    if pick == 0:
        header = (
            '{"ledger_header": "cerberus-ai-spend", "schema": 3, "x": ' + _hostile_value(rng) + "}"
        )
    rows = [
        _hostile_row_text(rng) if rng.random() < 0.5 else _row_raw()
        for _ in range(rng.randint(0, 3))
    ]
    eol = rng.choice(["\n", "\n", "\r\n", "\r", "\n\n"])
    data = (eol.join([header, *rows]) + rng.choice(["\n", "\n", "\r\n", ""])).encode(
        "utf-8", "surrogatepass"
    )
    if pick == 1:
        data = BOM + data
    elif pick == 2:
        pos = rng.randrange(len(data) + 1)
        data = data[:pos] + rng.choice(INVALID_UTF8) + data[pos:]
    elif pick == 3:
        pos = rng.randrange(len(data) + 1)
        data = data[:pos] + b"\x00" + data[pos:]
    elif pick == 4:
        data = mutate_bytes(rng, data, ledger_bytes(rng))
    return data


def _hostile_parse(rng: random.Random, rid: int) -> HCase:
    data = _hostile_ledger(rng)
    return _money_case("ledger_hostile", Case("parse", data), rid)


def _hostile_corpus_mutated(rng: random.Random, rid: int) -> HCase:
    ledgers = [case for _, case in corpus_cases() if case.op == "parse"]
    rows = [case for _, case in corpus_cases() if case.op == "parse_row"]
    if rng.random() < 0.6:
        base, other = rng.choice(ledgers), rng.choice(ledgers)
        return _money_case(
            "corpus_mutated", Case("parse", mutate_bytes(rng, base.arg, other.arg)), rid
        )
    base, other = rng.choice(rows), rng.choice(rows)
    text = edit_text(rng, base.arg)
    if rng.random() < 0.3:
        cut = rng.randint(0, len(text))
        text = text[:cut] + other.arg[rng.randint(0, len(other.arg)) :]
    return _money_case("corpus_mutated", Case("parse_row", text), rid)


def _hostile_row_line(rng: random.Random, rid: int) -> HCase:
    def text() -> str:
        pick = rng.randrange(5)
        if pick == 0:
            return "s" * rng.randint(60_000, 70_000)
        if pick == 1:
            return "é\U0001f600\x00 " * rng.randint(1, 5000)
        if pick == 2:
            return _escape_text(rng)
        return rng.choice(_STR_POOL)

    args = list(gen_row_line(rng).arg)
    for index in (3, 5, 6, 7):
        if rng.random() < 0.4:
            args[index] = text()
    if rng.random() < 0.2:
        args[2] = text()
    return _money_case("row_line_hostile", Case("row_line", tuple(args)), rid)


def _hostile_float_text(rng: random.Random, rid: int) -> HCase:
    count = rng.choice([1000, 5000, 70_000])
    digits = rng.choice(["0", "9", "1", "5"]) * count
    text = rng.choice(
        [
            "0." + digits,
            "0." + "0" * count + "5",
            "1" + "0" * count,
            "1e" + digits,
            "1e-" + digits,
            "1" + digits + ".5",
            "-0." + "0" * count + "1e" + str(rng.randint(0, 300)),
        ]
    )
    return _money_case("float_hostile", Case("parse_money", ("f", text)), rid)


def _exact_money_lines(rid_seed: int) -> list[tuple[str, Case, int]]:
    """parse_row and parse requests of exactly MAX_LINE - 1, MAX_LINE and MAX_LINE + 1 bytes."""
    out: list[tuple[str, Case, int]] = []
    for target in (MAX_LINE - 1, MAX_LINE, MAX_LINE + 1):
        rid = rid_seed
        base = Case("parse_row", _row_raw("model", '""'))
        pad = target - len(request_line(base, rid))
        text = _row_raw("model", '"' + "a" * pad + '"')
        assert len(request_line(Case("parse_row", text), rid)) == target
        out.append((f"parse_row {target}", Case("parse_row", text), rid))
        for digits_rid in (0, 10, 100, 1000, 10_000, 100_000):
            overhead = len(request_line(Case("parse", b""), digits_rid))
            if (target - overhead) % 4:
                continue
            raw_size = 3 * ((target - overhead) // 4)
            skeleton = (_HEADER_OK + "\n" + _row_raw("model", '""') + "\n").encode()
            need = raw_size - len(skeleton)
            if need < 0:
                continue
            data = (_HEADER_OK + "\n" + _row_raw("model", '"' + "a" * need + '"') + "\n").encode()
            case = Case("parse", data)
            if len(request_line(case, digits_rid)) == target:
                out.append((f"parse {target}", case, digits_rid))
                break
    return out


_EXACT: list[tuple[str, Case, int]] = []


def _hostile_money_boundary(rng: random.Random, rid: int) -> HCase:
    if not _EXACT:
        _EXACT.extend(_exact_money_lines(0))
    _, case, found_rid = rng.choice(_EXACT)
    return _money_case("money_boundary", case, found_rid)


_PROTOCOL_KINDS: list[tuple[int, Callable[[random.Random, int], HCase]]] = [
    (14, _hostile_surrogate),
    (6, _hostile_nul),
    (5, _hostile_big),
    (10, _hostile_deep),
    (1, _hostile_keys),
    (3, _hostile_boundary),
    (24, _hostile_mutated),
]
_MONEY_KINDS: list[tuple[int, Callable[[random.Random, int], HCase]]] = [
    (14, _hostile_parse_row),
    (14, _hostile_parse),
    (12, _hostile_corpus_mutated),
    (5, _hostile_row_line),
    (4, _hostile_float_text),
    (8, _hostile_money_mutated_line),
    (1, _hostile_money_boundary),
]


def _pick(
    rng: random.Random, table: list[tuple[int, Callable[[random.Random, int], HCase]]]
) -> Callable[[random.Random, int], HCase]:
    total = sum(weight for weight, _ in table)
    roll = rng.randrange(total)
    for weight, make in table:
        if roll < weight:
            return make
        roll -= weight
    raise AssertionError("unreachable")


def hostile_round(rng: random.Random, first_id: int = 0) -> list[HCase]:
    """One batch of hostile cases: protocol lines, masking texts and money cases."""
    cases: list[HCase] = []
    rid = first_id
    for _ in range(30):
        cases.append(_pick(rng, _PROTOCOL_KINDS)(rng, rid))
        rid += 1
    for _ in range(4):
        cases += _hostile_mask(rng, rid)
        rid += 1
    for _ in range(30):
        cases.append(_pick(rng, _MONEY_KINDS)(rng, rid))
        rid += 1
    return cases


def _chunks(cases: list[HCase]) -> Iterator[list[HCase]]:
    chunk: list[HCase] = []
    size = 0
    for case in cases:
        if chunk and (
            len(chunk) >= HOSTILE_CHUNK_LINES or size + len(case.raw) > HOSTILE_CHUNK_BYTES
        ):
            yield chunk
            chunk, size = [], 0
        chunk.append(case)
        size += len(case.raw)
    if chunk:
        yield chunk


def _valid_reply(reply: str) -> bool:
    try:
        value = json.loads(reply)
    except ValueError:
        return False
    return isinstance(value, dict) and set(value) <= {"id", "ok", "refused"} and len(value) == 2


def _find_culprit(binary: Path, home: Path, chunk: list[HCase]) -> str:
    """After a hang or a panic, run each line alone and name the first line that fails."""
    for case in chunk:
        try:
            run_hostile([str(binary)], home, [case.raw], timeout=HOSTILE_TIMEOUT)
        except HostileError as exc:
            return f"{exc}; kind {case.kind}, input {_brief_bytes(case.raw)}"
    return "no single line fails alone"


def hostile_diffs(
    binary: Path, home: Path, cases: list[HCase], label: str, result: FuzzResult
) -> None:
    """Run the cases; add their counts, the differences and the Python raises to the result."""
    for chunk in _chunks(cases):
        try:
            replies = run_hostile([str(binary)], home, [case.raw for case in chunk])
        except HostileError as exc:
            result.diffs.append(f"{label}: {exc}: {_find_culprit(binary, home, chunk)}")
            continue
        for case, reply in zip(chunk, replies, strict=True):
            result.count(case.op)
            result.kinds[case.kind] = result.kinds.get(case.kind, 0) + 1
            if case.pyraise is not None:
                result.raises[case.pyraise] = result.raises.get(case.pyraise, 0) + 1
                result.diffs.append(
                    f"{label}: PYTHON RAISED {case.pyraise} for {case.kind} "
                    f"{_brief_bytes(case.raw)}"
                )
            elif case.expected is None:
                if not _valid_reply(reply):
                    result.diffs.append(
                        f"{label}: invalid reply {_brief(reply)} for {case.kind} "
                        f"{_brief_bytes(case.raw)}"
                    )
            elif reply != case.expected:
                result.diffs.append(
                    f"{label}: {case.kind} {_brief_bytes(case.raw)}: rust {_brief(reply)} "
                    f"!= python {_brief(case.expected)}"
                )
    result.peak_rss_kb = max(result.peak_rss_kb, _PEAK["rss_kb"])


def run_hostile_fuzz(binary: Path, home: Path, seed: int, seconds: float) -> FuzzResult:
    rng = random.Random(seed)
    result = FuzzResult()
    started = time.monotonic()
    rounds = 0
    while time.monotonic() - started < seconds:
        cases = hostile_round(rng, first_id=0)
        hostile_diffs(binary, home, cases, f"hostile seed {seed}, round {rounds}", result)
        rounds += 1
        if len(result.diffs) > 20:
            break
    return result


def run_echo_fuzz(binary: Path, home: Path, seed: int, seconds: float) -> FuzzResult:
    rng = random.Random(seed)
    base = corpus_lines()
    result = FuzzResult()
    started = time.monotonic()
    while time.monotonic() - started < seconds:
        lines = [mutate(rng.choice(base), rng) for _ in range(FUZZ_BATCH)]
        replies = run_lines(binary, home, lines)
        for line, reply in zip(lines, replies, strict=True):
            result.count("echo")
            expected = reference_reply(line)
            if reply != expected:
                result.diffs.append(
                    f"echo fuzz seed {seed}: rust {reply!r} != python {expected!r} for {line!r}"
                )
    return result


def run_mask_fuzz(binary: Path, home: Path, seed: int, seconds: float) -> FuzzResult:
    rng = random.Random(seed)
    result = FuzzResult()
    started = time.monotonic()
    while time.monotonic() - started < seconds:
        texts = [make_case(rng) for _ in range(MASK_BATCH)]
        result.diffs += _mask_diffs(binary, home, texts, f"mask fuzz seed {seed}")
        for op in MASK_OPS:
            result.count(op, len(texts))
        if len(result.diffs) > 20:
            break
    return result


def run_money_fuzz(binary: Path, home: Path, seed: int, seconds: float) -> FuzzResult:
    rng = random.Random(seed)
    result = FuzzResult()
    started = time.monotonic()
    while time.monotonic() - started < seconds:
        batch = money_cases(rng, MONEY_BATCH)
        diffs, found = money_diffs(binary, home, batch, f"money fuzz seed {seed}")
        result.diffs += diffs
        for name, how_many in found.items():
            result.raises[name] = result.raises.get(name, 0) + how_many
        for case in batch:
            result.count(case.op)
        if len(result.diffs) > 20:
            break
    return result


FUZZ_RUNNERS: dict[str, Callable[[Path, Path, int, float], FuzzResult]] = {
    "echo": run_echo_fuzz,
    "mask": run_mask_fuzz,
    "money": run_money_fuzz,
    "hostile": run_hostile_fuzz,
    "seal": run_stage2_fuzz("seal_check"),
    "caps": run_stage2_fuzz("caps_check"),
    "heal": run_stage2_fuzz("heal"),
    "sha256": run_stage2_fuzz("sha256"),
}


# -- the hostile tests


def _fail_hostile(result: FuzzResult) -> None:
    detail = [f"{len(result.diffs)} difference(s); Python raises {result.raises}"]
    pytest.fail("\n".join(detail + result.diffs[:6]))


def test_the_hostile_runner_reports_a_hang_and_a_panic(rust_home: Path) -> None:
    sleeper = [sys.executable, "-c", "import time; time.sleep(30)"]
    started = time.monotonic()
    with pytest.raises(HostileError, match="HANG"):
        run_hostile(sleeper, rust_home, [b"x"], timeout=1.0)
    assert time.monotonic() - started < 10
    crasher = [sys.executable, "-c", "import sys; sys.stdin.read(); sys.exit(101)"]
    with pytest.raises(HostileError, match="PANIC"):
        run_hostile(crasher, rust_home, [b"x"], timeout=10.0)


def test_the_hostile_runner_uses_a_clean_environment(rust_home: Path) -> None:
    probe = [sys.executable, "-c", "import os,sys; sys.stdin.read(); print(sorted(os.environ))"]
    out = run_hostile(probe, rust_home, [b"x"], timeout=10.0)
    assert out[0].startswith("['HOME'")
    assert "'USER'" not in out[0] and "'PATH'" not in out[0]


def test_the_python_model_never_raises_on_a_hostile_round() -> None:
    rng = random.Random(7)
    for round_index in range(3):
        for case in hostile_round(rng, first_id=round_index):
            assert case.pyraise is None, f"the Python side raised {case.pyraise} ({case.kind})"


def test_hostile_boundary_lines_match_the_python_model(binary: Path, rust_home: Path) -> None:
    cases = []
    for target, expect in (
        (MAX_LINE - 1, "ok"),
        (MAX_LINE, "ok"),
        (MAX_LINE + 1, "line_too_long"),
        (MAX_LINE + 2, "line_too_long"),
    ):
        for fill in _FILLS:
            raw = _boundary_line(5, "echo", target, fill, b"")
            cases.append(_echo_case("boundary", "echo", raw))
            assert (b"line_too_long" in reference_reply_bytes(raw).encode()) == (expect != "ok")
    for _label, case, rid in _exact_money_lines(9):
        cases.append(_money_case("money_boundary", case, rid))
    result = FuzzResult()
    hostile_diffs(binary, rust_home, cases, "boundary", result)
    assert not result.diffs, result.diffs[:5]
    assert result.total == len(cases)


def test_hostile_named_cases_match_the_python_model(binary: Path, rust_home: Path) -> None:
    keys = "{" + _many_keys(random.Random(1), 100_000) + "}"
    lines = [
        _line_text(1, "echo", '"\\ud800"'),
        _line_text(2, "echo", '"\\ud83d\\ude00"'),
        _line_text(3, "echo", '"a\\u0000b"'),
        _line_text(4, "echo", '"a\x00b"'),
        _line_text(5, "echo", keys),
        _line_text(6, "echo", "[" * 64 + "]" * 64),
        _line_text(7, "echo", "[" * 65 + "]" * 65),
        _line_text(8, "echo", "[" * 100_000 + "]" * 100_000),
        BOM + _line_text(9, "echo", "1"),
        _line_text(10, "echo", "1") + b"\r",
        _line_text(11, "echo", "1") + b"\xff",
        b'{"id": 12, "op": "echo", "in": "\xed\xa0\x80"}',
        _line_text(13, "mask", '"password=\\u0000secret AKIAIOSFODNN7EXAMPLE"'),
    ]
    cases = [_echo_case("named", "echo", raw) for raw in lines]
    result = FuzzResult()
    hostile_diffs(binary, rust_home, cases, "named", result)
    assert not result.diffs, result.diffs[:5]
    replies = run_hostile([str(binary)], rust_home, lines)
    assert replies[0] == BAD  # a lone surrogate escape is refused at the protocol
    assert replies[1].startswith('{"id": 2, "ok": "\\ud83d\\ude00"')
    assert replies[7] == BAD


def test_hostile_fixed_seeds_match_the_python_model(binary: Path, rust_home: Path) -> None:
    result = FuzzResult()
    for seed in FIXED_SEEDS:
        rng = random.Random(seed)
        for round_index in range(2):
            cases = hostile_round(rng)
            hostile_diffs(
                binary, rust_home, cases, f"hostile fixed seed {seed}.{round_index}", result
            )
    if result.diffs:
        _fail_hostile(result)
    assert result.total > 100
    assert result.peak_rss_kb < HOSTILE_RSS_KB, f"peak memory {result.peak_rss_kb} KB"


def test_hostile_fuzz_within_the_budget(
    binary: Path, rust_home: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    seed = _fuzz_seed(capsys)
    seconds = float(os.environ.get("CERBERUS_RUST_HOSTILE_SECONDS", HOSTILE_SECONDS))
    with capsys.disabled():
        print(
            f"\nrust hostile fuzz: seed {seed} (set CERBERUS_RUST_SEED={seed} to repeat), "
            f"budget {seconds:.0f} s"
        )
    result = run_hostile_fuzz(binary, rust_home, seed, seconds)
    with capsys.disabled():
        print(
            f"rust hostile fuzz: {result.total} cases, {len(result.diffs)} differences, "
            f"seed {seed}, peak memory {result.peak_rss_kb} KB, kinds {result.kinds}"
        )
    if result.diffs:
        _fail_hostile(result)
    assert result.total > 0
    assert result.peak_rss_kb < HOSTILE_RSS_KB, f"peak memory {result.peak_rss_kb} KB"


def test_the_oracle_report_runs_with_a_short_budget(binary: Path, rust_home: Path) -> None:
    sys.path.insert(0, str(ROOT / "tools" / "ops"))
    try:
        import oracle_report
    finally:
        sys.path.pop(0)
    report = oracle_report.build_report(seeds=[11], budget=8.0, binary=binary, home=rust_home)
    assert report["differences"] == 0, report["difference_samples"]
    assert report["cases_total"] > 0
    assert set(report["cases_by_op"]) >= {"echo", "mask", "to_micro", "parse", "row_line"}
    assert set(report["cases_by_op"]) >= {"sha256", "seal_check", "caps_check", "heal"}
    assert all(report["cases_by_phase"][phase] > 0 for phase in oracle_report.PHASES)
    assert report["stage2_cases"] == sum(
        report["cases_by_phase"][phase] for phase in oracle_report.STAGE2_PHASES
    )
    assert report["seeds"] == [11]
    assert report["peak_rss_kb"] < HOSTILE_RSS_KB


# ---- stage 2 tests (ADR 0049 amendment 1) -------------------------------------------------------


def _s2_check(binary: Path, home: Path, cases: list[S2Case], label: str) -> None:
    with s2_work_dir() as work:
        diffs, raises = s2_diffs(binary, home, work, cases, label)
    if diffs:
        _fail_stage2(diffs, raises)


def test_the_python_stage2_model_never_raises() -> None:
    rng = random.Random(3)
    with s2_work_dir() as work:
        for op in STAGE2_OPS:
            for case in stage2_cases(rng, op, 400):
                outcome = s2_python_outcome(case, work)
                assert outcome[0] != "pybug", f"{op}: Python raised {outcome[1]}"


def test_the_python_stage2_model_uses_the_real_ledger_functions_and_a_temp_home() -> None:
    with s2_work_dir() as work:
        assert work.parent == Path(os.environ["HOME"])  # HOME is the temp directory
        assert work.is_dir()
        assert (work.stat().st_mode & 0o777) == 0o700
        case = S2Case("seal_check", (s2_join([HEADER_LINE]), None, "2026-12-30"))
        outcome = s2_python_outcome(case, work)
        assert outcome[0] == "ok" and outcome[1]["action"] == "write"  # type: ignore[index]
        assert (work / ledger.SEAL_NAME).is_file()
    assert not work.exists()


def test_sha256_repeat_is_bounded_for_hostile_requests(binary: Path, rust_home: Path) -> None:
    """An empty body with a huge repeat used to loop for ever (stage 2 review, HIGH): each request
    must answer bad_input at once, and the run must not hang (the hostile runner kills at 10 s)."""
    requests = [
        b'{"id":1,"op":"sha256","in":{"b64":"","repeat":1000000000000}}',
        b'{"id":2,"op":"sha256","in":{"b64":"","repeat":18446744073709551616}}',
        b'{"id":3,"op":"sha256","in":{"b64":"QQ==","repeat":67108865}}',
        b'{"id":4,"op":"sha256","in":{"b64":"","repeat":340282366920938463463374607431768211455}}',
    ]
    replies = run_hostile([str(binary)], rust_home, requests, timeout=10.0)
    assert len(replies) == 4
    assert all('"refused": "bad_input"' in r for r in replies), replies


def test_sha256_matches_the_standard_vectors_and_hashlib(binary: Path, rust_home: Path) -> None:
    import hashlib  # noqa: PLC0415

    vectors = {
        b"": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        b"abc": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq": (
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        ),
    }
    cases = [S2Case("sha256", (message, 1)) for message in vectors]
    cases.append(S2Case("sha256", (b"a" * 1000, 1000)))  # one million a
    lines = [s2_request_line(case, index) for index, case in enumerate(cases)]
    replies = run_lines(binary, rust_home, lines)
    want = [*vectors.values(), "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"]
    for index, digest in enumerate(want):
        assert replies[index] == f'{{"id": {index}, "ok": "{digest}"}}'
    assert hashlib.sha256(b"a" * 1_000_000).hexdigest() == want[-1]
    rng = random.Random(11)
    cases = [S2Case("sha256", (rng.randbytes(n), 1)) for n in (*_SHA_EDGES, 1000, 65_536, 700_000)]
    cases.append(S2Case("sha256", (rng.randbytes(100_000), 11)))  # more than 1 MiB of message
    _s2_check(binary, rust_home, cases, "sha256 sizes")


def test_stage2_ops_refuse_a_wrong_shape_of_input(binary: Path, rust_home: Path) -> None:
    lines = [
        '{"id": 1, "op": "sha256", "in": 5}',
        '{"id": 2, "op": "sha256", "in": "not base64!"}',
        '{"id": 3, "op": "sha256", "in": {"b64": "", "repeat": -1}}',
        '{"id": 4, "op": "sha256", "in": {"b64": "QQ==", "repeat": 99999999999}}',
        '{"id": 5, "op": "seal_check", "in": {"ledger": "", "seal": null}}',
        '{"id": 6, "op": "seal_check", "in": {"ledger": "QQ==", "seal": null, "day": "d"}}',
        '{"id": 7, "op": "heal", "in": {"ledger": null, "seal": null}}',
        '{"id": 8, "op": "caps_check", "in": {"ledger": ""}}',
        '{"id": 9, "op": "caps_check", "in": "x"}',
        '{"id": 10, "op": "heal", "in": {"ledger": "", "seal": null, "x": 1}}',
    ]
    replies = run_lines(binary, rust_home, lines)
    for index, reply in enumerate(replies, start=1):
        assert reply == f'{{"id": {index}, "refused": "bad_input"}}', reply


def test_the_seal_corpus_matches_python(binary: Path, rust_home: Path) -> None:
    named = s2_corpus(SEAL_CORPUS)
    assert len(named) >= 300, "the seal corpus holds 300 or more cases"
    _s2_check(binary, rust_home, [case for _, case in named], "seal corpus")


def test_the_caps_corpus_matches_python(binary: Path, rust_home: Path) -> None:
    named = s2_corpus(CAPS_CORPUS)
    assert len(named) >= 50, "the caps corpus holds 50 or more cases"
    _s2_check(binary, rust_home, [case for _, case in named], "caps corpus")


def test_the_named_seeds_are_in_the_stage2_corpora() -> None:
    seal_names = {name for name, _ in s2_corpus(SEAL_CORPUS)}
    caps_names = {name for name, _ in s2_corpus(CAPS_CORPUS)}
    seal_needed = {
        "seal: first start, no ledger and no seal",
        "seal: a seal with no ledger refuses ledger_missing",
        "seal: missing seal is rebuilt from the ledger",
        "seal: seal one row behind is accepted and rewritten",
        "seal: seal two rows behind refuses",
        "seal: rolled back ledger refuses (fewer rows than the seal)",
        "seal: ledger cut to the header only refuses",
        "seal: edited last row refuses",
        "hunt BUG-2: an edited earlier row passes (the seal covers the last line only)",
        "seal shape: duplicate rows key",
        "seal shape: seal is true",
        "seal shape: rows is true",
        "seal shape: rows is 4.0",
        "seal shape: exactly 4096 bytes",
        "seal shape: 4097 bytes",
        "heal: a torn last line after sealed rows is cut",
        "heal: a torn line without a seal is kept",
        "heal: the complete rows are one behind the seal",
        "heal: a bad seal with a torn tail refuses",
        "heal: torn at byte 0 of the last line",
        "sha256: the empty message",
        "sha256: abc",
        "sha256: the 448 bit message",
        "sha256: one million a",
    }
    caps_needed = {
        "caps: a session exactly at the session cap",
        "caps: one micro-dollar over the session cap",
        "caps: empty ledger, a turn exactly at the turn cap",
        "caps: empty ledger, one micro-dollar over the turn cap",
        "caps: the day exactly at the day cap (three sessions of 0.10)",
        "caps: the day at the day cap, a new session, one micro-dollar",
        "caps: the month exactly full, zero micro-dollars",
        "caps: the month exactly full, one micro-dollar",
        "caps: 2026-12 is the only month in the table, 2027-01 has no room",
        "caps: an unlisted month has no room even for zero",
        "caps: eval caps, one over the 2.00 day cap",
        "caps: console caps stop the same ledger at 0.30",
        "caps: eval caps allow the same ledger",
    }
    assert seal_needed <= seal_names, f"missing: {sorted(seal_needed - seal_names)}"
    assert caps_needed <= caps_names, f"missing: {sorted(caps_needed - caps_names)}"


def test_the_stage2_corpora_hit_every_outcome() -> None:
    with s2_work_dir() as work:
        kinds: set[tuple[str, str]] = set()
        for path in (SEAL_CORPUS, CAPS_CORPUS):
            for _, case in s2_corpus(path):
                kind, value = s2_python_outcome(case, work)
                if kind == "ok" and isinstance(value, dict) and "action" in value:
                    value = value["action"]
                elif kind == "ok":
                    value = "ok"
                kinds.add((case.op, str(value)))
    assert {
        ("seal_check", "keep"),
        ("seal_check", "write"),
        ("seal_check", "first_start"),
        ("seal_check", "ledger_error"),
        ("seal_check", "ledger_missing"),
        ("caps_check", "ok"),
        ("caps_check", "cap_session"),
        ("caps_check", "cap_turn"),
        ("caps_check", "cap_day"),
        ("caps_check", "cap_month"),
        ("caps_check", "ledger_error"),
        ("heal", "ledger_error"),
    } <= kinds


def test_a_torn_tail_at_every_byte_offset_of_a_valid_last_line(
    binary: Path, rust_home: Path
) -> None:
    rng = random.Random(21)
    cases: list[S2Case] = []
    for _ in range(12):
        lines = s2_lines(rng, rng.choice([0, 1, 3]))
        last = s2_row_line(rng, day=rng.choice(S2_DAYS))
        if rng.random() < 0.5:  # a multibyte row, so offsets fall inside characters
            last = ledger._row_line("reserve", 5, S2_DAYS[0], "日本\U0001f600", 1, "é", "r", "r")[
                :-1
            ]
        sealed = s2_seal_bytes(len(lines) - 1, s2_line_hash(lines[-1]))
        for offset in range(len(last) + 1):
            data = s2_join(lines) + last[:offset]
            cases.append(S2Case("heal", (data, sealed)))
            cases.append(S2Case("heal", (data, None)))
        cases.append(S2Case("heal", (s2_join(lines) + last + b"\n", sealed)))
    _s2_check(binary, rust_home, cases, "torn sweep")


def test_stage2_fixed_seeds_match_python(binary: Path, rust_home: Path) -> None:
    for seed in FIXED_SEEDS:
        rng = random.Random(seed)
        for op in STAGE2_OPS:
            count = STAGE2_FIXED_CASES if op != "sha256" else 300
            _s2_check(binary, rust_home, stage2_cases(rng, op, count), f"{op} fixed seed {seed}")


def test_stage2_fuzz_within_the_budget(
    binary: Path, rust_home: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    seed = _fuzz_seed(capsys)
    seconds = float(os.environ.get("CERBERUS_RUST_STAGE2_SECONDS", STAGE2_SECONDS))
    with capsys.disabled():
        print(
            f"\nrust stage 2 fuzz: seed {seed} (set CERBERUS_RUST_SEED={seed} to repeat), "
            f"budget {seconds:.0f} s"
        )
    total = FuzzResult()
    for op, weight in STAGE2_WEIGHTS.items():
        total.merge(run_stage2_fuzz(op)(binary, rust_home, seed, seconds * weight))
    with capsys.disabled():
        print(f"rust stage 2 fuzz: {total.cases}, {len(total.diffs)} differences, seed {seed}")
    if total.diffs:
        _fail_stage2(total.diffs, total.raises)
    assert total.total > 0
