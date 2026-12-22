"""18.6 PR C: the live checks (rtr_athena, rtr_data_quality, reconcile, residency_check),
tested offline with fake clients. No AWS, no network, no boto3.

Every fake raises on any call outside its allowed read calls. The fake Athena answers by the
`-- check:<name>` marker of the query, from a dev set built with generate_rtr and from the
pure-Python reference. So these tests prove the wiring, the exit codes, the classes and the
report. They do not prove the SQL result: sqlglot proves the syntax, and the owner's first
live run proves the rest. Counts and invariants only, no golden values.
"""

import copy
import json
import re
from pathlib import Path

import generate_rtr as g
import pytest
import reconcile
import residency_check as rc
import rtr_athena
import rtr_data_quality as dq
import rtr_reference as ref
import sqlglot

RUN_ID = g.DEV_RUN_ID
PAYMENTS = 2000
BUCKET_NAME = "fake-test-bucket-name"
ENV = {"KELVORA_BRONZE_BUCKET": BUCKET_NAME}
ACCT = "0" * 12  # a placeholder, never a real account id
REPO = Path(__file__).resolve().parents[3]
TWELVE_DIGITS = re.compile(r"(?<!\d)\d{12}(?!\d)")

DQ_NAMES = [
    "event_id_null",
    "event_id_duplicate",
    "uetr_event_type_duplicate",
    "event_type_not_accepted",
    "purpose_code_not_accepted",
    "status_not_accepted",
    "uetr_bad_format",
    "settlement_date_outside_window",
    "uetr_differs_per_end_to_end_id",
    "pacs002_status_null",
    "negative_status_latency",
    "bronze_payload_key_violation",
]


# --- The dev set and the world the fake Athena answers from ---------------------------
@pytest.fixture(scope="module")
def dev(tmp_path_factory):
    base = tmp_path_factory.mktemp("rtr_checks_sample")
    g.generate(
        base / "bronze", RUN_ID, g.DEV_SEED, g.DEFAULT_NOW, PAYMENTS, base / "truth", g.PLAN["dev"]
    )
    root = Path(base / "bronze")
    objects = {
        p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()
    }
    return objects, ref.read_bronze(g.run_dir_of(base / "bronze", RUN_ID))


class World:
    """Bronze rows, and the silver and gold that the reference derives from them."""

    def __init__(self, bronze):
        self.bronze = copy.deepcopy(bronze)
        self.rebuild()

    def rebuild(self):
        self.silver = ref.silver_rows(self.bronze, {RUN_ID})
        self.payments = ref.gold_payments(self.silver)
        days = ref.gold_participant_day(self.payments)
        self.gold = ref.reconciliation(self.silver, self.payments, days)[0]


@pytest.fixture
def world(dev):
    return World(dev[1])


class FakeAthena:
    """start/get/results with the three allowed calls. `answer(name)` gives (columns, rows)."""

    def __init__(self, answer, states=None, page_size=1000):
        self.answer, self.states, self.page_size = answer, states or {}, page_size
        self.sql, self.polls, self.result_calls = {}, {}, 0
        self.result_configs = {}
        self.stopped = []

    def _name(self, qid):
        m = re.search(r"-- check:(\w+)", self.sql[qid])
        return m.group(1) if m else "query"

    def start_query_execution(
        self, QueryString, WorkGroup, QueryExecutionContext, ResultConfiguration=None
    ):
        assert WorkGroup == "cerberus_kelvora"
        assert QueryExecutionContext == {"Database": "kelvora"}
        qid = f"q{len(self.sql)}"
        self.sql[qid] = QueryString
        self.result_configs[qid] = ResultConfiguration
        return {"QueryExecutionId": qid}

    def get_query_execution(self, QueryExecutionId):
        name = self._name(QueryExecutionId)
        seq = self.states.get(name, ["SUCCEEDED"])
        n = self.polls[QueryExecutionId] = self.polls.get(QueryExecutionId, -1) + 1
        return {"QueryExecution": {"Status": {"State": seq[min(n, len(seq) - 1)]}}}

    def stop_query_execution(self, QueryExecutionId):
        self.stopped.append(QueryExecutionId)

    def get_query_results(self, QueryExecutionId, MaxResults=1000, NextToken=None):
        self.result_calls += 1
        cols, rows = self.answer(self._name(QueryExecutionId))

        def cell(v):
            return {} if v is None else {"VarCharValue": str(v)}

        table = [{"Data": [{"VarCharValue": c} for c in cols]}] + [
            {"Data": [cell(r[c]) for c in cols]} for r in rows
        ]
        start = int(NextToken or 0)
        page = {"ResultSet": {"Rows": table[start : start + self.page_size]}}
        if start + self.page_size < len(table):
            page["NextToken"] = str(start + self.page_size)
        return page

    def __getattr__(self, name):
        raise AssertionError(f"unexpected Athena call {name}")


def dq_answer(w):
    values = ref.dq_violations(w.silver)
    values.update(ref.gold_violations(w.payments))
    values["bronze_payload_key_violation"] = sum(
        1
        for r in w.bronze
        if (
            r["event_type"] == "pacs.008"
            and (
                r["payload"].get("status") is not None
                or r["payload"].get("reason_code") is not None
            )
        )
        or (r["event_type"] == "pacs.002" and r["payload"].get("status") is None)
    )
    return lambda name: (["violations"], [{"violations": values[name]}])


GOLD_COLS = [
    "run_id",
    "silver_events",
    "gold_payments",
    "gold_with_status",
    "payments_diff",
    "participant_day_008_diff",
    "participant_day_002_diff",
    "orphan_status_count",
    "payments_without_status",
    "amount_diff",
]


def rec_answer(w):
    def answer(name):
        if name == "bronze_by_run_dt":
            groups = {}
            for r in w.bronze:
                dt = r["_dt"]
                if not reconcile.PROJECTION_FIRST <= dt <= reconcile.PROJECTION_LAST:
                    continue  # the table's partition projection never shows this dt
                n, dropped = groups.get((r["_run_id"], dt), (0, 0))
                groups[(r["_run_id"], dt)] = (n + 1, dropped + (r["event_family"] != "rtr"))
            rows = [
                {"run_id": k[0], "dt": k[1], "n": v[0], "dropped": v[1]} for k, v in groups.items()
            ]
            return ["run_id", "dt", "n", "dropped"], rows
        if name == "silver_by_run":
            return ["run_id", "n"], [{"run_id": RUN_ID, "n": len(w.silver)}]
        assert name == "gold_reconciliation"
        return GOLD_COLS, [{c: w.gold.get(c, RUN_ID) for c in GOLD_COLS}]

    return answer


# --- The S3 fake of the manifest gate ---------------------------------------------------
class ObjectsS3:
    def __init__(self, objects):
        self.objects, self.calls = dict(objects), []

    def get_object(self, Bucket, Key):
        self.calls.append(("get_object", Key))
        data = self.objects[Key]

        class Body:
            def read(self_inner):
                return data

        return {"Body": Body()}

    def list_objects_v2(self, Bucket, Prefix, ContinuationToken=None):
        self.calls.append(("list_objects_v2", Prefix))
        keys = sorted(k for k in self.objects if k.startswith(Prefix))
        return {"Contents": [{"Key": k, "Size": len(self.objects[k])} for k in keys]}

    def __getattr__(self, name):
        raise AssertionError(f"unexpected S3 call {name}")


def manifest_key():
    return f"rtr_bulk/run_id={RUN_ID}/_manifest.json"


def no_secrets(text):
    assert BUCKET_NAME not in text
    assert "arn:" not in text
    assert not TWELVE_DIGITS.search(text)


# === Constants and SQL =====================================================================
def test_dq_constants_equal_the_reference():
    assert dq.UETR_PATTERN == ref.UETR_RE.pattern
    assert set(dq.PURPOSE_CODES) == set(ref.PURPOSE_CODES)
    assert set(dq.EVENT_TYPES) == set(ref.EVENT_TYPES)
    assert set(dq.STATUSES) == set(ref.STATUSES)
    assert dq.WINDOW_FIRST == ref.WINDOW_FIRST.isoformat()
    assert dq.WINDOW_LAST == ref.WINDOW_LAST.isoformat()


