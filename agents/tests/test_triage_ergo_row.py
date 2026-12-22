"""The second model row (ADR 0032 amendment 2026-12-07, 18.8 PR C step E). Offline: tmp copies of
the hashed files, scripted clients, no AWS, no network."""

import json
from datetime import UTC, datetime

import pytest
from triage_helpers import (
    GOOD_MODEL,
    RESULT,
    ScriptedClient,
    answer_turn,
    freeze_root,
    good_answer,
    impls,
    tool_use_turn,
)

from agent_eval import live
from triage import (
    freeze,
    frozen,
    triage_loop,
    triage_report,
    triage_run,
    triage_score,
    triage_windows,
)

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
JAN = datetime(2027, 1, 5, 12, 0, tzinfo=UTC)
DEV, SEALED = "e1-dev-r1", "r1"
SECONDARY = {
    "row": "secondary",
    "profile_id": "us.vendor.second-v1:0",
    "model_id": "vendor.second-v1:0",
    "source_region": "us-east-1",
    "routed_regions": ["us-east-1", "us-west-2", "ca-central-1"],
    "price_in": 1.0,
    "price_out": 3.0,
    "premium": 0.1,
    "max_usd": 1.0,
    "region_reason": "test reason for the us-east-1 fallback row",
}
WINDOWS = [
    {"id": f"w{n:02d}", "from": f"2026-11-{24 + n}T08:30Z", "to": f"2026-11-{24 + n}T12:30Z"}
    for n in range(1, 7)
]
SEC = ["--row", "secondary"]
PRICES = ["--price-in", "1", "--price-out", "3", "--premium", "0.1"]  # the Ergo planner values
LIVE = ["--live", "--max-usd", "0.25", "--profile-id", SECONDARY["profile_id"],
        "--region", SECONDARY["source_region"]]  # fmt: skip


@pytest.fixture
def home(tmp_path):
    for run in (DEV, SEALED):
        (tmp_path / "e1-windows" / run).mkdir(parents=True)
        doc = {"run_id": run, "windows": WINDOWS}
        (tmp_path / "e1-windows" / run / "windows.json").write_text(json.dumps(doc))
    return tmp_path


def turns(n, heavy=False):
    """n investigations. `heavy` uses almost the whole token budget, so the cost is near the
    worst case and the run cap can bind."""
    out = []
    for _ in range(n):
        last = answer_turn(good_answer(), tokens=(18_900, 1_400) if heavy else (1_500, 120))
        out += [tool_use_turn(("series", {})), last]
    return out


def run_main(home, *argv, n=0, run=DEV, root=None, clock=NOW, heavy=False):
    client = ScriptedClient(turns(n, heavy))
    code = triage_run.main(
        ["--run-id", run, *argv],
        client_factory=lambda pid, region, role: client,
        tools_factory=lambda run_id: triage_loop.bind_tools(run_id, impls(RESULT)),
        env={live.HOME_ENV: str(home)},
        now=lambda: clock,
        root=root,
    )
    return code, client


def clean(home, client):
    assert client.calls == []
    assert not (home / live.LEDGER_NAME).exists() and not (home / "e1-answers").exists()


def frozen_root(tmp_path, models):
    return freeze_root(tmp_path / "root", models=models, state="frozen")


# ---- the freeze gate for the row -----------------------------------------------------------


def test_a_row_not_listed_in_frozen_json_is_refused_after_the_freeze(home, tmp_path, capsys):
    root = frozen_root(tmp_path, [GOOD_MODEL])  # only the primary row
    code, client = run_main(home, *SEC, *LIVE, "--init-ledger", run=SEALED, root=root)
    assert code == 2 and "not listed in FROZEN.json" in capsys.readouterr().err
    clean(home, client)


