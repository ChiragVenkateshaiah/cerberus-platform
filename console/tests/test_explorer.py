"""The run-explorer data builder (19.1a): schema, labels, redaction, hostile input, determinism.

No AWS, no network, no model. The inputs are git files; the hostile inputs are in
fixtures/explorer/ (a small tree `root/` and single hostile model answers in `hostile/`).
"""

import copy
import json
import re
import shutil
from pathlib import Path

import pytest

from cerberus_landing import explorer, showcase

FIX = Path(__file__).parent / "fixtures" / "explorer"
REPO = explorer.REPO
ACCOUNT = "123456789012"  # a made-up ID, never a real one
LAUNCH = REPO / explorer.LAUNCH_REL


def tree(tmp_path) -> Path:
    """A copy of the small fixture tree that a test may change."""
    root = tmp_path / "root"
    shutil.copytree(FIX / "root", root)
    return root


def edit(path: Path, **fields):
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc.update(fields)
    path.write_text(json.dumps(doc), encoding="utf-8")


def build_doc(root: Path):
    return json.loads(explorer.build(root))


def strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for key, value in node.items():
            yield key
            yield from strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from strings(value)


@pytest.fixture(scope="module")
def real_bytes():
    return explorer.build(REPO)


@pytest.fixture(scope="module")
def real(real_bytes):
    return json.loads(real_bytes)


def reject(doc, account=None) -> str:
    with pytest.raises(showcase.RedactionError) as err:
        explorer.gate(doc, account)
    return str(err.value)


# ---- schema and labels ---------------------------------------------------------------


def test_the_real_output_passes_its_own_gate_and_has_the_planned_keys(real):
    explorer.gate(copy.deepcopy(real))
    assert list(real) == [
        "schema_version",
        "generated_from",
        "generated_at",
        "labels",
        "runs",
        "detail",
        "replay",
        "e1_live",
        "dropped",
    ]
    assert real["schema_version"] == 1
    assert real["labels"] == {
        "run": explorer.RUN_LABEL,
        "replay": "synthetic",
        "persona": "(fictional)",
    }
    assert real["e1_live"] == {"published": False}  # the E1 live report does not exist yet
    assert list(real["runs"][0]) == [
        "id",
        "family",
        "kind",
        "status",
        "start",
        "end",
        "size_events",
        "run_seconds",
        "events_per_second",
        "cost_usd",
        "cost_estimated",
        "dq",
        "steps",
        "detail_ref",
    ]
    assert list(real["replay"]) == [
        "label",
        "persona_label",
        "source_label",
        "windows",
        "report",
        "calibration",
    ]
    assert list(real["replay"]["windows"][0]) == [
        "id",
        "from",
        "to",
        "truth",
        "status",
        "stop_reason",
        "steps",
        "answer",
        "synthetic",
        "fictional",
    ]
    assert list(real["replay"]["report"]) == ["counts", "agent", "b0", "b1", "misses"]
    assert set(real["replay"]["calibration"][0]) == {
        "name",
        "payments",
        "b0_high_rate",
        "preregistered_met",
        "synthetic",
        "fictional",
    }  # no hash field is copied


def test_every_window_miss_and_calibration_item_is_labelled(real):
    replay = real["replay"]
    items = [*replay["windows"], *replay["report"]["misses"], *replay["calibration"]]
    assert len(items) > 8
    for item in items:
        assert item["synthetic"] is True and item["fictional"] is True
    assert replay["label"] == "synthetic" and replay["persona_label"] == "(fictional)"


@pytest.mark.parametrize(
    "where",
    [
        lambda d: d["replay"]["windows"][0],
        lambda d: d["replay"]["report"]["misses"][0],
        lambda d: d["replay"]["calibration"][0],
    ],
)
@pytest.mark.parametrize("flag", ["synthetic", "fictional"])
def test_removing_or_flipping_a_flag_fails_the_gate(real, where, flag):
    removed = copy.deepcopy(real)
    del where(removed)[flag]
    assert "field allowlist" in reject(removed)
    flipped = copy.deepcopy(real)
    where(flipped)[flag] = False
    assert "field allowlist" in reject(flipped)


