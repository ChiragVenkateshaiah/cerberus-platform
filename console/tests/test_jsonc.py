"""The JSONC parser of the server (ADR 0050 Amendment 2 D11.4). Standard library only.

The shared cases file is read by this test and by the client parser test, so both sides keep the
same rules. The depth limit (32) and the hostile inputs are tested here.
"""

import json
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "console"))
# ruff: noqa: E402  (the import below needs the console path)
from cerberus_investigator.jsonc import JsoncError, parse_jsonc

CASES = json.loads((REPO / "console" / "jsonc-fixtures" / "cases.json").read_text("utf-8"))["cases"]
CANARY = "CANARY-JSONC-5519"


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_the_shared_case_gives_the_same_answer(case):
    if case["ok"]:
        assert parse_jsonc(case["text"]) == case["value"]
    else:
        with pytest.raises(JsoncError):
            parse_jsonc(case["text"])


# ---- depth: 32 levels load, 33 are refused -------------------------------------------------


def test_32_nested_lists_load_and_33_are_refused():
    assert parse_jsonc("[" * 32 + "]" * 32) is not None
    with pytest.raises(JsoncError, match="deeper than 32"):
        parse_jsonc("[" * 33 + "]" * 33)


def test_32_levels_of_objects_and_lists_mixed_load_and_33_are_refused():
    inner = '{"a":' * 16 + "1" + "}" * 16  # 16 objects
    ok = "[" * 16 + inner + "]" * 16  # 16 lists and 16 objects: 32 levels
    assert parse_jsonc(ok) is not None
    bad = "[" + ok + "]"  # 33 levels
    with pytest.raises(JsoncError):
        parse_jsonc(bad)


def test_a_very_deep_text_is_refused_and_no_recursion_error_leaks():
    with pytest.raises(JsoncError):
        parse_jsonc("[" * 100000 + "]" * 100000)


# ---- hostile text --------------------------------------------------------------------------


@pytest.mark.parametrize("text", ['{"a":"\x00"}', '{"a":"\x1b[31m"}'])
def test_raw_control_bytes_in_a_string_are_refused(text):
    with pytest.raises(JsoncError):
        parse_jsonc(text)


def test_an_escaped_control_byte_loads_as_text_only():
    assert parse_jsonc('{"a":"\\u001b"}') == {"a": "\x1b"}


@pytest.mark.parametrize("text", ["{\uff02a\uff02:1}", '{"a":\u201c1\u201d}', '{"a":1\u3000}'])
def test_lookalike_quotes_and_spaces_are_refused(text):
    with pytest.raises(JsoncError):
        parse_jsonc(text)


def test_a_lone_surrogate_in_a_key_or_a_value_is_refused():
    with pytest.raises(JsoncError):
        parse_jsonc('{"\\ud800":1}')
    with pytest.raises(JsoncError):
        parse_jsonc('{"a":"\\udfff"}')


def test_a_surrogate_pair_escape_is_text_and_loads():
    assert parse_jsonc('{"a":"\\ud83d\\ude00"}') == {"a": "\U0001f600"}


@pytest.mark.parametrize("text", ['{"a":NaN}', '{"a":-Infinity}', '{"a":-1e999}', '{"a":1E400}'])
def test_non_finite_numbers_are_refused(text):
    with pytest.raises(JsoncError):
        parse_jsonc(text)


def test_a_huge_integer_text_is_refused_without_a_crash():
    with pytest.raises(JsoncError):
        parse_jsonc('{"a":' + "9" * 6000 + "}")


def test_the_proto_key_is_refused_at_any_depth():
    with pytest.raises(JsoncError):
        parse_jsonc('{"a":{"b":{"__proto__":1}}}')


def test_a_proto_key_by_escape_is_refused():
    with pytest.raises(JsoncError):
        parse_jsonc('{"\\u005f_proto__":1}')


def test_the_constructor_key_is_allowed():
    assert parse_jsonc('{"constructor":{"prototype":1}}') == {"constructor": {"prototype": 1}}


def test_a_comment_marker_inside_a_string_is_text():
    assert parse_jsonc('{"a":"/* x */ // y"} // z') == {"a": "/* x */ // y"}


def test_an_escaped_quote_does_not_end_a_string_early():
    assert parse_jsonc('{"a":"x\\" // not a comment"}') == {"a": 'x" // not a comment'}


def test_an_unterminated_string_is_refused():
    with pytest.raises(JsoncError):
        parse_jsonc('{"a":"x}')


def test_a_trailing_comma_before_a_comment_loads():
    assert parse_jsonc('{"a":[1, /* c */ ]}') == {"a": [1]}


def test_a_comma_alone_in_an_array_is_refused():
    with pytest.raises(JsoncError):
        parse_jsonc("[,]")


def test_a_line_comment_at_the_end_without_a_newline_loads():
    assert parse_jsonc('{"a":1}//end') == {"a": 1}


def test_the_text_of_an_error_is_fixed_and_holds_no_input():
    for text in (f'{{"a":"{CANARY}\n"}}', f"{CANARY}", f"{{'{CANARY}':1}}", "\ufeff" + CANARY):
        with pytest.raises(JsoncError) as info:
            parse_jsonc(text)
        assert CANARY not in str(info.value)


def test_a_non_text_input_is_refused():
    with pytest.raises(JsoncError):
        parse_jsonc(b'{"a":1}')  # type: ignore[arg-type]


def test_a_byte_order_mark_is_refused_and_the_text_after_it_is_not_read():
    with pytest.raises(JsoncError, match="byte order mark"):
        parse_jsonc("\ufeff{}")
