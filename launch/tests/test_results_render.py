"""results_render.py against the synthetic fixtures: no AWS, no network."""

# ruff: noqa: E501 -- long expected strings read better on one line.

import re
import shutil
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
LAUNCH = HERE.parent
FIXTURES = HERE / "fixtures" / "synthetic"
sys.path.insert(0, str(LAUNCH))

import results_render as rr  # noqa: E402

RUN12 = re.compile(r"(?<!\d)\d{12}(?!\d)")
EXPECTED = {
    "release-window.svg",
    "isp-heatmap.svg",
    "cache-offload.svg",
    "ttfb.svg",
    "cost.svg",
    "scale.svg",
    "launch-day-results.md",
}


@pytest.fixture
def fx(tmp_path):
    root = tmp_path / "fx"
    shutil.copytree(FIXTURES, root)
    return root


def render(fx: Path, out: Path):
    ctx = rr.build_context(fx / "runs", fx / "ledger.jsonl", fx / "extracts", fx / "baseline.json")
    paths = rr.render(ctx, out / "doc" / "launch-day-results.md", out / "img")
    return {p.name: p for p in paths}


def test_exact_output_file_set(fx, tmp_path):
    out = render(fx, tmp_path / "o")
    assert set(out) == EXPECTED
    written = {p.name for p in (tmp_path / "o").rglob("*") if p.is_file()}
    assert written == EXPECTED


def test_stable_bytes(fx, tmp_path):
    a = render(fx, tmp_path / "a")
    b = render(fx, tmp_path / "b")
    for name in EXPECTED:
        assert a[name].read_bytes() == b[name].read_bytes(), name


def test_titles_are_takeaways_and_synthetic_is_labelled(fx, tmp_path):
    out = render(fx, tmp_path)
    title = lambda name: re.search(r"<title>([^<]*)", out[name].read_text()).group(1)  # noqa: E731
    assert title("release-window.svg").startswith("804 licences granted across 3 release zones")
    assert "Modelled:" in title("isp-heatmap.svg")
    assert "87.1%" in title("cache-offload.svg")
    assert "two clocks" in title("ttfb.svg")
    assert "within the $25 stop rule" in title("cost.svg")
    assert "of the 33,030 Gbps" in title("scale.svg")
    assert "synthetic telemetry" in out["release-window.svg"].read_text()
    assert "modelled" in out["isp-heatmap.svg"].read_text()
    assert "single metro, 50 virtual clients" in out["cache-offload.svg"].read_text().lower()
    assert "one region; 33.03 Tbps is a total exchange peak" in out["scale.svg"].read_text()
    assert "T0" in out["release-window.svg"].read_text()


def test_cache_ratio_is_request_based_and_hold_only(fx):
    rows = rr.load_extracts(fx / "extracts")["rows"]["cdn_class"]
    runs = rr.load_runs(fx / "runs")
    facts = rr.cache_facts(rows, runs)
    assert facts["holds"] == ["synthetic-bcd"]  # Run A is not a HOLD run: left out
    # SEA build: 1100 hits of 1100 + 20 + 80
    assert facts["ratios"][("SEA", "build")] == pytest.approx(1100 / 1200)
    hits = 1100 + 450 + 250 + 650 + 180 + 70
    looked = sum(1200 + 500 + 300 + 800 + 200 + 100 for _ in [0])
    assert facts["overall"] == pytest.approx(hits / looked)


def test_missing_cdn_extracts_read_not_measured(fx, tmp_path):
    for name in ("cdn_run", "cdn_minute", "cdn_class"):
        (fx / "extracts" / f"{name}.csv").unlink()
    out = render(fx, tmp_path)
    assert "Cache hit ratio: not measured" in out["cache-offload.svg"].read_text()
    assert (
        "Measured peak Gbps against the 33,030 Gbps exchange peak: not measured"
        in out["scale.svg"].read_text()
    )
    doc = out["launch-day-results.md"].read_text()
    assert "cache offload is not measured" in doc
    assert "Edge TTFB per POP: not measured" in doc
    assert "synthetic-bcd" in doc  # the rest still renders


def test_no_hold_run_means_cache_not_measured(fx, tmp_path):
    path = fx / "runs" / "synthetic-bcd" / "run.json"
    path.write_text(path.read_text().replace('"hold": true', '"hold": false'))
    out = render(fx, tmp_path)
    assert "Cache hit ratio: not measured" in out["cache-offload.svg"].read_text()


def test_null_k6_requests_is_not_measured(fx, tmp_path):
    path = fx / "runs" / "synthetic-a" / "run.json"
    path.write_text(path.read_text().replace('"k6_requests": 12', '"k6_requests": null'))
    doc = render(fx, tmp_path)["launch-day-results.md"].read_text()
    row = next(
        line
        for line in doc.splitlines()
        if line.startswith("| `synthetic-a`") and "2026-11-27T10:00" in line
    )
    assert "| not measured | 4 |" in row