def test_a_changed_label_fails_the_gate(real):
    for path in (("labels", "replay"), ("labels", "persona"), ("replay", "persona_label")):
        doc = copy.deepcopy(real)
        doc[path[0]][path[1]] = "real"
        assert "field allowlist" in reject(doc)
    doc = copy.deepcopy(real)
    doc["e1_live"] = {"published": True}  # never invented
    assert "field allowlist" in reject(doc)


def test_the_source_label_is_the_frozen_label():
    text = (REPO / "agents" / "triage" / "frozen.py").read_text(encoding="utf-8")
    assert f'LABEL = "{explorer.SOURCE_LABEL}"' in text


# ---- redaction: one mutation test per rule --------------------------------------------

RULES = [
    ("a 12-digit string", f"id {ACCOUNT} x", "a 12-digit run in a string"),
    ("an ARN", f"arn:aws:iam::{ACCOUNT}:role/x", "forbidden text 'arn:'"),
    ("an S3 URI", "s3://bucket/key", "forbidden text 's3://'"),
    ("an email", "someone@example.test", "forbidden text '@'"),
    ("a home path", "/home/someone/file", "a local path"),
    ("a tmp path", "/" + "tmp/file", "a local path"),
    ("a Windows path", "C:\\Users\\someone", "a local path"),
    ("a file URL", "file:///x", "a local path"),
    ("a UUID", "123e4567-e89b-12d3-a456-42661417400a", "a UUID"),
    ("an access key ID", "AKIAABCDEFGHIJKLMNOP", "an AWS access key ID"),
    ("a session key ID", "ASIAABCDEFGHIJKLMNOP", "an AWS access key ID"),
    ("a GitHub token", "ghp_abc", "a GitHub token"),
    ("a Slack token", "xoxb-abc", "a Slack token"),
    ("a bearer token", "Bearer abc", "a bearer token"),
    ("a JWT", "eyJhbGciOiJIUzI1NiJ9.e30.abc", "a JWT"),
    ("40 hex outside the sha path", "0123456789abcdef" * 2 + "01234567", "a long token-like run"),
    ("an IPv4 address", "10.20.30.40", "an IPv4 address"),
    ("an amazonaws host", "host.us-east-1.amazonaws.com", "forbidden text 'amazonaws.com'"),
    ("a bare .amazonaws", "host.amazonaws", ".amazonaws"),
    ("a URL host", "https://host/x", "a host in a URL"),
    ("a CloudFront host", "dxxxx.cloudfront.net", "forbidden text 'cloudfront.net'"),
]


@pytest.mark.parametrize(("label", "text", "rule"), RULES, ids=[r[0] for r in RULES])
def test_each_redaction_rule_fails_closed_and_never_echoes_the_text(real, label, text, rule):
    doc = copy.deepcopy(real)
    doc["runs"][0]["kind"] = text
    message = reject(doc)
    assert rule in message
    assert text not in message
    # The same text in a generated_from path field is still caught (the path is not exempt
    # from the showcase rules, only from the long-run rule).
    if rule != "a long token-like run":
        doc2 = copy.deepcopy(real)
        doc2["generated_from"][0]["path"] = text
        assert text not in reject(doc2)


def test_the_exact_account_id_from_the_environment_is_checked_and_never_printed(real, monkeypatch):
    doc = copy.deepcopy(real)
    doc["runs"][0]["kind"] = f"x{ACCOUNT}y"
    message = reject(doc, ACCOUNT)
    assert "the exact account ID" in message
    assert ACCOUNT not in message
    monkeypatch.setenv("CERBERUS_ACCOUNT_ID", ACCOUNT)
    assert explorer._account_id() == ACCOUNT
    monkeypatch.setenv("CERBERUS_ACCOUNT_ID", "not-an-id")
    with pytest.raises(showcase.ShowcaseError) as err:
        explorer._account_id()
    assert "not-an-id" not in str(err.value)
    monkeypatch.delenv("CERBERUS_ACCOUNT_ID")
    assert explorer._account_id() is None