def test_projection_range_equals_the_terraform_table():
    text = (REPO / "terraform/envs/customer-kelvora/bronze_tables.tf").read_text()
    m = re.search(r'"projection\.dt\.range"\s*=\s*"([\d-]+),([\d-]+)"', text)
    assert (reconcile.PROJECTION_FIRST, reconcile.PROJECTION_LAST) == m.groups()


def all_queries():
    queries = {f"dq.{k}": v for k, v in dq.build_queries([RUN_ID, "e1-other_2"]).items()}
    queries.update({f"rec.{k}": v for k, v in reconcile.build_queries([RUN_ID]).items()})
    return queries


def test_dq_has_every_named_check_with_its_marker():
    queries = dq.build_queries([RUN_ID])
    assert list(queries) == DQ_NAMES
    for name, sql in queries.items():
        assert sql.startswith(f"-- check:{name}\n")


@pytest.mark.parametrize("key", list(all_queries()))
def test_every_query_parses_is_select_only_and_names_run_id(key):
    sql = all_queries()[key]
    tree = sqlglot.parse_one(sql, read="athena")  # the Athena dialect is Trino based
    assert tree is not None
    rtr_athena.assert_select_only(sql)
    assert "remittance_text" not in sql
    assert re.search(r"run_id in \('[A-Za-z0-9_-]+'(, '[A-Za-z0-9_-]+')*\)", sql)
    assert re.match(r"-- check:\w+\n(select|with)\b", sql)


def test_bronze_queries_name_the_bronze_table_only_with_an_in_list():
    for key, sql in all_queries().items():
        if "bronze_rtr_events" in sql:
            assert "run_id in (" in sql, key


@pytest.mark.parametrize("bad", ["a'b", "", "x" * 65, "-lead", "a b", "a;b"])
def test_run_id_list_rejects_invalid_ids(bad):
    with pytest.raises(rtr_athena.AthenaError):
        rtr_athena.run_id_list([bad])
    with pytest.raises(rtr_athena.AthenaError):
        rtr_athena.run_id_list([])


# === rtr_athena ===========================================================================
class Clock:
    def __init__(self):
        self.t = 0.0

    def now(self):
        return self.t

    def sleep(self, s):
        self.t += s


def one_row(name):
    return ["violations"], [{"violations": 1}]


@pytest.mark.parametrize("state", ["FAILED", "CANCELLED", "SURPRISE"])
def test_athena_failed_cancelled_or_unknown_raises(state):
    fake = FakeAthena(one_row, states={"query": ["QUEUED", "RUNNING", state]})
    clock = Clock()
    with pytest.raises(rtr_athena.AthenaError) as err:
        rtr_athena.run_query(fake, "select 1", sleep=clock.sleep, clock=clock.now)
    assert state in str(err.value)
    assert fake.result_calls == 0


def test_athena_timeout_raises():
    fake = FakeAthena(one_row, states={"query": ["RUNNING"]})
    clock = Clock()
    with pytest.raises(rtr_athena.AthenaError, match="timeout"):
        rtr_athena.run_query(fake, "select 1", timeout=5, sleep=clock.sleep, clock=clock.now)
    assert clock.t >= 5


def test_athena_pages_are_followed_and_the_header_is_dropped():
    rows = [{"a": i, "b": None if i == 3 else f"v{i}"} for i in range(7)]
    fake = FakeAthena(lambda n: (["a", "b"], rows), page_size=2)
    got = rtr_athena.run_query(fake, "select a, b from t", sleep=lambda s: None)
    assert [r["a"] for r in got] == [str(i) for i in range(7)]
    assert got[3]["b"] is None and got[0]["b"] == "v0"
    assert fake.result_calls > 1


def test_athena_sends_the_output_location_only_when_set():
    fake = FakeAthena(one_row)
    rtr_athena.run_query(fake, "select 1", sleep=lambda s: None)
    assert fake.result_configs == {"q0": None}
    fake = FakeAthena(one_row)
    rtr_athena.run_query(
        fake, "select 1", sleep=lambda s: None, output_location="s3://fake-bucket/agent/"
    )
    assert fake.result_configs == {"q0": {"OutputLocation": "s3://fake-bucket/agent/"}}


def test_athena_runs_queries_together_then_polls():
    answer = {"x": (["n"], [{"n": 1}]), "y": (["n"], [{"n": 2}])}
    fake = FakeAthena(lambda n: answer[n], states={"x": ["RUNNING", "SUCCEEDED"]})
    res = rtr_athena.run_queries(
        fake, {"x": "-- check:x\nselect 1", "y": "-- check:y\nselect 2"}, sleep=lambda s: None
    )
    assert res == {"x": [{"n": "1"}], "y": [{"n": "2"}]}
    assert len(fake.sql) == 2


@pytest.mark.parametrize(
    "sql",
    [
        "insert into t select 1",
        "drop table t",
        "select 1; drop table t",
        "create table t as select 1",
        "with a as (select 1) delete from t",
        "-- select\nunload (select 1) to 's3://x'",
        "",
    ],
)
def test_athena_refuses_non_select_before_any_call(sql):
    fake = FakeAthena(one_row)
    with pytest.raises(rtr_athena.AthenaError):
        rtr_athena.run_query(fake, sql)
    assert fake.sql == {}


def test_athena_allows_select_and_with_and_a_keyword_inside_a_string():
    rtr_athena.assert_select_only("-- check:x\nselect count_if(a = 'drop table') from t;")
    rtr_athena.assert_select_only("with a as (select 1 as x) select x from a")


def test_athena_stops_the_other_queries_on_a_failure():
    fake = FakeAthena(one_row, states={"b": ["FAILED"]})
    queries = {"a": "-- check:a\nselect 1", "b": "-- check:b\nselect 2"}
    with pytest.raises(rtr_athena.AthenaError):
        rtr_athena.run_queries(fake, queries, sleep=lambda s: None)
    assert sorted(fake.stopped) == ["q0", "q1"]


def test_athena_stops_open_queries_on_a_timeout_and_ignores_a_failed_stop():
    fake = FakeAthena(one_row, states={"query": ["RUNNING"]})
    clock = Clock()
    with pytest.raises(rtr_athena.AthenaError, match="timeout"):
        rtr_athena.run_query(fake, "select 1", timeout=3, sleep=clock.sleep, clock=clock.now)
    assert fake.stopped == ["q0"]

    class NoStop(FakeAthena):
        def stop_query_execution(self, QueryExecutionId):
            raise DeniedError()

    clock = Clock()
    with pytest.raises(rtr_athena.AthenaError, match="timeout"):  # not the stop error
        rtr_athena.run_query(
            NoStop(one_row, states={"query": ["RUNNING"]}),
            "select 1",
            timeout=3,
            sleep=clock.sleep,
            clock=clock.now,
        )


def test_run_id_with_a_trailing_newline_is_refused():
    with pytest.raises(rtr_athena.AthenaError):
        rtr_athena.run_id_list(["e1-dev-001\n"])
    assert dq.main(["--run-id", "e1-dev-001\n"], client=FakeAthena(one_row), env={}) == 2


# === rtr_data_quality =====================================================================
def run_dq(fake, extra=()):
    return dq.main(["--run-id", RUN_ID, *extra], client=fake, env={})


def test_dq_clean_data_is_zero_on_every_check(world, capsys):
    fake = FakeAthena(dq_answer(world))
    assert run_dq(fake) == 0
    out = capsys.readouterr()
    for name in DQ_NAMES:
        assert f"PASS {name} 0" in out.out
    assert "proved offline by the generator tests, not live" in out.out
    assert len(fake.sql) == len(DQ_NAMES)
    no_secrets(out.out + out.err)


def first(rows, event_type):
    return next(r for r in rows if r["event_type"] == event_type)


def m_null_id(w):
    w.silver[0]["event_id"] = None


def m_dup_id(w):
    w.silver[1]["event_id"] = w.silver[0]["event_id"]


def m_purpose(w):
    w.silver[0]["purpose_code"] = "XXXX"


def m_uetr(w):
    w.silver[0]["uetr"] = "not-a-uetr"


def m_date(w):
    w.silver[0]["interbank_settlement_date"] = ref.WINDOW_LAST.replace(year=2027)