def test_a_secondary_profile_or_region_that_is_not_the_row_entry_is_refused(home, tmp_path, capsys):
    root = frozen_root(tmp_path, [GOOD_MODEL, SECONDARY])
    for profile, region in (
        (GOOD_MODEL["profile_id"], GOOD_MODEL["source_region"]),  # the primary entry
        ("us.vendor.other-v1:0", SECONDARY["source_region"]),
        (SECONDARY["profile_id"], "ca-central-1"),
    ):
        args = ["--live", "--max-usd", "0.25", "--profile-id", profile, "--region", region,
                "--init-ledger"]  # fmt: skip
        code, client = run_main(home, *SEC, *args, run=SEALED, root=root)
        assert code == 2 and "not the frozen one" in capsys.readouterr().err
        clean(home, client)


def test_the_secondary_row_passes_the_gate_when_listed_and_the_primary_is_unchanged(home, tmp_path):
    root = frozen_root(tmp_path, [GOOD_MODEL, SECONDARY])
    code, client = run_main(home, *SEC, *LIVE, "--init-ledger", n=6, run=SEALED, root=root)
    assert code == 0 and len(client.calls) == 12
    base = home / "e1-answers" / SEALED
    assert len(list((base / "row-secondary").glob("w*.json"))) == 6
    assert list(base.glob("w*.json")) == []  # nothing in the primary folder
    primary = ["--live", "--max-usd", "0.25", "--profile-id", GOOD_MODEL["profile_id"],
               "--region", GOOD_MODEL["source_region"]]  # fmt: skip
    code, client = run_main(home, *primary, n=6, run=SEALED, root=root)
    assert code == 0 and len(list(base.glob("w*.json"))) == 6  # the primary folder, as before
    assert triage_run.answers_dir(SEALED, {live.HOME_ENV: str(home)}) == base


def test_the_secondary_row_refuses_repeat_and_a_cap_above_one_dollar(home, tmp_path, capsys):
    root = frozen_root(tmp_path, [GOOD_MODEL, SECONDARY])
    code, client = run_main(home, *SEC, "--repeat", *LIVE, "--init-ledger", root=root)
    assert code == 2 and "--repeat is refused for the secondary row" in capsys.readouterr().err
    clean(home, client)
    high = ["--live", "--max-usd", "1.5", "--allow-higher-cap", "--profile-id",
            SECONDARY["profile_id"], "--region", SECONDARY["source_region"]]  # fmt: skip
    code, client = run_main(home, *SEC, *high, "--init-ledger", root=root)
    assert code == 2 and "above $1.00 is refused for the secondary row" in capsys.readouterr().err
    clean(home, client)
    assert run_main(home, *SEC, "--max-usd", "1.5", "--allow-higher-cap")[0] == 2  # dry run too
    assert run_main(home, *SEC, "--max-usd", "1.0", "--allow-higher-cap", *PRICES)[0] == 0


def test_the_secondary_row_refuses_limit_on_a_sealed_id(home, tmp_path, capsys):
    root = frozen_root(tmp_path, [GOOD_MODEL, SECONDARY])
    code, client = run_main(home, *SEC, "--limit", "2", *LIVE, "--init-ledger",
                            run=SEALED, root=root)  # fmt: skip
    assert code == 2 and "e1-dev-* run ids only" in capsys.readouterr().err
    clean(home, client)


def test_the_ergo_smoke_on_dev_windows_is_allowed_before_the_freeze(home, tmp_path, capsys):
    root = freeze_root(tmp_path / "root")  # a draft, with placeholders and no secondary row
    code, client = run_main(
        home, *SEC, *LIVE, *PRICES, "--init-ledger", "--limit", "2", n=2, root=root
    )
    out = capsys.readouterr().out
    assert code == 0 and "freeze: state draft" in out and len(client.calls) == 4
    assert len(list((home / "e1-answers" / DEV / "row-secondary").glob("w*.json"))) == 2
    assert not list((home / "e1-answers" / DEV).glob("w*.json"))


def test_a_dry_run_of_the_secondary_row_prints_the_row_and_the_freeze_status(home, capsys):
    assert run_main(home, *SEC, *PRICES)[0] == 0
    out = capsys.readouterr().out
    assert "row: secondary" in out and "freeze: " in out and "to run now: 6" in out