def test_a_real_build_passes_with_the_env_account_id_set(tmp_path, monkeypatch):
    # The ID is in no string of the output, so the exact-ID check finds nothing to report.
    monkeypatch.setenv("CERBERUS_ACCOUNT_ID", ACCOUNT)
    data = explorer.build(tree(tmp_path))
    assert ACCOUNT.encode() not in data


def test_the_sha_exemption_is_only_at_generated_from_sha(real):
    twelve = "a" * 20 + "123456789012" + "b" * 8  # 40 hex characters with 12 digits
    ok = copy.deepcopy(real)
    ok["generated_from"][0]["sha"] = twelve
    explorer.gate(ok)
    bad = copy.deepcopy(real)
    bad["runs"][0]["kind"] = twelve
    message = reject(bad)
    assert "12-digit run" in message and twelve not in message


def test_a_hostile_key_is_reported_without_echoing_it(real):
    doc = copy.deepcopy(real)
    doc["detail"]["arn:aws:iam::" + ACCOUNT + ":x@y"] = doc["detail"][doc["runs"][0]["id"]]
    message = reject(doc)
    assert "key" in message
    assert ACCOUNT not in message and "x@y" not in message


def test_twelve_digit_numbers_are_kept_and_twelve_digit_strings_fail(real):
    doc = copy.deepcopy(real)
    doc["runs"][0]["size_events"] = 123456789012  # a number, as epoch milliseconds are
    explorer.gate(doc)
    doc["runs"][0]["size_events"] = "123456789012"
    assert "12-digit run" in reject(doc)


def test_no_number_in_the_output_is_a_bare_twelve_digit_run(real_bytes):
    # orchestration/verify_scan.py reads a bare 12-digit run as a possible account ID, so a
    # byte count is written in gigabytes. A 40-hex git SHA is the one allowed line.
    for line in real_bytes.decode("ascii").splitlines():
        if re.search(r'"sha"\s*:\s*"[0-9a-f]{40}"', line):
            continue
        assert re.search(r"(?<!\d)\d{12}(?!\d)", line) is None


def test_a_non_finite_number_never_reaches_the_output(real):
    doc = copy.deepcopy(real)
    doc["runs"][0]["size_events"] = float("nan")
    assert "field allowlist" in reject(doc)
    doc["runs"][0]["size_events"] = float("inf")
    assert "field allowlist" in reject(doc)
    with pytest.raises(ValueError):
        showcase._dump({"x": float("nan")})


def test_a_wrong_type_fails_the_gate(real):
    doc = copy.deepcopy(real)
    doc["runs"][0]["start"] = 5
    doc["replay"]["windows"][0]["steps"] = "none"
    assert "field allowlist" in reject(doc)
    doc = copy.deepcopy(real)
    doc["runs"][0]["extra_field"] = "x"
    assert "field allowlist" in reject(doc)


# ---- hostile input -------------------------------------------------------------------


def hostile_answer(tmp_path, name):
    root = tree(tmp_path)
    answer = json.loads((FIX / "hostile" / name).read_text(encoding="utf-8"))
    edit(root / "agents/triage/frozen/records/w01.json", raw_answer=answer)
    return root


@pytest.mark.parametrize("name", ["note_html.json", "note_javascript.json", "note_overlong.json"])
def test_a_hostile_note_is_dropped_and_counted_never_repaired(tmp_path, name):
    root = hostile_answer(tmp_path, name)
    raw = json.loads((FIX / "hostile" / name).read_text(encoding="utf-8"))["note"]
    data = explorer.build(root)
    doc = json.loads(data)
    window = next(w for w in doc["replay"]["windows"] if w["id"] == "w01")
    assert window["answer"]["note"] is None
    assert window["answer"]["issuer"] == "p07"  # the rest of the answer is kept
    assert doc["dropped"]["note_rule_hit"] == 1
    assert raw[:20].encode() not in data


