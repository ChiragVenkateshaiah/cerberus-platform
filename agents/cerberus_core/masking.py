"""Masking for model input, tool output and reports (ADR 0039 D4, plan 20.2). Stdlib only.

`mask(text)` is pure and idempotent, and it never raises on a str.

Step 1 applies the rules of console/cerberus_live_check/redact.py with the same placeholders.
They are written again here, so agents code never imports the console at run time.
The one change is the JWT rule: it is a linear scan with the same result as the regex
`eyJ[\\w-]+\\.[\\w-]+\\.[\\w-]*`, because that regex is quadratic on a long run of word
characters.

Step 2 adds the new classes. Each placeholder is a fixed text, and no placeholder matches a
pattern again, so masking twice gives the same text.

Not masked:
- a key split by a zero-width character or by a newline;
- base64 or percent-encoded secrets (only the plain forms above are seen);
- IP addresses and phone numbers (deferred to step 20.3);
- free-text passwords with no label (no "password", "secret" or similar word before the value).

Masked by design (a false positive, fail closed): a hash, path or identifier of 100 or more
characters with no space is masked, so the model cannot cite it. `LONG_TOKEN_MIN` sets the length.
"""

import re
import string

# ---- step 1: the rules of cerberus_live_check.redact, same order and placeholders -----------

_UUID = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"
)
_ACCOUNT = re.compile(r"(?<!\d)\d{12}(?!\d)")
_POOL = re.compile(r"\b[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]+\b")
_PARAM = re.compile(r"\b(code|state|client_id|redirect_uri)=(?!<redacted>)[^&\s\"'<>)]*")
_JWT_START = re.compile(r"eyJ")
_JWT_BODY = re.compile(r"eyJ[\w-]+\.[\w-]+\.[\w-]*")
_WORD_RUN = re.compile(r"[\w-]*")


def _jwt(text: str) -> str:
    """Replace each JWT with <TOKEN>. Same result as the regex `_JWT_BODY`, in linear time.

    A match at a start position needs a dot after the run of word characters that starts
    there. Every later start in the same run then needs the same dot and is never longer, so
    it cannot match either. The scan skips to the end of that run after a failure.
    """
    if "eyJ" not in text:
        return text
    out, pos, skip_to = [], 0, 0
    for found in _JWT_START.finditer(text):
        start = found.start()
        if start < pos or start < skip_to:
            continue
        body = _JWT_BODY.match(text, start)
        if body is None:
            skip_to = _WORD_RUN.match(text, start).end()
            continue
        out.append(text[pos:start])
        out.append("<TOKEN>")
        pos = body.end()
    out.append(text[pos:])
    return "".join(out)


def _step_one(text: str) -> str:
    out = _jwt(text)
    out = _UUID.sub("<UUID>", out)
    out = _POOL.sub("<POOL_ID>", out)
    out = _ACCOUNT.sub("<ACCOUNT_ID>", out)
    return _PARAM.sub(lambda m: m.group(1) + "=<redacted>", out)


# ---- step 2: the new classes ----------------------------------------------------------------

