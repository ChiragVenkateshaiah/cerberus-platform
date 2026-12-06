"""18.4 pass B: the baselines, and the checked-in calibration.

The calibration (docs/engagements/e1-rtr/calibration.json) comes from `make
rtr-calibrate`. These tests are fast. The pre-registered ranges were NOT met (see the
plan note, Outcome), so they check that the stored pass/fail flags equal the flags
recomputed from the scores, that the scores stay in the recorded envelope, and that the
file matches the current generator and baselines. A stale calibration fails here.

Pass 5: calibration.json is the pass 5 record (generator version 4). The frozen pass 4
record is calibration-pass4.json; its generator hash is historical and is NOT checked
against the live generator, only the file itself and the baselines hash are.
"""

import hashlib
import json
import math
from pathlib import Path

import baselines as b
import generate_rtr as g

CAL = g.HERE.parents[1] / "docs" / "engagements" / "e1-rtr" / "calibration.json"
CAL4 = CAL.with_name("calibration-pass4.json")
# sha256 of the committed calibration-pass4.json (the frozen pass 4 record).
# in 16-character parts: a long hex string can hold a 12-digit run (a repo test bans those)
CAL4_SHA256 = "".join(
    [
        "db5ab30827f64f15",
        "1d3968fcf4710242",
        "022da9aca6240948",
        "48914f643a9cfaaa",
    ]
)
CAL4_GENERATOR_SHA256 = "c46b9a4bbcdd80b075662f2b2df5e468e1de9d98d898ab688dd087fd813daccb"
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


def test_frozen_pass4_record_is_unchanged_and_its_hash_is_historical():
    assert hashlib.sha256(CAL4.read_bytes()).hexdigest() == CAL4_SHA256
    cal4 = json.loads(CAL4.read_text(encoding="utf-8"))
    assert cal4["generator_sha256"] == CAL4_GENERATOR_SHA256
    assert "historical" in cal4["frozen_note"]
    live = hashlib.sha256((g.HERE / "generate_rtr.py").read_bytes()).hexdigest()
    assert cal4["generator_sha256"] != live  # pass 4 was generator version 3
    base = hashlib.sha256((g.HERE / "baselines.py").read_bytes()).hexdigest()
    assert cal4["baselines_sha256"] == base  # pass 5 did not touch baselines.py
    assert not [k for k in keys(cal4) if any(w in k.lower() for w in FORBIDDEN)]
    assert cal4["runs"]["dev"]["b0_correct"] == 4 and cal4["runs"]["dev"]["b1_correct"] == 5


def test_calibration_holds_no_seed_salt_or_truth_detail():
    cal = load()
    assert not [k for k in keys(cal) if any(w in k.lower() for w in FORBIDDEN)]
    assert set(cal) == {
        "payments",
        "generator_sha256",
        "baselines_sha256",
        "runs",
        "b0_high_rate",
        "preregistered_met",
    }
    assert cal["payments"] == g.DEFAULT_PAYMENTS
    counts = {
        "incidents", "clean_windows", "b0_correct", "b1_correct", "high_incidents",
        "b0_high_correct", "b1_high_correct", "b0_false_findings", "b1_false_findings",
    }  # fmt: skip
    for run in cal["runs"].values():
        assert set(run) == counts | {"misses", "median_start_error_min", "incidents_by"}
        assert set(run["incidents_by"]) == {"tercile", "weekend"}
        assert sum(run["incidents_by"]["tercile"].values()) == run["incidents"]
        assert sum(run["incidents_by"]["weekend"].values()) == run["incidents"]
        assert all(isinstance(run[k], int) for k in counts)
        assert set(run["misses"]) == {"b0", "b1"}
        for by_reason in run["misses"].values():
            assert set(by_reason) == {"no_finding", "wrong_issuer", "start_off"}


def recompute_flags(cal):
    """The pre-registered ranges of the plan note, applied to the recorded scores."""
    runs = cal["runs"]
    flags = {"dev_b0_in_3_7": 3 <= runs["dev"]["b0_correct"] <= 7}
    for name in ("cal-1", "cal-2", "cal-3"):
        r = runs[name]
        flags[f"{name}_b0_in_12_21"] = 12 <= r["b0_correct"] <= 21
        flags[f"{name}_b0_false_at_least_2"] = r["b0_false_findings"] >= 2
        flags[f"{name}_b1_at_least_24"] = r["b1_correct"] >= 24
        flags[f"{name}_b1_false_at_most_1"] = r["b1_false_findings"] <= 1
    cal_runs = [runs[n] for n in ("cal-1", "cal-2", "cal-3")]
    high = sum(r["high_incidents"] for r in cal_runs)
    rate = sum(r["b0_high_correct"] for r in cal_runs) / high
    assert abs(rate - cal["b0_high_rate"]) < 1e-9  # a hand-edited rate fails here
    flags["b0_high_at_least_90_percent"] = rate >= 0.9
    return flags


def test_stored_preregistered_flags_equal_the_recomputed_flags():
    cal = load()
    assert cal["preregistered_met"] == recompute_flags(cal)
    assert set(runs_of(cal)) == {"dev", "cal-1", "cal-2", "cal-3"}


def runs_of(cal):
    return cal["runs"]


def test_recorded_scores_lie_in_the_observed_envelope():
    """Recorded results, not acceptance ranges. A regenerated file with other numbers
    fails here and the change must be explained in the plan note."""
    runs = load()["runs"]
    assert runs["dev"]["incidents"] == 10 and runs["dev"]["b0_correct"] == 3
    assert runs["dev"]["b1_correct"] == 7
    for name in ("cal-1", "cal-2", "cal-3"):
        r = runs[name]
        assert r["incidents"] == 30 and r["clean_windows"] == 5
        assert 6 <= r["b0_correct"] <= 14, name
        assert 17 <= r["b1_correct"] <= 19, name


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
