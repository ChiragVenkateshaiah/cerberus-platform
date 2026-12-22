"""10.2 L2a: orchestration/lineage_collect.sh and exercise.sh's lineage_collect().

A fake `aws` on PATH records its arguments and copies nothing anywhere, so no test
reaches AWS. The L1 fixtures are the input. The bucket and the account number below
are placeholders; the account number is the scan's allowed test value.
"""

import importlib.util
import os
import re
import shutil
import subprocess
import sys
import types
from datetime import UTC, datetime
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
SCRIPT = REPO / "orchestration" / "lineage_collect.sh"
EXERCISE = REPO / "orchestration" / "exercise.sh"
FIXTURES = REPO / "lineage" / "extract" / "tests" / "fixtures"
EXTRACTOR = REPO / "lineage" / "extract" / "extract_events.py"
FAKE_ACCOUNT = "123456789012"
BUCKET = f"cerberus-lineage-{FAKE_ACCOUNT}-test"

AWS = """#!/usr/bin/env bash
echo "aws $*" >>"$STUB_LOG"
[[ -z "${STUB_AWS_FAIL_LOGS:-}" || " $* " != *" logs "* ]] || { echo "logs denied" >&2; exit 1; }
[[ -z "${STUB_AWS_FAIL:-}" ]] || {
  echo "denied: s3://$STUB_BUCKET/x for arn:aws:iam::123456789012:user/x" >&2; exit 1; }
exit 0
"""


@pytest.fixture
def env(tmp_path):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    aws = bin_dir / "aws"
    aws.write_text(AWS)
    aws.chmod(0o755)
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    return {
        "TMPDIR": str(scratch),
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "HOME": str(tmp_path),
        "STUB_LOG": str(tmp_path / "aws.log"),
        "STUB_BUCKET": BUCKET,
    }


@pytest.fixture
def spark_dir(tmp_path):
    d = tmp_path / "run-spark"
    d.mkdir()
    shutil.copy(FIXTURES / "spark_single.txt", d / "driver-1.log")
    (d / "nodes.txt").write_text("not a log\n")
    return d


def run(env, *args):
    proc = subprocess.run(
        ["bash", str(SCRIPT), *args],
        env=env, capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL,
    )  # fmt: skip
    return proc.returncode, proc.stdout, proc.stderr


def aws_calls(env):
    path = Path(env["STUB_LOG"])
    return path.read_text().splitlines() if path.exists() else []


def extractor_keys(tmp_path, *inputs):
    out = tmp_path / "expected"
    proc = subprocess.run(
        ["python3", str(EXTRACTOR), *map(str, inputs), "--out", str(out)],
        capture_output=True, text=True,
    )  # fmt: skip
    assert proc.returncode == 0, proc.stdout
    return sorted(str(p.relative_to(out)) for p in out.rglob("*.json"))


def test_dry_run_prints_keys_and_calls_no_aws(env, spark_dir, tmp_path):
    rc, out, err = run(env, "--execution", "exercise-1", "--spark-dir", str(spark_dir))
    assert rc == 0, err
    keys = extractor_keys(tmp_path, spark_dir / "driver-1.log")
    assert keys
    for k in keys:
        assert f"  {k}" in out
    assert f"events: {len(keys)}" in out
    assert "DRY RUN" in out
    assert aws_calls(env) == []


def test_dry_run_with_a_bucket_still_calls_no_aws(env, spark_dir):
    rc, out, _ = run(env, "--execution", "e1", "--spark-dir", str(spark_dir), "--bucket", BUCKET)
    assert rc == 0
    assert aws_calls(env) == []
    assert BUCKET not in out


def test_send_uploads_exactly_the_extractor_keys(env, spark_dir, tmp_path):
    dbt = FIXTURES / "dbt_cloudwatch.txt"
    rc, out, err = run(
        env, "--execution", "e1", "--spark-dir", str(spark_dir), "--dbt-log", str(dbt),
        "--bucket", BUCKET, "--received-date", "2026-12-02", "--send",
    )  # fmt: skip
    assert rc == 0, err
    # The same inputs and date as the hook: the extractor decides the key set.
    out_dir = tmp_path / "expected"
    subprocess.run(
        ["python3", str(EXTRACTOR), str(spark_dir / "driver-1.log"), str(dbt),
         "--out", str(out_dir), "--received-date", "2026-12-02"],
        check=True, capture_output=True,
    )  # fmt: skip
    keys = sorted(str(p.relative_to(out_dir)) for p in out_dir.rglob("*.json"))
    calls = aws_calls(env)
    uploaded = sorted(
        re.search(rf"s3://{BUCKET}/(\S+) --only-show-errors$", c).group(1) for c in calls
    )
    assert uploaded == keys
    assert len(keys) >= 3  # Spark and dbt both contribute
    for c in calls:
        assert c.startswith("aws --profile cerberus-admin ")
        assert " s3 cp " in c
    assert "received_date=2026-12-02/" in keys[0]


