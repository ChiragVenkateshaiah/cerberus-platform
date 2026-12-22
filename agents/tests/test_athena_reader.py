"""18.8 PR B: the Athena reader, the default tools and the owner smoke command, offline.

No boto3, no network. The fakes raise on every call outside start, get, results and stop.
"""

import json
import sys
from pathlib import Path

import pytest
import rtr_athena
from fake_athena_world import BUCKET, OUTPUT, FakeAthenaWorld

from triage import athena_reader, tools_check, triage_loop, triage_run

SQL = "-- tool:series\nselect 1 from t where a = 1 and status is not null"
ARN = "arn:aws:iam::<ACCOUNT_ID>:role/secret-role"


class Clock:
    def __init__(self):
        self.t = 0.0

    def now(self):
        return self.t

    def sleep(self, seconds):
        self.t += seconds


def reader_of(fake, **kw):
    clock = Clock()
    return athena_reader.AthenaReader(fake, BUCKET, sleep=clock.sleep, clock=clock.now, **kw), clock


class EmptyAthena(FakeAthenaWorld):
    def answer(self, sql):
        return ["x"], [{"x": 1}, {"x": None}]


def test_a_query_sends_the_agent_output_location_and_returns_rows():
    fake = EmptyAthena([])
    reader, _ = reader_of(fake)
    assert reader.query("series", SQL) == [{"x": "1"}, {"x": None}]
    assert fake.queries == [SQL]  # the fake asserts WorkGroup, Database and OutputLocation
    assert OUTPUT == "s3://fake-bucket/agent/"


def test_the_reader_makes_only_start_get_results_and_stop_calls():
    fake = EmptyAthena([])
    reader, _ = reader_of(fake)
    reader.query("series", SQL)
    with pytest.raises(AssertionError, match="unexpected Athena call"):
        fake.create_work_group()  # the fake itself refuses any other call
    with pytest.raises(AssertionError):
        fake.put_object()


@pytest.mark.parametrize(
    "sql",
    [
        "-- tool:series\ninsert into t select 1",
        "-- tool:series\ndrop table t",
        "-- tool:series\nselect 1; drop table t",
        "-- tool:series\ncreate table t as select 1",
        "-- tool:series\nupdate t set a = 1",
        "-- tool:series\nunload (select 1) to 's3://x'",
        "select 1",  # no marker
        "-- tool:window_overview\nselect 1",  # another tool's marker
        "",
        None,
        5,
    ],
)
def test_a_query_that_is_not_one_marked_select_is_refused_with_no_call(sql):
    fake = EmptyAthena([])
    reader, _ = reader_of(fake)
    with pytest.raises(athena_reader.ReaderError):
        reader.query("series", sql)
    assert fake.queries == []


@pytest.mark.parametrize("name", ["", "Series", "se ries", "x" * 40, None, "series\n"])
def test_a_bad_query_name_is_refused(name):
    fake = EmptyAthena([])
    reader, _ = reader_of(fake)
    with pytest.raises(athena_reader.ReaderError):
        reader.query(name, SQL)
    assert fake.queries == []


@pytest.mark.parametrize("state", ["FAILED", "CANCELLED", "SURPRISE"])
def test_a_failed_query_gives_a_fixed_error_text(state):
    fake = EmptyAthena([], states={"series": ["RUNNING", state]})
    reader, _ = reader_of(fake)
    with pytest.raises(athena_reader.ReaderError) as err:
        reader.query("series", SQL)
    text = str(err.value)
    assert text == "the Athena query failed: AthenaError"
    for word in ("select", BUCKET, "agent/", "arn:"):
        assert word not in text.lower()


def test_a_timeout_stops_the_open_query_and_raises():
    fake = EmptyAthena([], states={"series": ["RUNNING"]})
    reader, clock = reader_of(fake)
    with pytest.raises(athena_reader.ReaderError, match="AthenaError"):
        reader.query("series", SQL)
    assert fake.stopped == ["q0"]
    assert clock.t >= athena_reader.TIMEOUT == 60.0


def test_the_default_timeout_is_60_seconds_and_the_poll_is_short():
    assert athena_reader.TIMEOUT == 60.0 and athena_reader.POLL_SECONDS <= 1.0


class Raising:
    """A client whose start call fails with an AccessDenied that holds an ARN and the SQL."""

    def start_query_execution(self, **kw):
        err = RuntimeError(f"denied for {ARN} on s3://{BUCKET}/agent/ in {kw['QueryString']}")
        err.response = {"Error": {"Code": "AccessDeniedException", "Message": ARN}}
        raise err

    def __getattr__(self, name):
        raise AssertionError(f"unexpected Athena call {name}")


def test_a_client_error_never_echoes_the_message():
    reader = athena_reader.AthenaReader(Raising(), BUCKET, sleep=lambda s: None)
    with pytest.raises(athena_reader.ReaderError) as err:
        reader.query("series", SQL)
    text = str(err.value)
    assert text == "the Athena query failed: AccessDenied"
    assert ARN not in text and BUCKET not in text and "select" not in text
    assert err.value.__cause__ is None and err.value.__suppress_context__