def test_a_stopped_secondary_row_is_a_miss_for_each_window_that_never_ran():
    report = frozen.run()
    windows = json.loads((frozen.DIR / "windows.json").read_text())["windows"]
    records = triage_score.load_records(frozen.DIR / "records", [w["id"] for w in windows])
    kept = {w["id"]: records[w["id"]] for w in windows[:3]}
    filled = triage_report.fill_missing(kept, windows, triage_run.make_record)
    assert set(filled) == {w["id"] for w in windows}
    gone = [w["id"] for w in windows[3:]]
    assert all(filled[w]["status"] == "stopped" and filled[w]["stop_reason"] == "not_run"
               for w in gone)  # fmt: skip
    base = json.loads((frozen.DIR / "baselines.json").read_text())
    truth = triage_score.load_truth(frozen.DIR / "truth.json")
    scored = triage_score.score(truth, windows, filled, base["b0_findings"], base["survivors"])
    assert {s["window"] for s in scored["agent_extra"]["stopped"]} >= set(gone)
    assert scored["agent"]["correct"] <= report["agent"]["correct"]


# ---- the freeze file rules for the row secondary -------------------------------------------


def test_the_committed_file_still_passes_the_check_and_its_hashes_are_the_same():
    assert freeze.check() == ("draft", [])
    doc = freeze.load()
    assert [m["row"] for m in doc["models"]] == ["primary"]
    assert doc["hashes"]["models"] == freeze.sha(freeze.canon(doc["models"]))


def test_a_primary_only_file_hashes_as_before(tmp_path):
    root = freeze_root(tmp_path, models=[GOOD_MODEL])
    models_hash = freeze.compute(root, models=[GOOD_MODEL])["hashes"]["models"]
    assert models_hash == freeze.sha(freeze.canon([GOOD_MODEL]))  # the list, nothing added


def test_adding_a_valid_secondary_row_changes_only_models_and_freeze_hash(tmp_path):
    root = freeze_root(tmp_path, models=[GOOD_MODEL])
    one = freeze.compute(root, models=[GOOD_MODEL])
    two = freeze.compute(root, models=[GOOD_MODEL, SECONDARY])
    diff = {k for k in freeze.HASH_KEYS if one["hashes"][k] != two["hashes"][k]}
    assert diff == {"models", "freeze_hash"} and one["files"] == two["files"]
    freeze.write(two, root)
    assert freeze.main(["--check"], root=root) == 0


@pytest.mark.parametrize(
    "over",
    [
        {"profile_id": "global.vendor.second-v1:0"},
        {"profile_id": "eu.vendor.second-v1:0"},
        {"source_region": "eu-west-1"},
        {"source_region": "us-west-2"},
        {"routed_regions": ["us-east-1", "eu-west-1"]},
        {"routed_regions": ["ap-southeast-2"]},
        {"routed_regions": ["us-east-1x"]},
        {"routed_regions": ["us-east-1\n"]},
        {"routed_regions": [7]},
        {"max_usd": 1.01},
        {"max_usd": 0},
        {"price_in": "1"},
    ],
    ids=lambda d: "-".join(f"{k}={v!r}" for k, v in d.items()),
)
def test_a_bad_secondary_row_is_refused_by_check_regen_and_freeze(tmp_path, over, capsys):
    root = freeze_root(tmp_path, models=[GOOD_MODEL])
    bad = {**SECONDARY, **over}
    with pytest.raises(freeze.FreezeError):
        freeze.compute(root, models=[GOOD_MODEL, bad])
    path = freeze.path_of(root)
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["models"] = [GOOD_MODEL, bad]
    path.write_text(freeze.dumps(doc), encoding="utf-8")
    for flag in ("--check", "--regen", "--freeze"):
        assert freeze.main([flag], root=root) == 2
    assert "secondary" in capsys.readouterr().err


def test_freeze_refuses_a_placeholder_in_the_secondary_row(tmp_path, capsys):
    placeholder = freeze.placeholder_model("secondary")
    root = freeze_root(tmp_path, models=[GOOD_MODEL, placeholder])  # a draft may hold it
    assert freeze.main(["--check"], root=root) == 0
    assert freeze.main(["--freeze"], root=root) == 2
    assert "placeholder" in capsys.readouterr().err
    assert freeze.load(root)["state"] == "draft"
    half = {**SECONDARY, "max_usd": None}
    root2 = freeze_root(tmp_path / "b", models=[GOOD_MODEL, half])
    assert freeze.main(["--freeze"], root=root2) == 2