def test_extractor_exit_1_uploads_nothing_and_fails(env, tmp_path):
    d = tmp_path / "bad-spark"
    d.mkdir()
    (d / "driver.log").write_text('INFO OpenLineage event: {"eventType":"COMPLETE", bad\n')
    rc, _, err = run(env, "--execution", "e1", "--spark-dir", str(d), "--bucket", BUCKET, "--send")
    assert rc == 1
    assert "nothing uploaded" in err
    assert aws_calls(env) == []


def test_an_upload_failure_exits_1_and_hides_the_bucket(env, spark_dir):
    rc, out, err = run(
        env.copy() | {"STUB_AWS_FAIL": "1"},
        "--execution", "e1", "--spark-dir", str(spark_dir), "--bucket", BUCKET, "--send",
    )  # fmt: skip
    assert rc == 1
    assert BUCKET not in out + err
    assert "upload failed" in err
    assert "denied" in err  # the text is shown, with the account id masked
    assert not re.search(r"(?<!\d)\d{12}(?!\d)", out + err)


def test_empty_spark_dir_and_no_dbt_log_is_skipped_with_a_message(env, tmp_path):
    d = tmp_path / "empty"
    d.mkdir()
    rc, out, _ = run(env, "--execution", "e1", "--spark-dir", str(d), "--bucket", BUCKET, "--send")
    assert rc == 0
    assert "skipped" in out
    assert aws_calls(env) == []


def test_no_input_at_all_is_skipped(env):
    rc, out, _ = run(env, "--execution", "e1")
    assert rc == 0 and "skipped" in out


def test_the_bucket_is_never_printed_in_full_and_no_account_id_appears(env, spark_dir):
    rc, out, err = run(
        env, "--execution", "e1", "--spark-dir", str(spark_dir), "--bucket", BUCKET, "--send"
    )
    assert rc == 0
    assert "uploaded" in out
    assert BUCKET not in out + err
    assert not re.search(r"(?<!\d)\d{12}(?!\d)", out + err)


@pytest.mark.parametrize("name", ["", "a b", "a/b", "a;b", "x" * 81, "$(id)"])
def test_a_bad_execution_name_is_refused(env, spark_dir, name):
    rc, _, err = run(env, "--execution", name, "--spark-dir", str(spark_dir))
    assert rc == 2
    assert "--execution" in err
    assert aws_calls(env) == []


def test_a_missing_execution_name_is_refused(env):
    rc, _, err = run(env)
    assert rc == 2 and "--execution" in err


@pytest.mark.parametrize(
    "bucket",
    ["A-Bucket", "ab", "-lead", "trail-", "a..b", "192.168.0.1", "xn--abc", "a_b_c", "a b c"],
)
def test_a_bad_bucket_name_is_refused(env, spark_dir, bucket):
    rc, _, err = run(
        env, "--execution", "e1", "--spark-dir", str(spark_dir), "--bucket", bucket, "--send"
    )
    assert rc == 2
    assert "bucket" in err
    assert aws_calls(env) == []


def test_send_without_a_bucket_is_refused(env, spark_dir):
    rc, _, err = run(env, "--execution", "e1", "--spark-dir", str(spark_dir), "--send")
    assert rc == 2 and "--bucket" in err
    assert aws_calls(env) == []


def test_fetch_dbt_reads_cloudwatch_and_needs_a_start_time(env, spark_dir):
    rc, _, err = run(env, "--execution", "e1", "--fetch-dbt")
    assert rc == 2 and "--start-time" in err
    rc, _, _ = run(
        env, "--execution", "e1", "--fetch-dbt", "--start-time", "2026-12-02T10:00:00+00:00"
    )
    assert rc == 0  # the fake aws wrote nothing: no input, skipped
    (call,) = aws_calls(env)
    assert " logs filter-log-events " in call
    assert "/ecs/cerberus-orchestration-dbt" in call and "dbt" in call


# exercise.sh: the wrapper is fail-open. The function text is cut out of the script
# and run in a harness, so the test needs no cluster and no terraform.