def m_two_uetrs(w):
    first(w.silver, "pacs.002")["uetr"] = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"


def m_null_status(w):
    first(w.silver, "pacs.002")["status"] = None


def m_negative_latency(w):
    p = next(p for p in w.payments if p["status_at"] is not None)
    p["status_at"] = p["submitted_at"].replace(year=p["submitted_at"].year - 1)


def m_wrong_type_status(w):
    first(w.silver, "pacs.002")["status"] = "7"  # a JSON number reads as a string in the struct


def m_bronze_key(w):
    first(w.bronze, "pacs.008")["payload"]["status"] = "ACSC"


DQ_MUTATIONS = [
    (m_null_id, "event_id_null"),
    (m_dup_id, "event_id_duplicate"),
    (m_purpose, "purpose_code_not_accepted"),
    (m_uetr, "uetr_bad_format"),
    (m_date, "settlement_date_outside_window"),
    (m_two_uetrs, "uetr_differs_per_end_to_end_id"),
    (m_null_status, "pacs002_status_null"),
    (m_negative_latency, "negative_status_latency"),
    (m_wrong_type_status, "status_not_accepted"),
    (m_bronze_key, "bronze_payload_key_violation"),
]


@pytest.mark.parametrize("mutate,check", DQ_MUTATIONS, ids=[c for _, c in DQ_MUTATIONS])
def test_dq_mutation_is_caught_by_its_own_check(world, capsys, mutate, check):
    mutate(world)
    fake = FakeAthena(dq_answer(world))
    assert run_dq(fake) == 3
    out = capsys.readouterr()
    assert re.search(rf"FAIL {check} [1-9]\d*", out.out)
    no_secrets(out.out + out.err)


def test_dq_duplicate_pair_is_caught(world):
    w = world
    w.silver.append(dict(w.silver[0], event_id="extra-1"))
    assert dq_answer(w)("uetr_event_type_duplicate")[1][0]["violations"] > 0


def test_dq_query_failure_is_exit_3_and_not_a_pass(world, capsys):
    fake = FakeAthena(dq_answer(world), states={"uetr_bad_format": ["FAILED"]})
    assert run_dq(fake) == 3
    assert "PASS" not in capsys.readouterr().out


def test_dq_bad_result_shape_fails_closed(world):
    fake = FakeAthena(lambda n: (["violations"], []))
    assert run_dq(fake) == 3


class DeniedError(Exception):
    def __init__(self):
        super().__init__("not authorized to perform athena:StartQueryExecution on arn:aws:x")
        self.response = {"Error": {"Code": "AccessDenied"}}


def test_dq_access_denied_is_exit_3_without_the_message(capsys):
    class Denying:
        def start_query_execution(self, **kwargs):
            raise DeniedError()

    assert dq.main(["--run-id", RUN_ID], client=Denying(), env={}) == 3
    err = capsys.readouterr().err
    assert "AccessDenied" in err
    no_secrets(err)


@pytest.mark.parametrize(
    "argv",
    [["--run-id", "a'b"], [], ["--run-id", RUN_ID, "--region", "us-east-1"], ["--bogus"]],
)
def test_dq_usage_errors_are_exit_2_before_any_call(argv):
    fake = FakeAthena(one_row)
    assert dq.main(argv, client=fake, env={}) == 2
    assert fake.sql == {}


# === reconcile ============================================================================
def run_rec(world_or_answer, objects, tmp_path, *extra, env=ENV, states=None, s3=None):
    answer = rec_answer(world_or_answer) if isinstance(world_or_answer, World) else world_or_answer
    athena = FakeAthena(answer, states=states)
    client = {"s3": s3 or ObjectsS3(objects), "athena": athena}
    code = reconcile.main(
        ["--run-id", RUN_ID, "--report-dir", str(tmp_path), *extra], client=client, env=env
    )
    return code, athena


def report_of(tmp_path):
    return json.loads((tmp_path / f"reconciliation-{RUN_ID}.json").read_text())


def counts_of(report):
    return {k: v["count"] for k, v in report["classes"].items()}


def assert_report_clean_of_secrets(tmp_path):
    text = (tmp_path / f"reconciliation-{RUN_ID}.json").read_text()
    for key in re.findall(r'"(\w+)":', text):
        assert "bucket" not in key.lower() and "arn" not in key.lower()
    no_secrets(text)


def test_reconcile_clean_exit_0_and_zero_report(dev, world, tmp_path, capsys):
    code, athena = run_rec(world, dev[0], tmp_path)
    assert code == 0
    report = report_of(tmp_path)
    assert report["run_id"] == RUN_ID and report["verdict"] == "pass"
    assert report["filter_dropped"] == 0
    assert all(c == 0 for c in counts_of(report).values())
    assert report["levels"]["L0_manifest"]["events"] == report["levels"]["L0_athena"]["events"]
    assert report["levels"]["L1_silver"]["events"] == report["levels"]["L0_athena"]["events"]
    assert set(athena.sql.values()) and len(athena.sql) == 3
    assert_report_clean_of_secrets(tmp_path)
    out = capsys.readouterr()
    no_secrets(out.out + out.err)


def test_explained_list_is_only_the_filter_drop():
    assert list(reconcile.EXPLAINED) == ["event_family_filter_drop"]
    assert set(reconcile.CLASSES) >= set(reconcile.EXPLAINED)


def test_reconcile_dt_outside_projection(dev, world, tmp_path):
    objects, bronze = dev
    objects = dict(objects)
    manifest = json.loads(objects[manifest_key()])
    old_dt = manifest["files"][0]["path"].split("/")[0].removeprefix("dt=")
    new_dt = "2025-12-31"
    for f in manifest["files"]:
        if f["path"].startswith(f"dt={old_dt}/"):
            old_key = f"rtr_bulk/run_id={RUN_ID}/{f['path']}"
            f["path"] = f["path"].replace(f"dt={old_dt}", f"dt={new_dt}")
            objects[f"rtr_bulk/run_id={RUN_ID}/{f['path']}"] = objects.pop(old_key)
    objects[manifest_key()] = json.dumps(manifest).encode()
    for r in world.bronze:
        if r["_dt"] == old_dt:
            r["_dt"] = new_dt
    world.rebuild()
    code, _ = run_rec(world, objects, tmp_path)
    assert code == 3
    counts = counts_of(report_of(tmp_path))
    assert counts["manifest_vs_s3"] == 0  # the S3 gate itself passed
    assert counts["dt_outside_projection"] > 0
    assert counts["athena_short_in_range"] == 0
    assert report_of(tmp_path)["verdict"] == "fail"


def test_reconcile_manifest_above_athena(dev, world, tmp_path):
    del world.bronze[:3]
    world.rebuild()
    code, _ = run_rec(world, dev[0], tmp_path)
    assert code == 3
    counts = counts_of(report_of(tmp_path))
    assert counts["athena_short_in_range"] == 3  # S3 gate passed, Athena is short
    assert counts["dt_outside_projection"] == 0
    assert counts["bronze_dup_or_extra"] == 0


def test_reconcile_athena_above_manifest(dev, world, tmp_path):
    world.bronze.extend(copy.deepcopy(world.bronze[:3]))
    world.rebuild()
    code, _ = run_rec(world, dev[0], tmp_path)
    assert code == 3
    assert counts_of(report_of(tmp_path))["bronze_dup_or_extra"] == 3


def test_reconcile_s3_gate_failure_is_unexplained(dev, world, tmp_path):
    objects = dict(dev[0])
    del objects[sorted(k for k in objects if k.endswith(".json") and "part-" in k)[0]]
    code, _ = run_rec(world, objects, tmp_path)
    assert code == 3
    assert counts_of(report_of(tmp_path))["manifest_vs_s3"] == 1


def test_reconcile_silver_short(dev, world, tmp_path):
    del world.silver[-5:]
    code, _ = run_rec(world, dev[0], tmp_path)
    assert code == 3
    counts = counts_of(report_of(tmp_path))
    assert counts["bronze_vs_silver"] == 5
    assert counts["event_family_filter_drop"] == 0


def test_reconcile_silver_above_bronze(dev, world, tmp_path):
    world.silver.extend(copy.deepcopy(world.silver[:2]))
    code, _ = run_rec(world, dev[0], tmp_path)
    assert code == 3
    assert counts_of(report_of(tmp_path))["silver_exceeds_bronze"] == 2


