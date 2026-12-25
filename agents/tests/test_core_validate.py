"""The citation validator of cerberus_core: uncited claims and unknown cites are dropped."""

import copy

from cerberus_core.validate import validate_claims

EVIDENCE = ["c1-1", "c1-2", "c2-1"]


def test_a_claim_with_known_cites_is_kept():
    """A claim whose every cite is an evidence id is kept."""
    claim = {"text": "The run failed.", "cites": ["c1-1", "c2-1"]}
    kept, dropped = validate_claims([claim], EVIDENCE)
    assert kept == [claim]
    assert dropped == []


def test_a_claim_with_no_cite_is_dropped():
    """A claim with an empty cite list is dropped."""
    claim = {"text": "No source.", "cites": []}
    kept, dropped = validate_claims([claim], EVIDENCE)
    assert kept == []
    assert dropped == [claim]


def test_a_claim_with_an_unknown_cite_is_dropped():
    """One cite that is not an evidence id drops the whole claim."""
    claim = {"text": "Mixed.", "cites": ["c1-1", "c9-9"]}
    kept, dropped = validate_claims([claim], EVIDENCE)
    assert kept == []
    assert dropped == [claim]


def test_a_claim_without_a_cites_key_is_dropped():
    """A claim with no cites key at all is dropped."""
    claim = {"text": "Missing key."}
    assert validate_claims([claim], EVIDENCE) == ([], [claim])


def test_a_non_list_cite_value_is_dropped():
    """A cite given as a bare string (not a list) is dropped."""
    claim = {"text": "Bare.", "cites": "c1-1"}
    assert validate_claims([claim], EVIDENCE) == ([], [claim])


def test_a_claim_without_text_or_not_a_mapping_is_dropped():
    """A claim with no text, or a value that is not a mapping, is dropped."""
    no_text = {"cites": ["c1-1"]}
    not_a_map = ["c1-1"]
    kept, dropped = validate_claims([no_text, not_a_map], EVIDENCE)
    assert kept == []
    assert dropped == [no_text, not_a_map]


def test_a_non_string_cite_is_dropped():
    """A cite that is not a string (even one equal to an id after a cast) is dropped."""
    claim = {"text": "Number.", "cites": [1]}
    assert validate_claims([claim], ["1"]) == ([], [claim])


def test_order_is_kept_and_the_inputs_are_not_changed():
    """Kept and dropped claims keep the input order; the input list is not changed."""
    claims = [
        {"text": "a", "cites": ["c1-1"]},
        {"text": "b", "cites": []},
        {"text": "c", "cites": ["c2-1"]},
        {"text": "d", "cites": ["zz"]},
    ]
    before = copy.deepcopy(claims)
    kept, dropped = validate_claims(claims, EVIDENCE)
    assert [c["text"] for c in kept] == ["a", "c"]
    assert [c["text"] for c in dropped] == ["b", "d"]
    assert claims == before


def test_an_empty_list_gives_two_empty_lists():
    """No claims give no kept and no dropped claims."""
    assert validate_claims([], EVIDENCE) == ([], [])
