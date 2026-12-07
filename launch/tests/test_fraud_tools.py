"""fraud_payloads.py, fraud_latency.py, the new k6 and shell sources, and the O3 runbook.

No k6, no AWS, no network. The rules module is imported from transform/rtr/fraud_api to
prove that every generated body passes the API's own validator.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
LAUNCH = HERE.parent
REPO = LAUNCH.parent
sys.path.insert(0, str(LAUNCH))
sys.path.insert(0, str(REPO / "transform" / "rtr" / "fraud_api"))

import fraud_latency  # noqa: E402
import fraud_payloads  # noqa: E402
import rules  # noqa: E402

FIELDS = (
    "end_to_end_id",
    "amount",
    "currency",
    "debtor_agent",
    "creditor_agent",
    "debtor_account",
    "creditor_account",
)


# --- fraud_payloads ------------------------------------------------------------


def test_payloads_are_deterministic_and_seeded():
    a = fraud_payloads.make(200, 3)
    assert a == fraud_payloads.make(200, 3)
    assert a != fraud_payloads.make(200, 4)


def test_payloads_hold_exactly_the_seven_string_fields_and_pass_validate():
    for body in fraud_payloads.make(500, 1):
        assert tuple(body) == FIELDS
        assert all(isinstance(v, str) for v in body.values())
        req, bad = rules.validate(body)
        assert req is not None and bad == []
        assert "uetr" not in body and "remittance_text" not in body


def test_payloads_mix_in_band_and_ordinary_amounts():
    cents = [rules.parse_amount(b["amount"]) for b in fraud_payloads.make(1000, 1)]
    in_band = [c for c in cents if 900_000 <= c <= 999_999]
    assert 200 <= len(in_band) <= 400  # about 30 percent
    assert len(in_band) < len(cents)


def test_payload_cli_writes_a_json_list(tmp_path):
    out = tmp_path / "p.json"
    assert fraud_payloads.main(["--count", "7", "--seed", "2", "--out", str(out)]) == 0
    assert json.loads(out.read_text()) == fraud_payloads.make(7, 2)
    assert fraud_payloads.main(["--count", "0", "--out", str(out)]) == 2


# --- fraud_latency -------------------------------------------------------------


def write_lines(path: Path, lines: list) -> Path:
    path.write_text("\n".join(x if isinstance(x, str) else json.dumps(x) for x in lines) + "\n")
    return path


def ev(ms, status="200", ts=None, **extra):
    e = {"status": status, "integrationLatency": str(ms), "routeKey": "POST /score"}
    if ts is not None:
        e["timestamp"] = ts
    e.update(extra)
    return e


def test_nearest_rank_percentiles():
    vals = list(range(1, 101))  # 1..100
    assert fraud_latency.nearest_rank(vals, 50) == 50
    assert fraud_latency.nearest_rank(vals, 95) == 95
    assert fraud_latency.nearest_rank(vals, 99) == 99
    assert fraud_latency.nearest_rank([5], 99) == 5
    assert fraud_latency.nearest_rank([1, 2, 3, 4], 50) == 2  # rank ceil(2.0) = 2
    assert fraud_latency.nearest_rank([], 99) is None


def test_latency_counts_only_200_with_a_numeric_latency(tmp_path):
    lines = [ev(i) for i in range(1, 101)]
    lines += [ev(9999, status="500"), ev(9999, status="403"), ev("-"), {"status": "200"}]
    lines += ["not json"]
    res, err = fraud_latency.latency(write_lines(tmp_path / "e.jsonl", lines))
    assert err is None
    assert res["n"] == 100 and res["p50_ms"] == 50 and res["p95_ms"] == 95 and res["p99_ms"] == 99
    assert res["skipped_non_200"] == 2 and res["skipped_no_latency"] == 2
    assert res["unparsed_lines"] == 1


def test_latency_window_in_epoch_milliseconds(tmp_path):
    lines = [ev(10, ts=1000), ev(20, ts=2000), ev(30, ts=3000), ev(999, ts=4000)]
    path = write_lines(tmp_path / "e.jsonl", lines)
    res, _ = fraud_latency.latency(path, 1500, 3500)
    assert res["n"] == 2 and res["p99_ms"] == 30 and res["skipped_outside_window"] == 2
    res, err = fraud_latency.latency(write_lines(tmp_path / "n.jsonl", [ev(10)]), 1, 2)
    assert res is None and "timestamp" in err


def test_cli_prints_counts_only_and_no_request_id(tmp_path, capsys):
    path = write_lines(tmp_path / "e.jsonl", [ev(i, requestId="req-abc-123") for i in range(1, 11)])
    assert fraud_latency.main([str(path)]) == 0
    out = capsys.readouterr().out
    assert "req-abc-123" not in out and json.loads(out)["n"] == 10


def test_an_init_duration_line_in_a_warm_file_is_refused(tmp_path, capsys):
    events = write_lines(tmp_path / "e.jsonl", [ev(5)])
    clean = write_lines(
        tmp_path / "ok.txt", ["REPORT RequestId: r1 Duration: 3.1 ms Billed Duration: 4 ms"]
    )
    cold = write_lines(
        tmp_path / "cold.txt", ["REPORT RequestId: r2 Duration: 3.1 ms Init Duration: 210.5 ms"]
    )
    assert fraud_latency.main([str(events), "--reports", str(clean)]) == 0
    capsys.readouterr()
    assert fraud_latency.main([str(events), "--reports", str(cold)]) == 1
    err = capsys.readouterr().err
    assert "Init Duration" in err and "r2" not in err
    assert fraud_latency.main([str(cold)]) == 1  # the events file itself


def test_init_count_mode(tmp_path, capsys):
    lines = [
        f"REPORT RequestId: r{i} Duration: 2 ms Init Duration: {100 + i}.5 ms" for i in range(20)
    ]
    lines += ["REPORT RequestId: w Duration: 2 ms Billed Duration: 3 ms", "START RequestId: s"]
    path = write_lines(tmp_path / "r.txt", lines)
    assert fraud_latency.main([str(path), "--init-count"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out == {"init_count": 20, "init_p99_ms": 119.5}  # nearest rank: ceil(0.99 * 20) = 20


# --- source scans ----------------------------------------------------------------

NEW_SOURCES = [
    LAUNCH / "k6" / "sigv4.js",
    LAUNCH / "k6" / "fraud_score.js",
    LAUNCH / "fraud_cold.sh",
    LAUNCH / "fraud_payloads.py",
    LAUNCH / "fraud_latency.py",
]


def test_new_sources_have_no_http_url_beyond_the_loopback_guard():
    for path in NEW_SOURCES:
        for line in path.read_text(encoding="utf-8").splitlines():
            assert "http://" not in line, (path.name, line)


def test_fraud_score_http_guard_is_the_download_guard():
    text = (LAUNCH / "k6" / "fraud_score.js").read_text(encoding="utf-8")
    assert r"/^(127\.0\.0\.1|localhost)(:\d+)?$/" in text
    assert "scheme !== 'https'" in text


def test_new_sources_have_no_twelve_digit_run_and_no_env_logging():
    run = re.compile(r"(?<!\d)\d{12}(?!\d)")
    for path in NEW_SOURCES:
        text = path.read_text(encoding="utf-8")
        assert not run.search(text), path.name
        assert not re.search(r"console\.(log|info|warn|error|debug)", text), path.name
        assert not re.search(r"\bprint\(.*(environ|SECRET|TOKEN)", text), path.name
    shell = (LAUNCH / "fraud_cold.sh").read_text(encoding="utf-8")
    assert "set -x" not in shell
    assert not re.search(r"\becho\b.*(SECRET|TOKEN|ACCESS_KEY)", shell)
    assert not re.search(r"\benv\b\s*(>|\|)|\bprintenv\b|\bexport -p\b", shell)


def test_cold_script_refuses_without_confirm_and_over_fifty():
    script = str(LAUNCH / "fraud_cold.sh")
    env = {"PATH": "/usr/bin:/bin", "API_URL": "https://x.example"}
    r = subprocess.run(["bash", script], env=env, capture_output=True, text=True)
    assert r.returncode == 1 and "CONFIRM=yes" in r.stderr
    env["CONFIRM"] = "yes"
    for n in ("51", "0", "abc"):
        r = subprocess.run(["bash", script], env={**env, "N": n}, capture_output=True, text=True)
        assert r.returncode == 1 and "N must be" in r.stderr, n
    r = subprocess.run(
        ["bash", script],
        env={"PATH": "/usr/bin:/bin", "CONFIRM": "yes"},
        capture_output=True,
        text=True,
    )
    assert r.returncode == 1 and "API_URL" in r.stderr


def test_makefile_targets_and_phony():
    text = (REPO / "Makefile").read_text(encoding="utf-8")
    for name, tag in (
        ("fraud-k6-test", "OFFLINE, no AWS"),
        ("fraud-k6-warm", "OWNER-RUN, AWS CALLS"),
        ("fraud-k6-cold", "OWNER-RUN, AWS WRITE"),
        ("fraud-latency", "OFFLINE"),
    ):
        assert re.search(rf"^{name}: ## {re.escape(tag)}", text, re.M), name
        assert re.search(rf"^\.PHONY:.*\b{name}\b", text, re.M), name


def test_owner_run_fraud_targets_are_not_called_by_verify_or_workflows():
    names = re.compile(r"\bfraud-k6-(warm|cold)\b|fraud_cold\.sh")
    files = [REPO / "orchestration" / "verify.sh"]
    files += sorted((REPO / ".github" / "workflows").glob("*"))
    for path in files:
        if path.is_file():
            for line in path.read_text(encoding="utf-8").splitlines():
                assert not names.search(line), (path.name, line)


# --- the O3 runbook ----------------------------------------------------------------

RUNBOOK = REPO / "docs" / "engagements" / "e1-rtr" / "o3-fraud-api-runbook.md"


def make_targets() -> set[str]:
    text = (REPO / "Makefile").read_text(encoding="utf-8")
    return set(re.findall(r"^([a-zA-Z0-9_-]+):", text, re.M))


def test_runbook_make_targets_exist():
    text = RUNBOOK.read_text(encoding="utf-8")
    named = set(re.findall(r"\bmake ([a-z][a-z0-9_-]*)", text))
    assert {"fraud-package", "fraud-k6-warm", "fraud-k6-cold", "fraud-latency"} <= named
    assert named <= make_targets(), named - make_targets()


def test_runbook_has_no_twelve_digit_run_and_no_secret_shape():
    text = RUNBOOK.read_text(encoding="utf-8")
    assert not re.search(r"(?<!\d)\d{12}(?!\d)", text)
    assert not re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}", text)
    assert not re.search(r"AKIA[0-9A-Z]{16}|execute-api\.[a-z0-9-]+\.amazonaws\.com", text)


def test_runbook_covers_steps_a_to_i_and_marks_unverified():
    text = RUNBOOK.read_text(encoding="utf-8")
    for letter in "abcdefghi":
        assert re.search(rf"^### {letter}\. ", text, re.M), letter
    assert "(U)" in text


# --- fraud_latency: bad numbers and bad bytes -----------------------------------


@pytest.mark.parametrize("bad", ["NaN", "Infinity", "-Infinity", "-5", "true", "false", "1e999"])
def test_a_non_finite_negative_or_bool_latency_is_an_unparsed_line(tmp_path, bad):
    lines = [ev(i) for i in range(1, 11)]
    lines.append('{"status":200,"integrationLatency":' + bad + "}")
    res, err = fraud_latency.latency(write_lines(tmp_path / "e.jsonl", lines))
    assert err is None
    assert res["n"] == 10 and res["unparsed_lines"] == 1 and res["skipped_no_latency"] == 0
    assert res["p99_ms"] == 10
    json.dumps(res, allow_nan=False)


def test_cli_output_is_strict_json_with_bad_numbers(tmp_path, capsys):
    path = write_lines(tmp_path / "e.jsonl", [ev(5), '{"status":200,"integrationLatency":NaN}'])
    assert fraud_latency.main([str(path)]) == 0
    out = capsys.readouterr().out
    assert "NaN" not in out and "Infinity" not in out
    assert json.loads(out)["unparsed_lines"] == 1


def test_only_bad_numbers_leaves_no_values(tmp_path, capsys):
    path = write_lines(tmp_path / "e.jsonl", ['{"status":200,"integrationLatency":Infinity}'])
    assert fraud_latency.main([str(path)]) == 1
    assert "no 200 line" in capsys.readouterr().err


@pytest.mark.parametrize("flag", [None, "--reports", "--init-count"])
def test_a_non_utf8_file_exits_2_without_a_traceback(tmp_path, capsys, flag):
    bad = tmp_path / "bad.bin"
    bad.write_bytes(b"\xff\xfe\x00{")
    good = write_lines(tmp_path / "e.jsonl", [ev(5)])
    if flag is None:
        argv = [str(bad)]
    elif flag == "--reports":
        argv = [str(good), "--reports", str(bad)]
    else:
        argv = [str(bad), "--init-count"]
    assert fraud_latency.main(argv) == 2
    assert "UTF-8" in capsys.readouterr().err


@pytest.mark.parametrize("ts", ["-5", "NaN", "Infinity", None])
def test_window_with_a_bad_or_missing_timestamp_on_a_200_line_exits_1(tmp_path, capsys, ts):
    """The window cannot apply to a 200 line without a finite, non-negative timestamp.

    The documented behaviour is a failure (exit 1), not a skipped line.
    """
    good = json.dumps(ev(10, ts=2000))
    if ts is None:
        bad = json.dumps(ev(20))  # no timestamp field
    else:
        bad = '{"status":200,"integrationLatency":20,"timestamp":' + ts + "}"
    path = write_lines(tmp_path / "e.jsonl", [good, bad])
    res, err = fraud_latency.latency(path, 1000, 3000)
    assert res is None and "timestamp" in err
    assert fraud_latency.main([str(path), "--window-start", "1000", "--window-end", "3000"]) == 1
    captured = capsys.readouterr()
    assert "timestamp" in captured.err and captured.out == ""


def test_window_skips_a_non_200_line_without_a_timestamp(tmp_path):
    path = write_lines(tmp_path / "e.jsonl", [ev(10, ts=2000), ev(99, status="500")])
    res, err = fraud_latency.latency(path, 1000, 3000)
    assert err is None and res["n"] == 1 and res["skipped_non_200"] == 1