def test_a_hand_frozen_file_with_a_placeholder_secondary_row_is_refused_by_the_gate(
    home, tmp_path, capsys
):
    root = freeze_root(
        tmp_path / "root", models=[GOOD_MODEL, freeze.placeholder_model("secondary")]
    )
    path = freeze.path_of(root)
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["state"] = "frozen"
    path.write_text(freeze.dumps(doc), encoding="utf-8")
    args = ["--live", "--max-usd", "0.25", "--profile-id", "UNSET", "--region", "UNSET"]
    code, client = run_main(home, *SEC, *args, "--init-ledger", run=SEALED, root=root)
    assert code == 2
    clean(home, client)


# ---- the December ceiling -------------------------------------------------------------------


def test_ceiling_for_gives_three_dollars_for_december_2026_only():
    assert live.ceiling_for("2026-12") == 3.0
    assert live.ceiling_for("2027-01") == 2.0
    assert live.ceiling_for("2026-11") == 2.0 and live.ceiling_for("2027-12") == 2.0
    assert live.MONTHLY_CEILING_USD == 2.0


def book(home, date, cost):
    path = home / live.LEDGER_NAME
    if not path.exists():
        live.init_ledger(path)
    live.append_ledger(
        path, {"date": date, "sweep_id": "x", "case_id": "c", "kind": "reserve", "cost_usd": cost}
    )


def test_the_ledger_stops_a_reservation_above_the_december_ceiling(home):
    book(home, "2026-12-01", 2.5)  # above $2, under $3: December still has room
    code, client = run_main(home, *LIVE, "--limit", "1", n=1, clock=NOW)
    assert code == 0 and len(client.calls) == 2
    book(home, "2026-12-02", 0.47)  # about 2.97 booked: the next worst case breaks $3
    code, client = run_main(home, *LIVE, "--limit", "1", n=1, clock=NOW)
    assert code == 1 and client.calls == []


def test_the_ledger_stops_a_reservation_above_the_january_ceiling(home):
    book(home, "2026-12-01", 2.5)  # December spend does not count in January
    code, client = run_main(home, *LIVE, "--limit", "1", n=1, clock=JAN)
    assert code == 0 and len(client.calls) == 2
    book(home, "2027-01-02", 1.98)  # 1.98 + about 0.03 breaks $2
    code, client = run_main(home, *LIVE, "--limit", "1", n=1, clock=JAN)
    assert code == 1 and client.calls == []
    book(home, "2027-01-03", 1.0)
    code, client = run_main(home, *LIVE, "--limit", "1", n=1, clock=JAN)
    assert code == 2 and client.calls == []  # already above $2: refused before any call


def test_the_dry_run_shows_the_ceiling_of_the_month(home, capsys):
    run_main(home, clock=NOW)
    assert "monthly ceiling: $3.00" in capsys.readouterr().out
    run_main(home, clock=JAN)
    assert "monthly ceiling: $2.00" in capsys.readouterr().out


# ---- the two-row report --------------------------------------------------------------------

MODELS = [
    {**GOOD_MODEL, "model_id": "vendor.model-v1:0"},
    SECONDARY,
]


