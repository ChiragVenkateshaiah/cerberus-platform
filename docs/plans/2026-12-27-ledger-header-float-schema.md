# Triage note: the ledger header accepts a float schema (finding F1)

Date: 2026-12-27. Status: fixed in this PR (2026-12-30; the owner closed the open items on 2026-12-30). This note is not a decision record.

Fix: `_header_ok` in `agents/cerberus_core/ledger.py` checks the type of each header value, so
`3.0`, `3e0`, `30e-1`, `0.3e1`, `3.00000000000000000001` and `true` are refused as `ledger_error`.
The Rust `parse` op in `rust/cerberus-core/src/ledger.rs` refuses a float schema the same way.
`ledger_reset.py` already checks `type(schema) is int`, so it needed no change.

Found by: the Rust differential oracle, slice 20.11d (ADR 0049). Class under ADR 0049 D6: a Python
looseness. Python wins (D7), so the oracle is pinned to the Python behaviour and passes.

## The finding

`agents/cerberus_core/ledger.py::_parse` checks the header line with this test:

```
json.loads(lines[0], object_pairs_hook=_no_duplicate_keys) != HEADER
```

`HEADER` is `{"ledger_header": "cerberus-ai-spend", "schema": 3}`. In Python, `3.0 == 3` is true, so
a header with a float schema that equals 3 passes. The module docstring says: "The header must equal
HEADER exactly".

Exact failing inputs (the whole first line of a ledger file, each followed by a valid row):

- `{"ledger_header": "cerberus-ai-spend", "schema": 3.0}`
- `{"ledger_header": "cerberus-ai-spend", "schema": 3e0}`
- `{"ledger_header": "cerberus-ai-spend", "schema": 30e-1}`
- `{"ledger_header": "cerberus-ai-spend", "schema": 0.3e1}`
- `{"ledger_header": "cerberus-ai-spend", "schema": 3.00000000000000000001}`

Each is accepted by `_parse`. Expected: a refusal with the reason `ledger_error`. The same applies to
any header value, but `schema` is the only number in the header. `true` is not accepted (`True == 3`
is false), and the string `"3"` is refused.

## Proposed fix (needs a decision)

Make the header comparison type strict. Two options:

1. Compare `type(v) is type(h)` for every header value, as well as `==`. Short, and it keeps the
   current parser.
2. Compare the canonical JSON text of the parsed header with the canonical JSON text of `HEADER`
   (`json.dumps(..., sort_keys=True)`). A float `3.0` then gives `3.0` and not `3`.

Option 2 reads closest to the docstring. Either option needs the same test list below.

## Risk

Low. Only the same user can write a ledger file (rows 4 and 45 of the threat model). A header with a
float schema carries no new meaning, and the rows after it are checked as before. The money core
writes its own header with `json.dumps(HEADER)`, so a real file never has this form. The fix could
refuse a file that an older tool or an owner edit wrote with `3.0`; no such writer is known.

## Tests that would flip

The five parameters of `agents/tests/test_hunt_money_oracle.py::test_a_header_with_a_float_schema_equal_to_3_is_refused`
(`3.0`, `3e0`, `30e-1`, `0.3e1`, `3.00000000000000000001`). They are `xfail(strict=True)` now. When the
fix lands, strict mode fails the run until the mark is removed in the same PR. The control test
`test_the_schema_3_header_parses` must keep passing.

The Rust side (`rust/cerberus-core/src/ledger.rs`) must change in the same PR, so that the oracle
matches the fixed Python: its header comparison is "like Python `==`" today (README of the crate,
"Money and rows"). Header cases in `rust/cerberus-core/corpus/money.jsonl` and the harness header
list need the new expected result.

## Review

`agents/cerberus_core/ledger.py` is the money core. The fix needs a Sonnet security review before it
merges. The lane that found F1 did not edit the core, on purpose.
