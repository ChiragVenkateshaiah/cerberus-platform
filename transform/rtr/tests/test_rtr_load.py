"""18.6 PR B: the rtr load gate (rtr_load.py), tested offline with a fake S3 client.

The fake serves a small generated dev set from a temp directory. It records every call, so
the tests assert that the gate never writes, never deletes and never reads a part file.
No AWS, no network, no boto3.
"""

import json
import re
from pathlib import Path

import generate_rtr as g
import pytest
import rtr_load

RUN_ID = g.DEV_RUN_ID
BUCKET_NAME = "fake-test-bucket-name"
ENV = {"KELVORA_BRONZE_BUCKET": BUCKET_NAME}
PAYMENTS = 2000


class FakeS3:
    """A dict of key -> bytes with the three calls the gate may use."""

    def __init__(self, objects, page_size=7):
        self.objects = dict(objects)
        self.calls = []
        self.page_size = page_size

    def get_object(self, Bucket, Key):
        self.calls.append(("get_object", Key))
        if Key not in self.objects:
            raise KeyError(Key)
        data = self.objects[Key]

        class Body:
            def read(self_inner):
                return data

        return {"Body": Body()}

    def list_objects_v2(self, Bucket, Prefix, ContinuationToken=None):
        self.calls.append(("list_objects_v2", Prefix))
        keys = sorted(k for k in self.objects if k.startswith(Prefix))
        start = int(ContinuationToken or 0)
        chunk = keys[start : start + self.page_size]
        more = start + self.page_size < len(keys)
        page = {
            "Contents": [{"Key": k, "Size": len(self.objects[k])} for k in chunk],
            "IsTruncated": more,
        }
        if more:
            page["NextContinuationToken"] = str(start + self.page_size)
        return page

    def __getattr__(self, name):  # any other call (put_object, delete_object, ...) is a bug
        raise AssertionError(f"unexpected S3 call {name}")


@pytest.fixture(scope="module")
def dev_objects(tmp_path_factory):
    base = tmp_path_factory.mktemp("rtr_load_sample")
    g.generate(
        base / "bronze", RUN_ID, g.DEV_SEED, g.DEFAULT_NOW, PAYMENTS, base / "truth", g.PLAN["dev"]
    )
    root = Path(base / "bronze")
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}


@pytest.fixture
def s3(dev_objects):
    return FakeS3(dev_objects)


def prefix(run_id=RUN_ID):
    return f"rtr_bulk/run_id={run_id}/"


def manifest_of(s3, run_id=RUN_ID):
    return json.loads(s3.objects[prefix(run_id) + "_manifest.json"])


def set_manifest(s3, manifest, run_id=RUN_ID):
    s3.objects[prefix(run_id) + "_manifest.json"] = json.dumps(manifest).encode()


def parts(s3):
    return sorted(k for k in s3.objects if re.search(r"/part-\d{5}\.json$", k))


def run(s3, tmp_path, *extra, env=ENV, run_ids=(RUN_ID,)):
    out = tmp_path / "vars.json"
    argv = [a for r in run_ids for a in ("--run-id", r)] + ["--vars-out", str(out), *extra]
    return rtr_load.main(argv, s3=s3, env=env), out


def assert_clean_calls(s3):
    for name, key in s3.calls:
        assert name in ("get_object", "list_objects_v2")
        if name == "get_object":
            assert key.endswith("_manifest.json")
            assert "part-" not in key


def test_untouched_run_passes_and_writes_vars(s3, tmp_path, capsys):
    code, out = run(s3, tmp_path)
    assert code == 0
    assert json.loads(out.read_text()) == {"rtr_run_ids": [RUN_ID]}
    line = json.loads(capsys.readouterr().out)
    m = manifest_of(s3)
    assert line == {
        "run_id": RUN_ID,
        "files": len(m["files"]),
        "bytes": m["bytes"],
        "events": m["events"]["total"],
    }
    assert any(c[0] == "list_objects_v2" for c in s3.calls)
    assert_clean_calls(s3)


