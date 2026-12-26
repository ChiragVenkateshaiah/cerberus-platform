"""Attack (f): masking. Timing on adversarial text, idempotence, lengthening, leaks, false hits."""

import random
import time

import pytest
from test_hunt_support import block_net  # noqa: F401

from cerberus_core.masking import mask

N = 100_000

# Fake secret parts, joined at run time (no secret-shaped literal in the file).
AKIA = "AKI" + "A" + "ABCDEFGHIJKLMNOP"
GHP = "gh" + "p_" + "a1B2c3D4e5F6g7H8i9"
JWT = "ey" + "Jhbgci.ey" + "Jzdwi.sig-1_x"
ACCT = "1234" + "56789012"
ARN = "arn:aws:iam::" + ACCT + ":role/Admin"
BEARER = "Bearer " + "abc.def-ghi123456"
PEM = "-----BEGIN " + "PRIVATE KEY-----\nMIIabc\n-----END " + "PRIVATE KEY-----"
SECRET_LINE = "aws_secret_access_key=" + "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
LEAKS = [
    (AKIA, AKIA),
    (GHP, GHP),
    (JWT, "Jhbgci.ey"),
    (ACCT, ACCT),
    (ARN, "role/Admin"),
    (BEARER, "abc.def-ghi123456"),
    (PEM, "MIIabc"),
    (SECRET_LINE, "wJalrXUtnFEMI"),
]