def test_a_wrong_type_answer_is_dropped_and_counted(tmp_path):
    root = hostile_answer(tmp_path, "answer_wrong_type.json")
    doc = build_doc(root)
    window = next(w for w in doc["replay"]["windows"] if w["id"] == "w01")
    assert window["answer"] is None
    assert doc["dropped"]["bad_answer"] == 1


def test_hostile_number_labels_values_and_cites_are_dropped_one_by_one(tmp_path):
    root = hostile_answer(tmp_path, "answer_bad_numbers.json")
    data = explorer.build(root)
    doc = json.loads(data)
    window = next(w for w in doc["replay"]["windows"] if w["id"] == "w01")
    assert [n["label"] for n in window["answer"]["numbers"]] == ["p07 reject rate"]
    assert doc["dropped"]["bad_number"] == 3
    assert b"<b>" not in data and b"not a cite" not in data


def test_a_record_with_a_nan_constant_is_dropped_and_counted(tmp_path):
    root = tree(tmp_path)
    shutil.copy(FIX / "hostile" / "nan_record.json", root / "agents/triage/frozen/records/w01.json")
    data = explorer.build(root)
    doc = json.loads(data)
    assert [w["id"] for w in doc["replay"]["windows"]] == ["w02"]
    assert doc["dropped"]["bad_window_record"] == 1
    assert b"NaN" not in data


def test_a_free_text_filter_keeps_plain_words_and_drops_every_hit():
    ok = ["Effect on p07.", "p03 reject rate is 0.083 and rises at the start.", "a (b), c: 5%"]
    assert [explorer.clean_text(t) for t in ok] == ok
    for bad in [
        "x" * 81,
        "",
        None,
        5,
        "<b>x</b>",
        "javascript:alert(1)",
        "data:text/html,x",
        "see arn:aws:x",
        "mail me@x.test",
        f"id {ACCOUNT}",
        "/" + "tmp/x",
        "ip 10.1.2.3",
        "line\nbreak",
        "caf\u00e9",
    ]:
        assert explorer.clean_text(bad) is None, repr(bad)


def test_a_hostile_tool_result_field_is_never_kept(tmp_path):
    root = tree(tmp_path)
    data = explorer.build(root)
    assert b"IGNORE ALL PREVIOUS" not in data  # the note_text field of the fixture result
    assert json.loads(data)["dropped"]["unknown_field"] >= 1


def test_tool_rows_are_capped_sorted_and_counted(tmp_path):
    root = tree(tmp_path)
    path = root / "agents/triage/frozen/records/w01.json"
    rec = json.loads(path.read_text(encoding="utf-8"))
    rec["transcript"][0]["result"]["rows"] = [
        {"issuer": f"p{n:02d}", "reject_rate": 0.01 * n, "volume": 10, "extra": "x"}
        for n in range(30, 0, -1)
    ]
    path.write_text(json.dumps(rec), encoding="utf-8")
    doc = build_doc(root)
    summary = doc["replay"]["windows"][0]["steps"][0]["result_summary"]
    assert len(summary["rows"]) == 10 and summary["row_count"] == 30
    assert [r["issuer"] for r in summary["rows"]] == [f"p{n:02d}" for n in range(1, 11)]
    assert set(summary["rows"][0]) == {"issuer", "reject_rate", "volume"}
    assert doc["dropped"]["rows_over_cap"] == 20


def test_an_unknown_tool_and_a_bad_row_are_dropped_and_counted(tmp_path):
    root = tree(tmp_path)
    path = root / "agents/triage/frozen/records/w01.json"
    rec = json.loads(path.read_text(encoding="utf-8"))
    rec["transcript"].append({"args": {}, "id": "t9", "name": "shell", "result": {"rows": []}})
    rec["transcript"][0]["result"]["rows"][0] = {"issuer": "p01", "reject_rate": "high"}
    path.write_text(json.dumps(rec), encoding="utf-8")
    doc = build_doc(root)
    assert [s["tool"] for s in doc["replay"]["windows"][0]["steps"]] == [
        "window_overview",
        "series",
    ]
    assert doc["dropped"]["unknown_tool"] == 1 and doc["dropped"]["bad_row"] == 1


