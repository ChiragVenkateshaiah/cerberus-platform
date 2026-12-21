"""fraud_score.js and sigv4.js against the REAL k6 binary and a local stub of the API.

Skipped when k6 is absent (set K6_BIN, or put k6 on PATH). The stub checks every
Authorization header with a pure-Python SigV4 reference signer (hmac and hashlib; no
botocore), which is itself checked against the AWS documentation vector. API_URL=http
reaches 127.0.0.1 only: the script refuses anything else. No AWS, no network.
"""

import hashlib
import hmac
import json
import os
import re
import shutil
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from conftest import scaled

HERE = Path(__file__).resolve().parent
LAUNCH = HERE.parent
FIXTURE = HERE / "fixtures" / "sigv4_vector.json"
VECTOR_JS = HERE / "fixtures" / "sigv4_vector.js"
SCRIPT = LAUNCH / "k6" / "fraud_score.js"

K6 = os.environ.get("K6_BIN") or shutil.which("k6")

ACCESS = "AKIDTESTONLY"
SECRET = "test-only-secret-key-do-not-use-0123456789"
TOKEN = "test-only-session-token-abcdefghijklmnop"
KEYS = ["end_to_end_id", "score", "decision", "reasons", "rules_version", "snapshot_id"]


# --- the pure-Python reference signer ----------------------------------------


