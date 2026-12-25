"""Masking of cerberus_core: positives, near-misses, idempotence, placeholders and fuzz.

Every secret shape below is built at run time from fake parts. No real key is in the file.
"""

import random
import re
import time

import pytest

from cerberus_core import masking
from cerberus_core.masking import mask

# Fake parts, joined at run time so no secret-shaped literal sits in the source.
AKIA_KEY = "AKIA" + "ABCDEFGHIJKLMNOP"  # 4 + 16 characters
ASIA_KEY = "ASIA" + "QRSTUVWXYZ012345"
SECRET_40 = "Ab1" + "xy" * 18 + "z"  # 40 characters: upper, lower and a digit
assert len(SECRET_40) == 40
JWT = "eyJ" + "hbGciOiJIUzI1NiJ9" + ".eyJ" + "zdWIiOiIxIn0" + ".sig_-x9"
UUID = "123e4567-e89b-12d3-a456-426614174000"
POOL = "us-east-1_AbC123xyz"
PEM = "-----BEGIN PRIVATE KEY-----\nMIIBVQIBADAN\n-----END PRIVATE KEY-----"
SHA_40 = "0123456789abcdef0123456789abcdef01234567"  # a git sha: lower hex, 40 characters
SHA_64 = "a" * 16 + "0123456789abcdef" * 3  # a sha256 hex digest, 64 characters
RUN_ID = "e1-dev-20261225-01"
EVIDENCE_ID = "c1-2"

# (class, input, expected output). At least three positives per class.
POSITIVES = [
    ("aws_key", f"key {AKIA_KEY} end", "key <AWS_KEY_ID> end"),
    ("aws_key", f"x {ASIA_KEY}", "x <AWS_KEY_ID>"),
    ("aws_key", f"({AKIA_KEY})", "(<AWS_KEY_ID>)"),
    (
        "secret_label",
        f"aws_secret_access_key={SECRET_40} next",
        "aws_secret_access_key=<SECRET> next",
    ),
    ("secret_label", "AWS_SECRET_ACCESS_KEY: abcdEFGH12", "AWS_SECRET_ACCESS_KEY: <SECRET>"),
    ("secret_label", "aws_secret_access_key='short1A'", "aws_secret_access_key='<SECRET>'"),
    ("bare_secret", f"value {SECRET_40} end", "value <SECRET> end"),
    ("bare_secret", f"/{SECRET_40}", "/<SECRET>"),
    ("bare_secret", f"a path/{SECRET_40}", "a path/<SECRET>"),
    ("bare_secret", f"tok {SECRET_40[::-1]}", "tok <SECRET>"),
    ("labelled", "password=hunter2 ok", "password=<redacted> ok"),
    ("labelled", "api_key: abc123", "api_key: <redacted>"),
    ("labelled", '{"token": "xyz"}', '{"token": "<redacted>"}'),
    ("labelled", "client_secret=s3cr3t", "client_secret=<redacted>"),
    ("labelled", "authorization=zzz", "authorization=<redacted>"),
    ("labelled", "secret_key=abc", "secret_key=<redacted>"),
    ("labelled", "api-key: abc", "api-key: <redacted>"),
    ("labelled", "access_key=xyz", "access_key=<redacted>"),
    ("labelled", "access-key: q1", "access-key: <redacted>"),
    ("labelled", "pwd = 'x y'", "pwd = '<redacted>'"),
    ("labelled", 'password: "a b"', 'password: "<redacted>"'),
    ("labelled", 'password: "a b" next', 'password: "<redacted>" next'),
    ("labelled", 'password: "abc', 'password: "<redacted>'),
    ("bearer", "Authorization: Bearer abc.DEF-123_x", "Authorization: <redacted> <TOKEN>"),
    ("bearer", "sent Bearer abc.DEF-123_x", "sent Bearer <TOKEN>"),
    ("bearer", "bearer zzz", "bearer <TOKEN>"),
    ("url_creds", "https://user:pw@host.example.com/x", "https://<redacted>@host.example.com/x"),
    ("url_creds", "git+ssh://ci:tok@git.example/r", "git+ssh://<redacted>@git.example/r"),
    ("url_creds", "http://a:b@c", "http://<redacted>@c"),
    ("account", "account 123456789012 here", "account <ACCOUNT_ID> here"),
    ("account", "id 1234-5678-9012 here", "id <ACCOUNT_ID> here"),
    ("account", "ids 0000-1111-2222, 333333333333", "ids <ACCOUNT_ID>, <ACCOUNT_ID>"),
    ("arn", "arn:aws:iam::123456789012:role/ops-agent", "<ARN>"),
    ("arn", "see arn:aws-cn:s3:::bucket/key now", "see <ARN> now"),
    ("arn", "arn:aws:sts::1:assumed-role/x/y", "<ARN>"),
    ("pem", f"before\n{PEM}\nafter", "before\n<PRIVATE_KEY>\nafter"),
    ("pem", "-----BEGIN RSA PRIVATE KEY-----\nAAAA", "<PRIVATE_KEY>"),
    ("pem", f"{PEM}\n{PEM}", "<PRIVATE_KEY>\n<PRIVATE_KEY>"),
    ("email", "mail ops.user+tag@example.com now", "mail <EMAIL> now"),
    ("email", "a@b.co", "<EMAIL>"),
    ("email", "x (first.last@corp.example.org)", "x (<EMAIL>)"),
    ("long_token", "t " + "A" * 100 + " end", "t <TOKEN> end"),
    ("long_token", "s=" + "Ab/" * 40, "s=<TOKEN>"),
    ("long_token", "x" * 120, "<TOKEN>"),
    ("vendor", "ghp_" + "a1B2c3D4e5" * 2, "<TOKEN>"),
    ("vendor", "key sk-" + "x9Y8z7W6v5", "key <TOKEN>"),
    ("vendor", "xoxb-" + "1234567890ab", "<TOKEN>"),
    ("jwt", "tok " + JWT + " end", "tok <TOKEN> end"),
    ("jwt", "a " + JWT, "a <TOKEN>"),
    ("jwt", "[" + JWT + "]", "[<TOKEN>]"),
    ("uuid", "sub " + UUID + ".", "sub <UUID>."),
    ("uuid", "UUID ABCDEF01-2345-6789-abcd-ef0123456789", "UUID <UUID>"),
    ("uuid", "[" + UUID + "]", "[<UUID>]"),
    ("pool", "pool " + POOL, "pool <POOL_ID>"),
    ("pool", "[" + POOL + "]", "[<POOL_ID>]"),
    ("pool", POOL + " end", "<POOL_ID> end"),
    ("param", "?code=abc123&state=xyz", "?code=<redacted>&state=<redacted>"),
    (
        "param",
        "client_id=7abc&redirect_uri=https://x/y",
        "client_id=<redacted>&redirect_uri=<redacted>",
    ),
    ("param", "state=abc", "state=<redacted>"),
]

