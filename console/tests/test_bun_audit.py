"""The bun-audit collector and its counts file (lane D). Offline: no network, no registry.

The sample report below is hand-made. Its package names and advisory ids are invented, and they
must never reach the counts file. The collector that runs bun is tested in
orchestration/test_bun_audit_collect.py.
"""

import json

import pytest

from cerberus_landing import bun_audit, security
from cerberus_landing.showcase import ShowcaseError

KEY = b"test-key-0123456789-0123456789-ab"  # a fixed test key, never a real one
WHEN = "2026-12-19T09:00:00Z"
GHSA = "GHSA-cfgh-2345-6789"
SAMPLE = {
    "made-up-pkg": [
        {
            "id": 1,
            "url": f"https://github.com/advisories/{GHSA}",
            "title": "RAW SCANNER TITLE",
            "severity": "high",
            "vulnerable_versions": "<1.0.0",
        },
        {"id": 2, "url": "https://x/y", "title": "RAW", "severity": "moderate"},
    ],
    "other-pkg": [{"id": 3, "severity": "critical"}, {"id": 4, "severity": "strange"}],
}
SAMPLE_TEXT = json.dumps(SAMPLE)


def test_clean_report_is_ran_with_zero_counts():
    doc = bun_audit.summarize("{}", 0, "1.5.0", WHEN)
    assert doc["ran"] is True and doc["exit_code"] == 0
    assert doc["counts"] == dict.fromkeys(security.SEVERITY_KEYS, 0)
    assert doc["dropped"] == 0 and doc["version"] == "1.5.0" and doc["date"] == WHEN
    security.parse_bun_counts(doc)


def test_findings_are_counted_by_severity_and_exit_one_is_a_result():
    doc = bun_audit.summarize(SAMPLE_TEXT, 1, "1.5.0", WHEN)
    assert doc["ran"] is True and doc["exit_code"] == 1
    assert doc["counts"] == {"critical": 1, "high": 1, "medium": 1, "low": 0, "unknown": 1}
    security.parse_bun_counts(doc)


def test_the_counts_file_holds_no_package_name_advisory_id_title_or_url():
    text = json.dumps(bun_audit.summarize(SAMPLE_TEXT, 1, "1.5.0", WHEN))
    for raw in ("made-up-pkg", "other-pkg", GHSA, "RAW", "https://", "advisories"):
        assert raw not in text


def test_a_list_entry_that_is_not_an_object_is_dropped_and_counted():
    doc = bun_audit.summarize('{"pkg": [5, {"severity": "low"}]}', 1, "1.5.0", WHEN)
    assert doc["dropped"] == 1 and doc["counts"]["low"] == 1


@pytest.mark.parametrize(
    "text",
    [
        "not json",
        "[]",
        '"text"',
        '{"pkg": {"not": "a list"}}',
        "{" * 5000,  # too deep to parse: refused, not a crash
    ],
)
def test_bad_json_or_a_bad_shape_is_bad_output(text):
    doc = bun_audit.summarize(text, 1, "1.5.0", WHEN)
    assert doc == {"ran": False, "version": "1.5.0", "date": WHEN, "reason": "bad_output"}
    security.parse_bun_counts(doc)


def test_a_tool_missing_or_failed_is_ran_false_with_a_fixed_reason():
    doc = bun_audit.failed("unknown", WHEN, "missing")
    assert doc == {"ran": False, "version": "unknown", "date": WHEN, "reason": "missing"}
    security.parse_bun_counts(doc)


def test_an_exit_code_other_than_zero_or_one_is_a_failed_run():
    doc = bun_audit.summarize(SAMPLE_TEXT, 2, "1.5.0", WHEN)
    assert doc["ran"] is False and doc["reason"] == "failed"
    assert "exit_code" not in doc


def test_the_counts_file_is_refused_by_the_parser_when_hand_edited():
    good = bun_audit.summarize("{}", 0, "1.5.0", WHEN)
    bad_cases = [
        {**good, "extra": "x"},
        {**good, "version": "../etc"},
        {**good, "date": "yesterday"},
        {**good, "exit_code": 2},
        {**good, "counts": {**good["counts"], "high": -1}},
        {**good, "counts": {**good["counts"], "high": 9999}},
        {**good, "counts": {"critical": 0}},
        {"ran": False, "version": "1.5.0", "date": WHEN, "reason": "because"},
        {"ran": False, "version": "1.5.0", "date": WHEN, "reason": "missing", "exit_code": 0},
        {"ran": "yes", "version": "1.5.0", "date": WHEN},
        [],
    ]
    for bad in bad_cases:
        with pytest.raises(ShowcaseError):
            security.parse_bun_counts(bad)