def test_reconcile_agreed_filter_drop_is_explained_and_warns(dev, world, tmp_path, capsys):
    for r in world.bronze[:4]:
        r["event_family"] = "other"  # still four rows in Athena and in the manifest
    world.rebuild()
    code, _ = run_rec(world, dev[0], tmp_path)
    assert code == 0
    report = report_of(tmp_path)
    assert report["filter_dropped"] == 4 and report["verdict"] == "pass"
    drop = report["classes"]["event_family_filter_drop"]
    assert drop == {"count": 4, "class": "explained"}
    out = capsys.readouterr().out
    assert "WARN" in out and "event_family_filter_drop" in out


def test_reconcile_filter_drop_that_disagrees_is_unexplained(dev, world, tmp_path):
    for r in world.bronze[:4]:
        r["event_family"] = "other"
    world.rebuild()
    del world.silver[-2:]  # silver is two rows shorter than bronze minus the filter drop
    code, _ = run_rec(world, dev[0], tmp_path)
    assert code == 3
    counts = counts_of(report_of(tmp_path))
    assert counts["event_family_filter_drop"] == 0 and counts["bronze_vs_silver"] == 2


@pytest.mark.parametrize(
    "column,value,klass",
    [
        ("payments_diff", -5, "payments_diff"),  # gold fan-out: more gold than silver
        ("participant_day_008_diff", -5, "participant_day_008_diff"),
        ("participant_day_002_diff", 2, "participant_day_002_diff"),
        ("orphan_status_count", 2, "orphan_status_count"),
        ("payments_without_status", 3, "payments_without_status"),
        ("amount_diff", "10.50", "amount_diff"),
    ],
)
def test_reconcile_gold_break_is_unexplained(dev, world, tmp_path, column, value, klass):
    world.gold[column] = value
    code, _ = run_rec(world, dev[0], tmp_path)
    assert code == 3
    report = report_of(tmp_path)
    assert report["classes"][klass]["count"] > 0
    assert report["classes"][klass]["class"] == "unexplained"
    assert report["verdict"] == "fail"
    assert_report_clean_of_secrets(tmp_path)


def test_reconcile_missing_gold_row_is_unexplained(dev, world, tmp_path):
    answer = rec_answer(world)

    def no_gold(name):
        return (GOLD_COLS, []) if name == "gold_reconciliation" else answer(name)

    code, _ = run_rec(no_gold, dev[0], tmp_path)
    assert code == 3
    assert counts_of(report_of(tmp_path))["gold_row_missing"] == 1


@pytest.mark.parametrize("column", ["payments_diff", "amount_diff", "gold_payments"])
def test_reconcile_null_gold_column_is_a_break_not_a_traceback(dev, world, tmp_path, column):
    world.gold[column] = None
    code, _ = run_rec(world, dev[0], tmp_path)
    assert code == 3
    report = report_of(tmp_path)
    assert report["classes"]["gold_row_invalid"] == {"count": 1, "class": "unexplained"}
    assert report["verdict"] == "fail"


def test_reconcile_null_bronze_count_is_exit_3_without_a_traceback(dev, world, tmp_path, capsys):
    answer = rec_answer(world)

    def null_n(name):
        cols, rows = answer(name)
        if name == "bronze_by_run_dt":
            rows = [dict(r, n=None) for r in rows]
        return cols, rows

    code, _ = run_rec(null_n, dev[0], tmp_path)
    assert code == 3
    assert "Traceback" not in capsys.readouterr().err


@pytest.mark.parametrize("state", ["FAILED", "CANCELLED"])
def test_reconcile_failed_query_is_exit_3_and_writes_no_report(dev, world, tmp_path, state):
    code, _ = run_rec(world, dev[0], tmp_path, states={"silver_by_run": [state]})
    assert code == 3
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize(
    "extra,env",
    [
        (["--region", "us-east-1"], ENV),
        ([], {}),
    ],
)
def test_reconcile_usage_errors_are_exit_2_before_any_call(dev, world, tmp_path, extra, env):
    s3 = ObjectsS3(dev[0])
    code, athena = run_rec(world, dev[0], tmp_path, *extra, env=env, s3=s3)
    assert code == 2
    assert s3.calls == [] and athena.sql == {}
    assert list(tmp_path.iterdir()) == []


def test_reconcile_invalid_run_id_is_exit_2(dev, world, tmp_path):
    client = {"s3": ObjectsS3(dev[0]), "athena": FakeAthena(rec_answer(world))}
    assert (
        reconcile.main(["--run-id", "a'b", "--report-dir", str(tmp_path)], client=client, env=ENV)
        == 2
    )


def test_reconcile_never_reads_a_part_file(dev, world, tmp_path):
    s3 = ObjectsS3(dev[0])
    run_rec(world, dev[0], tmp_path, s3=s3)
    for name, key in s3.calls:
        assert name in ("get_object", "list_objects_v2")
        if name == "get_object":
            assert key.endswith("_manifest.json")


# === residency_check ======================================================================
E1_BUCKETS = {
    k: f"cerberus-kelvora-{k}-{ACCT}" for k in ("bronze", "silver", "gold", "athena-results")
}
PLATFORM = f"cerberus-platform-state-{ACCT}"
RES_ENV = {
    "KELVORA_BRONZE_BUCKET": E1_BUCKETS["bronze"],
    "KELVORA_SILVER_BUCKET": E1_BUCKETS["silver"],
    "KELVORA_GOLD_BUCKET": E1_BUCKETS["gold"],
}


class Fake:
    """Base of the residency fakes: a call outside the allowed set, or a denied one, fails."""

    allowed = ()

    def __init__(self, deny=()):
        self.deny, self.calls = set(deny), []

    def _go(self, name):
        self.calls.append(name)
        if name in self.deny:
            raise DeniedError()

    def __getattr__(self, name):
        if name in type(self).allowed:
            raise AttributeError(name)
        raise AssertionError(f"unexpected call {name}")


class FakeS3R(Fake):
    allowed = ("list_buckets", "get_bucket_location", "list_objects_v2")

    def __init__(self, world, deny=()):
        super().__init__(deny)
        self.world = world

    def list_buckets(self):
        self._go("list_buckets")
        return {"Buckets": copy.deepcopy(self.world["buckets"])}

    def get_bucket_location(self, Bucket):
        self._go("get_bucket_location")
        return {"LocationConstraint": self.world["locations"].get(Bucket)}

    def list_objects_v2(self, Bucket, Prefix, MaxKeys):
        self._go("list_objects_v2")
        assert MaxKeys == 1
        keys = [k for k in self.world["objects"].get(Bucket, []) if k.startswith(Prefix)]
        return {"KeyCount": len(keys[:1])}


class FakeGlue(Fake):
    allowed = ("get_database", "get_tables")

    def __init__(self, world, deny=()):
        super().__init__(deny)
        self.world = world

    def get_database(self, Name):
        self._go("get_database")
        assert Name == "kelvora"
        return {"Database": {"Name": Name}}

    def get_tables(self, DatabaseName, NextToken=None):
        self._go("get_tables")
        tables = self.world["tables"]
        start = int(NextToken or 0)
        page = {"TableList": copy.deepcopy(tables[start : start + 2])}
        if start + 2 < len(tables):
            page["NextToken"] = str(start + 2)
        return page


class FakeAthenaWG(Fake):
    allowed = ("get_work_group",)

    def __init__(self, world, deny=()):
        super().__init__(deny)
        self.world = world

    def get_work_group(self, WorkGroup):
        self._go("get_work_group")
        assert WorkGroup == "cerberus_kelvora"
        out = {"OutputLocation": self.world["wg_output"]}
        return {"WorkGroup": {"Configuration": {"ResultConfiguration": out}}}


class FakeLambda(Fake):
    allowed = ("get_function",)

    def __init__(self, world, deny=()):
        super().__init__(deny)
        self.world = world

    def get_function(self, FunctionName):
        self._go("get_function")
        self.world["function_asked"] = FunctionName
        return {"Configuration": {"FunctionArn": self.world["lambda_arn"]}}