# (class, input). Every near-miss must come out unchanged.
NEAR_MISSES = [
    ("aws_key", "AKIA" + "ABCDEFGHIJKLMNO"),  # 15 characters after AKIA
    ("aws_key", "asia" + "QRSTUVWXYZ012345"),  # lower case prefix
    ("secret_label", "aws_secret_access_key rotates monthly"),  # no separator and value
    ("secret_label", "aws_secret_access_key=<SECRET>"),  # already a placeholder
    ("bare_secret", SHA_40),  # a git sha: lower hex only
    ("bare_secret", SHA_40.upper()),  # upper hex only
    ("bare_secret", "abcdefghijklmnopqrstuvwxyz0123456789abcd"),  # no upper case
    ("bare_secret", SHA_64),  # a 64-hex sha256 is longer than 40
    ("labelled", "reset your password."),  # the word without a value
    ("labelled", "token count is high"),  # the word with no separator after it
    ("labelled", "passwords are hard"),
    ("labelled", 'password: ""'),  # an empty quoted value has nothing to hide
    ("labelled", "password is set"),  # a word after the label with no separator
    ("bearer", "the Bearer"),  # no value after the word
    ("bearer", "Bearerish words"),  # the word is part of a longer word
    ("url_creds", "https://example.com/path"),  # no credentials
    ("url_creds", "https://host:8443/x"),  # a port, no @
    ("account", "1234567890123"),  # 13 digits
    ("account", "99" + "123456789012"),  # 14 digits: the 12 inside are not an id
    ("account", "9876543210123456789"),  # a long number
    ("account", "2026-12-25"),  # a date, not a dashed id
    ("arn", "the arn is not here"),
    ("arn", "arn:none"),
    ("pem", "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----"),  # not a key
    ("pem", "BEGIN PRIVATE KEY without dashes"),
    ("email", "user at example dot com"),
    ("email", "@handle only"),
    ("long_token", "a" * 99),  # 99 characters is under the limit
    ("long_token", "abc/" * 20),  # 80 characters is under the limit
    ("vendor", "sk-learn"),  # too short after the prefix
    ("vendor", "ghp_short"),
    ("jwt", "eyJhbGciOi"),  # the prefix with no dots
    ("jwt", "eyJhbGciOi.abc"),  # one dot is not enough
    ("uuid", "123e4567-e89b-12d3-a456-42661417400"),  # one character short
    ("uuid", "not-a-uuid-at-all-0000000000a"),
    ("pool", "us-east-1"),  # a Region name is not a pool id
    ("pool", "xy-zw-9"),  # no underscore part
    ("param", "error code 404"),
    ("param", "codes=5"),  # the name is longer than code
    ("run_id", RUN_ID),
    ("evidence_id", EVIDENCE_ID),
    ("ip_and_phone", "10.0.0.1 and +1 555 0100"),  # deferred to step 20.3: not masked yet
]