def test_a_bun_run_adds_count_rows_to_the_snapshot_and_passes_the_gate():
    counts = bun_audit.summarize(SAMPLE_TEXT, 1, "1.5.0", WHEN)
    doc = security.build(
        commit_sha="0123456789abcdef0123456789abcdef01234567",
        generated_at=WHEN,
        id_key=KEY,
        bun_audit=counts,
    )
    bun = next(t for t in doc["tools"] if t["name"] == "bun-audit")
    assert bun == {
        "name": "bun-audit",
        "version": "1.5.0",
        "ran": True,
        "exit_code": 1,
        "reason": None,
    }
    rows = [f for f in doc["findings"] if f["tool"] == "bun-audit"]
    assert len(rows) == 4 and all(f["state"] == "open" and f["package"] is None for f in rows)
    assert doc["counts"]["open_critical"] == 1 and doc["counts"]["open_medium"] == 1
    assert "made-up-pkg" not in json.dumps(doc) and GHSA not in json.dumps(doc)


def test_a_bun_run_that_failed_is_ran_false_with_its_reason():
    doc = security.build(
        commit_sha="0123456789abcdef0123456789abcdef01234567",
        generated_at=WHEN,
        id_key=KEY,
        bun_audit=bun_audit.failed("unknown", WHEN, "missing"),
    )
    bun = next(t for t in doc["tools"] if t["name"] == "bun-audit")
    assert bun["ran"] is False and bun["reason"] == "missing" and bun["exit_code"] is None
    assert doc["counts"]["total"] == 0


def test_a_repeated_package_name_is_bad_output():
    text = '{"pkg": [{"severity": "low"}], "pkg": [{"severity": "critical"}]}'
    doc = bun_audit.summarize(text, 1, "1.5.0", WHEN)
    assert doc == {"ran": False, "version": "1.5.0", "date": WHEN, "reason": "bad_output"}


def test_exit_zero_with_findings_is_bad_output():
    doc = bun_audit.summarize(SAMPLE_TEXT, 0, "1.5.0", WHEN)
    assert doc["ran"] is False and doc["reason"] == "bad_output"


def test_exit_one_with_no_findings_and_no_dropped_entries_is_bad_output():
    doc = bun_audit.summarize("{}", 1, "1.5.0", WHEN)
    assert doc["ran"] is False and doc["reason"] == "bad_output"


def test_exit_one_with_only_dropped_entries_is_a_result():
    doc = bun_audit.summarize('{"pkg": [5]}', 1, "1.5.0", WHEN)
    assert doc["ran"] is True and doc["dropped"] == 1 and set(doc["counts"].values()) == {0}


def _counts_file(**over):
    good = bun_audit.summarize("{}", 0, "1.5.0", WHEN)
    return {**good, **over}


def test_an_impossible_calendar_date_is_refused():
    for date in ("2026-99-99T00:00:00Z", "2026-02-30T10:00:00Z", "2026-12-19T25:00:00Z"):
        with pytest.raises(ShowcaseError):
            security.parse_bun_counts(_counts_file(date=date))
    security.parse_bun_counts(_counts_file(date="2026-12-19T23:59:59Z"))


@pytest.mark.parametrize("value", [True, False, 1.0, -0.0, 10**9, security.MAX_FINDINGS + 1])
def test_a_count_that_is_a_bool_a_float_or_huge_is_refused(value):
    counts = {**bun_audit.summarize("{}", 0, "1.5.0", WHEN)["counts"], "high": value}
    with pytest.raises(ShowcaseError):
        security.parse_bun_counts(_counts_file(counts=counts))


def test_a_total_over_the_cap_is_refused():
    counts = dict.fromkeys(security.SEVERITY_KEYS, security.MAX_FINDINGS)
    with pytest.raises(ShowcaseError):
        security.parse_bun_counts(_counts_file(exit_code=1, counts=counts))
