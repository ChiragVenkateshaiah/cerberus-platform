"""The windows file: strict reader, label-free writer, no width leak (plan 18.8)."""

import json
import sys
from pathlib import Path

import pytest

from triage import triage_windows as tw

RTR = Path(__file__).resolve().parents[2] / "transform" / "rtr"
if str(RTR) not in sys.path:
    sys.path.append(str(RTR))
import generate_rtr as g  # noqa: E402
import rtr_windows  # noqa: E402

DEV_TRUTH = Path.home() / g.TRUTH_SEALED_REL / g.DEV_RUN_ID / "truth.json"


def doc(**over):
    base = {
        "run_id": "r1",
        "windows": [
            {"id": "w01", "from": "2026-11-25T08:30Z", "to": "2026-11-25T12:30Z"},
            {"id": "w02", "from": "2026-11-26T08:30Z", "to": "2026-11-26T11:30Z"},
        ],
    }
    base.update(over)
    return base


def test_a_good_file_loads(tmp_path):
    path = tmp_path / "windows.json"
    path.write_text(json.dumps(doc()), encoding="utf-8")
    assert [w["id"] for w in tw.load_windows("r1", path=path)] == ["w01", "w02"]


@pytest.mark.parametrize(
    "bad",
    [
        {"run_id": "other"},
        {"windows": []},
        {
            "windows": [
                {
                    "id": "w01",
                    "from": "2026-11-25T08:30Z",
                    "to": "2026-11-25T12:30Z",
                    "kind": "clean",
                }
            ]
        },  # fmt: skip
        {"windows": [{"id": "inc-001", "from": "2026-11-25T08:30Z", "to": "2026-11-25T12:30Z"}]},
        {"windows": [{"id": "w01", "from": "later", "to": "2026-11-25T12:30Z"}]},
        {"windows": [{"id": "w01", "from": "2026-11-25T12:30Z", "to": "2026-11-25T08:30Z"}]},
        {"windows": [{"id": "w01", "from": "2026-11-25T08:30Z", "to": "2026-11-25T09:30Z"}] * 2},
        {"label": "x"},
    ],
)
def test_a_bad_file_is_refused(bad):
    with pytest.raises(tw.WindowsFileError):
        tw.parse_windows(doc(**bad), "r1")


def test_missing_or_unreadable_file_is_refused(tmp_path):
    with pytest.raises(tw.WindowsFileError):
        tw.load_windows("r1", path=tmp_path / "nope.json")
    (tmp_path / "bad.json").write_text("{", encoding="utf-8")
    with pytest.raises(tw.WindowsFileError):
        tw.load_windows("r1", path=tmp_path / "bad.json")
    with pytest.raises(tw.WindowsFileError):
        tw.windows_path("../x")


def test_default_path_follows_the_ai_home(tmp_path):
    assert tw.windows_path("r1", home=tmp_path) == tmp_path / "e1-windows" / "r1" / "windows.json"


def synthetic_truth(n_inc=30, n_clean=5):
    inc, clean = [], []
    for k in range(n_inc + n_clean):
        start = g.window_start_ms() + (k * 5 + 1) * 3_600_000
        hours = g.WINDOW_HOURS[k % 3]
        row = {"id": f"x-{k:03d}", "start": g.iso(start), "end": g.iso(start + hours * 3_600_000)}
        if k < n_inc:
            inc.append({**row, "issuer": "p01", "type": "reject_surge", "grade": "low"})
        else:
            clean.append({**row, "issuer": "p02"})
    return {"incidents": inc, "clean_windows": clean}


def test_the_writer_pads_shuffles_and_writes_no_label(tmp_path):
    truth = synthetic_truth()
    out = rtr_windows.build(truth, "r1")
    assert len(out["windows"]) == 35
    assert all(set(w) == {"id", "from", "to"} for w in out["windows"])
    assert [w["id"] for w in out["windows"]] == [f"w{n:02d}" for n in range(1, 36)]
    text = rtr_windows.dumps(out)
    for word in ("incident", "clean", "issuer", "grade", "type", "x-0"):
        assert word not in text
    # the order is a shuffle, not the time order, and it is reproducible
    froms = [w["from"] for w in out["windows"]]
    assert froms != sorted(froms)
    assert out == rtr_windows.build(truth, "r1")
    assert out != rtr_windows.build(truth, "r2")
    parsed = tw.parse_windows(out, "r1")
    assert len(parsed) == 35
    # padded by 60 minutes each side
    first = min(truth["incidents"] + truth["clean_windows"], key=lambda r: r["start"])
    assert min(froms) == rtr_windows._minute_text(g.parse_ms(first["start"]) - 3_600_000)


def test_write_is_idempotent_and_refuses_a_different_file(tmp_path):
    truth_path = tmp_path / "truth.json"
    truth_path.write_text(json.dumps(synthetic_truth()), encoding="utf-8")
    p1 = rtr_windows.write(truth_path, "r1", tmp_path / "out")
    p2 = rtr_windows.write(truth_path, "r1", tmp_path / "out")
    assert p1 == p2
    truth_path.write_text(json.dumps(synthetic_truth(29, 5)), encoding="utf-8")
    with pytest.raises(ValueError):
        rtr_windows.write(truth_path, "r1", tmp_path / "out")
    with pytest.raises(ValueError):
        rtr_windows.write(truth_path, "../r1", tmp_path / "out")


def test_the_generator_draws_clean_and_incident_widths_from_one_set():
    """The layout code gives clean and incident windows the same width choices (no leak)."""
    for mode in ("dev", "sealed"):
        for seed in ("a", "b", "c", "d"):
            layout = g.plan_layout(f"{seed}|run", g.PLAN[mode])
            by = {"clean": set(), "incident": set()}
            for w in layout["windows"]:
                kind = "clean" if w["kind"] == "clean" else "incident"
                by[kind].add((w["end"] - w["start"]) // 3_600_000)
            allowed = set(g.WINDOW_HOURS)
            assert by["clean"] <= allowed and by["incident"] <= allowed


@pytest.mark.skipif(not DEV_TRUTH.is_file(), reason="(U) the dev truth is absent on this machine")
def test_clean_window_width_does_not_leak_the_label_on_the_dev_truth():
    truth = json.loads(DEV_TRUTH.read_text(encoding="utf-8"))
    widths = {"clean": set(), "incident": set()}
    for kind, key in (("clean", "clean_windows"), ("incident", "incidents")):
        for row in truth[key]:
            widths[kind].add((g.parse_ms(row["end"]) - g.parse_ms(row["start"])) // 60_000)
    assert widths["clean"] <= widths["incident"]
    out = rtr_windows.build(truth, "e1-dev-001")
    assert all(set(w) == {"id", "from", "to"} for w in out["windows"])
