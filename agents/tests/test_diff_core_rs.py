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

conftest.py skips this file unless CERBERUS_RUST_ORACLE=1. Without cargo the file skips with the
reason. With CERBERUS_REQUIRE_RUST=1 a missing cargo fails the run. The rust-oracle CI job and
the verify.sh rust step set both variables.
"""

# ruff: noqa: TID251, S603, S607, S311, SLF001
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
import unicodedata
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from test_core_masking import ALL_SAMPLES
from test_hunt_masking import ADVERSARIAL

from cerberus_core import masking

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
    '{"id": 9, "op": "format", "in": "x"}',
    '{"id": 10, "op": "to_micro", "in": "1.5"}',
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
