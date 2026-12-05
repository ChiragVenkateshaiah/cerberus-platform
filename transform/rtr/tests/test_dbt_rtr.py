"""18.6 PR A: the E1 rtr dbt project (transform/dbt_rtr), tested offline.

- dbt parse with the CI profile (skipped when dbt is not installed; `make rtr-dbt-parse`
  runs the same check through uv);
- every model rendered with Jinja, with is_incremental on and off, then parsed by sqlglot
  (athena dialect, the version the launch tests pin);
- a pure-Python reference of silver, gold, reconciliation and the data-quality rules over a
  small generator sample, asserting counts and invariants (never a golden value: pass 5
  changes the generator's bytes), and that corrupted copies trip each check.

No AWS. The generator runs in a temporary directory with the truth directory there too.
Nothing here proves the Iceberg MERGE or any Athena SQL; those stay (U) until the owner's run.
"""

import json
import re
import shutil
import subprocess
from datetime import timedelta
from pathlib import Path

import generate_rtr as g
import jinja2
import pytest
import rtr_reference as ref
import sqlglot
import yaml

ROOT = Path(g.__file__).resolve().parents[2]
PROJECT = ROOT / "transform" / "dbt_rtr"
N = 30000
RUN_ID = g.DEV_RUN_ID
MODELS = sorted((PROJECT / "models").rglob("*.sql"))
MARTS = [p for p in MODELS if p.parent.name == "marts"]
SILVER = PROJECT / "models" / "silver" / "rtr_events.sql"


# --- The sample -------------------------------------------------------------------
@pytest.fixture(scope="module")
def sample(tmp_path_factory):
    """One small dev run: (bronze dir, run dir). Truth goes to a temp dir, never ~/.cerberus."""
    base = tmp_path_factory.mktemp("rtr_sample")
    g.generate(base / "bronze", RUN_ID, g.DEV_SEED, g.DEFAULT_NOW, N, base / "truth", g.PLAN["dev"])
    return g.run_dir_of(base / "bronze", RUN_ID)


@pytest.fixture(scope="module")
def bronze(sample):
    return ref.read_bronze(sample)


@pytest.fixture(scope="module")
def silver(bronze):
    return ref.silver_rows(bronze, {RUN_ID})