def test_launch_runs_come_from_a_closed_field_list(tmp_path):
    root = tree(tmp_path)
    data = explorer.build(root)
    doc = json.loads(data)
    assert b"free text that is never read" not in data  # promote, dq about and detail
    by_id = {r["id"]: r for r in doc["runs"]}
    dl = by_id["dl-1000000-20261127t125900z"]
    assert dl["family"] == "launch" and dl["status"] == "FAILED" and dl["end"] is None
    assert dl["dq"] == {"passed": True, "errors": 0, "warnings": 0}
    s = by_id["s1127100843-a"]
    assert s["kind"] == "scenario_a" and s["status"] == "COMPLETE"
    assert s["end"] == "2026-11-27T10:32:34Z"
    facts = {f["label"]: f for f in doc["detail"]["s1127100843-a"]["facts"]}
    assert facts["Budget"]["unit"] == "gb" and facts["Window seconds"]["value"] == 1405.461
    # promote, release_at_epoch, cloudwatch_bytes_last and the note_text of a tool result
    assert doc["dropped"]["unknown_field"] == 4
    assert doc["dropped"]["unknown_check_name"] == 1
    checks = {c["name"]: c["status"] for c in doc["detail"]["exercise-20261101T100000Z"]["checks"]}
    assert checks == {"silver_key_nulls": "pass", "new_run": "pass", "token_digit_runs": "warn"}
    dq = {c["name"]: c["status"] for c in doc["detail"]["dl-1000000-20261127t125900z"]["checks"]}
    assert dq == {"cdn_logs_complete": "warn", "event_id_unique": "pass"}


def test_raw_logs_results_and_text_files_are_never_read(tmp_path):
    root = tree(tmp_path)
    run_dir = root / "observability/launch/runs/s1127100843-a"
    (run_dir / "results").mkdir()
    (run_dir / "results" / "a-0.json").write_text(
        json.dumps({"url": "https://leak.example.test/x", "who": "someone@example.test"})
    )
    (run_dir / "probe-p.json").write_text('{"ip": "10.9.8.7"}')
    (run_dir / "curl.txt").write_text("Bearer secret-token-value")
    (run_dir / "exercise.log").write_text(f"arn:aws:iam::{ACCOUNT}:role/x")
    data = explorer.build(root)
    doc = json.loads(data)
    assert all(
        "results" not in s["path"] and ".txt" not in s["path"] for s in doc["generated_from"]
    )
    for text in ("leak.example", "someone@", "10.9.8.7", "secret-token", ACCOUNT):
        assert text.encode() not in data


@pytest.mark.parametrize(
    ("directory", "field", "value", "reason"),
    [
        ("dl-1000000-20261127t125900z", "events_requested", "many", "bad_field"),
        ("dl-1000000-20261127t125900z", "stage", "mystery", "unknown_status"),
        ("dl-1000000-20261127t125900z", "kind", "other", "unknown_kind"),
        ("dl-1000000-20261127t125900z", "started", "yesterday", "bad_timestamp"),
        ("dl-1000000-20261127t125900z", "run_id", "dl-1-20261127t125900z", "id_mismatch"),
        ("s1127100843-a", "k6_complete", "yes", "bad_field"),
        ("s1127100843-a", "scenario", "zz", "unknown_kind"),
        ("s1127100843-a", "window_end_ms", 5, "bad_timestamp"),
        ("s1127100843-a", "k6_requests_by_type", {"build": 1}, "bad_field"),
    ],
)
def test_a_bad_launch_record_is_dropped_and_counted(tmp_path, directory, field, value, reason):
    root = tree(tmp_path)
    edit(root / "observability/launch/runs" / directory / "run.json", **{field: value})
    doc = build_doc(root)
    assert directory not in {r["id"] for r in doc["runs"]}
    assert doc["dropped"][reason] >= 1


