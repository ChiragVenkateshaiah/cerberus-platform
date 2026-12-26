# ruff: noqa: F811  (the fixtures of hunt_common are imported by name; a test takes them as parameters)
"""T3 hunt, R2 with the REAL botocore exception classes and the real client path.

Each exception carries canary strings (an ARN, a 12-digit account, a request id, a key id) and goes
through the real `runtime.converse` (a before-send fake raises or answers) and the adapter. The
result must be one fixed AdapterError code, one HTTP attempt, and no canary in the error, its
chain, its traceback, or any log record of any logger at DEBUG. Needs boto3
(CERBERUS_REQUIRE_BEDROCK_RUNTIME).
"""

import os
import sys
import traceback
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_BEDROCK_RUNTIME"):
    import boto3  # noqa: F401
else:
    pytest.importorskip("boto3")

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "agents"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "console"))
# ruff: noqa: E402
from botocore import exceptions as bx
from hunt_runtime_common import (  # noqa: F401
    CANARY,
    PROFILE,
    REQUEST_ID,
    FakeRole,
    all_logs,
    clean_aws_environment,
    hooks,
    http_error,
    no_network,
    raise_in,
    runtime,
)

from cerberus_investigator import bedrock_adapter as ba

ACCOUNT = "6" * 12
ARN = f"arn:aws:bedrock:us-east-1:{ACCOUNT}:inference-profile/{CANARY}"
KEYID = "AKIA" + "Z" * 16
POISON = f"{CANARY} {ARN} {ACCOUNT} {REQUEST_ID} {KEYID}"
CANARIES = (CANARY, ARN, ACCOUNT, REQUEST_ID, KEYID)


def route(region):
    canada = region == "ca-central-1"
    return {
        "id": "stub-model",
        "label": "Stub",
        "eval_label": "pass 20/20 2026-12-25",
        "eval_status": "pass",
        "eval_row": Path("rows.json"),
        "profile_id": PROFILE,
        "price_in": 1.0,
        "price_out": 1.0,
        "premium": 0.0,
        "source_region": region,
        "region_reason": "canada_source_confirmed" if canada else "canada_not_confirmed",
        "max_usd": 1.0,
        "canada_confirmed": canada,
    }


def adapter(region="us-east-1"):
    a = ba.BedrockAdapter(route(region), runtime.runtime_for(role_session=FakeRole()))
    a._gated = True
    return a


def call(a):
    return a.complete("system", [{"role": "user", "text": "hello"}], [], 64)


def clean(text):
    return not any(c in text for c in CANARIES)


def real_exceptions():
    url = "https://" + CANARY + ".invalid/" + ACCOUNT
    return {
        "EndpointConnectionError": (bx.EndpointConnectionError(endpoint_url=url), "connection"),
        "ConnectionClosedError": (bx.ConnectionClosedError(endpoint_url=url), "connection"),
        "ReadTimeoutError": (bx.ReadTimeoutError(endpoint_url=url), "timeout"),
        "ConnectTimeoutError": (bx.ConnectTimeoutError(endpoint_url=url), "timeout"),
        "NoCredentialsError": (bx.NoCredentialsError(), "unknown"),
        "PartialCredentialsError": (
            bx.PartialCredentialsError(provider=POISON, cred_var=KEYID),
            "unknown",
        ),
        "TokenRetrievalError": (
            bx.TokenRetrievalError(provider=POISON, error_msg=POISON),
            "unknown",
        ),
        "ParamValidationError": (bx.ParamValidationError(report=POISON), "unknown"),
        "InvalidRegionError": (bx.InvalidRegionError(region_name=POISON), "unknown"),
        "NoAuthTokenError": (bx.NoAuthTokenError(), "unknown"),
        "UnknownEndpointError": (
            bx.UnknownEndpointError(service_name="x", region_name=POISON),
            "unknown",
        ),
        "HTTPClientError": (bx.HTTPClientError(error=POISON), "unknown"),
        "BotoCoreError": (bx.BotoCoreError(), "unknown"),
        "plain Exception": (Exception(POISON), "unknown"),
        "RuntimeRefused": (runtime.RuntimeRefused("fixed"), "unknown"),
    }


REAL = real_exceptions()


@pytest.mark.parametrize("name", sorted(REAL))
def test_a_real_botocore_exception_through_the_real_client_is_one_fixed_code(hooks, all_logs, name):
    exc, code = REAL[name]
    attempts: list = []
    hooks.append(("before-send", raise_in(exc, attempts)))
    with pytest.raises(ba.AdapterError) as info:
        call(adapter())
    assert info.value.code == code
    assert len(attempts) == 1
    text = "".join(traceback.format_exception(info.value)) + repr(info.value) + "\n".join(all_logs)
    assert clean(text)
    assert info.value.__cause__ is None and info.value.__context__ is None


@pytest.mark.parametrize(
    "exc",
    [
        bx.SSLError(endpoint_url="https://x/", error="e"),
        bx.ProxyConnectionError(proxy_url="https://x/"),
    ],
    ids=lambda e: type(e).__name__,
)
def test_a_tls_or_proxy_failure_is_a_connection_code(hooks, exc):
    hooks.append(("before-send", raise_in(exc, [])))
    with pytest.raises(ba.AdapterError) as info:
        call(adapter())
    assert info.value.code == "connection"