def corrupt(sample, tmp_path, edit):
    """Copy the run, then let edit(rows) change the first part file's rows in place."""
    run_dir = tmp_path / sample.name
    shutil.copytree(sample, run_dir)
    path = sorted(run_dir.glob("dt=*/part-*.json"))[0]
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    edit(rows)
    path.write_text("\n".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\n")
    return run_dir


def silver_of(run_dir):
    return ref.silver_rows(ref.read_bronze(run_dir), {RUN_ID})


def first_two(rows, event_type="pacs.008"):
    return [r for r in rows if r["event_type"] == event_type][:2]


# --- Project files -------------------------------------------------------------------
def test_dbt_parse_with_ci_profile():
    if shutil.which("dbt") is None:
        pytest.skip("dbt is not installed here; make rtr-dbt-parse runs it through uv")
    done = subprocess.run(
        ["bash", str(PROJECT / "check_parse.sh")], capture_output=True, text=True, timeout=300
    )
    assert done.returncode == 0, done.stdout + done.stderr


def test_profiles_and_requirements():
    profile = yaml.safe_load((PROJECT / "profiles.yml").read_text())["kelvora_rtr"]["outputs"][
        "dev"
    ]
    assert profile["type"] == "athena"
    assert profile["region_name"] == "ca-central-1"
    assert profile["work_group"] == "cerberus_kelvora"
    assert profile["schema"] == "kelvora"
    for key in ("s3_staging_dir", "s3_data_dir"):
        assert "env_var('KELVORA_" in profile[key] and "', '" not in profile[key]  # no default
    text = (PROJECT / "profiles.yml").read_text()
    assert not re.search(r"\d{12}", text)
    ci = yaml.safe_load((PROJECT / "ci_profiles" / "profiles.yml").read_text())["kelvora_rtr"]
    assert ci["outputs"]["ci"]["s3_staging_dir"].startswith("s3://dummy-bucket")
    assert "aws_profile_name" not in ci["outputs"]["ci"]
    project = yaml.safe_load((PROJECT / "dbt_project.yml").read_text())
    assert project["profile"] == "kelvora_rtr"
    assert (
        project["name"]
        != yaml.safe_load((ROOT / "transform/dbt/dbt_project.yml").read_text())["name"]
    )
    assert project["vars"]["rtr_run_ids"] == []
    # the pins equal the platform project's pins
    pins = {
        line.strip()
        for line in (PROJECT / "requirements.txt").read_text().splitlines()
        if line.startswith("dbt-")
    }
    platform = {
        line.strip()
        for line in (ROOT / "transform/dbt/requirements.txt").read_text().splitlines()
        if line.startswith("dbt-")
    }
    assert pins == platform == {"dbt-core==1.12.0", "dbt-athena==1.11.0"}


def test_schema_yml_declares_the_rules():
    spec = yaml.safe_load((PROJECT / "models" / "schema.yml").read_text())
    models = {m["name"]: m for m in spec["models"]}
    assert set(models) == {p.stem for p in MODELS}
    cols = {c["name"]: c["tests"] for c in models["rtr_events"]["columns"]}
    assert {"not_null", "unique"} <= set(cols["event_id"])
    purpose = next(t for t in cols["purpose_code"] if isinstance(t, dict))
    assert set(purpose["accepted_values"]["arguments"]["values"]) == set(g.PURPOSE_CODES)
    etype = next(t for t in cols["event_type"] if isinstance(t, dict))
    assert set(etype["accepted_values"]["arguments"]["values"]) == {"pacs.008", "pacs.002"}
    combo = models["rtr_events"]["tests"][0]["unique_combination"]["arguments"]
    assert combo["combination_of_columns"] == ["uetr", "event_type"]
    # the singular tests carry the same literals as the reference
    formats = (PROJECT / "tests" / "assert_rtr_event_formats.sql").read_text()
    assert ref.UETR_RE.pattern in formats
    assert f"date '{ref.WINDOW_FIRST}'" in formats and f"date '{ref.WINDOW_LAST}'" in formats
    assert "uetr" in (PROJECT / "tests" / "assert_rtr_uetr_consistent.sql").read_text()
    status_rules = (PROJECT / "tests" / "assert_rtr_status_rules.sql").read_text()
    assert "status is null" in status_rules and "status_latency_ms < 0" in status_rules


def test_the_platform_project_does_not_see_these_models():
    platform = yaml.safe_load((ROOT / "transform/dbt/dbt_project.yml").read_text())
    assert "model-paths" in platform and platform["model-paths"] == ["models"]
    assert not any("rtr" in p.name for p in (ROOT / "transform/dbt/models").rglob("*.sql"))


# --- Jinja render and sqlglot -------------------------------------------------------
class CompilerError(Exception):
    pass


class _Exceptions:
    @staticmethod
    def raise_compiler_error(msg):
        raise CompilerError(msg)


class _Modules:
    re = re


def render(path, incremental, run_ids=("e1-dev-001",), env=None, execute=True):
    """Render a model the way dbt would, with stubs for the dbt context."""
    macros = "".join(
        (PROJECT / "macros" / name).read_text()
        for name in ("rtr_s3_dir.sql", "rtr_run_id_list.sql")
    )
    configs = {}
    env_vars = {"KELVORA_SILVER_BUCKET": "silver-b", "KELVORA_GOLD_BUCKET": "gold-b"}
    env_vars.update(env or {})

    def config(**kw):
        configs.update(kw)
        return ""

    ctx = {
        "config": config,
        "var": lambda name, default=None: list(run_ids) if name == "rtr_run_ids" else default,
        "is_incremental": lambda: incremental,
        "this": "awsdatacatalog.kelvora.rtr_events",
        "source": lambda a, b: f"awsdatacatalog.{a}.{b}",
        "ref": lambda n: f"awsdatacatalog.kelvora.{n}",
        "env_var": lambda name, default="": env_vars.get(name, default),
        "execute": execute,
        "exceptions": _Exceptions,
        "modules": _Modules,
    }
    template = jinja2.Environment(undefined=jinja2.StrictUndefined).from_string(
        macros + path.read_text()
    )
    return template.render(**ctx).strip(), configs


@pytest.mark.parametrize("incremental", [False, True])
@pytest.mark.parametrize("path", MODELS, ids=lambda p: p.stem)
def test_every_model_renders_and_parses(path, incremental):
    sql, _ = render(path, incremental)
    assert "{{" not in sql and "{%" not in sql
    tree = sqlglot.parse_one(sql, read="athena")
    assert tree is not None


def test_silver_incremental_clause_only_when_incremental():
    full, cfg = render(SILVER, False)
    inc, _ = render(SILVER, True)
    assert "not in" not in full
    assert re.search(r"run_id not in \(select distinct t\.run_id from awsdatacatalog", inc)
    assert "run_id in ('e1-dev-001')" in full
    assert cfg["incremental_strategy"] == "merge" and cfg["unique_key"] == "event_id"
    assert cfg["table_type"] == "iceberg"
    assert cfg["s3_data_dir"] == "s3://silver-b/"
    assert "payload.remittance_text" not in full


def test_marts_write_to_the_gold_bucket():
    for path in MARTS:
        _, cfg = render(path, False)
        assert cfg["s3_data_dir"] == "s3://gold-b/"


def test_silver_fails_closed():
    with pytest.raises(CompilerError, match="rtr_run_ids is empty"):
        render(SILVER, False, run_ids=())
    with pytest.raises(CompilerError, match="invalid run_id"):
        render(SILVER, False, run_ids=("x') or 1=1 --",))
    with pytest.raises(CompilerError, match="KELVORA_SILVER_BUCKET"):
        render(SILVER, False, env={"KELVORA_SILVER_BUCKET": ""})
    # at parse time (execute false) neither is needed
    sql, _ = render(SILVER, False, run_ids=(), env={"KELVORA_SILVER_BUCKET": ""}, execute=False)
    assert "parse-placeholder" in sql


def test_two_run_ids_become_a_list():
    sql, _ = render(SILVER, False, run_ids=("a1", "b-2"))
    assert "run_id in ('a1', 'b-2')" in sql


# --- The reference on a generator sample -------------------------------------------------
def test_load_gate_passes_on_a_clean_run(sample):
    assert ref.load_gate(sample) == []


def test_silver_counts_and_invariants(sample, bronze, silver):
    manifest = json.loads((sample / "_manifest.json").read_text())
    assert len(bronze) == manifest["events"]["total"] == len(silver)
    assert manifest["payments"] == N
    n8 = sum(1 for r in silver if r["event_type"] == "pacs.008")
    n2 = sum(1 for r in silver if r["event_type"] == "pacs.002")
    assert (n8, n2) == (manifest["events"]["pacs.008"], manifest["events"]["pacs.002"])
    assert n8 == n2 == N  # every payment has a status message
    assert not any("remittance_text" in r for r in silver)
    assert all(r["currency"] == "CAD" for r in silver)
    assert all(r["amount"] > 0 for r in silver)
    assert all(r["status"] is None for r in silver if r["event_type"] == "pacs.008")
    assert all(r["status"] in ref.STATUSES for r in silver if r["event_type"] == "pacs.002")


def test_clean_sample_has_no_dq_violation(silver, bronze):
    assert ref.dq_violations(silver) == dict.fromkeys(ref.dq_violations(silver), 0)
    assert ref.payload_key_violations(bronze) == 0


def test_second_run_merges_nothing(bronze):
    table = {}
    assert ref.silver_merge(table, bronze, [RUN_ID]) == len(bronze)
    assert len(table) == len(bronze)
    assert ref.silver_merge(table, bronze, [RUN_ID]) == 0  # the not-in-this clause
    assert len(table) == len(bronze)
    with pytest.raises(ValueError, match="empty"):
        ref.silver_merge(table, bronze, [])


def test_gold_counts_and_invariants(silver):
    payments = ref.gold_payments(silver)
    assert len(payments) == N
    assert len({p["end_to_end_id"] for p in payments}) == N
    assert len({p["uetr"] for p in payments}) == N
    assert all(p["message_id_002"] for p in payments)
    days = ref.gold_participant_day(payments)
    assert sum(d["pacs008_count"] for d in days) == N
    assert sum(d["pacs002_count"] for d in days) == N
    for d in days:
        assert d["pacs008_count"] == d["accepted_count"] + d["rejected_count"] + d["pending_count"]
        assert d["no_status_count"] == 0
        assert 0 <= d["reject_rate"] <= 1
    assert {d["participant"] for d in days} <= set(g.PARTICIPANTS)
    assert len({(d["participant"], d["interbank_settlement_date"]) for d in days}) == len(days)
    profile = ref.gold_debtor_profile(payments)
    assert sum(x["payment_count"] for x in profile) == N
    assert len({x["debtor_account"] for x in profile}) == len(profile)
    for x in profile:
        assert x["max_amount"] >= x["mean_amount"] > 0
        assert 1 <= x["distinct_creditors"] <= x["payment_count"]
        assert x["rejected_count"] <= x["payment_count"]


def test_reconciliation_is_zero_on_a_clean_run(silver):
    payments = ref.gold_payments(silver)
    days = ref.gold_participant_day(payments)
    (row,) = ref.reconciliation(silver, payments, days)
    assert row["silver_events"] == 2 * N
    diffs = {k: v for k, v in row.items() if k.endswith("_diff") or k == "orphan_status_count"}
    assert diffs and all(v == 0 for v in diffs.values())


def test_reconciliation_sees_a_lost_status_and_a_lost_payment(silver):
    # silver loses one pacs.002: gold has a payment with no status, no break in the diffs
    # but the participant-day no_status_count shows it. Silver loses one pacs.008: the
    # pacs.002 becomes an orphan.
    one_status = next(i for i, r in enumerate(silver) if r["event_type"] == "pacs.002")
    lost_status = silver[:one_status] + silver[one_status + 1 :]
    payments = ref.gold_payments(lost_status)
    days = ref.gold_participant_day(payments)
    assert sum(d["no_status_count"] for d in days) == 1
    one_payment = next(i for i, r in enumerate(silver) if r["event_type"] == "pacs.008")
    lost_payment = silver[:one_payment] + silver[one_payment + 1 :]
    payments = ref.gold_payments(lost_payment)
    days = ref.gold_participant_day(payments)
    (row,) = ref.reconciliation(lost_payment, payments, days)
    assert row["orphan_status_count"] == 1


# --- Corrupted copies trip each check ------------------------------------------------------
def test_duplicate_uetr_trips(sample, tmp_path):
    def edit(rows):
        a, b = first_two(rows)
        b["payload"]["uetr"] = a["payload"]["uetr"]

    v = ref.dq_violations(silver_of(corrupt(sample, tmp_path, edit)))
    assert v["uetr_event_type_duplicate"] >= 1
    assert v["uetr_differs_per_end_to_end_id"] >= 1  # the pacs.002 still has the old uetr
    assert v["purpose_code_not_accepted"] == 0


def test_bad_purpose_code_trips(sample, tmp_path):
    def edit(rows):
        first_two(rows)[0]["payload"]["purpose_code"] = "ZZZZ"

    v = ref.dq_violations(silver_of(corrupt(sample, tmp_path, edit)))
    assert v["purpose_code_not_accepted"] == 1
    assert v["uetr_event_type_duplicate"] == 0


def test_date_outside_the_window_trips(sample, tmp_path):
    def edit(rows):
        first_two(rows)[0]["payload"]["interbank_settlement_date"] = "2026-12-07"
        first_two(rows)[1]["payload"]["interbank_settlement_date"] = "2026-11-21"

    v = ref.dq_violations(silver_of(corrupt(sample, tmp_path, edit)))
    assert v["settlement_date_outside_window"] == 2


def test_bad_uetr_format_trips(sample, tmp_path):
    def edit(rows):
        first_two(rows)[0]["payload"]["uetr"] = first_two(rows)[0]["payload"]["uetr"].upper()

    v = ref.dq_violations(silver_of(corrupt(sample, tmp_path, edit)))
    assert v["uetr_bad_format"] == 1


def test_duplicate_event_id_trips(sample, tmp_path):
    def edit(rows):
        a, b = first_two(rows)
        b["event_id"] = a["event_id"]

    v = ref.dq_violations(silver_of(corrupt(sample, tmp_path, edit)))
    assert v["event_id_duplicate"] == 1


def test_extra_payload_key_trips(sample, tmp_path):
    def edit(rows):
        first_two(rows)[0]["payload"]["fraud"] = True

    run_dir = corrupt(sample, tmp_path, edit)
    assert ref.payload_key_violations(ref.read_bronze(run_dir)) == 1


def test_missing_manifest_and_changed_files_trip_the_gate(sample, tmp_path):
    run_dir = tmp_path / "gone" / sample.name
    shutil.copytree(sample, run_dir)
    (run_dir / "_manifest.json").unlink()
    assert ref.load_gate(run_dir) == ["no _manifest.json"]
    changed = corrupt(sample, tmp_path, lambda rows: rows.pop())
    problems = ref.load_gate(changed)
    assert any("bytes differ" in p for p in problems)
    assert any("event count differs" in p for p in problems)
    extra = tmp_path / "extra" / sample.name
    shutil.copytree(sample, extra)
    first = sorted(extra.glob("dt=*"))[0]
    (first / "part-99999.json").write_text("{}\n")
    assert "file list differs from the manifest" in ref.load_gate(extra)


def test_reconciliation_row_exists_when_gold_is_empty(silver):
    # silver has rows, gold has none: the SQL (silver left join gold) still gives one row
    (row,) = ref.reconciliation(silver, [], [])
    assert row["gold_payments"] == 0 and row["payments_diff"] == N
    assert row["payments_without_status"] == N
    assert row["orphan_status_count"] == N
    sql = (PROJECT / "models/marts/fct_rtr_reconciliation.sql").read_text()
    assert "from s\nleft join g" in sql and "left join d" in sql and "inner join" not in sql


def test_payments_without_status_is_counted(silver):
    one = next(i for i, r in enumerate(silver) if r["event_type"] == "pacs.002")
    lost = silver[:one] + silver[one + 1 :]
    payments = ref.gold_payments(lost)
    (row,) = ref.reconciliation(lost, payments, ref.gold_participant_day(payments))
    assert row["payments_without_status"] == 1


def test_missing_status_on_a_pacs002_trips(sample, tmp_path):
    def edit(rows):
        first_two(rows, "pacs.002")[0]["payload"]["status"] = None

    v = ref.dq_violations(silver_of(corrupt(sample, tmp_path, edit)))
    assert v["pacs002_status_null"] == 1


def test_negative_status_latency_trips(silver, tmp_path):
    assert ref.gold_violations(ref.gold_payments(silver)) == {"negative_status_latency": 0}
    payments = ref.gold_payments(silver)
    payments[0]["status_at"] = payments[0]["submitted_at"] - timedelta(seconds=1)
    assert ref.gold_violations(payments) == {"negative_status_latency": 1}