class FakeApiGw(Fake):
    allowed = ("get_apis",)

    def __init__(self, world, deny=()):
        super().__init__(deny)
        self.world = world

    def get_apis(self, NextToken=None):
        self._go("get_apis")
        return {"Items": copy.deepcopy(self.world["apis"])}


class FakeTagging(Fake):
    allowed = ("get_resources",)

    def __init__(self, world, region, deny=()):
        super().__init__(deny)
        self.world, self.region = world, region

    def get_resources(self, TagFilters, PaginationToken=None):
        self._go("get_resources")
        err = self.world.get("tag_fail", {}).get(self.region)
        if err:
            raise err
        assert TagFilters == [{"Key": "engagement", "Values": ["e1"]}]
        arns = self.world["tagged"].get(self.region, [])
        start = int(PaginationToken or 0)
        page = {"ResourceTagMappingList": [{"ResourceARN": a} for a in arns[start : start + 1]]}
        if start + 1 < len(arns):
            page["PaginationToken"] = str(start + 1)
        return page


def clean_world():
    buckets = [{"Name": n, "BucketRegion": "ca-central-1"} for n in E1_BUCKETS.values()]
    buckets.append({"Name": PLATFORM, "BucketRegion": "us-east-1"})
    buckets.append({"Name": "someone-elses-bucket", "BucketRegion": "us-east-1"})
    loc = lambda b, p: f"s3://{E1_BUCKETS[b]}/{p}"  # noqa: E731
    return {
        "buckets": buckets,
        "locations": {},
        "objects": {PLATFORM: ["tfstate/terraform.tfstate"]},
        "tables": [
            {
                "Name": "bronze_rtr_events",
                "StorageDescriptor": {"Location": loc("bronze", "rtr_bulk/")},
            },
            {
                "Name": "rtr_events",
                "StorageDescriptor": {"Location": loc("silver", "t/")},
                "Parameters": {"metadata_location": loc("silver", "t/metadata/00000.json")},
            },
            {"Name": "fct_rtr_payments", "StorageDescriptor": {"Location": loc("gold", "t/")}},
        ],
        "wg_output": loc("athena-results", ""),
        "lambda_arn": f"arn:aws:lambda:ca-central-1:{ACCT}:function:cerberus-kelvora-fraud-api",
        "apis": [
            {
                "ApiEndpoint": "https://abc.execute-api.ca-central-1.amazonaws.com",
                "Tags": {"engagement": "e1"},
            },
            {"ApiEndpoint": "https://zzz.execute-api.us-east-1.amazonaws.com", "Tags": {}},
        ],
        "tagged": {
            "ca-central-1": [
                f"arn:aws:lambda:ca-central-1:{ACCT}:function:f",
                "arn:aws:s3:::cerberus-kelvora-bronze",
            ],
            "us-east-1": [f"arn:aws:iam::{ACCT}:role/e1-role"],  # global IAM is not counted
        },
    }


class FakeEc2(Fake):
    allowed = ("describe_regions",)

    def __init__(self, world, deny=()):
        super().__init__(deny)
        self.world = world

    def describe_regions(self, RegionNames, AllRegions):
        self._go("describe_regions")
        assert AllRegions is True
        status = self.world.get("opt_in", {})
        return {
            "Regions": [
                {"RegionName": r, "OptInStatus": status.get(r, "opt-in-not-required")}
                for r in RegionNames
            ]
        }


def res_clients(w, deny=()):
    deny = set(deny)
    tagging = {}

    def tag_for(region):
        tagging.setdefault(region, FakeTagging(w, region, deny))
        return tagging[region]

    clients = {
        "s3": FakeS3R(w, deny),
        "glue": FakeGlue(w, deny),
        "athena": FakeAthenaWG(w, deny),
        "lambda": FakeLambda(w, deny),
        "apigatewayv2": FakeApiGw(w, deny),
        "tagging": tag_for,
        "ec2": FakeEc2(w, deny),
    }
    return clients, tagging


def run_res(w, capsys, env=RES_ENV, deny=(), argv=()):
    clients, tagging = res_clients(w, deny)
    code = rc.main(list(argv), client=clients, env=env)
    out = capsys.readouterr()
    text = out.out + out.err
    assert "arn:" not in text and not TWELVE_DIGITS.search(text)
    for name in list(E1_BUCKETS.values()) + [PLATFORM]:
        assert name not in text
    return code, out, tagging


def test_residency_clean_passes(capsys):
    code, out, tagging = run_res(clean_world(), capsys)
    assert code == 0
    assert "FAIL" not in out.out and out.out.count("PASS") == 12
    assert "sampled, not exhaustive" in out.out
    assert set(tagging) == {"ca-central-1", *rc.SWEEP_REGIONS}
    assert set(rc.SWEEP_REGIONS) == {
        "us-east-1",
        "us-east-2",
        "us-west-2",
        "eu-west-1",
        "ca-west-1",
    }


def test_residency_bucket_region_fallback_to_get_bucket_location(capsys):
    w = clean_world()
    for b in w["buckets"]:
        if b["Name"] in E1_BUCKETS.values():
            del b["BucketRegion"]
            w["locations"][b["Name"]] = "ca-central-1"
    code, out, _ = run_res(w, capsys)
    assert code == 0


def test_residency_bucket_in_us_east_1_fails(capsys):
    w = clean_world()
    w["buckets"][0]["BucketRegion"] = "us-east-1"
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL e1_bucket_region" in out.out


def test_residency_bucket_with_no_location_constraint_is_us_east_1(capsys):
    w = clean_world()
    del w["buckets"][0]["BucketRegion"]  # location None means us-east-1
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL e1_bucket_region" in out.out


def test_residency_wrong_bucket_count_fails(capsys):
    w = clean_world()
    w["buckets"].append({"Name": f"cerberus-kelvora-extra-{ACCT}", "BucketRegion": "ca-central-1"})
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL e1_bucket_count" in out.out


def test_residency_env_bucket_outside_the_set_fails(capsys):
    env = dict(RES_ENV, KELVORA_GOLD_BUCKET="some-other-bucket")
    code, out, _ = run_res(clean_world(), capsys, env=env)
    assert code == 3 and "FAIL env_buckets_in_e1_set" in out.out


def test_residency_table_location_in_another_bucket_fails(capsys):
    w = clean_world()
    w["tables"][2]["StorageDescriptor"]["Location"] = "s3://elsewhere-bucket/t/"
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL glue_locations_in_e1_set" in out.out


def test_residency_iceberg_metadata_location_elsewhere_fails(capsys):
    w = clean_world()
    w["tables"][1]["Parameters"]["metadata_location"] = "s3://elsewhere-bucket/m.json"
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL glue_locations_in_e1_set" in out.out


def test_residency_workgroup_output_elsewhere_fails(capsys):
    w = clean_world()
    w["wg_output"] = "s3://elsewhere-bucket/q/"
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL athena_output_in_e1_set" in out.out


def test_residency_tagged_resource_in_a_swept_region_fails(capsys):
    w = clean_world()
    w["tagged"]["eu-west-1"] = [f"arn:aws:lambda:eu-west-1:{ACCT}:function:f"]
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL tag_sweep_other_regions" in out.out


def test_residency_tagged_resource_with_a_foreign_region_in_home_sweep_fails(capsys):
    w = clean_world()
    w["tagged"]["ca-central-1"].append(f"arn:aws:sns:us-west-2:{ACCT}:t")
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL tag_sweep_home_region" in out.out


def test_residency_lambda_arn_in_another_region_fails(capsys):
    w = clean_world()
    w["lambda_arn"] = f"arn:aws:lambda:us-east-1:{ACCT}:function:cerberus-kelvora-fraud-api"
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL lambda_region" in out.out


def test_residency_lambda_name_comes_from_env_or_the_default(capsys):
    w = clean_world()
    run_res(w, capsys)
    assert w["function_asked"] == "cerberus-kelvora-fraud-api"
    run_res(w, capsys, env=dict(RES_ENV, KELVORA_FRAUD_FUNCTION="another-name"))
    assert w["function_asked"] == "another-name"


def test_residency_api_endpoint_in_another_region_fails(capsys):
    w = clean_world()
    w["apis"][1]["Tags"] = {"engagement": "e1"}
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL apigw_endpoint_region" in out.out