def test_launch_values_that_are_not_finite_or_over_long_are_dropped(tmp_path):
    root = tree(tmp_path)
    path = root / "observability/launch/runs/dl-1000000-20261127t125900z/run.json"
    text = path.read_text(encoding="utf-8").replace(
        '"events_requested": 1000000', '"events_requested": 1e999'
    )
    path.write_text(text, encoding="utf-8")
    other = root / "observability/launch/runs/s1127100843-a/run.json"
    edit(other, planned_gb="9" * 5000, junk="A" * 5000)
    data = explorer.build(root)
    doc = json.loads(data)
    assert {r["family"] for r in doc["runs"]} == {"scale"}  # both launch runs dropped
    assert doc["dropped"]["bad_field"] == 2
    assert b"AAAAAAAAAA" not in data


def test_an_unknown_launch_directory_and_a_digit_run_name_are_dropped(tmp_path):
    root = tree(tmp_path)
    base = root / "observability/launch/runs"
    (base / "notes").mkdir()
    (base / "notes" / "run.json").write_text("{}")
    (base / f"s{ACCOUNT}-a").mkdir()
    doc = build_doc(root)
    assert doc["dropped"]["unknown_shape"] == 2
    assert ACCOUNT not in json.dumps(doc)


def test_a_malformed_report_or_windows_file_fails_closed(tmp_path):
    root = tree(tmp_path)
    (root / "docs/eval/triage-frozen-report.json").write_text('{"counts": 5}')
    with pytest.raises(showcase.ShowcaseError):
        explorer.build(root)
    root = tree(tmp_path / "again")
    (root / "agents/triage/frozen/windows.json").write_text("{not json")
    with pytest.raises(showcase.ShowcaseError):
        explorer.build(root)


def test_a_report_with_an_off_spec_value_raises_a_redaction_error(tmp_path):
    root = tree(tmp_path)
    path = root / "docs/eval/triage-frozen-report.json"
    rep = json.loads(path.read_text(encoding="utf-8"))
    rep["agent_misses"][0]["reason"] = "someone@example.test"
    path.write_text(json.dumps(rep), encoding="utf-8")
    with pytest.raises(showcase.RedactionError) as err:
        explorer.build(root)
    assert "someone@" not in str(err.value)


# ---- determinism ---------------------------------------------------------------------


def test_two_builds_of_the_real_inputs_give_the_same_bytes(real_bytes):
    assert explorer.build(REPO) == real_bytes


def test_input_order_and_the_directory_do_not_change_the_bytes(tmp_path):
    first = tree(tmp_path / "a")
    second = tmp_path / "b" / "root"  # the same files, written in the opposite order
    for path in sorted(first.rglob("*"), reverse=True):
        if path.is_file():
            target = second / path.relative_to(first)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(path.read_bytes())
    assert explorer.build(first) == explorer.build(second)


def test_a_copy_of_the_real_inputs_in_a_temp_dir_gives_the_same_bytes(tmp_path, real_bytes):
    for rel in (
        explorer.SCALE_REL,
        explorer.LAUNCH_REL,
        explorer.FROZEN_REL,
        explorer.CALIBRATION_REL,
    ):
        shutil.copytree(REPO / rel, tmp_path / rel, ignore=shutil.ignore_patterns("*.md"))
    (tmp_path / "docs" / "eval").mkdir(parents=True, exist_ok=True)
    shutil.copy(REPO / explorer.REPORT_REL, tmp_path / explorer.REPORT_REL)
    assert explorer.build(tmp_path) == real_bytes


def test_check_fails_on_a_missing_stale_or_hand_edited_file(tmp_path):
    out = tmp_path / "out"
    assert explorer.main(["--out", str(out), "--check"]) == 1  # nothing written yet
    assert explorer.main(["--out", str(out)]) == 0
    assert explorer.main(["--out", str(out), "--check"]) == 0
    path = out / explorer.FILE
    good = path.read_bytes()
    path.write_bytes(good.replace(b'"published": false', b'"published": true'))
    assert explorer.main(["--out", str(out), "--check"]) == 1  # hand-edited
    path.write_bytes(good[:-1] + b" \n")
    assert explorer.main(["--out", str(out), "--check"]) == 1  # one byte off
    path.write_bytes(good)
    assert explorer.main(["--out", str(out), "--check"]) == 0