@pytest.mark.parametrize(
    "bad",
    [None, "", "a", "ab", "A" * 10, "-bucket", "bucket-", "bu cket", "bucket\n", "bu/cket",
     "bucket;x", "b" * 64, "bu..cket", "bu'cket", "arn:aws:s3:::bucket", 5, ["x"], "s3://bucket"],
)  # fmt: skip
def test_a_missing_or_invalid_bucket_fails_closed_and_is_never_echoed(bad):
    env = {} if bad is None else {athena_reader.BUCKET_ENV: bad}
    with pytest.raises(athena_reader.ReaderError) as err:
        athena_reader.bucket_from_env(env)
    assert len(str(bad)) < 4 or str(bad) not in str(err.value)
    with pytest.raises(athena_reader.ReaderError):
        athena_reader.AthenaReader(EmptyAthena([]), bad)


def test_a_valid_bucket_is_accepted():
    assert athena_reader.bucket_from_env({athena_reader.BUCKET_ENV: "my-bucket.name-1"})


def test_make_athena_is_marked_no_cover_and_boto3_is_lazy(monkeypatch):
    monkeypatch.setitem(sys.modules, "boto3", None)
    monkeypatch.setitem(sys.modules, "botocore", None)
    monkeypatch.setitem(sys.modules, "botocore.config", None)
    reader = athena_reader.AthenaReader(EmptyAthena([]), BUCKET)  # a reader needs no boto3
    assert reader.query("series", SQL)
    with pytest.raises(athena_reader.ReaderError) as err:
        athena_reader.make_athena()  # the lazy import fails here, with a fixed text
    assert ARN not in str(err.value) and "ModuleNotFoundError" in str(err.value)
    source = Path(athena_reader.__file__).read_text(encoding="utf-8")
    assert "# pragma: no cover" in source


def test_the_reader_uses_the_shared_rtr_athena_guard():
    assert athena_reader.rtr_athena is rtr_athena
    assert rtr_athena.WORKGROUP == "cerberus_kelvora" and rtr_athena.DATABASE == "kelvora"


# ---- default_tools: fail closed before any AWS call ---------------------------------------


def test_default_tools_fail_closed_without_the_bucket_variable():
    def boom():
        raise AssertionError("no client may be built without a bucket")

    for env in ({}, {athena_reader.BUCKET_ENV: "bad bucket!"}):
        with pytest.raises(triage_run.ToolsUnavailable) as err:
            triage_run.default_tools("run-1", env, athena_factory=boom)
        assert "bad bucket" not in str(err.value)


def test_default_tools_build_the_five_tools_bound_to_the_run_id():
    fake = EmptyAthena([])
    env = {athena_reader.BUCKET_ENV: BUCKET}
    tools = triage_run.default_tools("run-1", env, athena_factory=lambda: fake)
    names = [t["toolSpec"]["name"] for t in tools.config()["tools"]]
    assert names == sorted(["window_overview", "issuer_compare", "series", "creditor_spread",
                            "volume_profile"])  # fmt: skip
    assert fake.queries == []  # building the tools makes no query
    with pytest.raises(triage_loop.ToolError):
        tools.call("series", {"run_id": "x"})


def test_a_role_failure_is_a_fixed_tools_unavailable():
    def refuse():
        raise athena_reader.ReaderError("cannot assume the triage agent role: ClientError")

    env = {athena_reader.BUCKET_ENV: BUCKET}
    with pytest.raises(triage_run.ToolsUnavailable, match="cannot assume"):
        triage_run.default_tools("run-1", env, athena_factory=refuse)


# ---- the owner smoke command, with a fake client ------------------------------------------
LO, HI = "2026-11-25T08:00Z", "2026-11-25T12:00Z"


def test_tools_check_prints_only_shapes_and_sizes(gold_world, capsys):
    from fake_athena_world import RUN_ID

    fake = FakeAthenaWorld(gold_world[0])
    env = {athena_reader.BUCKET_ENV: BUCKET}
    code = tools_check.main(
        ["--run-id", RUN_ID, "--from", LO, "--to", HI], env=env, athena_factory=lambda: fake
    )
    out = capsys.readouterr().out
    assert code == 0 and len(fake.queries) == 5
    lines = out.strip().splitlines()
    assert len(lines) == 6 and lines[-1].endswith("5 of 5 tools answered")
    for line in lines[:5]:
        assert " ok keys=" in line and "chars=" in line
    for word in ("p03", "0.0", "select", BUCKET, "arn:", "2026-11"):
        assert word not in out


def test_tools_check_exit_codes(gold_world, capsys):
    from fake_athena_world import RUN_ID

    def run(argv, env, rows=None, **kw):
        fake = FakeAthenaWorld(rows if rows is not None else gold_world[0], **kw)
        return tools_check.main(argv, env=env, athena_factory=lambda: fake), fake

    env = {athena_reader.BUCKET_ENV: BUCKET}
    good = ["--run-id", RUN_ID, "--from", LO, "--to", HI]
    assert run(good, {})[0] == 2  # no bucket
    assert run(["--run-id", RUN_ID, "--from", HI, "--to", LO], env)[0] == 2  # reversed
    assert run(["--run-id", RUN_ID, "--from", "x", "--to", "y"], env)[0] == 2
    code, fake = run(good, env, states={"series": ["FAILED"]})
    out = capsys.readouterr()
    assert code == 3 and "series: FAIL" in out.out and "4 of 5" in out.out
    assert "select" not in out.out.lower() and BUCKET not in out.out + out.err
    assert json.dumps(out.err).count("arn:") == 0
    long = ["--run-id", RUN_ID, "--from", "2026-11-25T08:00Z", "--to", "2026-11-25T20:00Z"]
    assert run(long, env)[0] == 0  # the smallest bucket that fits 48 buckets is chosen
