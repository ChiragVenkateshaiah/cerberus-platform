"""JSON with comments (JSONC) for the server config (ADR 0050 Amendment 2 D11.4).

Allowed: `//` and `/* */` comments (not nested) and trailing commas. Everything else is strict
JSON. Refused: a byte order mark, single quotes, unquoted keys, NaN, Infinity, a number that is
not finite, hex and leading zeros, a duplicate key (after escape decoding), the key `__proto__`,
a control character or raw newline in a string, a lone surrogate, text after the value, an
unterminated comment, and a value nested deeper than 32 levels.

The error text is fixed. It never holds the input text. The client has its own parser, and both
parsers read the same cases file (console/jsonc-fixtures/cases.json).
"""

import json
import math
import re

MAX_DEPTH = 32
FORBIDDEN_KEY = "__proto__"
BOM = "\ufeff"
_SURROGATE = re.compile("[\ud800-\udfff]")

NOT_TEXT = "the config is not text"
BAD_BOM = "a byte order mark is not allowed"
OPEN_COMMENT = "a block comment is not closed"
BAD_SYNTAX = "not valid JSONC"
BAD_TEXT = "a string holds a lone surrogate"
TOO_DEEP = "the value is nested deeper than 32 levels"


class JsoncError(ValueError):
    """The text is not valid JSONC. The message is fixed and holds no input text."""


def _refuse_constant(_name):
    raise ValueError("constant")


def _finite_float(text):
    value = float(text)
    if not math.isfinite(value):
        raise ValueError("not finite")
    return value


def _no_duplicates(pairs):
    out = {}
    for key, value in pairs:
        if key == FORBIDDEN_KEY or key in out or _SURROGATE.search(key):
            raise ValueError("key")
        out[key] = value
    return out


def _strip_comments(text: str) -> str:
    """The text with each comment replaced by one space. Strings are read as text."""
    out = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == '"':
            # copy the string, including an escaped character, up to its closing quote
            out.append(ch)
            i += 1
            while i < n and text[i] != '"':
                if text[i] == "\\" and i + 1 < n:
                    out.append(text[i : i + 2])
                    i += 2
                else:
                    out.append(text[i])
                    i += 1
            if i < n:
                out.append('"')
                i += 1
            continue
        if text.startswith("//", i):
            end = text.find("\n", i)
            i = n if end == -1 else end
            out.append(" ")
            continue
        if text.startswith("/*", i):
            end = text.find("*/", i + 2)
            if end == -1:
                raise JsoncError(OPEN_COMMENT)
            i = end + 2
            out.append(" ")
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _drop_trailing_commas(text: str) -> str:
    """The text with each comma removed that ends a list or an object (`[1,]`, `{"a":1,}`)."""
    out = []
    i = 0
    n = len(text)
    last = ""  # the last character outside a string and outside white space
    while i < n:
        ch = text[i]
        if ch == '"':
            out.append(ch)
            i += 1
            while i < n and text[i] != '"':
                if text[i] == "\\" and i + 1 < n:
                    out.append(text[i : i + 2])
                    i += 2
                else:
                    out.append(text[i])
                    i += 1
            if i < n:
                out.append('"')
                i += 1
            last = '"'
            continue
        if ch == ",":
            j = i + 1
            while j < n and text[j] in " \t\r\n":
                j += 1
            if j < n and text[j] in "]}" and last not in ("", "[", "{", ",", ":"):
                i += 1  # a trailing comma: dropped
                continue
        if not ch.isspace():
            last = ch
        out.append(ch)
        i += 1
    return "".join(out)


def _check_tree(value) -> None:
    """Refuse a lone surrogate in any string, and a container nested deeper than MAX_DEPTH."""
    stack = [(value, 1)]
    while stack:
        item, depth = stack.pop()
        if isinstance(item, str):
            if _SURROGATE.search(item):
                raise JsoncError(BAD_TEXT)
        elif isinstance(item, dict):
            if depth > MAX_DEPTH:
                raise JsoncError(TOO_DEEP)
            stack.extend((child, depth + 1) for child in item.values())
        elif isinstance(item, list):
            if depth > MAX_DEPTH:
                raise JsoncError(TOO_DEEP)
            stack.extend((child, depth + 1) for child in item)


def parse_jsonc(text: str) -> object:
    """The value of a JSONC text. Raises JsoncError (fixed message) for any refused text."""
    if not isinstance(text, str):
        raise JsoncError(NOT_TEXT)
    if text.startswith(BOM):
        raise JsoncError(BAD_BOM)
    try:
        stripped = _drop_trailing_commas(_strip_comments(text))
        value = json.loads(
            stripped,
            object_pairs_hook=_no_duplicates,
            parse_constant=_refuse_constant,
            parse_float=_finite_float,
        )
    except JsoncError:
        raise
    except (ValueError, RecursionError):
        raise JsoncError(BAD_SYNTAX) from None
    _check_tree(value)
    return value