def test_residency_customer_key_in_a_platform_bucket_fails(capsys):
    w = clean_world()
    w["objects"][PLATFORM] = ["rtr_bulk/run_id=x/part-00000.json"]
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL platform_buckets_hold_no_customer_keys" in out.out


def test_residency_platform_bucket_without_a_region_uses_get_bucket_location(capsys):
    w = clean_world()
    del w["buckets"][4]["BucketRegion"]  # the platform bucket; list_buckets gave no region
    w["locations"][PLATFORM] = None  # a us-east-1 bucket has an empty LocationConstraint
    code, out, _ = run_res(w, capsys)
    assert code == 0
    assert "platform_bucket_region_known 0 of 1 unknown, 1 read with GetBucketLocation" in out.out


def test_residency_platform_bucket_location_is_still_checked_for_keys(capsys):
    w = clean_world()
    del w["buckets"][4]["BucketRegion"]
    w["locations"][PLATFORM] = None
    w["objects"][PLATFORM] = ["rtr_bulk/x"]
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL platform_buckets_hold_no_customer_keys" in out.out


def test_residency_get_bucket_location_denied_names_the_action(capsys):
    w = clean_world()
    del w["buckets"][4]["BucketRegion"]
    code, out, _ = run_res(w, capsys, deny=("get_bucket_location",))
    assert code == 3 and "s3:GetBucketLocation" in out.err


def test_residency_list_buckets_pages_are_followed(capsys):
    w = clean_world()
    pages = [w["buckets"][:3], w["buckets"][3:]]

    class Paged(FakeS3R):
        def list_buckets(self, ContinuationToken=None):
            self._go("list_buckets")
            i = int(ContinuationToken or 0)
            page = {"Buckets": copy.deepcopy(pages[i])}
            if i + 1 < len(pages):
                page["ContinuationToken"] = str(i + 1)
            return page

    clients, _ = res_clients(w)
    clients["s3"] = Paged(w)
    assert rc.main([], client=clients, env=RES_ENV) == 0
    assert "PASS e1_bucket_count" in capsys.readouterr().out


def test_residency_tagging_region_failure_names_the_region_not_a_traceback(capsys):
    w = clean_world()
    w["tag_fail"] = {"ca-west-1": RuntimeError("region is not enabled for arn:aws:x")}
    code, out, _ = run_res(w, capsys)
    assert code == 3
    assert "ca-west-1" in out.err and "may not be enabled" in out.err
    assert "Traceback" not in out.err


def test_residency_tagging_client_factory_failure_is_exit_3(capsys):
    w = clean_world()
    clients, _ = res_clients(w)

    def boom(region):
        raise ValueError("no endpoint")

    clients["tagging"] = boom
    assert rc.main([], client=clients, env=RES_ENV) == 3
    assert "may not be enabled" in capsys.readouterr().err


def test_residency_global_service_arns_are_not_strays_but_s3_is(capsys):
    w = clean_world()
    w["tagged"]["us-east-1"] = [
        f"arn:aws:iam::{ACCT}:role/r",
        "arn:aws:cloudfront::" + ACCT + ":distribution/D",
        "arn:aws:route53:::hostedzone/Z",
    ]
    assert run_res(w, capsys)[0] == 0
    w["tagged"]["us-east-1"].append("arn:aws:s3:::some-bucket")
    code, out, _ = run_res(w, capsys)
    assert code == 3 and "FAIL tag_sweep_other_regions" in out.out


@pytest.mark.parametrize(
    "method,action",
    [
        ("list_buckets", "s3:ListAllMyBuckets"),
        ("list_objects_v2", "s3:ListBucket"),
        ("get_database", "glue:GetDatabase"),
        ("get_tables", "glue:GetTables"),
        ("get_work_group", "athena:GetWorkGroup"),
        ("get_function", "lambda:GetFunction"),
        ("get_apis", "apigateway:GET"),
        ("get_resources", "tag:GetResources"),
    ],
)
def test_residency_access_denied_is_exit_3_and_names_the_action(capsys, method, action):
    code, out, _ = run_res(clean_world(), capsys, deny=(method,))
    assert code == 3
    assert action in out.err and "AccessDenied" in out.err


@pytest.mark.parametrize("argv,env", [(["--region", "us-east-1"], RES_ENV), ([], {})])
def test_residency_usage_errors_are_exit_2_before_any_call(capsys, argv, env):
    clients, _ = res_clients(clean_world())
    assert rc.main(argv, client=clients, env=env) == 2
    assert clients["s3"].calls == []


# --- inference_region_declared: FROZEN.json, a local file, no AWS -----------------------
def write_frozen(path, models=None, raw=None, state="draft"):
    """Write a FROZEN.json-shaped file: models is a list of rows, or raw text."""
    if raw is not None:
        path.write_text(raw)
    else:
        path.write_text(json.dumps({"schema": 1, "state": state, "models": models}))
    return path


def row(name, region):
    return {"row": name, "model_id": "UNSET", "profile_id": "UNSET", "source_region": region}


@pytest.fixture(autouse=True)
def frozen_file(tmp_path_factory, monkeypatch):
    """The residency runs read FROZEN.json: point it at a valid file unless a test sets one.

    Its own directory: a test that counts the files in tmp_path must not see this one.
    """
    folder = tmp_path_factory.mktemp("frozen")
    path = write_frozen(folder / "FROZEN.json", [row("primary", "ca-central-1")])
    monkeypatch.setattr(rc, "FROZEN_PATH", path)
    return path


def test_inference_region_ca_central_1_passes(capsys, frozen_file):
    write_frozen(frozen_file, [row("primary", "ca-central-1"), row("secondary", "ca-central-1")])
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 0
    assert "PASS inference_region_declared primary=ca-central-1 secondary=ca-central-1" in out.out
    assert "declared fallback" not in out.out
    assert out.out.count("PASS") == 12 and "FAIL" not in out.out


def test_inference_region_us_east_1_passes_with_fallback_text(capsys, frozen_file):
    write_frozen(frozen_file, [row("primary", "ca-central-1"), row("secondary", "us-east-1")])
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 0
    line = next(x for x in out.out.splitlines() if "inference_region_declared" in x)
    assert line.startswith("PASS inference_region_declared")
    assert "secondary=us-east-1 (declared fallback, data stays in ca-central-1)" in line
    assert "FAIL" not in out.out


def test_inference_region_primary_us_east_1_passes_with_fallback_text(capsys, frozen_file):
    write_frozen(frozen_file, [row("primary", "us-east-1")])
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 0
    assert "primary=us-east-1 (declared fallback, data stays in ca-central-1)" in out.out


@pytest.mark.parametrize("bad", ["eu-west-1", "ca-west-1", "CA-CENTRAL-1", "us-east-2"])
@pytest.mark.parametrize("name", ["primary", "secondary"])
def test_inference_region_bad_region_fails_without_echo(capsys, frozen_file, name, bad):
    rows = [row("primary", "ca-central-1"), row("secondary", "ca-central-1")]
    rows[0 if name == "primary" else 1]["source_region"] = bad
    write_frozen(frozen_file, rows)
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "FAIL inference_region_declared" in out.out
    assert f"{name}=not-allowed" in out.out
    assert bad not in out.out


def test_inference_region_secondary_absent_passes(capsys, frozen_file):
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 0
    assert "PASS inference_region_declared primary=ca-central-1 secondary=absent" in out.out


def test_inference_region_draft_placeholder_passes_without_region(capsys, frozen_file):
    write_frozen(frozen_file, [row("primary", "UNSET"), row("secondary", "UNSET")])
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 0
    line = next(x for x in out.out.splitlines() if "inference_region_declared" in x)
    assert line == (
        "PASS inference_region_declared primary=not set yet (draft freeze) "
        "secondary=not set yet (draft freeze)"
    )


@pytest.mark.parametrize("state", ["frozen", "unknown"])
def test_inference_region_placeholder_fails_unless_draft(capsys, frozen_file, state):
    write_frozen(frozen_file, [row("primary", "UNSET")], state=state)
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "FAIL inference_region_declared primary=placeholder not allowed" in out.out
    assert "not set yet" not in out.out