def test_pagination_is_followed(dev_objects, tmp_path):
    fake = FakeS3(dev_objects, page_size=1)
    code, _ = run(fake, tmp_path)
    assert code == 0
    assert sum(c[0] == "list_objects_v2" for c in fake.calls) > 1


def test_two_run_ids_pass(s3, tmp_path):
    for k in [k for k in s3.objects if k.startswith(prefix())]:
        s3.objects[k.replace(f"run_id={RUN_ID}", "run_id=other-001")] = s3.objects[k]
    m = manifest_of(s3, "other-001")
    m["run_id"] = "other-001"
    set_manifest(s3, m, "other-001")
    code, out = run(s3, tmp_path, run_ids=(RUN_ID, "other-001"))
    assert code == 0
    assert json.loads(out.read_text()) == {"rtr_run_ids": [RUN_ID, "other-001"]}


def test_one_of_two_failing_writes_nothing(s3, tmp_path):
    for k in [k for k in s3.objects if k.startswith(prefix())]:
        s3.objects[k.replace(f"run_id={RUN_ID}", "run_id=other-001")] = s3.objects[k]
    # other-001 keeps the manifest run_id of the first run: mismatch
    code, out = run(s3, tmp_path, run_ids=(RUN_ID, "other-001"))
    assert code == 3
    assert not out.exists()


def test_failure_removes_a_stale_vars_file(s3, tmp_path):
    out = tmp_path / "vars.json"
    out.write_text('{"rtr_run_ids": ["old"]}')
    del s3.objects[parts(s3)[0]]
    assert rtr_load.main(["--run-id", RUN_ID, "--vars-out", str(out)], s3=s3, env=ENV) == 3
    assert not out.exists()


def fail_case(s3, tmp_path):
    code, out = run(s3, tmp_path)
    assert code == 3
    assert not out.exists()
    assert_clean_calls(s3)


def test_missing_part(s3, tmp_path):
    del s3.objects[parts(s3)[0]]
    fail_case(s3, tmp_path)


def test_extra_part(s3, tmp_path):
    s3.objects[prefix() + "dt=2026-11-23/part-99999.json"] = b"{}\n"
    fail_case(s3, tmp_path)


def test_changed_size(s3, tmp_path):
    key = parts(s3)[0]
    s3.objects[key] = s3.objects[key] + b" "
    fail_case(s3, tmp_path)


def test_missing_manifest(s3, tmp_path):
    del s3.objects[prefix() + "_manifest.json"]
    fail_case(s3, tmp_path)


def test_manifest_run_id_mismatch(s3, tmp_path):
    m = manifest_of(s3)
    m["run_id"] = "someone-else"
    set_manifest(s3, m)
    fail_case(s3, tmp_path)


def test_event_count_mismatch(s3, tmp_path):
    m = manifest_of(s3)
    m["files"][0]["events"] += 1
    set_manifest(s3, m)
    fail_case(s3, tmp_path)


def test_event_family_counts_mismatch(s3, tmp_path):
    m = manifest_of(s3)
    m["events"]["pacs.002"] -= 1
    set_manifest(s3, m)
    fail_case(s3, tmp_path)


def test_wrong_manifest_bytes(s3, tmp_path):
    m = manifest_of(s3)
    m["bytes"] += 1
    set_manifest(s3, m)
    fail_case(s3, tmp_path)


def test_wrong_manifest_file_bytes(s3, tmp_path):
    m = manifest_of(s3)
    m["files"][0]["bytes"] += 1
    set_manifest(s3, m)
    fail_case(s3, tmp_path)


@pytest.mark.parametrize("bad", ["a'b", "", "x" * 65, "-lead", "a b", "a/b"])
def test_invalid_run_id_rejected_before_any_s3_call(s3, tmp_path, bad):
    code, out = run(s3, tmp_path, run_ids=(bad,))
    assert code == 2
    assert s3.calls == []
    assert not out.exists()


def test_valid_64_char_run_id_shape_is_accepted():
    assert rtr_load.RUN_ID_RE.match("a" * 64)


