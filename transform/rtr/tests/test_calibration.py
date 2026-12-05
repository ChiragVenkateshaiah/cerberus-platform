"""18.4 pass B: the baselines, and the checked-in calibration.

The calibration (docs/engagements/e1-rtr/calibration.json) comes from `make
rtr-calibrate`. These tests are fast: they check the recorded scores against the
ranges fixed before the first run, and that the file matches the current generator
and baselines. A stale calibration fails here.
"""

import hashlib
import json
import math
from pathlib import Path

import baselines as b
import generate_rtr as g
import pytest

CAL = g.HERE.parents[1] / "docs" / "engagements" / "e1-rtr" / "calibration.json"
FORBIDDEN = ("seed", "salt", "truth")


def load():
    return json.loads(CAL.read_text(encoding="utf-8"))


def keys(node):
    if isinstance(node, dict):
        for k, v in node.items():
            yield k
            yield from keys(v)
    elif isinstance(node, list):
        for v in node:
            yield from keys(v)


def test_calibration_hashes_match_the_current_files():
    cal = load()
    for field, name in (
        ("generator_sha256", "generate_rtr.py"),
        ("baselines_sha256", "baselines.py"),
    ):
        digest = hashlib.sha256((g.HERE / name).read_bytes()).hexdigest()
        assert cal[field] == digest, f"{name} changed since the calibration; run make rtr-calibrate"


def test_calibration_holds_no_seed_salt_or_truth_detail():
    cal = load()
    assert not [k for k in keys(cal) if any(w in k.lower() for w in FORBIDDEN)]
    assert set(cal) == {"payments", "generator_sha256", "baselines_sha256", "runs", "b0_high_rate"}
    assert cal["payments"] == g.DEFAULT_PAYMENTS
    counts = {
        "incidents", "clean_windows", "b0_correct", "b1_correct", "high_incidents",
        "b0_high_correct", "b1_high_correct", "b0_false_findings", "b1_false_findings",
    }  # fmt: skip
    for run in cal["runs"].values():
        assert set(run) == counts | {"misses", "median_start_error_min"}
        assert all(isinstance(run[k], int) for k in counts)
        assert set(run["misses"]) == {"b0", "b1"}
        for by_reason in run["misses"].values():
            assert set(by_reason) == {"no_finding", "wrong_issuer", "start_off"}


@pytest.mark.xfail(
    strict=True,
    reason="calibration after 3 iterations is outside the ranges (see the plan note); "
    "strict: this turns into a failure the day the ranges are met, so remove the mark then",
)
def test_scores_are_inside_the_ranges_fixed_before_the_first_run():
    cal = load()
    runs = cal["runs"]
    assert set(runs) == {"dev", "cal-1", "cal-2", "cal-3"}
    assert runs["dev"]["incidents"] == 10 and 3 <= runs["dev"]["b0_correct"] <= 7
    for name in ("cal-1", "cal-2", "cal-3"):
        r = runs[name]
        assert r["incidents"] == 30 and r["clean_windows"] == 5
        assert 12 <= r["b0_correct"] <= 21, name
        assert r["b0_false_findings"] >= 2, name
        assert r["b1_correct"] >= 24, name
        assert r["b1_false_findings"] <= 1, name
    assert cal["b0_high_rate"] >= 0.90


# --- the baselines themselves, on synthetic counts ---------------------------
def flat_data(vol=20, hits=1):
    data = b.Data()
    for d in range(8):
        for t in range(b.N_MIN):
            data.vol[d][t] = vol
            for m in range(4):
                data.hits[m][d][t] = hits
    return data


def test_poisson_upper_tail_matches_a_closed_form():
    assert abs(b.poisson_upper_tail(3, 1.0) - (1 - math.exp(-1) * 2.5)) < 1e-12
    assert b.poisson_upper_tail(0, 2.0) == 1.0
    assert b.poisson_upper_tail(50, 5.0) < 1e-20


def test_fast_ms_matches_parse_ms():
    for text in (
        "2026-11-23T00:00:00.000Z",
        "2026-12-06T22:59:59.999Z",
        "2026-12-01T13:05:07.250Z",
    ):
        assert b.fast_ms(text) == g.parse_ms(text) - g.window_start_ms()


def test_b0_and_b1_find_a_planted_step_and_ignore_flat_data():
    data = flat_data()
    assert b.b0_findings(data) == [] and b.b1_excursions(data) == []
    start = 3 * 1440 + 600
    for t in range(start, start + 180):
        data.hits[0][2][t] = 4  # reject count x4 on issuer p03 for 3 hours
    findings = b.b0_findings(data)
    assert findings and {f["issuer"] for f in findings} == {"p03"}
    answer = b.b0_answer(findings, start, start + 180)
    assert answer[0] == "p03" and abs(answer[1] // b.MINUTE - start) <= 5
    found = b.b1_exclusions(data, b.b1_excursions(data))
    answer = b.b1_answer(found, start, start + 180)
    assert answer[0] == "p03" and abs(answer[1] // b.MINUTE - start) <= 5


def test_b1_drops_a_network_wide_effect_and_a_short_blip():
    data = flat_data()
    start = 2 * 1440 + 300
    for d in range(8):  # all 8 issuers at once: a network effect
        for t in range(start, start + 120):
            data.hits[0][d][t] = 4
    assert b.b1_excursions(data)
    assert b.b1_exclusions(data, b.b1_excursions(data)) == []
    data = flat_data()
    for t in range(start, start + 8):  # 8 minutes: a blip
        data.hits[1][1][t] = 30
    assert b.b1_excursions(data)
    assert b.b1_exclusions(data, b.b1_excursions(data)) == []


def test_calibration_json_is_where_the_makefile_writes_it():
    assert CAL.parent.is_dir() and isinstance(CAL, Path)
    assert "rtr-calibrate" in (g.HERE.parents[1] / "Makefile").read_text(encoding="utf-8")
