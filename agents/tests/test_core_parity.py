"""Parity of cerberus_core masking with the console's redact (plan 20.2).

The console's redact is loaded by file path inside the test only. The agents package never
imports the console at run time.
"""

import importlib.util
import json
import re
from pathlib import Path

import pytest
from hostile import DATA_STRINGS

from cerberus_core.masking import mask

REPO = Path(__file__).resolve().parents[2]
REDACT_FILE = REPO / "console" / "cerberus_live_check" / "redact.py"
PARITY_FIXTURE = REPO / "console" / "tests" / "fixtures" / "sanitize_parity.json"


def _load_redact():
    spec = importlib.util.spec_from_file_location("console_redact_for_parity", REDACT_FILE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.redact


redact = _load_redact()

# Strings from console/tests/test_live_check.py (the redaction cases), copied as test data.
LIVE_CHECK_CASES = [
    "https://d111abc.cloudfront.net/x",
    "account 123456789012 here",
    "pool us-east-1_AbC123xyz",
    "tok eyJhbGciOi.eyJzdWIiOi.sig_-x end",
    "sub 123e4567-e89b-12d3-a456-426614174000.",
    "?code=abc123&state=xyz",
    "client_id=7abc&redirect_uri=https://x/y",
    "https://d111abc.cloudfront.net/?code=a&state=b 123456789012 us-east-1_Pool1 x",
]

# A detector for the new classes, written here. A string that matches none of these is a
# string with no new class; for it, mask must equal redact exactly.
NEW_CLASS_HINTS = [
    re.compile(r"AKIA|ASIA"),
    re.compile(r"(?i)aws_secret"),
    re.compile(r"(?i)password|passwd|pwd|secret|token|api_key|apikey|authorization"),
    re.compile(r"(?i)bearer"),
    re.compile(r"://[^\s/]*@"),
    re.compile(r"[0-9]{4}-[0-9]{4}-[0-9]{4}"),
    re.compile(r"arn:"),
    re.compile(r"PRIVATE KEY"),
    re.compile(r"@"),
    re.compile(r"[A-Za-z0-9+/]{40}"),
    re.compile(r"[A-Za-z0-9+/_\-]{100}"),
    re.compile(r"ghp_|sk-|xox"),
]


def _holds_new_class(text: str) -> bool:
    return any(hint.search(text) for hint in NEW_CLASS_HINTS)


def _corpus():
    fixture = json.loads(PARITY_FIXTURE.read_text(encoding="utf-8"))
    strings = [case["input"] for case in fixture]
    strings += list(DATA_STRINGS)
    strings += LIVE_CHECK_CASES
    return strings


CORPUS = _corpus()


def test_the_corpus_is_large_enough_to_mean_something():
    """The parity corpus has at least 60 strings and some of them hold no new class."""
    assert len(CORPUS) >= 60
    assert len(PLAIN_CORPUS) >= 30


PLAIN_CORPUS = [s for s in CORPUS if not _holds_new_class(redact(s))]


@pytest.mark.parametrize("text", PLAIN_CORPUS, ids=lambda s: repr(s)[:40])
def test_mask_equals_redact_when_no_new_class_is_present(text):
    """For a corpus string with no new class, mask gives exactly the console's redact."""
    assert mask(text) == redact(text)


@pytest.mark.parametrize("text", CORPUS, ids=lambda s: repr(s)[:40])
def test_mask_of_redact_equals_mask(text):
    """Masking the redacted text gives the same as masking the text: the rules agree."""
    assert mask(redact(text)) == mask(text)


@pytest.mark.parametrize("text", CORPUS, ids=lambda s: repr(s)[:40])
def test_mask_is_idempotent_on_the_corpus(text):
    """Masking twice gives the same text as masking once, on every corpus string."""
    once = mask(text)
    assert mask(once) == once


@pytest.mark.parametrize("text", LIVE_CHECK_CASES)
def test_the_live_check_redactions_are_kept_by_mask(text):
    """The redaction placeholders of the live check come through mask unchanged."""
    expected = redact(text)
    assert mask(expected) == expected
