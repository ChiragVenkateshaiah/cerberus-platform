"""Shared helpers of the T3 runtime hunt tests (test_hunt_runtime_*.py). Offline: botocore fakes
only (a `before-send` handler answers, so no socket is opened). Needs boto3: each test module
imports this helper after its own env gate (CERBERUS_REQUIRE_BEDROCK_RUNTIME or importorskip).
Every key, token, account and id here is built from fake parts.
"""

import json
import logging
import os
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
# ruff: noqa: E402
import boto3
from botocore.awsrequest import AWSResponse
from hunt_common import no_network  # noqa: F401  (autouse fixture)

from cerberus_bedrock_runtime import runtime

NOW = 1_800_000_000.0
ACCOUNT = "5" * 12
FAKE_A = "TESTKEY" + "0" * 9
FAKE_B = "SECRET-" + "x" * 33
FAKE_C = "TOKEN-" + "t" * 40
REQUEST_ID = "REQ-" + "8" * 20
CANARY = "CANARY-" + "c" * 12
PROFILE = "us.stub.model-v1:0"
FAKES = (FAKE_A, FAKE_B, FAKE_C)


class FakeRole:
    """A role session with fixed fake keys and a call counter (no STS)."""

    def __init__(self, keys=None):
        self.keys = keys or runtime._Keys(FAKE_A, FAKE_B, FAKE_C, NOW + 3600)
        self.calls = 0

    def credentials(self):
        self.calls += 1
        return self.keys


class Raw:
    def __init__(self, body: bytes):
        self._body = body

    def stream(self, **_):
        yield self._body

    def close(self):
        pass


def http_error(code, message, status, attempts, extra_headers=None):
    body = json.dumps({"message": message}).encode()

    def send(request, **_):
        attempts.append(request.url)
        headers = {"x-amzn-errortype": code, "x-amzn-requestid": REQUEST_ID}
        headers.update(extra_headers or {})
        return AWSResponse(request.url, status, headers, Raw(body))

    return send


def http_ok(attempts, text="ok"):
    body = json.dumps(
        {
            "output": {"message": {"role": "assistant", "content": [{"text": text}]}},
            "stopReason": "end_turn",
            "usage": {"inputTokens": 1, "outputTokens": 1, "totalTokens": 2},
            "metrics": {"latencyMs": 1},
        }
    ).encode()

    def send(request, **_):
        attempts.append((request.url, dict(request.headers)))
        return AWSResponse(request.url, 200, {}, Raw(body))

    return send


def raise_in(exc, attempts):
    def send(request, **_):
        attempts.append(request.url)
        raise exc

    return send


@pytest.fixture(autouse=True)
def clean_aws_environment(tmp_path, monkeypatch):
    for name in list(os.environ):
        if name.startswith(("AWS_", "BOTO_", "CERBERUS_")) or name.lower().endswith("_proxy"):
            monkeypatch.delenv(name)
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("AWS_CONFIG_FILE", str(home / "config"))
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", str(home / "credentials"))
    monkeypatch.setenv("AWS_EC2_METADATA_DISABLED", "true")


@pytest.fixture
def hooks(monkeypatch):
    """Event handlers that every client of make_runtime gets (botocore's own event system)."""
    registered: list = []
    real = runtime._build_client

    def build(region, keys):
        client = real(region, keys)
        for event, handler in registered:
            client.meta.events.register(event, handler)
        return client

    monkeypatch.setattr(runtime, "_build_client", build)
    return registered


class Keep(logging.Handler):
    def __init__(self):
        super().__init__(level=1)
        self.lines: list = []

    def emit(self, record):
        try:
            text = record.getMessage()
        except Exception:
            text = repr(record.msg)
        self.lines.append(f"{record.name}:{record.levelname}:{text}")
        if record.exc_info:
            import traceback

            self.lines.append("".join(traceback.format_exception(*record.exc_info)))


@pytest.fixture
def all_logs():
    """A handler on the root logger at level 1: every logger of the process, DEBUG included."""
    handler = Keep()
    root = logging.getLogger()
    old = root.level
    root.setLevel(1)
    root.addHandler(handler)
    yield handler.lines
    root.removeHandler(handler)
    root.setLevel(old)


def fake_sts(calls: list, account: str = ACCOUNT, expires: float = NOW + 3600, keys=None):
    """An STS client with fixed XML answers (before-send); counts each action in `calls`."""
    sts = boto3.client(
        "sts", aws_access_key_id=FAKE_A, aws_secret_access_key=FAKE_B, region_name="us-east-1"
    )
    when = datetime.fromtimestamp(expires, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    ns = 'xmlns="https://sts.amazonaws.com/doc/2011-06-15/"'

    def send(request, **_):
        body = request.body.decode() if isinstance(request.body, bytes) else str(request.body)
        if "Action=AssumeRole" in body:
            calls.append("AssumeRole")
            xml = (
                f"<AssumeRoleResponse {ns}><AssumeRoleResult><Credentials>"
                f"<AccessKeyId>{FAKE_A}</AccessKeyId><SecretAccessKey>{FAKE_B}</SecretAccessKey>"
                f"<SessionToken>{FAKE_C}</SessionToken><Expiration>{when}</Expiration>"
                f"</Credentials></AssumeRoleResult><ResponseMetadata><RequestId>{REQUEST_ID}"
                "</RequestId></ResponseMetadata></AssumeRoleResponse>"
            )
        else:
            calls.append("GetCallerIdentity")
            xml = (
                f"<GetCallerIdentityResponse {ns}><GetCallerIdentityResult>"
                f"<Arn>arn:aws:sts::{account}:assumed-role/x/y</Arn><UserId>AIDA0</UserId>"
                f"<Account>{account}</Account></GetCallerIdentityResult><ResponseMetadata>"
                f"<RequestId>{REQUEST_ID}</RequestId></ResponseMetadata></GetCallerIdentityResponse>"
            )
        return AWSResponse(request.url, 200, {}, Raw(xml.encode()))

    sts.meta.events.register("before-send", send)
    return sts


CONVERSE_ARGS = {"modelId": PROFILE, "messages": [{"role": "user", "content": [{"text": "hi"}]}]}