def test_the_two_row_report_has_the_labels_and_the_disclosure_and_no_transcript():
    report = frozen.run()
    win = {**report, "bar": {**report["bar"], "applicable": True, "passed": True}}
    lose = {**report, "bar": {**report["bar"], "applicable": True, "passed": False}}
    text = triage_report.two_row_markdown(win, lose, MODELS, "synthetic")
    assert "**PASS**" in text and "**FAIL**" in text
    assert "secondary, not the E1 result" in text and "Row primary (primary)" in text
    assert "self-reported and are not evidence" in text
    assert "known bias against the secondary model" in text
    assert "published only after both rows are scored" in text
    assert "published in full, with every miss, false finding and stop" in text
    for model in MODELS:
        for key in ("model_id", "profile_id", "source_region"):
            assert model[key] in text
    assert "us-west-2, ca-central-1" in text  # the routed Regions of the secondary row
    assert text.count("**PASS**") + text.count("**FAIL**") == 2
    assert "this row is not the E1 result" in text
    records = triage_score.load_records(
        frozen.DIR / "records", [w["id"] for w in json.loads(
            (frozen.DIR / "windows.json").read_text())["windows"]]
    )  # fmt: skip
    strings = []

    def walk(node):
        if isinstance(node, str):
            strings.append(node)
        elif isinstance(node, dict):
            [walk(v) for v in node.values()]
        elif isinstance(node, list):
            [walk(v) for v in node]

    for rec in records.values():
        walk(rec["transcript"])
        walk(rec["raw_answer"])
    long = [t for t in strings if len(t) >= 20]
    assert long and not any(t in text for t in long)
    js = triage_report.two_row_json(report, report, MODELS)
    assert "transcript" not in js and json.loads(js)["secondary_dropped_reason"] is None


def test_the_two_row_report_is_stable_and_reports_a_dropped_row_with_its_reason():
    report = frozen.run()
    one = triage_report.two_row_markdown(report, report, MODELS, "x")
    assert one == triage_report.two_row_markdown(report, report, MODELS, "x")
    text = triage_report.two_row_markdown(report, None, MODELS[:1], "x", "no us. profile exists")
    assert "Dropped: no us. profile exists" in text and "not listed in FROZEN.json" in text
    js = json.loads(triage_report.two_row_json(report, None, MODELS[:1], "no us. profile exists"))
    assert js["secondary"] is None and js["secondary_dropped_reason"] == "no us. profile exists"


def test_the_single_row_report_and_the_committed_files_are_byte_identical():
    md, js = frozen.texts(frozen.run())
    assert (frozen.OUT_DIR / frozen.REPORT_MD).read_text(encoding="utf-8") == md
    assert (frozen.OUT_DIR / frozen.REPORT_JSON).read_text(encoding="utf-8") == js
    assert "secondary" not in md.lower()


# ---- prices and cap come from the FROZEN.json row (sealed runs) ----------------------------------


@pytest.fixture
def home35(home):
    wins = [
        {"id": f"w{n:02d}", "from": f"2026-11-2{n % 5 + 1}T{n % 24:02d}:00Z",
         "to": "2026-11-30T00:00Z"}
        for n in range(1, 36)
    ]  # fmt: skip
    (home / "e1-windows" / SEALED / "windows.json").write_text(
        json.dumps({"run_id": SEALED, "windows": wins})
    )
    return home


def ledger_rows(home):
    lines = (home / live.LEDGER_NAME).read_text().splitlines()[1:]
    return [json.loads(x) for x in lines]


SEAL = ["--live", "--max-usd", "1.0", "--allow-higher-cap", "--profile-id",
        SECONDARY["profile_id"], "--region", SECONDARY["source_region"]]  # fmt: skip


def test_the_ergo_row_prices_fit_35_windows_under_one_dollar_and_the_haiku_prices_do_not(
    home35, tmp_path
):
    worst = triage_run.worst_case_usd(live.Prices(1.0, 3.0, 0.1))
    assert round(worst, 5) == 0.02695 and 35 * worst < 1.0
    assert 35 * triage_run.worst_case_usd(live.Prices(1.0, 5.0, 0.1)) > 1.0
    root = frozen_root(tmp_path / "a", [GOOD_MODEL, SECONDARY])
    code, client = run_main(
        home35, *SEC, *SEAL, "--init-ledger", n=35, heavy=True, run=SEALED, root=root
    )
    assert code == 0 and len(client.calls) == 70  # all 35, nothing stopped by the cap
    reserves = [r["cost_usd"] for r in ledger_rows(home35) if r["kind"] == "reserve"]
    assert reserves == [round(worst, 6)] * 35  # booked at the ROW prices, not the Haiku defaults


