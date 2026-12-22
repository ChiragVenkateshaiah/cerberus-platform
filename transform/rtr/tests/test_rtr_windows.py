"""18.8: the windows writer (rtr_windows.py) gives ids and times only, no label."""

import json

import generate_rtr as g
import pytest
import rtr_windows


def truth(n_inc=6, n_clean=2):
    inc, clean = [], []
    for k in range(n_inc + n_clean):
        start = g.window_start_ms() + (k * 5 + 1) * 3_600_000
        row = {"id": f"x-{k}", "start": g.iso(start), "end": g.iso(start + 3 * 3_600_000)}
        if k < n_inc:
            inc.append({**row, "issuer": "p01", "type": "reject_surge", "grade": "low"})
        else:
            clean.append({**row, "issuer": "p02"})
    return {"incidents": inc, "clean_windows": clean}


def test_windows_hold_only_id_from_and_to_and_are_padded_by_60_minutes():
    t = truth()
    out = rtr_windows.build(t, "r1")
    assert all(set(w) == {"id", "from", "to"} for w in out["windows"])
    assert len(out["windows"]) == 8

    def ms(text):
        return g.parse_now(text[:16] + ":00Z")

    spans = {(ms(w["to"]) - ms(w["from"])) // 60_000 for w in out["windows"]}
    assert spans == {3 * 60 + 120}
    text = rtr_windows.dumps(out)
    for word in ("issuer", "grade", "clean", "incident", "type"):
        assert word not in text


def test_order_is_a_reproducible_shuffle_keyed_by_the_run_id():
    t = truth()
    assert rtr_windows.build(t, "r1") == rtr_windows.build(t, "r1")
    assert rtr_windows.build(t, "r1") != rtr_windows.build(t, "r2")


def test_write_refuses_a_bad_run_id_and_a_different_existing_file(tmp_path):
    path = tmp_path / "truth.json"
    path.write_text(json.dumps(truth()), encoding="utf-8")
    first = rtr_windows.write(path, "r1", tmp_path / "out")
    assert first.is_file() and rtr_windows.write(path, "r1", tmp_path / "out") == first
    path.write_text(json.dumps(truth(5, 2)), encoding="utf-8")
    with pytest.raises(ValueError):
        rtr_windows.write(path, "r1", tmp_path / "out")
    with pytest.raises(ValueError):
        rtr_windows.write(path, "../r1", tmp_path / "out")


def test_duplicate_truth_ids_are_refused():
    t = truth()
    t["clean_windows"][0]["id"] = t["incidents"][0]["id"]
    with pytest.raises(ValueError):
        rtr_windows.build(t, "r1")