def test_no_cost_json_is_not_measured(fx, tmp_path):
    (fx / "extracts" / "cost.json").unlink()
    out = render(fx, tmp_path)
    assert "Launch spend against Cost Explorer: not measured" in out["cost.svg"].read_text()
    doc = out["launch-day-results.md"].read_text()
    assert "Attributable spend (November Usage minus the baseline) not measured of $25" in doc
    assert "Account total not measured of $40: not measured" in doc


def test_epoch_ms_converted_to_iso_utc(fx, tmp_path):
    doc = render(fx, tmp_path)["launch-day-results.md"].read_text()
    assert "2026-11-27T10:00:00Z" in doc and "2026-11-28T11:00:00Z" in doc
    assert not re.search(r"\b\d{13}\b", doc)
    assert rr.iso(0) == rr.NM and rr.iso("x") == rr.NM


def test_doc_notes_curl_requests_and_source_tags(fx, tmp_path):
    doc = render(fx, tmp_path)["launch-day-results.md"].read_text()
    assert "curl" in doc and "Run A" in doc and "a few lines higher" in doc
    assert "[extracts/release_window.csv]" in doc and "[extracts/cdn_class.csv" in doc


def test_ttfb_panels_use_p50_then_med(fx):
    runs = rr.load_runs(fx / "runs")
    metrics = runs["synthetic-a"]["results"]["a-0"]["metrics"]
    assert rr.p50(metrics, "http_req_waiting") == 42
    assert rr.p50({"w": {"med": 7}}, "w") == 7
    assert rr.p99({"w": {"med": 7}}, "w") is None
    facts = rr.ttfb_facts(runs, rr.load_extracts(fx / "extracts")["rows"]["cdn_run"])
    assert facts["server"]["run"] == "synthetic-bcd"
    assert [c["probe"] for c in facts["client"]] == [(None, None), (95, 340)]


def test_scale_peak_is_gbps_of_busiest_minute(fx):
    peak = rr.measured_peak(rr.load_extracts(fx / "extracts")["rows"]["cdn_minute"])
    assert peak["gbps"] == pytest.approx(1260 * 8 / 60 / 1000)
    assert peak["run"] == "synthetic-bcd" and peak["minute"] == "2026-11-28 10:09"


def test_empty_inputs_render_without_error(tmp_path):
    ctx = rr.build_context(tmp_path / "r", tmp_path / "l", tmp_path / "e", tmp_path / "b")
    out = rr.render(ctx, tmp_path / "doc" / "d.md", tmp_path / "img")
    assert {p.name for p in out} == (EXPECTED - {"launch-day-results.md"}) | {"d.md"}
    assert "not measured" in (tmp_path / "doc" / "d.md").read_text()


def test_no_12_digit_runs_in_outputs_or_fixtures(fx, tmp_path):
    render(fx, tmp_path / "o")
    files = [p for p in (tmp_path / "o").rglob("*") if p.is_file()]
    files += [p for p in FIXTURES.rglob("*") if p.is_file()]
    assert files
    for path in files:
        assert not RUN12.search(path.read_text()), path.name


def test_window_files_are_windows_not_k6_summaries(fx):
    run = rr.load_runs(fx / "runs")["synthetic-bcd"]
    assert sorted(run["results"]) == ["b-0", "c-0", "d-0"]  # no "d-0.window" summary
    assert run["windows"] == {
        "d-0": (1795862000000, 1795862600000),
        "d-1": (1795862700000, 1795862760000),
    }
    (fx / "runs" / "synthetic-bcd" / "results" / "d-1.window.json").write_text(
        '{"run":"d-1","start_ms":"x","end_ms":1}'
    )
    assert "d-1" not in rr.load_runs(fx / "runs")["synthetic-bcd"]["windows"]


def test_run_d_cold_and_warm_hit_ratios(fx, tmp_path):
    facts = rr.subrun_facts(
        rr.load_extracts(fx / "extracts")["rows"]["cdn_subrun"], rr.load_runs(fx / "runs")
    )
    assert facts["cold"]["ratio"] == pytest.approx(100 / 150)
    assert facts["warm"]["ratio"] == pytest.approx(49 / 50)
    out = render(fx, tmp_path)
    svg = out["cache-offload.svg"].read_text()
    assert "cold (d-0)" in svg and "66.7%" in svg and "warm (d-1)" in svg and "98.0%" in svg
    doc = out["launch-day-results.md"].read_text()
    assert "Cold 66.7%, warm 98.0% [extracts/cdn_subrun.csv]." in doc
    assert "| `synthetic-bcd` | d-0 | 2026-" in doc