def test_with_haiku_prices_in_the_row_the_same_run_stops_at_the_cap(home35, tmp_path):
    haiku_like = {**SECONDARY, "price_out": 5.0}
    root = frozen_root(tmp_path / "a", [GOOD_MODEL, haiku_like])
    code, client = run_main(
        home35, *SEC, *SEAL, "--init-ledger", n=35, heavy=True, run=SEALED, root=root
    )
    assert code == 1 and 30 <= len(client.calls) // 2 < 35  # run_cap stops it


def test_a_sealed_price_flag_that_differs_from_the_row_is_refused(home35, tmp_path, capsys):
    root = frozen_root(tmp_path / "a", [GOOD_MODEL, SECONDARY])
    for flag in (["--price-in", "2"], ["--price-out", "5"], ["--premium", "0"]):
        code, client = run_main(home35, *SEC, *SEAL, *flag, "--init-ledger", run=SEALED, root=root)
        assert code == 2 and "must equal the FROZEN.json row" in capsys.readouterr().err
        clean(home35, client)
    same = ["--price-in", "1", "--price-out", "3", "--premium", "0.1"]
    code, client = run_main(home35, *SEC, *SEAL, *same, "--init-ledger", n=35, run=SEALED,
                            root=root)  # fmt: skip
    assert code == 0 and len(client.calls) == 70


def test_the_dev_secondary_row_needs_explicit_prices_and_the_dev_primary_keeps_defaults(
    home, capsys
):
    code, client = run_main(home, *SEC, *LIVE, "--init-ledger")
    assert code == 2 and "needs explicit --price-in" in capsys.readouterr().err
    clean(home, client)
    assert run_main(home, *SEC, "--price-in", "1")[0] == 2  # all three are needed
    assert run_main(home, *SEC, *PRICES)[0] == 0
    capsys.readouterr()
    assert (
        run_main(
            home,
            "--live",
            "--max-usd",
            "0.25",
            "--profile-id",
            "us.v.m-v1:0",
            "--region",
            "ca-central-1",
            "--init-ledger",
            "--limit",
            "1",
            n=1,
        )[0]
        == 0
    )
    assert ledger_rows(home)[0]["cost_usd"] == round(
        triage_run.worst_case_usd(live.Prices()), 6
    )  # the Haiku defaults


def test_the_row_max_usd_binds_and_is_not_a_constant(home35, tmp_path, capsys):
    small = {**SECONDARY, "max_usd": 0.05}
    root = frozen_root(tmp_path / "a", [GOOD_MODEL, small])
    code, client = run_main(
        home35, *SEC, *SEAL, "--init-ledger", n=35, heavy=True, run=SEALED, root=root
    )
    out = capsys.readouterr().out
    assert "run cap clamped to the row max_usd ($0.05)" in out
    assert code == 1 and len(client.calls) == 2  # one window (0.027), a second would pass 0.05
    other = {**SECONDARY, "max_usd": 0.5}
    root2 = frozen_root(tmp_path / "b", [GOOD_MODEL, other])
    code, client = run_main(home35, *SEC, *SEAL, n=35, heavy=True, run=SEALED, root=root2)
    assert "clamped to the row max_usd ($0.50)" in capsys.readouterr().out
    assert code == 1 and len(client.calls) // 2 == 18  # 18 more windows fit under 0.50


def test_the_primary_cap_above_a_quarter_dollar_still_needs_the_higher_cap_flag(
    home35, tmp_path, capsys
):
    big = {**GOOD_MODEL, "max_usd": 1.25}
    root = frozen_root(tmp_path / "a", [big, SECONDARY])
    primary = ["--live", "--max-usd", "1.25", "--profile-id", GOOD_MODEL["profile_id"],
               "--region", GOOD_MODEL["source_region"], "--init-ledger"]  # fmt: skip
    code, client = run_main(home35, *primary, run=SEALED, root=root)
    assert code == 2 and "--allow-higher-cap" in capsys.readouterr().err
    clean(home35, client)
    code, client = run_main(home35, *primary, "--allow-higher-cap", n=35, run=SEALED, root=root)
    assert code == 0 and len(client.calls) == 70