@pytest.mark.parametrize(("name", "text", "expected"), POSITIVES, ids=lambda v: str(v)[:30])
def test_each_positive_is_masked(name, text, expected):
    """A positive example of the class comes out as its placeholder."""
    assert mask(text) == expected


@pytest.mark.parametrize(("name", "text"), NEAR_MISSES, ids=lambda v: str(v)[:30])
def test_each_near_miss_is_kept(name, text):
    """A near-miss comes out unchanged, so evidence ids and git shas stay readable."""
    assert mask(text) == text


def test_every_class_has_three_positives_and_two_near_misses():
    """The table is complete for each class of plan 20.2."""
    classes = {
        "aws_key",
        "secret_label",
        "bare_secret",
        "labelled",
        "bearer",
        "url_creds",
        "account",
        "arn",
        "pem",
        "email",
        "long_token",
        "vendor",
        "jwt",
        "uuid",
        "pool",
        "param",
    }
    for name in classes:
        assert sum(1 for c, *_ in POSITIVES if c == name) >= 3, name
        assert sum(1 for c, _ in NEAR_MISSES if c == name) >= 2, name


def test_a_twelve_digit_number_inside_a_longer_number_is_not_touched():
    """The lookarounds keep a 12-digit run inside a longer number."""
    assert mask("n=1234567890123456") == "n=1234567890123456"
    assert mask("x 123456789012y") == "x <ACCOUNT_ID>y"


def test_a_masked_sha_is_not_masked_when_plain_hex():
    """A git sha in a sentence stays exactly as it is."""
    assert mask(f"commit {SHA_40} merged") == f"commit {SHA_40} merged"


def test_the_bare_secret_rule_needs_all_three_classes():
    """Upper and lower but no digit is not a secret shape (and not plain hex either)."""
    value = "Zz" * 20
    assert mask(value) == value


ALL_SAMPLES = [text for _name, text, _expected in POSITIVES] + [text for _name, text in NEAR_MISSES]


@pytest.mark.parametrize("text", ALL_SAMPLES)
def test_mask_is_idempotent_on_every_sample(text):
    """Masking a masked text changes nothing."""
    once = mask(text)
    assert mask(once) == once


@pytest.mark.parametrize("expected", [e for _n, _t, e in POSITIVES])
def test_a_placeholder_is_not_masked_again(expected):
    """The output of a positive is a fixed point of mask."""
    assert mask(expected) == expected


def test_the_placeholders_are_fixed_points():
    """Each placeholder on its own is not changed."""
    for text in (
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
        "password=<redacted>",
        "aws_secret_access_key=<SECRET>",
        "Authorization: Basic <redacted>",
        'password: "<redacted>"',
    ):
        assert mask(text) == text


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        ("Authorization: Basic dXNlcjpwYXNz", "Authorization: Basic <redacted>"),
        ("Authorization: Digest abc=", "Authorization: Digest <redacted>"),
        ("Authorization: Token xyz123", "Authorization: Token <redacted>"),
        ("authorization: negotiate YWJj", "authorization: negotiate <redacted>"),
        ("Authorization: dXNlcjpwYXNz", "Authorization: <redacted>"),  # no scheme word
        # A Digest header has a response hash after the username: the whole line is masked.
        (
            "Authorization: Digest username=bob, response=zzz",
            "Authorization: Digest <redacted>",
        ),
        (
            'Authorization: Digest username="bob", response="zzz"',
            "Authorization: Digest <redacted>",
        ),
        (
            'Authorization: "Digest username=bob, response=zzz"',
            'Authorization: "Digest <redacted>',  # the closing quote is part of the line
        ),
        (
            "Proxy-Authorization: Digest username=bob, response=zzz",
            "Proxy-Authorization: Digest <redacted>",
        ),
        ("Proxy-Authorization: Basic dXNlcjpwYXNz", "Proxy-Authorization: Basic <redacted>"),
    ],
)
def test_an_auth_scheme_is_kept_and_the_credential_is_masked(header, expected):
    """The scheme word stays, the credential after it is masked, and a second pass is a no-op."""
    assert mask(header) == expected
    assert mask(expected) == expected


@pytest.mark.parametrize(
    "header",
    [
        "Authorization: Digest username=bob, response=zzz",
        'Authorization: Digest username="bob", response="zzz"',
        "Proxy-Authorization: Digest username=bob, response=zzz",
    ],
)
def test_a_digest_response_hash_is_not_left_in_the_text(header):
    """The response hash of a Digest header is a secret: no part of it stays after masking."""
    assert "zzz" not in mask(header)
    assert "bob" not in mask(header)