_AWS_KEY_ID = re.compile(r"(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])")
# A labelled secret key. The value is kept out when it is already a placeholder.
_SECRET_LABEL = re.compile(
    r"(aws_secret_access_key[\"']?\s*[=:]\s*[\"']?)(?!<[A-Za-z_]+>)[^\s\"',;&]+",
    re.IGNORECASE,
)
_BARE_40 = re.compile(r"(?<![A-Za-z0-9+])[A-Za-z0-9+/]{40}(?![A-Za-z0-9+/])")
_BEARER = re.compile(r"(\bBearer\s+)[A-Za-z0-9._~+/=-]+", re.IGNORECASE)
# password, secret, token and similar names with = or : and a value: the name stays.
# The value is one word, or the text up to the closing quote when it opens with a quote. An
# optional auth scheme (Basic, Digest, Token, Negotiate) stays in the text and the value after
# it is masked. The lookahead skips the scheme too, so a masked text is a fixed point.
_SCHEME = r"(?:(?:Basic|Digest|Token|Negotiate)\s+)?"
_LABELLED = re.compile(
    r"(password|passwd|pwd|secret_key|secret-key|secret|token|api_key|api-key|apikey"
    r"|access_key|access-key|proxy-authorization|authorization)"
    r"([\"']?\s*[=:]\s*[\"']?" + _SCHEME + r")"
    r"(?!" + _SCHEME + r"<[A-Za-z_]+>)"
    r"(?:(?<=\")[^\"\n]+|(?<=')[^'\n]+|[^\s\"',;&]+)",
    re.IGNORECASE,
)
# An Authorization or Proxy-Authorization header with a Digest, Negotiate, Token or Basic scheme.
# Its parameters (Digest has commas and a response hash) are one line, so the whole line after
# the scheme is the credential and is masked. The scheme word stays.
_AUTH_LINE = re.compile(
    r"((?:proxy-authorization|authorization)[\"']?[ \t]*[=:][ \t]*[\"']?"
    r"(?:Basic|Digest|Token|Negotiate)[ \t]+)"
    r"(?!<[A-Za-z_]+>)[^\n]+",
    re.IGNORECASE,
)
_URL_CREDS = re.compile(r"(?<![A-Za-z0-9+.\-])([A-Za-z][A-Za-z0-9+.\-]*://)[^\s/@:]+:[^\s/@]+@")
_DASHED_ID = re.compile(r"(?<![0-9-])[0-9]{4}-[0-9]{4}-[0-9]{4}(?![0-9-])")
_ARN = re.compile(r"arn:aws[\w-]*:[^\s\"'`,;()]+")
_PEM_KEY = re.compile(
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|\Z)"
)
_EMAIL = re.compile(r"(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
_LONG_RUN = re.compile(r"(?<![A-Za-z0-9+/_\-])[A-Za-z0-9+/_\-]+=*(?![A-Za-z0-9+/_\-])")
_VENDOR = re.compile(r"(?<![A-Za-z0-9_\-])(?:ghp_|sk-|xox[abp]-)[A-Za-z0-9_\-]{10,}")
LONG_TOKEN_MIN = 100  # session tokens of 100 or more base64 characters


def _bare_secret(match) -> str:
    """A 40-character base64 token with an upper, a lower and a digit. Plain hex is kept."""
    value = match.group(0)
    if all(c in string.hexdigits for c in value):
        return value  # a git sha or a sha of 40 hex characters
    has_upper = any("A" <= c <= "Z" for c in value)
    has_lower = any("a" <= c <= "z" for c in value)
    has_digit = any("0" <= c <= "9" for c in value)
    return "<SECRET>" if has_upper and has_lower and has_digit else value


def _long_run(match) -> str:
    value = match.group(0)
    return "<TOKEN>" if len(value) >= LONG_TOKEN_MIN else value


def _step_two(text: str) -> str:
    out = _AWS_KEY_ID.sub("<AWS_KEY_ID>", text)
    out = _SECRET_LABEL.sub(r"\1<SECRET>", out)
    out = _BARE_40.sub(_bare_secret, out)
    out = _BEARER.sub(r"\1<TOKEN>", out)
    out = _AUTH_LINE.sub(r"\1<redacted>", out)
    out = _LABELLED.sub(r"\1\2<redacted>", out)
    out = _URL_CREDS.sub(r"\1<redacted>@", out)
    out = _DASHED_ID.sub("<ACCOUNT_ID>", out)
    out = _ARN.sub("<ARN>", out)
    out = _PEM_KEY.sub("<PRIVATE_KEY>", out)
    out = _EMAIL.sub("<EMAIL>", out)
    out = _LONG_RUN.sub(_long_run, out)
    return _VENDOR.sub("<TOKEN>", out)


MASK_PASSES = 3  # a placeholder can make a new word boundary: a later pass may match again


def mask(text: str) -> str:
    """The text with secrets, identifiers and personal data replaced by placeholders.

    The two steps repeat until the text does not change, at most MASK_PASSES times, so one call
    returns a fixed point: mask(mask(x)) == mask(x).
    """
    if not isinstance(text, str):
        text = str(text)
    out = text
    for _ in range(MASK_PASSES):
        nxt = _step_two(_step_one(out))
        if nxt == out:
            break
        out = nxt
    return out
