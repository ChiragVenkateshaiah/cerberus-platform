"""Findings of the Rust differential oracle on the ledger money and row rules (ADR 0049, 20.11d).

Each test names a case the oracle (agents/tests/test_diff_core_rs.py) found where the shipped
Python differed from its own docstring or from a strict reading of it. Each test here now passes:
the fix landed in the same PR, and the xfail mark was removed. F1 (2026-12-27) is the header case.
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


@pytest.mark.parametrize(
    "schema",
    ["3.0", "3e0", "30e-1", "0.3e1", "3.00000000000000000001"],
)
def test_a_header_with_a_float_schema_equal_to_3_is_refused(schema):
    header = '{"ledger_header": "cerberus-ai-spend", "schema": ' + schema + "}"
    with pytest.raises(CallRefused) as caught:
        ledger._parse(_file(header))
    assert caught.value.reason == "ledger_error"
