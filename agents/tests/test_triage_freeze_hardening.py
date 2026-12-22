"""The E1 freeze hardening, before the prompt freeze: the harness component (M2), the rules of
both model rows (M3), the region_reason field (M4), the ledger keys and the one-reserve check
(S1), the listed secondary row (S2) and the premium counted once (M6). Offline: tmp copies of the
hashed files, a fake ledger, no AWS, no network, no model."""

import json
import shutil

import pytest
from triage_helpers import GOOD_MODEL, freeze_root

from agent_eval import live
from triage import freeze, frozen, triage_loop, triage_report, triage_run, triage_score

REPO = freeze.ROOT
RUN = "frozen-synthetic"
DEV = "e1-dev-frozen"
SECONDARY = {
    **GOOD_MODEL,
    "row": "secondary",
    "profile_id": "us.vendor.second-v1:0",
    "model_id": "vendor.second-v1:0",
    "source_region": "us-east-1",
    "routed_regions": ["us-east-1", "us-west-2", "ca-central-1"],
    "price_in": 1.0,
    "price_out": 3.0,
    "premium": 0.1,
    "max_usd": 1.0,
    "region_reason": "owner reason text (test only)",
}


def with_(model, **over):
    return {**model, **over}


# ---- M2: the harness component -------------------------------------------------------------


def test_the_harness_files_are_sorted_existing_files_and_include_freeze_itself():
    files = list(freeze.HARNESS_FILES)
    assert files == sorted(files) and len(files) == len(set(files)) == 8
    for rel in files:
        assert (REPO / rel).is_file(), rel
    assert "agents/triage/freeze.py" in files


def test_harness_is_a_component_of_the_freeze_hash():
    assert "harness" in freeze.COMPONENTS and "harness" in freeze.HASH_KEYS
    doc = freeze.load()
    assert "harness" in doc["hashes"] and "harness" in freeze.COMPONENTS


def test_the_harness_hash_is_the_sorted_file_map_hash(tmp_path):
    root = freeze_root(tmp_path, models=[GOOD_MODEL])
    doc = freeze.compute(root, models=[GOOD_MODEL])
    rels = freeze.HARNESS_FILES
    per_file = {rel: freeze.sha((root / rel).read_bytes()) for rel in rels}
    assert doc["hashes"]["harness"] == freeze.sha(freeze.canon(per_file))
    assert {rel: doc["files"][rel] for rel in rels} == per_file


def test_the_committed_harness_hash_is_current():
    doc = freeze.load()
    fresh = freeze.compute(models=doc["models"], state=doc["state"])
    assert doc["hashes"]["harness"] == fresh["hashes"]["harness"]
    assert doc == fresh


# ---- M3 and M4: both model rows follow the same rules --------------------------------------

ROW_BREAKS = [
    ("profile_id", "global.vendor.model-v1:0"),
    ("profile_id", "eu.vendor.model-v1:0"),
    ("profile_id", "vendor.model-v1:0"),
    ("source_region", "us-west-2"),
    ("source_region", "eu-west-1"),
    ("routed_regions", []),
    ("routed_regions", ["eu-west-1"]),
    ("routed_regions", ["ca-central-1", "US-EAST-1"]),
    ("routed_regions", ["us-east-1", "ca-central"]),
]


@pytest.mark.parametrize("row", ["primary", "secondary"])
@pytest.mark.parametrize(("field", "bad"), ROW_BREAKS)
def test_a_bad_field_fails_in_either_row(tmp_path, row, field, bad):
    model = with_(GOOD_MODEL, row=row, **{field: bad})
    with pytest.raises(freeze.FreezeError):
        freeze.compute(freeze_root(tmp_path, models=[GOOD_MODEL]), models=[model])


def test_a_bad_primary_profile_fails_at_load_too(tmp_path):
    root = freeze_root(tmp_path, models=[GOOD_MODEL])
    doc = json.loads(freeze.path_of(root).read_text(encoding="utf-8"))
    doc["models"] = [with_(GOOD_MODEL, profile_id="global.vendor.model-v1:0")]
    freeze.path_of(root).write_text(freeze.dumps(doc), encoding="utf-8")
    with pytest.raises(freeze.FreezeError, match="us."):
        freeze.load(root)
    assert freeze.main(["--check"], root=root) == 2


def test_the_placeholder_row_is_still_a_valid_draft(tmp_path):
    root = freeze_root(tmp_path)  # the placeholder primary row
    assert freeze.check(root) == ("draft", [])


def test_an_unset_source_in_a_set_row_is_a_draft_placeholder_not_a_refusal(tmp_path):
    model = with_(GOOD_MODEL, source_region="UNSET")
    freeze.compute(freeze_root(tmp_path, models=[GOOD_MODEL]), models=[model])
    assert freeze.is_placeholder(model)