def test_an_adversarial_auth_scheme_run_is_fast():
    """A 1 MB run of 'Authorization: Basic ' is masked in well under 5 seconds."""
    unit = "Authorization: Basic "
    text = unit * (1_000_000 // len(unit) + 1)
    started = time.perf_counter()
    result = mask(text)
    assert time.perf_counter() - started < 5
    assert "Authorization: Basic <redacted>" in result


def test_an_adversarial_digest_run_is_fast():
    """50000 repeats of 'Authorization: Digest ' (about 1.1 MB) are masked in under 5 seconds."""
    text = "Authorization: Digest " * 50_000
    started = time.perf_counter()
    result = mask(text)
    assert time.perf_counter() - started < 5
    assert result == "Authorization: Digest <redacted>"


def test_mask_of_an_empty_text_is_empty():
    """Nothing to mask: the empty text stays empty."""
    assert mask("") == ""


def test_jwt_scan_matches_the_regex_on_random_text():
    """The linear JWT scan gives the same result as the reference regex on 3000 random strings."""
    reference = re.compile(r"eyJ[\w-]+\.[\w-]+\.[\w-]*")
    rng = random.Random(20202)  # noqa: S311 (seeded test data, not a secret)
    alphabet = ["e", "y", "J", "eyJ", ".", "-", "_", "a", "Z", "1", " ", "é", "<", "/"]
    for _ in range(3000):
        text = "".join(rng.choice(alphabet) for _ in range(rng.randint(0, 60)))
        assert masking._jwt(text) == reference.sub("<TOKEN>", text), text


def _random_unicode(rng, length):
    chars = []
    for _ in range(length):
        code = rng.choice(
            [rng.randint(0, 0x10FFFF), rng.randint(0, 0x7F), rng.randint(0xD800, 0xDFFF)]
        )
        chars.append(chr(code))
    return "".join(chars)


def test_random_unicode_never_raises_and_stays_idempotent():
    """2000 random Unicode strings: no exception, and masking twice equals masking once."""
    rng = random.Random(7)  # noqa: S311 (seeded test data, not a secret)
    for _ in range(2000):
        text = _random_unicode(rng, rng.randint(0, 200))
        once = mask(text)
        assert mask(once) == once


def test_a_one_megabyte_text_is_masked_fast():
    """A 1 MB text of mixed kinds finishes in well under 5 seconds."""
    chunk = "a" * 200 + " " + "eyJa" * 20 + " x@" + "a." * 20 + " AKIA" + "Q" * 16 + " "
    text = (chunk * (1_000_000 // len(chunk) + 1))[:1_000_000]
    started = time.perf_counter()
    result = mask(text)
    assert time.perf_counter() - started < 5
    assert "<AWS_KEY_ID>" in result


def test_an_adversarial_jwt_run_is_linear():
    """A 1 MB run of the JWT prefix with no dots is scanned once, not once per prefix."""
    text = "eyJ" * 333_000
    started = time.perf_counter()
    assert masking._jwt(text) == text  # the JWT rule alone: no dots, so nothing matches
    assert time.perf_counter() - started < 5


def test_near_miss_strings_finish_fast_without_an_exception():
    """1000 near-miss strings are masked (or kept) quickly, and none raises."""
    rng = random.Random(3)  # noqa: S311 (seeded test data, not a secret)
    started = time.perf_counter()
    for _ in range(1000):
        text = " ".join(rng.choice(ALL_SAMPLES) for _ in range(rng.randint(1, 5)))
        mask(text)
    assert time.perf_counter() - started < 5


def test_a_long_run_is_masked_by_design():
    """A hash, path or identifier of 100 or more characters with no space is masked (fail closed).

    The model cannot cite such a value. These forms must stay masked; a change to
    LONG_TOKEN_MIN must show here, not in a report.
    """
    sha512_hex = "0123456789abcdef" * 8  # 128 characters
    path = ("lakehouse/bronze/" * 9)[:134] + ".parquet"  # 134 letters and slashes, then a dot
    assert mask(f"sha512 {sha512_hex}") == "sha512 <TOKEN>"
    assert mask(f"file {path}") == "file <TOKEN>.parquet"


def test_a_sha256_and_a_typical_run_id_are_kept():
    """A 64-character sha256 and a run id under 100 characters are evidence: they stay."""
    run_id = "investigation-run-2026-12-25-" + "0123456789abcdef" * 2  # 61 characters
    assert len(run_id) < 100
    assert mask(f"digest {SHA_64}") == f"digest {SHA_64}"
    assert mask(f"run {run_id}") == f"run {run_id}"