def wrapper(tmp_path, env, *, lineage_rc, bucket_env=None, enabled="true", tf_ok=True):
    text = EXERCISE.read_text()
    func = re.search(r"^lineage_collect\(\) \{\n.*?^\}\n", text, re.S | re.M).group(0)
    root = tmp_path / "repo"
    (root / "orchestration").mkdir(parents=True, exist_ok=True)
    hook = root / "orchestration" / "lineage_collect.sh"
    hook.write_text(f'#!/usr/bin/env bash\necho "hook $*" >>"$STUB_LOG"\nexit {lineage_rc}\n')
    hook.chmod(0o755)
    tf = tmp_path / "tf"
    tf.write_text(
        '#!/usr/bin/env bash\necho "tf $*" >>"$STUB_LOG"\n'
        + (f"echo {BUCKET}\n" if tf_ok else "exit 1\n")
    )
    tf.chmod(0o755)
    harness = tmp_path / "harness.sh"
    harness.write_text(
        "set -euo pipefail\n"
        f'REPO="{root}" TF="{tf}" LOG_DIR=/x EXECUTION_NAME=ex-1 LINEAGE_ENABLED={enabled}\n'
        'started_at="2026-12-02T10:00:00+00:00"\n'
        'log() { echo "LOG $*"; }\n'
        f"{func}\n"
        "lineage_collect || true\n"
        'echo "after: still running"\n'
    )
    e = dict(env)
    e.pop("LINEAGE_BUCKET", None)
    if bucket_env:
        e["LINEAGE_BUCKET"] = bucket_env
    proc = subprocess.run(
        ["bash", str(harness)], env=e, capture_output=True, text=True, timeout=60
    )  # fmt: skip
    return proc.returncode, proc.stdout, aws_calls(env)


def test_the_exercise_wrapper_is_fail_open(tmp_path, env):
    rc, out, calls = wrapper(tmp_path, env, lineage_rc=1, bucket_env=BUCKET)
    assert rc == 0
    assert "lineage collect failed (fail-open)" in out
    assert "after: still running" in out
    assert any(c.startswith("hook ") and "--send" in c for c in calls)
    assert BUCKET in " ".join(calls)  # passed to the hook as an argument only
    assert BUCKET not in out


def test_the_exercise_wrapper_reads_the_bucket_from_terraform_and_skips_without_one(tmp_path, env):
    rc, out, calls = wrapper(tmp_path, env, lineage_rc=0)
    assert rc == 0
    assert any(c.startswith("tf ") and "-raw lineage_bucket_name" in c for c in calls)
    assert any(c.startswith("hook ") for c in calls)
    Path(env["STUB_LOG"]).unlink()
    rc, out, calls = wrapper(tmp_path / "b", env, lineage_rc=0, tf_ok=False)
    assert rc == 0
    assert "no bucket" in out and "skipped" in out
    assert not any(c.startswith("hook ") for c in calls)


def test_the_exercise_wrapper_does_nothing_with_no_lineage(tmp_path, env):
    rc, out, calls = wrapper(tmp_path, env, lineage_rc=0, enabled="false")
    assert rc == 0 and "LOG" not in out
    assert calls == []


def test_exercise_sh_wires_the_hook_after_the_spark_logs_and_before_the_metrics():
    text = EXERCISE.read_text()
    assert "--no-lineage) LINEAGE_ENABLED=false ;;" in text
    assert text.index("\ncapture_spark_logs\n") < text.index("\nlineage_collect || true\n")
    assert text.index("\nlineage_collect || true\n") < text.index('log "collecting metrics"')
    func = re.search(r"^lineage_collect\(\) \{\n.*?^\}\n", text, re.S | re.M).group(0)
    assert "timeout" in func and "(fail-open)" in func
    assert "--profile" not in func


# Added with the 10.2 L2a review.


def scratch_files(env):
    return list(Path(env["TMPDIR"]).iterdir())


def test_the_temp_dir_is_removed_after_success_and_after_failure(env, spark_dir):
    rc, _, _ = run(
        env, "--execution", "e1", "--spark-dir", str(spark_dir), "--bucket", BUCKET, "--send"
    )
    assert rc == 0 and scratch_files(env) == []
    rc, _, _ = run(
        env | {"STUB_AWS_FAIL": "1"},
        "--execution", "e1", "--spark-dir", str(spark_dir), "--bucket", BUCKET, "--send",
    )  # fmt: skip
    assert rc == 1 and scratch_files(env) == []


def fake_python(tmp_path, body):
    py = tmp_path / "fakepy"
    py.write_text("#!/usr/bin/env bash\n" + body)
    py.chmod(0o755)
    return str(py)


def test_an_empty_log_is_skipped_next_to_a_good_one(env, spark_dir, tmp_path):
    (spark_dir / "empty.log").write_text("")
    seen = tmp_path / "seen.txt"
    py = fake_python(tmp_path, f'echo "$@" >"{seen}"\nexit 0\n')
    rc, _, err = run(env | {"PYTHON": py}, "--execution", "e1", "--spark-dir", str(spark_dir))
    assert rc == 0, err
    args = seen.read_text()
    assert "driver-1.log" in args and "empty.log" not in args