def test_only_the_row_names_primary_and_secondary_are_allowed(tmp_path):
    root = freeze_root(tmp_path, models=[GOOD_MODEL])
    for name in ("ergo", "tertiary", ""):
        with pytest.raises(freeze.FreezeError):
            freeze.compute(root, models=[GOOD_MODEL, {**SECONDARY, "row": name}])
    assert freeze.row_entry(freeze.load(root), "primary") == GOOD_MODEL
    with pytest.raises(freeze.FreezeError):
        freeze.row_entry(freeze.load(root), "secondary")


@pytest.mark.parametrize("key", ["price_in", "price_out", "premium", "max_usd"])
@pytest.mark.parametrize("bad", ["abc", float("nan"), float("inf"), -1, True])
def test_every_row_must_hold_finite_non_negative_numbers(tmp_path, key, bad):
    """A hand-edited primary row cannot hold text, NaN, infinity, a negative or a bool in a number
    field: the freeze refuses it with a FreezeError (no traceback, no silent clamp)."""
    root = freeze_root(tmp_path, models=[GOOD_MODEL])
    with pytest.raises(freeze.FreezeError):
        freeze.compute(root, models=[{**GOOD_MODEL, key: bad}])


# ---- the report entry point ----------------------------------------------------------------------

RUN = "frozen-synthetic"  # the run id of the frozen windows fixture


@pytest.fixture
def report_home(tmp_path):
    home = tmp_path / "rh"
    (home / "e1-windows" / RUN).mkdir(parents=True)
    (home / "e1-windows" / RUN / "windows.json").write_text(
        (frozen.DIR / "windows.json").read_text(encoding="utf-8")
    )
    return home


def put_records(home, row_dir, ids):
    target = home / "e1-answers" / RUN / row_dir
    target.mkdir(parents=True, exist_ok=True)
    for wid in ids:
        (target / f"{wid}.json").write_text(
            (frozen.DIR / "records" / f"{wid}.json").read_text(encoding="utf-8")
        )


def window_ids():
    return [w["id"] for w in json.loads((frozen.DIR / "windows.json").read_text())["windows"]]


def report_args(*extra):
    return ["--run-id", RUN, "--truth", str(frozen.DIR / "truth.json"),
            "--baselines", str(frozen.DIR / "baselines.json"), *extra]  # fmt: skip


def test_the_report_entry_point_without_a_secondary_folder_is_the_single_row_report(
    report_home, capsys
):
    put_records(report_home, "", window_ids())
    assert triage_report.main(report_args(), home=report_home) == 0
    out = capsys.readouterr().out
    md, js = triage_report.run_report(
        RUN, frozen.DIR / "truth.json", frozen.DIR / "baselines.json", report_home
    )
    assert md == triage_report.markdown(frozen.run(), f"run {RUN}") and out == md + "\n"
    assert js == triage_report.json_text(frozen.run())
    assert "secondary" not in md.lower()
    (report_home / "e1-answers" / RUN / "w01.json").unlink()  # a missing primary record
    assert triage_report.main(report_args(), home=report_home) == 2


def test_a_partial_secondary_folder_gives_the_two_row_report_with_misses(
    report_home, tmp_path, capsys
):
    ids = window_ids()
    put_records(report_home, "", ids[:6])  # two primary windows never ran
    put_records(report_home, "row-secondary", ids[:3])  # five secondary windows never ran
    root = freeze_root(tmp_path / "root", models=[GOOD_MODEL, SECONDARY], state="frozen")
    out_dir = tmp_path / "out"
    code = triage_report.main(report_args("--out-dir", str(out_dir)), home=report_home, root=root)
    assert code == 0
    text = capsys.readouterr().out
    assert "secondary, not the E1 result" in text and SECONDARY["profile_id"] in text
    assert (out_dir / "triage-report.md").read_text(encoding="utf-8") == text.rstrip("\n") + "\n"
    doc = json.loads((out_dir / "triage-report.json").read_text(encoding="utf-8"))
    stopped = {s["window"]: s["reason"] for s in doc["secondary"]["agent_extra"]["stopped"]}
    assert {w: stopped[w] for w in ids[3:]} == {w: "not_run" for w in ids[3:]}
    primary_stopped = {s["window"]: s["reason"] for s in doc["primary"]["agent_extra"]["stopped"]}
    assert all(primary_stopped[w] == "not_run" for w in ids[6:])
    assert "transcript" not in json.dumps(doc)
    full = triage_score.score(
        triage_score.load_truth(frozen.DIR / "truth.json"),
        json.loads((frozen.DIR / "windows.json").read_text())["windows"],
        triage_score.load_records(frozen.DIR / "records", ids),
        *(json.loads((frozen.DIR / "baselines.json").read_text())[k]
          for k in ("b0_findings", "survivors")),
    )  # fmt: skip
    assert doc["secondary"]["agent"]["correct"] <= full["agent"]["correct"]