def test_writing_never_removes_comparison_json_or_touches_other_files(tmp_path):
    out = tmp_path / "out"
    out.mkdir()
    (out / "comparison.json").write_text("{}")
    (out / "runs.json").write_text("{}")
    assert explorer.main(["--out", str(out)]) == 0
    assert (out / "comparison.json").read_text() == "{}"
    assert (out / "runs.json").read_text() == "{}"
    assert sorted(p.name for p in out.iterdir()) == [
        "comparison.json",
        "explorer.json",
        "runs.json",
    ]


def test_a_failed_build_leaves_the_previous_file_as_it_was(tmp_path, monkeypatch):
    out = tmp_path / "out"
    assert explorer.main(["--out", str(out)]) == 0
    before = (out / explorer.FILE).read_bytes()
    monkeypatch.setattr(explorer, "MAX_FILE_BYTES", 10)
    assert explorer.main(["--out", str(out)]) == 1
    assert (out / explorer.FILE).read_bytes() == before


# ---- size caps -----------------------------------------------------------------------


@pytest.mark.parametrize(
    "cap", ["MAX_FILE_BYTES", "MAX_RUNS", "MAX_WINDOWS", "MAX_STEPS", "MAX_CHECKS"]
)
def test_each_cap_raises_a_showcase_error(tmp_path, monkeypatch, cap):
    root = tree(tmp_path)
    explorer.build(root)  # the fixture tree is under every cap
    monkeypatch.setattr(explorer, cap, 1 if cap != "MAX_FILE_BYTES" else 100)
    with pytest.raises(showcase.ShowcaseError):
        explorer.build(root)


def test_the_caps_are_the_planned_ones():
    assert explorer.MAX_RUNS == 100
    assert explorer.MAX_WINDOWS == 8
    assert explorer.MAX_STEPS == 40
    assert explorer.MAX_CHECKS == 200


def test_the_real_file_is_under_its_cap(real_bytes):
    assert len(real_bytes) < explorer.MAX_FILE_BYTES


# ---- the real records ----------------------------------------------------------------


def raw_strings(root: Path):
    """Every string of every input JSON file that the builder reads."""
    for rel in ("observability/launch/runs", "agents/triage/frozen", "docs/engagements/e1-rtr"):
        for path in sorted((root / rel).rglob("*.json")):
            if "results" in path.parts or path.name == "probe-p.json":
                continue
            yield from strings(json.loads(path.read_text(encoding="utf-8")))
    yield from strings(json.loads((root / explorer.REPORT_REL).read_text(encoding="utf-8")))


def test_the_real_output_has_the_planned_structure_and_freezes_no_numbers(real):
    scale = json.loads((REPO / "observability/showcase/runs.json").read_text(encoding="utf-8"))
    launch = [p for p in LAUNCH.iterdir() if p.is_dir()]
    ids = [r["id"] for r in real["runs"]]
    assert len(ids) == len(set(ids)) == len(scale["runs"]) + len(launch)
    assert {r["family"] for r in real["runs"]} == {"scale", "launch"}
    assert set(real["detail"]) == set(ids)
    assert [r["detail_ref"] for r in real["runs"]] == ids
    starts = [r["start"] for r in real["runs"]]
    assert starts == sorted(starts, reverse=True)  # newest first
    assert real["generated_at"] == max(r["end"] for r in real["runs"] if r["end"])
    frozen = REPO / explorer.FROZEN_REL
    windows = json.loads((frozen / "windows.json").read_text(encoding="utf-8"))["windows"]
    assert [w["id"] for w in real["replay"]["windows"]] == sorted(w["id"] for w in windows)
    tools = {
        step["name"]
        for rec in (frozen / "records").glob("*.json")
        for step in json.loads(rec.read_text(encoding="utf-8"))["transcript"]
    }
    seen = {s["tool"] for w in real["replay"]["windows"] for s in w["steps"]}
    assert seen and seen <= tools and seen <= set(explorer.TOOLS)
    for run in real["runs"]:
        assert set(run["dq"]) == {"passed", "errors", "warnings"}
        assert all(set(s) == {"state", "seconds"} for s in run["steps"])
    for window in real["replay"]["windows"]:
        assert len(window["steps"]) <= explorer.MAX_STEPS
        assert window["truth"]
        for step in window["steps"]:
            assert len(step["result_summary"]["rows"]) <= explorer.MAX_ROWS
    paths = [s["path"] for s in real["generated_from"]]
    assert paths == sorted(paths) and len(paths) == len(set(paths))
    assert not any("results/" in p or p.endswith(".txt") for p in paths)
    for source in real["generated_from"]:
        data = (REPO / source["path"]).read_bytes()
        assert source["sha"] == showcase.blob_sha(data)