def test_missing_subrun_extract_reads_not_measured(fx, tmp_path):
    (fx / "extracts" / "cdn_subrun.csv").unlink()
    out = render(fx, tmp_path)
    assert "not measured" in out["cache-offload.svg"].read_text()
    assert "Run D cold against warm: not measured" in out["launch-day-results.md"].read_text()
    assert "87.1%" in re.search(r"<title>([^<]*)", out["cache-offload.svg"].read_text()).group(1)


def test_doc_shows_planned_budget_k6_and_cloudwatch_bytes_with_the_quota_statement(fx, tmp_path):
    doc = render(fx, tmp_path)["launch-day-results.md"].read_text()
    row = next(
        line for line in doc.splitlines() if line.startswith("| `synthetic-bcd`") and "GB" in line
    )
    assert "25.000 GB" in row and "30.000 GB" in row and "24.000 GB" in row
    assert "CloudWatch BytesDownloaded [run.json]" in doc
    assert "of the nftables quota 30.000 GB: within the quota (nft also counts" in doc
    # Run A has no CloudWatch value in its record
    arow = next(
        line for line in doc.splitlines() if line.startswith("| `synthetic-a`") and "GB" in line
    )
    assert arow.rstrip().endswith("| not measured |")


def test_null_cloudwatch_and_no_summaries_are_not_measured(fx, tmp_path):
    path = fx / "runs" / "synthetic-bcd" / "run.json"
    path.write_text(
        path.read_text().replace(
            '"cloudwatch_bytes_downloaded": 24000000000', '"cloudwatch_bytes_downloaded": null'
        )
    )
    for p in (fx / "runs" / "synthetic-a" / "results").glob("*.json"):
        p.unlink()
    doc = render(fx, tmp_path)["launch-day-results.md"].read_text()
    brow = next(
        line for line in doc.splitlines() if line.startswith("| `synthetic-bcd`") and "GB" in line
    )
    assert brow.rstrip().endswith("| not measured |")
    assert "`synthetic-a`: nftables quota comparison not measured" in doc


def test_isp_peak_facts_read_the_fixture_row(fx):
    rows = rr.load_extracts(fx / "extracts")["rows"]
    peak = rr.isp_peak_facts(rows["isp_peak"])
    assert peak == {
        "top": "synthetic-isp-a",
        "top_peak": 2.5,
        "top_minute": "2026-11-19 00:20",
        "total_peak": 5.7,
        "total_minute": "2026-11-19 00:20",
    }
    assert rr.isp_peak_facts(None) is None and rr.isp_peak_facts([]) is None
    assert rr.isp_peak_facts([{**rows["isp_peak"][0], "top_gbps": "x"}]) is None


def test_doc_prints_the_exact_busiest_isp_and_minute(fx, tmp_path):
    doc = render(fx, tmp_path)["launch-day-results.md"].read_text()
    assert "Busiest ISP: synthetic-isp-a at 2.50 Gbps, 2026-11-19 00:20 UTC" in doc
    assert "all ISPs together peak at 5.70 Gbps [extracts/isp_peak.csv]" in doc
    assert "The heatmap shows the highest minute of each hour [extracts/isp_hour.csv]." in doc


def test_hourly_peaks_agree_with_the_exact_peak(fx):
    rows = rr.load_extracts(fx / "extracts")["rows"]
    hourly = rr.isp_facts(rows["isp_hour"])
    peak = rr.isp_peak_facts(rows["isp_peak"])
    assert max(hourly["peaks"].values()) == peak["top_peak"]
    assert max(hourly["peaks"], key=hourly["peaks"].get) == peak["top"]


def test_missing_isp_peak_reads_not_measured_and_heatmap_renders(fx, tmp_path):
    (fx / "extracts" / "isp_peak.csv").unlink()
    out = render(fx, tmp_path)
    doc = out["launch-day-results.md"].read_text()
    assert "Busiest ISP: not measured" in doc
    svg = out["isp-heatmap.svg"].read_text()
    assert "Modelled: hourly peak Gbps per ISP" in svg and "modelled" in svg


def doc_of(fx, tmp_path):
    return render(fx, tmp_path)["launch-day-results.md"].read_text()


def test_scale_prints_one_minute_and_ten_second_peaks_with_their_labels(fx, tmp_path):
    doc = doc_of(fx, tmp_path)
    assert "highest one-minute average 0.17 Gbps (synthetic-bcd at 2026-11-28 10:09 UTC)" in doc
    assert "highest 10-second average 1.5 Gbps from T0 [release-window.json]" in doc


def test_missing_release_window_reads_not_measured_and_renders(fx, tmp_path):
    (fx / "runs" / "synthetic-bcd" / "release-window.json").unlink()
    doc = doc_of(fx, tmp_path)
    assert "highest 10-second average not measured Gbps" in doc
    assert "edge hit ratio not measured [release-window.json]" in doc
    assert "highest one-minute average 0.17 Gbps" in doc