def test_inference_region_missing_state_fails_placeholder(capsys, frozen_file):
    path = write_frozen(frozen_file, [row("primary", "UNSET")])
    doc = json.loads(path.read_text())
    del doc["state"]
    path.write_text(json.dumps(doc))
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "FAIL inference_region_declared primary=placeholder not allowed" in out.out


def test_inference_region_bad_value_still_fails_in_draft(capsys, frozen_file):
    write_frozen(frozen_file, [row("primary", "UNSET"), row("secondary", "eu-west-1")])
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "secondary=not-allowed" in out.out and "eu-west-1" not in out.out


@pytest.mark.parametrize("state", [5, ["draft"]])
def test_inference_region_non_string_state_is_malformed(capsys, frozen_file, state):
    path = write_frozen(frozen_file, [row("primary", "ca-central-1")])
    doc = json.loads(path.read_text())
    doc["state"] = state
    path.write_text(json.dumps(doc))
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "FAIL inference_region_declared FROZEN.json unreadable or malformed" in out.out


@pytest.mark.parametrize("region", ["ca-central-1 ", "ca-central-1\n", " us-east-1"])
def test_inference_region_padded_region_fails(capsys, frozen_file, region):
    write_frozen(frozen_file, [row("primary", region)])
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "primary=not-allowed" in out.out
    assert "FAIL inference_region_declared" in out.out


def test_inference_region_symlink_to_a_valid_file_fails(capsys, frozen_file, tmp_path, monkeypatch):
    link = tmp_path / "link.json"
    link.symlink_to(frozen_file)
    monkeypatch.setattr(rc, "FROZEN_PATH", link)
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "FAIL inference_region_declared FROZEN.json unreadable or malformed" in out.out


def test_inference_region_directory_path_fails(capsys, frozen_file, tmp_path, monkeypatch):
    folder = tmp_path / "as_dir.json"
    folder.mkdir()
    monkeypatch.setattr(rc, "FROZEN_PATH", folder)
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "FAIL inference_region_declared FROZEN.json unreadable or malformed" in out.out


def test_inference_region_oversize_file_fails(capsys, frozen_file):
    doc = {"schema": 1, "state": "draft", "models": [row("primary", "ca-central-1")]}
    frozen_file.write_text(json.dumps(doc) + " " * (rc.FROZEN_MAX_BYTES + 1 - len(json.dumps(doc))))
    assert frozen_file.stat().st_size == rc.FROZEN_MAX_BYTES + 1
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "FAIL inference_region_declared FROZEN.json unreadable or malformed" in out.out


def test_inference_region_deeply_nested_json_fails_closed(capsys, frozen_file):
    frozen_file.write_text("[" * 60000)
    assert frozen_file.stat().st_size <= rc.FROZEN_MAX_BYTES
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "FAIL inference_region_declared FROZEN.json unreadable or malformed" in out.out
    assert "Traceback" not in out.err


def test_inference_region_bad_frozen_with_a_real_data_failure_prints_both(capsys, frozen_file):
    write_frozen(frozen_file, [row("primary", "eu-west-1")])
    w = clean_world()
    for b in w["buckets"]:
        if b["Name"] == E1_BUCKETS["silver"]:
            b["BucketRegion"] = "us-east-1"
    code, out, _ = run_res(w, capsys)
    assert code == 3
    assert "FAIL e1_bucket_region" in out.out
    assert "FAIL inference_region_declared primary=not-allowed" in out.out


def test_inference_region_bad_frozen_with_access_denied_elsewhere_stops_the_run(
    capsys, frozen_file
):
    frozen_file.write_text("[" * 10)
    code, out, _ = run_res(clean_world(), capsys, deny=("list_buckets",))
    assert code == 3
    assert "inference_region_declared" not in out.out + out.err


@pytest.mark.parametrize(
    "case",
    [
        "missing_file",
        "not_json",
        "models_not_list",
        "row_not_dict",
        "row_unknown_name",
        "row_repeated",
        "source_region_not_string",
        "no_primary",
        "empty_models",
    ],
)
def test_inference_region_malformed_file_fails_closed(capsys, frozen_file, monkeypatch, case):
    marker = "SECRETMARK-do-not-print"
    if case == "missing_file":
        monkeypatch.setattr(rc, "FROZEN_PATH", frozen_file.parent / "absent.json")
    elif case == "not_json":
        write_frozen(frozen_file, raw=f"{{ {marker}")
    elif case == "models_not_list":
        write_frozen(frozen_file, raw=json.dumps({"models": {"row": marker}}))
    elif case == "row_not_dict":
        write_frozen(frozen_file, raw=json.dumps({"models": [marker]}))
    elif case == "row_unknown_name":
        write_frozen(frozen_file, [row(marker, "ca-central-1")])
    elif case == "row_repeated":
        write_frozen(frozen_file, [row("primary", "ca-central-1"), row("primary", "us-east-1")])
    elif case == "source_region_not_string":
        write_frozen(frozen_file, [{"row": "primary", "source_region": [marker]}])
    elif case == "no_primary":
        write_frozen(frozen_file, [row("secondary", "ca-central-1")])
    elif case == "empty_models":
        write_frozen(frozen_file, [])
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 3
    assert "FAIL inference_region_declared FROZEN.json unreadable or malformed" in out.out
    assert marker not in out.out + out.err
    assert "Traceback" not in out.err


# === The make targets and the three-way separation =======================================
OWNER_TARGETS = ("rtr-dq", "rtr-reconcile", "rtr-residency")
TARGET_FILES = ("rtr_data_quality", "reconcile.py", "residency_check")


def test_owner_targets_are_labelled_and_in_phony():
    makefile = (REPO / "Makefile").read_text()
    for target in OWNER_TARGETS:
        m = re.search(rf"^{target}:.*$", makefile, re.MULTILINE)
        assert m, target
        assert "OWNER-RUN" in m.group(0) and "READ-ONLY" in m.group(0), target
        assert re.search(rf"^\.PHONY:.*\b{target}\b", makefile, re.MULTILINE), target
    assert re.search(r"^rtr-checks-test:", makefile, re.MULTILINE)


def test_owner_targets_are_not_in_verify_or_any_workflow():
    texts = [(REPO / "orchestration/verify.sh").read_text()]
    texts += [p.read_text() for p in (REPO / ".github/workflows").glob("*")]
    for text in texts:
        for needle in (*OWNER_TARGETS, *TARGET_FILES):
            assert needle not in text, needle


def test_verify_runs_the_checks_test_once():
    verify = (REPO / "orchestration/verify.sh").read_text()
    assert "make rtr-checks-test" in verify
    assert "--ignore=transform/rtr/tests/test_rtr_athena_checks.py" in verify


# === Make recipes: no Make variable inside shell text ======================================
MAKEFILE = (REPO / "Makefile").read_text()
RTR_TARGETS = (
    "rtr-dev",
    "rtr-sealed",
    "rtr-windows",
    "rtr-upload",
    "rtr-load",
    "rtr-silver",
    "rtr-gold",
    "rtr-dq",
    "rtr-reconcile",
    "rtr-residency",
    "triage-run",
)


def recipe_of(target):
    lines = MAKEFILE.splitlines()
    start = next(i for i, ln in enumerate(lines) if ln.startswith(f"{target}:"))
    out = []
    for ln in lines[start + 1 :]:
        if not ln.startswith("\t"):
            break
        out.append(ln)
    return "\n".join(out)


@pytest.mark.parametrize("target", RTR_TARGETS)
def test_no_recipe_interpolates_a_make_variable_into_shell_text(target):
    recipe = recipe_of(target)
    assert recipe, target
    for var in ("RUN_ID", "OUT", "RTR_VARS", "TRUTH", "PAYMENTS"):
        assert f"$({var})" not in recipe and f"${{{var}}}" not in recipe, (target, var)
        assert f"$(or $({var})" not in recipe, (target, var)


HOSTILE = [
    "a'b",
    "a`touch MARK`",
    "a$(touch MARK)",
    "a\nb",
    "ok\n$(touch MARK)",
    'a"; touch MARK; echo "',
    "-lead",
    "x" * 65,
    "a b",
]