CODES = [
    ("ThrottlingException", 429, "throttling"),
    ("TooManyRequestsException", 429, "throttling"),
    ("AccessDeniedException", 403, "access_denied"),
    ("ValidationException", 400, "validation"),
    ("ModelNotReadyException", 429, "unknown"),
    ("ModelTimeoutException", 408, "unknown"),
    ("ModelErrorException", 424, "unknown"),
    ("InternalServerException", 500, "unknown"),
    ("ServiceUnavailableException", 503, "unknown"),
    ("ServiceQuotaExceededException", 400, "unknown"),
    ("ResourceNotFoundException", 404, "unknown"),
    ("ExpiredTokenException", 403, "unknown"),
    ("UnrecognizedClientException", 403, "unknown"),
    ("InvalidSignatureException", 403, "unknown"),
    ("RequestTimeTooSkewed", 403, "unknown"),
    ("", 500, "unknown"),
    ("", 418, "unknown"),
]


@pytest.mark.parametrize(("error", "status", "code"), CODES)
def test_every_client_error_code_is_one_attempt_one_fixed_code_and_no_provider_text(
    hooks, all_logs, error, status, code
):
    attempts: list = []
    hooks.append(("before-send", http_error(error, POISON, status, attempts)))
    with pytest.raises(ba.AdapterError) as info:
        call(adapter())
    assert info.value.code == code
    assert len(attempts) == 1
    text = "".join(traceback.format_exception(info.value)) + repr(info.value) + "\n".join(all_logs)
    assert clean(text)
    assert info.value.__cause__ is None and info.value.__context__ is None


def test_the_real_client_error_keeps_the_text_but_the_adapter_never_stores_it(hooks, all_logs):
    attempts: list = []
    hooks.append(("before-send", http_error("ThrottlingException", POISON, 429, attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    with pytest.raises(bx.ClientError) as info:
        rt.converse(modelId=PROFILE, messages=[])
    assert CANARY in str(info.value)  # the SDK error does hold it; only the adapter drops it
    a = adapter()
    attempts.clear()
    with pytest.raises(ba.AdapterError) as adapter_info:
        call(a)
    assert clean(str(adapter_info.value) + "\n".join(all_logs))


@pytest.mark.parametrize("region", ["us-east-1", "ca-central-1"])
def test_operation_not_allowed_flips_only_from_canada_with_the_real_client(hooks, region):
    attempts: list = []
    hooks.append(
        (
            "before-send",
            http_error("AccessDeniedException", "Operation not allowed " + POISON, 403, attempts),
        )
    )
    a = adapter(region)
    with pytest.raises(ba.AdapterError) as info:
        call(a)
    if region == "ca-central-1":
        assert info.value.code == "model_region_unavailable"
        assert a._route["source_region"] == "us-east-1"
        assert a._route["region_reason"] == "canada_source_refused"
    else:
        assert info.value.code == "access_denied"
        assert a._route["source_region"] == "us-east-1"
    assert len(attempts) == 1


def test_a_throttle_text_with_operation_not_allowed_never_flips_the_region(hooks):
    attempts: list = []
    hooks.append(
        ("before-send", http_error("ThrottlingException", "Operation not allowed", 429, attempts))
    )
    a = adapter("ca-central-1")
    with pytest.raises(ba.AdapterError) as info:
        call(a)
    assert info.value.code == "throttling" and a._route["source_region"] == "ca-central-1"


def test_keyboard_interrupt_from_the_transport_is_not_swallowed(hooks):
    hooks.append(("before-send", raise_in(KeyboardInterrupt(), [])))
    with pytest.raises(KeyboardInterrupt):
        call(adapter())


def test_a_hostile_reply_body_with_the_wrong_shape_is_a_fixed_code_and_leaks_nothing(
    hooks, all_logs
):
    import json

    from botocore.awsrequest import AWSResponse
    from hunt_runtime_common import Raw

    bodies = [
        {
            "output": {"message": {"role": "assistant", "content": [{"text": POISON, "extra": 1}]}},
            "stopReason": "end_turn",
        },
        {
            "output": {
                "message": {
                    "role": "assistant",
                    "content": [{"toolUse": {"toolUseId": POISON, "name": "runs", "input": {}}}],
                }
            },
            "stopReason": "tool_use",
        },
        {
            "output": {"message": {"role": "assistant", "content": [{"text": "x"}]}},
            "stopReason": "guardrail_intervened",
        },
    ]
    for body in bodies:
        body.setdefault("usage", {"inputTokens": 1, "outputTokens": 1, "totalTokens": 2})
        body.setdefault("metrics", {"latencyMs": 1})
        raw = json.dumps(body).encode()
        hooks.clear()
        hooks.append(
            (
                "before-send",
                lambda request, raw=raw, **_: AWSResponse(request.url, 200, {}, Raw(raw)),
            )
        )
        a = adapter()
        a._runtime_for = runtime.runtime_for(role_session=FakeRole())
        with pytest.raises(ba.AdapterError) as info:
            call(a)
        # the SDK parser may refuse the body first (ResponseParserError, code unknown): both fixed
        assert info.value.code in ("bad_reply", "unknown")
        assert clean(str(info.value) + "\n".join(all_logs))