def test_an_empty_secondary_folder_leaves_the_single_row_report(report_home):
    put_records(report_home, "", window_ids())
    (report_home / "e1-answers" / RUN / "row-secondary").mkdir()
    md, _ = triage_report.run_report(
        RUN, frozen.DIR / "truth.json", frozen.DIR / "baselines.json", report_home
    )
    assert md == triage_report.markdown(frozen.run(), f"run {RUN}")


def test_latency_folders_do_not_change_the_report_the_resume_or_the_scorer_input(report_home):
    put_records(report_home, "", window_ids())
    base = report_home / "e1-answers" / RUN
    truth, baselines = frozen.DIR / "truth.json", frozen.DIR / "baselines.json"
    windows = triage_windows.load_windows(RUN, home=report_home)
    before = triage_report.run_report(RUN, truth, baselines, report_home)
    pending = triage_run.pending(windows, base)
    scored = triage_score.load_records(base, window_ids())
    for folder in (base, base / "repeat", base / "row-secondary"):
        triage_run.write_latency(folder, "w01", {"model_calls": [5, 9], "tools": {"t1": 3}})
    assert triage_report.run_report(RUN, truth, baselines, report_home) == before
    assert triage_run.pending(windows, base) == pending == []
    assert triage_score.load_records(base, window_ids()) == scored
    assert triage_run.pending(windows, base / "row-secondary") == windows  # no record there
    assert sorted(p.name for p in base.glob("w*.json")) == [f"{w}.json" for w in window_ids()]


# ---- the ledger keys (S1): the row and the pass of each reserve and settle row ----------------


def test_the_live_ledger_rows_carry_the_row_and_the_pass(home, tmp_path):
    root = freeze_root(tmp_path / "root")
    code, _ = run_main(home, *SEC, *LIVE, *PRICES, "--init-ledger", "--limit", "2", n=2, root=root)
    assert code == 0
    rows = [json.loads(x) for x in (home / live.LEDGER_NAME).read_text().splitlines()]
    entries = [r for r in rows if r.get("kind") in ("reserve", "settle")]
    assert len(entries) == 4
    assert {(r["row"], r["pass"]) for r in entries} == {("secondary", "first")}
    assert {r["kind"] for r in entries} == {"reserve", "settle"}


def test_the_month_total_ignores_the_row_and_pass_keys(tmp_path):
    ledger = tmp_path / "ai-spend.jsonl"
    rows = [
        {"ledger_header": "cerberus-ai-spend", "schema": 2},
        {
            "date": "2026-12-08",
            "sweep_id": "r",
            "case_id": "w01",
            "kind": "reserve",
            "cost_usd": 0.5,
            "row": "secondary",
            "pass": "first",
        },  # fmt: skip
        {
            "date": "2026-12-08",
            "sweep_id": "r",
            "case_id": "w01",
            "kind": "settle",
            "cost_usd": -0.2,
            "row": "secondary",
            "pass": "first",
            "booked": "usage",
        },  # fmt: skip
        {"date": "2026-12-08", "cost_usd": 0.1},
    ]
    ledger.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    assert live.month_total(ledger, "2026-12") == pytest.approx(0.4)