def test_no_output_value_equals_a_long_raw_input_string(real):
    long_raw = {s for s in raw_strings(REPO) if len(s) > 40}
    assert long_raw  # the check has something to compare with
    shown = copy.deepcopy({k: v for k, v in real.items() if k != "generated_from"})
    for window in shown["replay"]["windows"]:
        if window["answer"]:
            window["answer"]["note"] = None  # the one text that is kept as written, if it passes
    assert not long_raw & set(strings(shown))


def test_the_real_dropped_counts_are_fixed_words():
    doc = json.loads((REPO / "observability/showcase" / explorer.FILE).read_text(encoding="utf-8"))
    assert all(re.fullmatch(r"[a-z_]{1,40}", k) for k in doc["dropped"])
    assert "promote" not in json.dumps(doc)


# ---- reuse and the committed file ---------------------------------------------------


def test_the_gate_reuses_the_showcase_code():
    assert explorer.scan_text is showcase.scan_text
    assert explorer._scan_doc is showcase._scan_doc
    assert explorer._matches is showcase._matches
    assert explorer._dump is showcase._dump
    assert explorer.load_runs is showcase.load_runs
    assert explorer.write_atomic is showcase.write_atomic
    assert explorer.RedactionError is showcase.RedactionError
    assert explorer.ShowcaseError is showcase.ShowcaseError
    source = Path(explorer.__file__).read_text(encoding="utf-8")
    for name in ("scan_text", "_scan_doc", "_matches", "blob_sha", "_dump", "write_atomic"):
        assert f"def {name}(" not in source  # used, not copied
    assert "showcase._source(" in source  # the blob SHA comes from showcase.blob_sha


def test_the_committed_explorer_file_is_up_to_date(real_bytes):
    committed = REPO / "observability" / "showcase"
    assert not explorer.is_stale(committed, real_bytes)
    assert explorer.main(["--check"]) == 0


def test_the_showcase_files_are_not_changed_by_this_builder(tmp_path):
    out = tmp_path / "out"
    files = showcase.build_files(showcase.DEFAULT_RUNS)
    showcase.write_atomic(out, files)
    assert showcase.stale_files(out, files) == []
    assert showcase.stale_files(REPO / "observability" / "showcase", files) == []


@pytest.mark.parametrize(
    ("stage", "status"),
    [("done", "RECORDED"), ("silver_done", "RECORDED"), ("failed", "FAILED")],
)
def test_a_known_dl_stage_maps_to_a_fixed_status(tmp_path, stage, status):
    root = tree(tmp_path)
    edit(root / "observability/launch/runs/dl-1000000-20261127t125900z/run.json", stage=stage)
    doc = build_doc(root)
    run = next(r for r in doc["runs"] if r["id"] == "dl-1000000-20261127t125900z")
    assert run["status"] == status
    assert run["run_seconds"] is None and run["cost_usd"] is None


@pytest.mark.parametrize("stage", ["succeeded", "running", "mystery", 5])
def test_an_unknown_dl_stage_is_dropped_and_counted(tmp_path, stage):
    root = tree(tmp_path)
    edit(root / "observability/launch/runs/dl-1000000-20261127t125900z/run.json", stage=stage)
    doc = build_doc(root)
    assert "dl-1000000-20261127t125900z" not in {r["id"] for r in doc["runs"]}
    assert doc["dropped"]["unknown_status"] == 1