def test_only_log_files_reach_the_extractor(env, spark_dir, tmp_path):
    seen = tmp_path / "seen.txt"
    py = fake_python(tmp_path, f'echo "$@" >"{seen}"\nexit 0\n')
    rc, _, err = run(env | {"PYTHON": py}, "--execution", "e1", "--spark-dir", str(spark_dir))
    assert rc == 0, err
    args = seen.read_text()
    assert "driver-1.log" in args and "nodes.txt" not in args


def test_an_extractor_exit_code_other_than_1_passes_through(env, spark_dir, tmp_path):
    py = fake_python(tmp_path, "echo boom\nexit 2\n")
    rc, _, err = run(
        env | {"PYTHON": py},
        "--execution", "e1", "--spark-dir", str(spark_dir), "--bucket", BUCKET, "--send",
    )  # fmt: skip
    assert rc == 2 and "exit 2" in err
    assert aws_calls(env) == []


def test_start_time_reaches_the_logs_call_as_epoch_ms(env):
    rc, _, _ = run(
        env, "--execution", "e1", "--fetch-dbt", "--start-time", "2026-12-02T10:00:00+00:00"
    )
    assert rc == 0
    (call,) = aws_calls(env)
    assert "--start-time 1796205600000" in call


def test_a_failing_fetch_continues_with_the_spark_logs_and_warns(env, spark_dir):
    rc, out, err = run(
        env | {"STUB_AWS_FAIL_LOGS": "1"},
        "--execution", "e1", "--spark-dir", str(spark_dir),
        "--fetch-dbt", "--start-time", "2026-12-02T10:00:00+00:00",
    )  # fmt: skip
    assert rc == 0, err
    assert "warning: could not fetch the dbt log" in err
    assert "events: " in out and "events: 0" not in out


@pytest.mark.parametrize("date", ["2026-1-02", "20261202", "yesterday", "2026-12-02x"])
def test_a_bad_received_date_is_refused(env, spark_dir, date):
    rc, _, err = run(
        env, "--execution", "e1", "--spark-dir", str(spark_dir), "--received-date", date
    )
    assert rc == 2 and "--received-date" in err


def test_dbt_log_with_fetch_dbt_is_refused(env):
    rc, _, err = run(
        env, "--execution", "e1", "--dbt-log", str(FIXTURES / "dbt_cloudwatch.txt"),
        "--fetch-dbt", "--start-time", "2026-12-02T10:00:00+00:00",
    )  # fmt: skip
    assert rc == 2 and "not both" in err
    assert aws_calls(env) == []


def test_the_key_layout_matches_the_collectors_object_key():
    boto3 = types.ModuleType("boto3")
    boto3.client = lambda *a, **k: None
    sys.modules.setdefault("boto3", boto3)
    spec = importlib.util.spec_from_file_location(
        "collector_handler", REPO / "lineage" / "collector" / "handler.py"
    )
    handler = importlib.util.module_from_spec(spec)
    os.environ.setdefault("LINEAGE_BUCKET", "x")
    spec.loader.exec_module(handler)
    doc = {"job": {"namespace": "ns", "name": "job one"}, "eventType": "COMPLETE",
           "run": {"runId": "abcdef12-0000"}}  # fmt: skip
    key = handler._object_key(doc, datetime(2026, 12, 2, tzinfo=UTC))
    guard = re.search(r"^KEY_RE='(.*)'$", SCRIPT.read_text(), re.M).group(1)
    assert re.search(guard.replace("[:space:]", r"\s"), key)
    assert key.startswith("events/received_date=2026-12-02/")


@pytest.mark.parametrize(
    "key",
    ["events/received_date=2026-12-02/a..b.json", "events/received_date=2026-12-02/../x.json", 
     "other/a.json",
     "events/received_date=2026-12-2/a.json", "events/received_date=2026-12-02/sub/a.json"],
)  # fmt: skip
def test_a_bad_extractor_key_uploads_nothing(env, spark_dir, tmp_path, key):
    py = fake_python(
        tmp_path,
        'while [[ $# -gt 0 ]]; do [[ "$1" == --out ]] && out="$2"; shift; done\n'
        f'f="$out/{key}"\nmkdir -p "$(dirname "$f")"\necho 1 >"$f"\nexit 0\n',
    )
    rc, _, err = run(
        env | {"PYTHON": py},
        "--execution", "e1", "--spark-dir", str(spark_dir), "--bucket", BUCKET, "--send",
    )  # fmt: skip
    assert rc == 1 and "bad object key" in err
    assert aws_calls(env) == []


def test_exercise_sh_keeps_the_timeout_limits():
    text = EXERCISE.read_text()
    func = re.search(r"^lineage_collect\(\) \{\n.*?^\}\n", text, re.S | re.M).group(0)
    assert 'timeout -k 5 60 "$TF"' in func
    assert 'timeout -k 5 150 "$REPO/orchestration/lineage_collect.sh"' in func