@pytest.mark.parametrize("reason", [None, "", "   "])
def test_a_us_east_1_row_needs_a_non_empty_reason(tmp_path, reason):
    model = with_(GOOD_MODEL, source_region="us-east-1", region_reason=reason)
    with pytest.raises(freeze.FreezeError, match="region_reason"):
        freeze.compute(freeze_root(tmp_path, models=[GOOD_MODEL]), models=[model])


def test_a_missing_reason_key_is_refused_by_the_row_key_check(tmp_path):
    model = {k: v for k, v in GOOD_MODEL.items() if k != "region_reason"}
    with pytest.raises(freeze.FreezeError, match="wrong keys"):
        freeze.compute(freeze_root(tmp_path, models=[GOOD_MODEL]), models=[model])


def test_a_us_east_1_placeholder_reason_passes_only_as_a_draft(tmp_path, capsys):
    model = with_(GOOD_MODEL, source_region="us-east-1", region_reason="UNSET")
    root = freeze_root(tmp_path, models=[model])  # a draft: allowed
    assert freeze.check(root) == ("draft", [])
    assert freeze.is_placeholder(model)
    assert freeze.main(["--freeze"], root=root) == 2  # a placeholder reason is refused
    assert "placeholder" in capsys.readouterr().err


def test_a_ca_central_1_row_has_an_optional_reason(tmp_path):
    for n, reason in enumerate((None, "")):
        model = with_(GOOD_MODEL, region_reason=reason)
        freeze.compute(freeze_root(tmp_path / str(n), models=[GOOD_MODEL]), models=[model])
    with pytest.raises(freeze.FreezeError, match="text or null"):
        freeze.compute(freeze_root(tmp_path / "bad", models=[GOOD_MODEL]),
                       models=[with_(GOOD_MODEL, region_reason=5)])  # fmt: skip


def test_a_us_east_1_row_with_a_real_reason_can_be_frozen(tmp_path):
    model = with_(
        GOOD_MODEL,
        source_region="us-east-1",
        routed_regions=["us-east-1", "ca-central-1"],
        region_reason="test reason text",
    )
    root = freeze_root(tmp_path, models=[model], state="frozen")
    assert freeze.check(root) == ("frozen", [])
    assert freeze.load(root)["models"][0]["region_reason"] == "test reason text"


def test_the_committed_file_names_no_real_reason_or_region():
    doc = freeze.load()
    for model in doc["models"]:
        assert model["region_reason"] == "UNSET"
        assert model["source_region"] == "UNSET" and model["routed_regions"] == []
    assert doc["state"] == "draft"


# ---- M6: the premium counted once --------------------------------------------------------


def test_the_ergo_row_cost_counts_the_premium_once():
    prices = live.Prices(price_in=1.0, price_out=3.0, premium=0.10)  # base prices, as recorded
    per_call = prices.cost(20_000, 1_500)
    base = (20_000 * 1.0 + 1_500 * 3.0) / 1_000_000
    assert base == pytest.approx(0.0245)
    assert per_call == pytest.approx(0.02695)  # base x 1.10, the premium once
    assert per_call != pytest.approx(base * 1.10 * 1.10)  # not the double premium 0.029645
    # the owner's bound: six calls, each at the full 20,000 in and 1,500 out
    assert 6 * per_call == pytest.approx(0.1617)
    # the reserve booked per window (the loop caps the whole investigation, not each call)
    assert triage_loop.MAX_CALLS == 6 and triage_loop.MAX_IN_TOKENS == 20_000
    assert triage_loop.MAX_OUT_TOKENS == 1_500
    assert triage_run.worst_case_usd(prices) == pytest.approx(0.02695)


# ---- S1: the ledger check in the report -------------------------------------------------------


@pytest.fixture
def report_home(tmp_path):
    home = tmp_path / "rh"
    for run in (RUN, DEV):
        (home / "e1-windows" / run).mkdir(parents=True)
        doc = json.loads((frozen.DIR / "windows.json").read_text(encoding="utf-8"))
        (home / "e1-windows" / run / "windows.json").write_text(
            json.dumps({**doc, "run_id": run}), encoding="utf-8"
        )
    target = home / "e1-answers" / RUN
    target.mkdir(parents=True)
    windows = json.loads((frozen.DIR / "windows.json").read_text())["windows"]
    for w in windows:
        shutil.copyfile(frozen.DIR / "records" / f"{w['id']}.json", target / f"{w['id']}.json")
    return home


def reserve(run, case, row=None, pass_=None):
    entry = {"date": "2026-12-20", "sweep_id": run, "case_id": case, "kind": "reserve",
             "cost_usd": 0.02695}  # fmt: skip
    if row is not None:
        entry["row"] = row
    if pass_ is not None:
        entry["pass"] = pass_
    return entry