def test_no_run_id_is_a_usage_error(s3, tmp_path):
    assert rtr_load.main(["--vars-out", str(tmp_path / "v.json")], s3=s3, env=ENV) == 2
    assert s3.calls == []


def test_other_region_rejected(s3, tmp_path):
    code, out = run(s3, tmp_path, "--region", "us-east-1")
    assert code == 2
    assert s3.calls == [] and not out.exists()


def test_unset_bucket_env_is_exit_2(s3, tmp_path):
    code, out = run(s3, tmp_path, env={})
    assert code == 2
    assert s3.calls == [] and not out.exists()


def test_output_holds_no_bucket_account_or_arn(s3, tmp_path, capsys):
    run(s3, tmp_path)  # a pass
    del s3.objects[parts(s3)[0]]
    run(s3, tmp_path)  # a failure
    run(s3, tmp_path, env={})  # a config error
    run(s3, tmp_path, run_ids=("a'b",))
    cap = capsys.readouterr()
    text = cap.out + cap.err
    assert BUCKET_NAME not in text
    assert "arn:" not in text
    assert not re.search(r"(?<!\d)\d{12}(?!\d)", text)


def test_empty_run_fails_closed(s3, tmp_path):
    """No files and all-zero counts used to pass and write the vars file."""
    m = manifest_of(s3)
    m["files"] = []
    m["bytes"] = 0
    m["payments"] = 0
    m["events"] = {"total": 0, "pacs.008": 0, "pacs.002": 0}
    set_manifest(s3, m)
    for key in parts(s3):
        del s3.objects[key]
    fail_case(s3, tmp_path)


def test_zero_payments_fails(s3, tmp_path):
    m = manifest_of(s3)
    m["payments"] = 0
    set_manifest(s3, m)
    fail_case(s3, tmp_path)


@pytest.mark.parametrize(
    "where", ["bytes", "events", "payments", "total", "file_bytes", "file_events"]
)
@pytest.mark.parametrize("bad", [123.5, 123.0, True, "5", float("nan"), -1])
def test_non_integer_counts_fail(s3, tmp_path, where, bad):
    """A float must not be truncated by int(); a bool is not a count."""
    m = manifest_of(s3)
    if where == "bytes":
        m["bytes"] = bad
    elif where == "events":
        m["events"]["pacs.008"] = bad
    elif where == "payments":
        m["payments"] = bad
    elif where == "total":
        m["events"]["total"] = bad
    elif where == "file_bytes":
        m["files"][0]["bytes"] = bad
    else:
        m["files"][0]["events"] = bad
    set_manifest(s3, m)
    fail_case(s3, tmp_path)


class SizedS3(FakeS3):
    """Lists the sizes given in `sizes` for a key, so a test can report huge objects."""

    def __init__(self, objects, sizes):
        super().__init__(objects)
        self.sizes = sizes

    def list_objects_v2(self, **kwargs):
        page = super().list_objects_v2(**kwargs)
        for item in page["Contents"]:
            item["Size"] = self.sizes.get(item["Key"], item["Size"])
        return page


def test_large_integer_sizes_pass(tmp_path):
    """Sizes above 2**40 are plain ints: no float rounding, no overflow, and the gate passes."""
    p0, p1 = "dt=2026-11-23/part-00000.json", "dt=2026-11-24/part-00000.json"
    b0, b1 = 2**41, 2**41 + 7
    manifest = {
        "run_id": RUN_ID,
        "files": [{"path": p0, "bytes": b0, "events": 2}, {"path": p1, "bytes": b1, "events": 2}],
        "bytes": b0 + b1,
        "payments": 2,
        "events": {"total": 4, "pacs.008": 2, "pacs.002": 2},
    }
    objects = {
        prefix() + "_manifest.json": json.dumps(manifest).encode(),
        prefix() + p0: b"{}\n",
        prefix() + p1: b"{}\n",
    }
    fake = SizedS3(objects, {prefix() + p0: b0, prefix() + p1: b1})
    code, out = run(fake, tmp_path)
    assert code == 0
    assert json.loads(out.read_text()) == {"rtr_run_ids": [RUN_ID]}
    assert_clean_calls(fake)