def _hmac(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


def ref_signature(method, path, query, headers, body, amz_date, region, service, secret) -> str:
    low = {k.lower(): v for k, v in headers.items()}
    names = sorted(low)
    canonical_headers = "".join(f"{n}:{low[n].strip()}\n" for n in names)
    canonical = "\n".join(
        [
            method,
            path,
            query,
            canonical_headers,
            ";".join(names),
            hashlib.sha256(body.encode()).hexdigest(),
        ]
    )
    day = amz_date[:8]
    scope = f"{day}/{region}/{service}/aws4_request"
    to_sign = "\n".join(
        ["AWS4-HMAC-SHA256", amz_date, scope, hashlib.sha256(canonical.encode()).hexdigest()]
    )
    key = _hmac(_hmac(_hmac(_hmac(f"AWS4{secret}".encode(), day), region), service), "aws4_request")
    return hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()


def load_fixture() -> dict:
    return json.loads(FIXTURE.read_text())


def test_reference_signer_reproduces_the_aws_documentation_vector():
    v = load_fixture()["aws_doc_vector"]
    sig = ref_signature(
        v["method"],
        v["path"],
        v["query"],
        v["headers"],
        v["body"],
        v["amz_date"],
        v["region"],
        v["service"],
        v["secret_key"],
    )
    assert sig == v["signature"]


def test_reference_signer_reproduces_the_committed_vectors():
    for case in load_fixture()["cases"]:
        i = case["input"]
        headers = {
            "content-type": "application/json",
            "host": i["host"],
            "x-amz-date": case["expected"]["x-amz-date"],
        }
        if i["sessionToken"]:
            headers["x-amz-security-token"] = i["sessionToken"]
        sig = ref_signature(
            i["method"],
            i["path"],
            "",
            headers,
            i["body"],
            headers["x-amz-date"],
            i["region"],
            i["service"],
            i["secretKey"],
        )
        assert case["expected"]["authorization"].endswith(f"Signature={sig}"), case["name"]


# --- the stub API -------------------------------------------------------------


class Api:
    """POST /score. Verifies SigV4 with the reference signer; 200 with the 6 keys or 403."""

    def __init__(self, secret=SECRET):
        self.secret = secret
        self.log: list[int] = []  # status of each request
        self.lock = threading.Lock()
        api = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(n).decode()
                status = 200 if self.path == "/score" and api.verify(self.headers, body) else 403
                payload = (
                    json.dumps(
                        {
                            "end_to_end_id": "x",
                            "score": 0,
                            "decision": "allow",
                            "reasons": [],
                            "rules_version": "r1",
                            "snapshot_id": "s",
                        }
                    )
                    if status == 200
                    else '{"message":"Forbidden"}'
                )
                data = payload.encode()
                with api.lock:
                    api.log.append(status)
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def verify(self, headers, body) -> bool:
        auth = headers.get("Authorization") or ""
        m = re.fullmatch(
            r"AWS4-HMAC-SHA256 Credential=([^/]+)/(\d{8})/([^/]+)/([^/]+)/aws4_request, "
            r"SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})",
            auth,
        )
        if not m:
            return False
        access, _day, region, service, signed, sig = m.groups()
        names = signed.split(";")
        if access != ACCESS or names != sorted(names):
            return False
        # the signed set is exactly the one in the task: content-type, host, x-amz-date, token
        if names != ["content-type", "host", "x-amz-date", "x-amz-security-token"]:
            return False
        got = {n: headers.get(n) for n in names}
        if any(v is None for v in got.values()):
            return False
        want = ref_signature(
            "POST",
            "/score",
            "",
            got,
            body,
            got["x-amz-date"],
            region,
            service,
            self.secret,
        )
        return hmac.compare_digest(want, sig)

    def close(self):
        self.server.shutdown()


@pytest.fixture
def api():
    a = Api()
    yield a
    a.close()


# --- k6 runs ------------------------------------------------------------------


def k6_env(tmp_path: Path, url: str, **extra) -> dict:
    payloads = tmp_path / "payloads.json"
    payloads.write_text(
        json.dumps(
            [
                {
                    "end_to_end_id": f"E2E-T-{i}",
                    "amount": "9500.00",
                    "currency": "CAD",
                    "debtor_agent": "AGT001",
                    "creditor_agent": "AGT002",
                    "debtor_account": "ACCT0001",
                    "creditor_account": "ACCT0002",
                }
                for i in range(5)
            ]
        )
    )
    env = {k: v for k, v in os.environ.items() if not k.startswith("AWS_")}
    env.update(
        {
            "API_URL": url,
            "PAYLOADS_FILE": str(payloads),
            "AWS_ACCESS_KEY_ID": ACCESS,
            "AWS_SECRET_ACCESS_KEY": SECRET,
            "AWS_SESSION_TOKEN": TOKEN,
            "AWS_REGION": "ca-central-1",
        }
    )
    env.update(extra)
    return env


def run_k6(tmp_path: Path, url: str, **extra) -> subprocess.CompletedProcess:
    return subprocess.run(
        [K6, "run", "--quiet", str(SCRIPT)],
        capture_output=True,
        text=True,
        timeout=scaled(120),
        cwd=tmp_path,
        env=k6_env(tmp_path, url, **extra),
    )


def assert_no_secret(proc: subprocess.CompletedProcess) -> None:
    for text in (proc.stdout, proc.stderr):
        for secret in (SECRET, TOKEN, ACCESS):
            assert secret not in text


needs_k6 = pytest.mark.skipif(not K6, reason="k6 is not installed (set K6_BIN)")


@needs_k6
def test_k6_signer_equals_the_committed_vectors(tmp_path):
    proc = subprocess.run(
        [K6, "run", "--quiet", "-e", f"VECTOR_FILE={FIXTURE}", str(VECTOR_JS)],
        capture_output=True,
        text=True,
        timeout=scaled(60),
        cwd=tmp_path,
    )
    assert proc.returncode == 0, proc.stderr[-1500:]
    got = json.loads(proc.stdout)
    for case in load_fixture()["cases"]:
        assert got[case["name"]]["x-amz-date"] == case["expected"]["x-amz-date"]
        assert got[case["name"]]["authorization"] == case["expected"]["authorization"]
    assert got["with_token"]["x-amz-security-token"] == "EXAMPLETOKEN"
    assert "x-amz-security-token" not in got["no_token"]


@needs_k6
def test_warm_run_is_signed_counted_and_clean(api, tmp_path):
    proc = run_k6(tmp_path, api.url, PHASE="warm", RATE="20", DURATION="3s", WARMUP="1s")
    assert proc.returncode == 0, proc.stderr[-1500:]
    s = json.loads(proc.stdout)
    assert s["phase"] == "warm"
    assert 54 <= s["requests"] <= 66  # 20 a second for 3 s
    assert s["failures"] == 0 and s["dropped_iterations"] == 0
    assert all(isinstance(s[k], float) for k in ("client_p50_ms", "client_p95_ms", "client_p99_ms"))
    assert 72 <= len(api.log) <= 88  # warm-up (20) plus measure (60)
    assert set(api.log) == {200}  # every signature verified by the reference signer
    assert set(s) == {
        "phase",
        "requests",
        "failures",
        "dropped_iterations",
        "client_p50_ms",
        "client_p95_ms",
        "client_p99_ms",
    }
    assert_no_secret(proc)


@needs_k6
def test_summary_goes_to_summary_out_when_set(api, tmp_path):
    out = tmp_path / "s.json"
    proc = run_k6(
        tmp_path, api.url, PHASE="warm", RATE="5", DURATION="1s", WARMUP="1s", SUMMARY_OUT=str(out)
    )
    assert proc.returncode == 0, proc.stderr[-1500:]
    assert json.loads(out.read_text())["requests"] >= 4
    assert_no_secret(proc)


@needs_k6
def test_cold_phase_sends_one_request(api, tmp_path):
    proc = run_k6(tmp_path, api.url, PHASE="cold")
    assert proc.returncode == 0, proc.stderr[-1500:]
    s = json.loads(proc.stdout)
    assert s["phase"] == "cold" and s["requests"] == 1 and s["failures"] == 0
    assert api.log == [200]
    assert_no_secret(proc)


@needs_k6
def test_a_bad_signature_is_counted_as_a_failure(api, tmp_path):
    proc = run_k6(tmp_path, api.url, PHASE="cold", AWS_SECRET_ACCESS_KEY="another-secret-value")
    s = json.loads(proc.stdout)
    assert api.log == [403] and s["requests"] == 1 and s["failures"] == 1
    assert "another-secret-value" not in proc.stdout + proc.stderr


@needs_k6
def test_a_failing_measure_phase_fails_the_threshold(api, tmp_path):
    proc = run_k6(
        tmp_path,
        api.url,
        PHASE="warm",
        RATE="5",
        DURATION="1s",
        WARMUP="1s",
        AWS_SECRET_ACCESS_KEY="another-secret-value",
    )
    assert proc.returncode != 0  # http_req_failed{phase:measure} rate<0.01 crossed
    assert json.loads(proc.stdout)["failures"] >= 4


@needs_k6
def test_http_to_a_non_loopback_host_is_refused(tmp_path):
    for url in ("http://example.test", "http://127.0.0.1.example.test", "ftp://127.0.0.1"):
        proc = run_k6(tmp_path, url, PHASE="cold")
        assert proc.returncode != 0
        assert "API_URL must be https" in proc.stderr
        assert_no_secret(proc)


@needs_k6
def test_missing_credentials_are_refused_without_echo(api, tmp_path):
    env = k6_env(tmp_path, api.url, PHASE="cold")
    del env["AWS_SECRET_ACCESS_KEY"]
    proc = subprocess.run(
        [K6, "run", "--quiet", str(SCRIPT)],
        capture_output=True,
        text=True,
        timeout=scaled(60),
        cwd=tmp_path,
        env=env,
    )
    assert proc.returncode != 0 and "are required" in proc.stderr
    assert api.log == []


@needs_k6
def test_a_rate_above_the_stage_throttle_is_refused(api, tmp_path):
    proc = run_k6(tmp_path, api.url, PHASE="warm", RATE="500")
    assert proc.returncode != 0 and "RATE must be" in proc.stderr