def write_ledger(home, entries):
    path = live.default_ledger({live.HOME_ENV: str(home)})
    lines = [json.dumps({"ledger_header": "cerberus-ai-spend", "schema": 2})]
    lines += [json.dumps(e) for e in entries]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def report(home, root=None):
    return triage_report.run_report(
        RUN, frozen.DIR / "truth.json", frozen.DIR / "baselines.json", home, root
    )


def test_one_reserve_per_sealed_first_pass_window_passes(report_home):
    write_ledger(report_home, [reserve(RUN, "w01", "primary", "first"),
                               reserve(RUN, "w02", "primary", "first")])  # fmt: skip
    assert report(report_home)[0].startswith("# Triage agent eval")


def test_two_reserves_for_one_sealed_first_pass_window_refuse_the_report(report_home, capsys):
    write_ledger(report_home, [reserve(RUN, "w01", "primary", "first"),
                               reserve(RUN, "w01", "primary", "first")])  # fmt: skip
    with pytest.raises(triage_score.ScoreError, match="more than one reserve row"):
        report(report_home)
    code = triage_report.main(
        ["--run-id", RUN, "--truth", str(frozen.DIR / "truth.json")], home=report_home
    )
    assert code == 2 and "more than one reserve row" in capsys.readouterr().err


def test_a_dev_run_is_exempt_from_the_one_reserve_check(report_home):
    shutil.copytree(report_home / "e1-answers" / RUN, report_home / "e1-answers" / DEV)
    write_ledger(report_home, [reserve(DEV, "w01", "primary", "first")] * 3)
    md, _ = triage_report.run_report(
        DEV, frozen.DIR / "truth.json", frozen.DIR / "baselines.json", report_home
    )
    assert md.startswith("# Triage agent eval")


def test_the_same_window_on_both_rows_is_two_reserves_and_passes(report_home):
    write_ledger(report_home, [reserve(RUN, "w01", "primary", "first"),
                               reserve(RUN, "w01", "secondary", "first")])  # fmt: skip
    assert report(report_home)[0].startswith("# Triage agent eval")


def test_a_repeat_pass_reserve_is_not_a_first_pass_duplicate(report_home):
    write_ledger(report_home, [reserve(RUN, "w01", "primary", "first"),
                               reserve(RUN, "w01", "primary", "repeat")])  # fmt: skip
    assert report(report_home)[0].startswith("# Triage agent eval")


def test_a_legacy_reserve_without_the_new_keys_counts_as_primary_first(report_home):
    write_ledger(report_home, [reserve(RUN, "w01"), reserve(RUN, "w01", "primary", "first")])
    with pytest.raises(triage_score.ScoreError, match="more than one reserve row"):
        report(report_home)


def test_settle_rows_and_other_runs_are_not_counted(report_home):
    settle = {**reserve(RUN, "w01", "primary", "first"), "kind": "settle", "cost_usd": -0.01}
    write_ledger(report_home, [settle, settle, reserve("other-run", "w01", "primary", "first"),
                               reserve("other-run", "w01", "primary", "first")])  # fmt: skip
    assert report(report_home)[0].startswith("# Triage agent eval")


def test_a_bad_ledger_line_refuses_the_report(report_home):
    path = write_ledger(report_home, [])
    path.write_text(path.read_text(encoding="utf-8") + "{not json\n", encoding="utf-8")
    with pytest.raises(triage_score.ScoreError, match="bad line"):
        report(report_home)


# ---- S2: a listed secondary row is scored, with its missing windows as misses ------------------


def test_a_listed_secondary_with_no_records_is_scored_as_all_misses(report_home, tmp_path):
    root = freeze_root(tmp_path / "root", models=[GOOD_MODEL, SECONDARY])
    md, js = report(report_home, root)
    assert "## Row secondary" in md and "## Row primary" in md
    assert "Dropped:" not in md
    doc = json.loads(js)
    count = len(json.loads((frozen.DIR / "windows.json").read_text())["windows"])
    stopped = doc["secondary"]["agent_extra"]["stopped"]
    assert len(stopped) == count and {s["reason"] for s in stopped} == {"not_run"}
    assert doc["secondary"]["agent"]["correct"] == 0


def test_an_unlisted_secondary_with_no_records_stays_the_single_row_report(report_home, tmp_path):
    root = freeze_root(tmp_path / "root", models=[GOOD_MODEL])
    md, _ = report(report_home, root)
    assert md == triage_report.markdown(frozen.run(), f"run {RUN}")


def test_an_unreadable_frozen_file_refuses_the_report(report_home, tmp_path):
    empty = tmp_path / "no-frozen"
    empty.mkdir()
    with pytest.raises(triage_score.ScoreError, match="FROZEN.json"):
        report(report_home, empty)


# ---- the component names in the docs and the tag script -----------------------------------------


def test_the_agents_readme_lists_the_harness_component():
    text = (REPO / "agents" / "README.md").read_text(encoding="utf-8")
    assert "harness" in text and "region_reason" in text
