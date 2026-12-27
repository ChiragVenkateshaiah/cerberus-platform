"""Findings of the Rust differential oracle on the ledger money and row rules (ADR 0049, 20.11d).

Each test names a case the oracle (agents/tests/test_diff_core_rs.py) found where the shipped
Python differs from its own docstring or from a strict reading of it. Python wins (ADR 0049 D7):
the oracle is pinned to the Python behaviour, and the test here is xfail(strict) until the owner
and a reviewer decide a fix. When the fix lands, the xfail turns into a pass and strict mode
fails the run, so the mark gets removed in the same PR.
"""

import json

import pytest

from cerberus_core import ledger
from cerberus_core.errors import CallRefused

_ROW = json.dumps(
    {
        "kind": "reserve",
        "cost_usd": "0.010000",
        "date": "2026-12-10",
        "session": "s",
        "turn": 1,
        "model": "m",
        "source_region": "ca-central-1",
        "region_reason": "confirmed",
    },
    sort_keys=True,
)


def _file(header: str) -> bytes:
    return (header + "\n" + _ROW + "\n").encode("utf-8")


def test_the_schema_3_header_parses():
    """Control: the exact header is accepted, so the xfail cases below fail for one reason."""
    assert len(ledger._parse(_file(json.dumps(ledger.HEADER)))) == 1


@pytest.mark.xfail(
    strict=True,
    reason="oracle finding F1 (2026-12-27): _parse compares the parsed header with ==, so "
    '"schema": 3.0 equals 3 and is accepted. The module docstring says the header must equal '
    "HEADER exactly. Low severity: the same user can write a valid header anyway.",
)
@pytest.mark.parametrize(
    "schema",
    ["3.0", "3e0", "30e-1", "0.3e1", "3.00000000000000000001"],
)
def test_a_header_with_a_float_schema_equal_to_3_is_refused(schema):
    header = '{"ledger_header": "cerberus-ai-spend", "schema": ' + schema + "}"
    with pytest.raises(CallRefused) as caught:
        ledger._parse(_file(header))
    assert caught.value.reason == "ledger_error"