@pytest.mark.parametrize(
    "body",
    [
        '["peak_gbps", 1]',
        '{"peak_gbps": "15.3", "edge_hit_pct": "96"}',
        '{"peak_gbps": -1, "edge_hit_pct": -5}',
        '{"peak_gbps": NaN, "edge_hit_pct": NaN}',
        '{"peak_gbps": true, "edge_hit_pct": 150}',
        "{not json",
    ],
)
def test_hostile_release_window_reads_not_measured(fx, tmp_path, body):
    (fx / "runs" / "synthetic-bcd" / "release-window.json").write_text(body)
    doc = doc_of(fx, tmp_path)
    assert "highest 10-second average not measured Gbps" in doc
    assert "edge hit ratio not measured [release-window.json]" in doc


def test_release_window_prints_no_free_text(fx, tmp_path):
    (fx / "runs" / "synthetic-bcd" / "release-window.json").write_text(
        '{"peak_gbps": 2, "edge_hit_pct": 50, "note": "HOSTILE-TEXT"}'
    )
    assert "HOSTILE-TEXT" not in doc_of(fx, tmp_path)


def test_function_answered_count_is_derived_from_the_subrun_extract(fx, tmp_path):
    doc = doc_of(fx, tmp_path)
    # c-0 row: 1100 requests, 80 hits, 0 refresh hits, 20 misses
    assert (
        "Run C: about 1,000 of its requests are licence checks answered by the edge Function "
        "[extracts/cdn_subrun.csv]; the ratio above covers only its chunk requests (Hit, RefreshHit, Miss). "
        "Whole session, all chunk requests: edge hit ratio 96.5% [release-window.json]." in doc
    )
    (fx / "extracts" / "cdn_subrun.csv").unlink()
    assert "Run C: about not measured of its requests" in doc_of(fx, tmp_path / "x")


@pytest.mark.parametrize(
    "row",
    [
        {"requests": "10", "hits": "8", "refresh_hits": "0", "origin_misses": "5"},
        {"requests": "abc", "hits": "1", "refresh_hits": "0", "origin_misses": "1"},
        {"requests": "-5", "hits": "1", "refresh_hits": "0", "origin_misses": "0"},
    ],
)
def test_function_answered_guards_bad_c0_rows(fx, tmp_path, row):
    runs = rr.load_runs(fx / "runs")
    rows = [{"run_id": "synthetic-bcd", "sub_run": "c-0", **row}]
    assert rr.function_answered(rows, runs) is None
    assert "Run C: about not measured of its requests" in rr.licence_note(None, 96.5)


def test_scale_says_modelled_peak_vs_target_and_names_source(fx, tmp_path):
    doc = doc_of(fx, tmp_path)
    modelled = rr.isp_peak_facts(rr.load_extracts(fx / "extracts")["rows"]["isp_peak"])[
        "total_peak"
    ]
    over = (modelled / rr.TARGET_GBPS - 1) * 100
    word = "over" if over > 0 else "under"
    assert (
        f"The synthetic model peaks about {abs(over):.1f}% {word} the target figure and is not a measurement."
        in doc
    )
    assert "[docs/plans/2026-11-25-launch-day.md, section 2, R2]" in doc
    assert "launch plan figure" not in doc


def test_ttfb_note_names_the_summary_picked(fx, tmp_path):
    runs = rr.load_runs(fx / "runs")
    facts = rr.ttfb_facts(runs, [])
    picked = {c["run"]: c["from"] for c in facts["client"]}
    doc = doc_of(fx, tmp_path)
    for run, name in picked.items():
        assert f"`{run}`: {name}" in doc


def test_cost_day_is_counted_from_the_ledger(fx, tmp_path):
    entries = rr.load_ledger(fx / "ledger.jsonl")
    assert entries["synthetic-bcd"]["at"] == "2026-11-28T09:50:00Z"
    dated = {k: {**v, "date": rr.ledger_day(v)} for k, v in entries.items()}
    read = rr.cost_read(dated, {"daily": []}, None)
    notes = {r["run_id"]: (r["date"], r["ce_day_note"]) for r in read["per_run"]}
    assert notes["synthetic-bcd"] == ("2026-11-28", "not separable (2 runs that day)")
    assert notes["synthetic-a"][1] == "no Cost Explorer row yet"


def test_unit_costs_print_three_decimals(fx, tmp_path):
    doc = doc_of(fx, tmp_path)
    assert re.search(r"\| Per GB \| \$\d+\.\d{3} \|", doc)
    assert re.search(r"\| Per million events \| \$\d+\.\d{3} \|", doc)