ADVERSARIAL = {
    "a": "a" * N,
    "digits": "1" * N,
    "dash-digits": "1234-" * (N // 5),
    "eyJ": "eyJ" * (N // 3),
    "eyJ-dots": "eyJa." * (N // 5),
    "eyJ-run": "eyJ" + "a" * N,
    "brackets": "(" * N + ")" * N,
    "nested": "[" * N,
    "arn": "arn:aws:" * (N // 8),
    "at": "a@" * (N // 2),
    "email-tail": "a." * (N // 2) + "@b",
    "email-long": "a" * N + "@" + "b" * N,
    "base64": "A1b2" * (N // 4),
    "base64-eq": "A" * N + "=" * N,
    "token-spaces": "token" + " " * N,
    "token-eq-spaces": "token=" + " " * N,
    "token-quote": 'token="' + "x" * N,
    "token-repeat": "token=Basic " * (N // 12),
    "auth-spaces": "authorization:" + " \t" * (N // 2),
    "auth-repeat": "authorization: Basic x\n" * (N // 23),
    "pem-open": "-----BEGIN PRIVATE KEY-----" * (N // 27),
    "pem-class": "-----BEGIN " + "A" * N,
    "url-colons": "a://" + "b:" * N,
    "url-repeat": "a://u:p" * (N // 7),
    "uuid-ish": "aaaaaaaa" + "-aaaa" * (N // 5),
    "pool-ish": "aa-" + "b" * N,
    "param": "code=" * (N // 5),
    "vendor": "sk-" * (N // 3),
    "vendor-dash": "sk-" + "a-" * N,
    "secret-label": "aws_secret_access_key" + " " * N,
    "dashed": "1234-5678-" * (N // 10),
    "long-run": "a-" * N,
    "equals": "a=" * N,
    "newlines": "\n" * N,
    "combining": "\u0301" * N,
    "rtl": "\u202e" * N,
    "zero-width": "\u200b" * N,
}


@pytest.mark.parametrize("name", sorted(ADVERSARIAL))
def test_no_adversarial_input_takes_a_second(name):
    text = ADVERSARIAL[name]
    start = time.perf_counter()
    out = mask(text)
    took = time.perf_counter() - start
    assert took < 1.0, f"{name}: {took:.2f}s"
    assert len(out) <= 3 * len(text) + 64, "masking lengthened the text without bound"


def test_throughput_on_ten_megabytes_is_linear():
    """Report the speed: 10 MB of mixed text. Linear time, but not fast (see the finding)."""
    rnd = random.Random(1)
    pieces = ["abc ", " x=1 ", "é", "\u0301", "<ARN> ", "1234 "]
    small = "".join(rnd.choice(pieces) for _ in range(100_000))
    big = small * 10
    t0 = time.perf_counter()
    mask(small)
    t1 = time.perf_counter()
    mask(big)
    t2 = time.perf_counter()
    print(f"MASK small={len(small)} {t1 - t0:.3f}s big={len(big)} {t2 - t1:.3f}s")
    assert (t2 - t1) < 30 * (t1 - t0) + 0.5  # 10x the input: well under quadratic (100x)


@pytest.mark.parametrize("seed", range(6))
def test_random_unicode_is_a_fixed_point_and_never_raises(seed):
    rnd = random.Random(seed)
    alphabet = (
        [chr(c) for c in range(32, 127)]
        + ["é", "\u0301", "\u0308", "\u200b", "\u200d", "\u202e", "\u202c", "\ufeff", "😀", "日本",
           "\ud800", "\udfff", "\x00", "\x1b", "\r", "\n", "\t", "\u2028", "\U0010ffff", "٣"]
    )
    for _ in range(300):
        s = "".join(rnd.choice(alphabet) for _ in range(rnd.randint(0, 200)))
        m = mask(s)
        assert mask(m) == m
        assert len(m) <= 3 * len(s) + 64


def test_a_ten_megabyte_random_unicode_text_masks_without_error():
    rnd = random.Random(5)
    chunk = "".join(chr(rnd.randint(0x20, 0x2FFF)) for _ in range(50_000))
    text = chunk * 20  # 1 M characters
    start = time.perf_counter()
    out = mask(text)
    print(f"MASK 2M random unicode {time.perf_counter() - start:.2f}s")
    assert isinstance(out, str)


@pytest.mark.parametrize("value", [None, 5, 1.5, b"bytes", ["a"], {"k": "v"}, object(), True])
def test_a_non_string_is_turned_into_text_and_masked(value):
    assert isinstance(mask(value), str)


def test_a_str_subclass_whose_methods_raise_cannot_break_mask():
    class Evil(str):
        def __str__(self):
            raise RuntimeError("no")

    assert mask(Evil("password=hunter2")) == "password=<redacted>"


@pytest.mark.parametrize("seed", range(5))
def test_a_secret_among_hostile_text_never_survives_one_pass(seed):
    """Secrets joined to noise by a space, newline or punctuation are gone after ONE mask."""
    rnd = random.Random(seed)
    noise = ["", "x", "é", "\u200b", "\u202e", "<", ">", "(", ")", '"', "'", "=", ":", "\u0301"]
    seps = [" ", "\n", ", ", "; ", "\t", " \u202e ", "\n\n"]
    for _ in range(400):
        parts = []
        for _ in range(rnd.randint(1, 5)):
            parts.append(rnd.choice(noise))
            parts.append(rnd.choice(LEAKS)[0])
            parts.append(rnd.choice(noise))
        text = rnd.choice(seps).join(parts)
        out = mask(text)
        for secret, core in LEAKS:
            if secret in text:
                assert core not in out, (core, text, out)


@pytest.mark.parametrize(
    "text",
    [
        "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",  # git sha, 40 hex
        "a" * 64,
        "0123456789abcdef" * 4,  # sha256
        "2026-12-26T12:00:00Z",
        "run-20261226-171500-ab12cd",
        "1798243200000",  # a 13-digit epoch in ms
        "12345678901",  # 11 digits
        "1234567890123",  # 13 digits
        "https://example.org/a/b?x=1",
        "v1.2.3-rc.1",
        "ev-0001",
        "10.0.0.1",
        "arnold: not an arn",
    ],
)
def test_ids_the_repo_uses_are_not_masked(text):
    assert mask(text) == text


@pytest.mark.xfail(
    strict=True,
    reason="BUG-6: mask is not idempotent for 'Authorization: Basic' + two spaces: pass 2 drops "
    "one space (masking.py _AUTH_LINE: [ \\t]+ backtracks on the placeholder). No secret shows",
)
def test_mask_is_idempotent_with_a_double_space_after_the_scheme():
    once = mask("Authorization: Basic  c2VjcmV0")
    assert mask(once) == once


@pytest.mark.xfail(
    strict=True,
    reason="BUG-7: a placeholder creates a new word boundary, so pass 2 masks a pool id that "
    "pass 1 left (masking.py: _step_one runs _POOL before _ACCOUNT replaces the id before it)",
)
def test_a_pool_id_glued_to_an_account_id_is_gone_after_one_pass():
    out = mask("1234-5678-9012us-east-1_AbC")
    assert "us-east-1_AbC" not in out