@pytest.fixture
def stub_path(tmp_path):
    """A PATH whose uv, aws, python3 and python are stubs that only write a marker file."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name in ("uv", "aws", "python3", "python"):
        stub = bin_dir / name
        stub.write_text(f"#!/bin/sh\necho {name} >> '{tmp_path}/RAN'\nexit 0\n")
        stub.chmod(0o755)
    return tmp_path


def make(stub_path, target, **variables):
    import subprocess

    env = {
        "PATH": f"{stub_path}/bin:/usr/bin:/bin",
        "HOME": str(stub_path),
        "KELVORA_BRONZE_BUCKET": "fake-test-bucket-name",
        "E1_SALT": "fake",
    }
    # "$$" is Make's escape for a literal dollar, so the value reaches the recipe unchanged.
    args = [
        f"{k}={v.replace('MARK', str(stub_path / 'MARK')).replace('$', '$$')}"
        for k, v in variables.items()
    ]
    return subprocess.run(
        ["make", "-s", "-C", str(REPO), target, *args],
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )


@pytest.mark.parametrize("target", ["rtr-dq", "rtr-reconcile", "rtr-load", "rtr-windows"])
@pytest.mark.parametrize("bad", HOSTILE, ids=range(len(HOSTILE)))
def test_hostile_run_id_is_refused_with_no_side_effect(stub_path, target, bad):
    done = make(stub_path, target, RUN_ID=bad)
    assert done.returncode != 0
    assert "invalid RUN_ID" in done.stdout + done.stderr
    assert not (stub_path / "MARK").exists()
    assert not (stub_path / "RAN").exists()  # no uv, aws or python was started


@pytest.mark.parametrize("bad", HOSTILE[:6], ids=range(6))
def test_hostile_run_id_is_refused_by_upload_and_sealed(stub_path, bad):
    for target in ("rtr-upload", "rtr-sealed"):
        done = make(stub_path, target, RUN_ID=bad, OUT=str(stub_path / "out"))
        assert done.returncode != 0 and "invalid RUN_ID" in done.stdout + done.stderr
    assert not (stub_path / "MARK").exists() and not (stub_path / "RAN").exists()


@pytest.mark.parametrize("target", ["rtr-upload", "rtr-silver", "rtr-gold"])
def test_hostile_path_variables_are_data_not_shell(stub_path, target):
    done = make(
        stub_path,
        target,
        RUN_ID="e1-dev-001",
        OUT="x$(touch MARK)`touch MARK`",
        RTR_VARS="y$(touch MARK)`touch MARK`",
    )
    assert done.returncode != 0
    assert not (stub_path / "MARK").exists()
    assert not (stub_path / "RAN").exists()


def test_hostile_payments_is_refused(stub_path):
    done = make(stub_path, "rtr-dev", PAYMENTS="1; touch MARK")
    assert done.returncode != 0 and "PAYMENTS must be digits" in done.stdout + done.stderr
    assert not (stub_path / "MARK").exists() and not (stub_path / "RAN").exists()


def test_a_valid_run_id_reaches_the_command_as_one_argument(stub_path):
    done = make(stub_path, "rtr-dq", RUN_ID="e1-dev-001")
    assert done.returncode == 0  # the stub uv ran in place of the real one
    assert (stub_path / "RAN").read_text().strip() == "uv"


@pytest.mark.parametrize("status,code", [("not-opted-in", 0), ("opted-in", 3)])
def test_residency_failed_sweep_region_is_skipped_only_when_not_enabled(capsys, status, code):
    w = clean_world()
    w["tag_fail"] = {"ca-west-1": RuntimeError("token is invalid")}
    w["opt_in"] = {"ca-west-1": status}
    got, out, _ = run_res(w, capsys)
    assert got == code
    assert ("not swept: ca-west-1" in out.out) == (code == 0)


def test_residency_disabled_region_check_fails_closed_without_permission(capsys):
    w = clean_world()
    w["tag_fail"] = {"ca-west-1": RuntimeError("token is invalid")}
    w["opt_in"] = {"ca-west-1": "not-opted-in"}
    got, out, _ = run_res(w, capsys, deny=("describe_regions",))
    assert got == 3
    assert "not swept" not in out.out


def test_residency_stray_still_fails_while_a_region_is_skipped(capsys):
    w = clean_world()
    w["tag_fail"] = {"ca-west-1": RuntimeError("token is invalid")}
    w["opt_in"] = {"ca-west-1": "not-opted-in"}
    w["tagged"]["us-east-1"] = ["arn:aws:s3tables:us-east-1::bucket/x"]
    got, out, _ = run_res(w, capsys)
    assert got == 3
    assert "FAIL tag_sweep_other_regions 1 tagged" in out.out


def test_residency_empty_region_answer_fails(capsys, monkeypatch):
    w = clean_world()
    w["tag_fail"] = {"ca-west-1": RuntimeError("token is invalid")}
    monkeypatch.setattr(FakeEc2, "describe_regions", lambda self, **kw: {"Regions": []})
    got, out, _ = run_res(w, capsys)
    assert got == 3
    assert "not swept" not in out.out


def test_residency_access_denied_in_a_disabled_region_still_fails(capsys):
    w = clean_world()
    w["opt_in"] = {"ca-west-1": "not-opted-in"}
    denied = RuntimeError("denied")
    denied.response = {"Error": {"Code": "AccessDeniedException"}}
    w["tag_fail"] = {"ca-west-1": denied}
    got, out, _ = run_res(w, capsys)
    assert got == 3
    assert "not swept" not in out.out


def test_residency_the_tagged_budget_is_a_global_service_not_a_stray(capsys):
    w = clean_world()
    w["tagged"]["us-east-1"] = ["arn:aws:budgets:::budget/cerberus-kelvora-e1"]
    got, out, _ = run_res(w, capsys)
    assert got == 0
    assert "PASS tag_sweep_other_regions 0 tagged" in out.out


# --- the us-east-1 region_reason (ADR 0032 amendment 2026-12-19, item 3) ----------------------
def reason_row(name, region, reason=None, has_reason=True):
    out = {"row": name, "model_id": "UNSET", "profile_id": "UNSET", "source_region": region}
    if has_reason:
        out["region_reason"] = reason
    return out


@pytest.mark.parametrize("reason", [None, "", "   ", "UNSET"])
def test_inference_region_frozen_us_east_1_without_a_reason_fails(capsys, frozen_file, reason):
    rows = [row("primary", "ca-central-1"), reason_row("secondary", "us-east-1", reason)]
    write_frozen(frozen_file, rows, state="frozen")
    code, out, _ = run_res(clean_world(), capsys)
    assert code != 0
    want = "FAIL inference_region_declared primary=ca-central-1 secondary=us-east-1 reason missing"
    assert want in out.out
    assert "declared fallback" not in out.out


def test_inference_region_frozen_us_east_1_with_a_missing_reason_key_fails(capsys, frozen_file):
    write_frozen(frozen_file, [row("primary", "us-east-1")], state="frozen")
    code, out, _ = run_res(clean_world(), capsys)
    assert code != 0 and "primary=us-east-1 reason missing" in out.out


def test_inference_region_frozen_us_east_1_with_a_reason_passes_without_printing_it(
    capsys, frozen_file
):
    write_frozen(frozen_file, [row("primary", "ca-central-1"),
                               reason_row("secondary", "us-east-1", "secret owner text")],
                 state="frozen")  # fmt: skip
    code, out, _ = run_res(clean_world(), capsys)
    line = next(x for x in out.out.splitlines() if "inference_region_declared" in x)
    assert line.startswith("PASS inference_region_declared")
    assert "secondary=us-east-1 (declared fallback, data stays in ca-central-1)" in line
    assert "secret owner text" not in out.out + out.err


def test_inference_region_draft_us_east_1_without_a_reason_still_passes(capsys, frozen_file):
    write_frozen(frozen_file, [reason_row("primary", "us-east-1", None, has_reason=False)])
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 0 and "primary=us-east-1 (declared fallback" in out.out


def test_inference_region_frozen_ca_central_1_needs_no_reason(capsys, frozen_file):
    write_frozen(frozen_file, [row("primary", "ca-central-1")], state="frozen")
    code, out, _ = run_res(clean_world(), capsys)
    assert code == 0 and "primary=ca-central-1" in out.out
