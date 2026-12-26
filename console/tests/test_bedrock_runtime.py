"""The real Bedrock runtime package (plan 21.11e, milestone 2 item 4; ADR 0039 D5, D6; ADR 0041 D2).

Offline: botocore's Stubber and before-send fakes, no network and no AWS call. Every key, account
and token is built at run time from fake parts. Each test clears the AWS_* variables and points HOME
and the AWS config files at a temp folder, so the owner's real ~/.aws is never read.

Needs boto3. Without it the module skips, as test_model_gate skips without FastAPI. The make
target `console-bedrock-runtime-test` sets CERBERUS_REQUIRE_BEDROCK_RUNTIME=1, so a missing
boto3 fails there.
"""

import ast
import copy
import json
import logging
import os
import socket
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_BEDROCK_RUNTIME"):
    import boto3  # noqa: F401
else:
    pytest.importorskip("boto3")

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
# ruff: noqa: E402  (the imports below need the agents and console paths)
from botocore.awsrequest import AWSResponse
from botocore.exceptions import ClientError, EndpointConnectionError, ReadTimeoutError
from botocore.stub import Stubber

from cerberus_bedrock_runtime import runtime
from cerberus_bedrock_runtime.runtime import RoleSession, RuntimeConfig, RuntimeRefused
from cerberus_investigator import bedrock_adapter

PACKAGE = REPO / "console" / "cerberus_bedrock_runtime"
NOW = 1_800_000_000.0  # a fixed epoch second for the injected clock
PROFILE = "us.stub.model-v1:0"
ACCOUNT = "7" * 12  # built here, never a real account number
KEY_ID = "TESTKEY" + "0" * 9
SECRET = "SECRET-" + "x" * 33
TOKEN = "TOKEN-" + "t" * 40
ROLE_ARN = f"arn:aws:iam::{ACCOUNT}:role/cerberus-ops-agent"
REQUEST_ID = "REQ-" + "9" * 20
CANARY = "CANARY-" + "c" * 12


class FakeRole:
    """A role session that always gives the same keys (no STS call)."""

    def __init__(self):
        self.keys = runtime._Keys(KEY_ID, SECRET, TOKEN, NOW + 3600)

    def credentials(self):
        return self.keys


class _Raw:
    """The body of a fake HTTP response: botocore reads it with stream()."""

    def __init__(self, body: bytes):
        self._body = body

    def stream(self, **_):
        yield self._body

    def close(self):
        pass


def http_error(code: str, message: str, status: int, attempts: list):
    """A before-send handler that answers with a real error body and counts each HTTP attempt."""
    body = json.dumps({"message": message}).encode()

    def send(request, **_):
        attempts.append(request.url)
        headers = {"x-amzn-errortype": code, "x-amzn-requestid": REQUEST_ID}
        return AWSResponse(request.url, status, headers, _Raw(body))

    return send


def http_ok(reply: dict, attempts: list):
    body = json.dumps(reply).encode()

    def send(request, **_):
        attempts.append(json.loads(request.body))
        return AWSResponse(request.url, 200, {}, _Raw(body))

    return send


def raise_in(exc: BaseException, attempts: list):
    def send(request, **_):
        attempts.append(request.url)
        raise exc

    return send


def converse_reply(text: str = "ok") -> dict:
    return {
        "output": {"message": {"role": "assistant", "content": [{"text": text}]}},
        "stopReason": "end_turn",
        "usage": {"inputTokens": 1, "outputTokens": 1, "totalTokens": 2},
        "metrics": {"latencyMs": 1},
    }


@pytest.fixture(autouse=True)
def clean_aws_environment(tmp_path, monkeypatch):
    for name in list(os.environ):
        if name.startswith(("AWS_", "BOTO_")):
            monkeypatch.delenv(name)
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("AWS_CONFIG_FILE", str(home / "config"))
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", str(home / "credentials"))
    monkeypatch.setenv("AWS_EC2_METADATA_DISABLED", "true")


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Every socket connect and every name lookup fails, in every test of this file. No test
    needs a local socket. The list holds each blocked attempt, so a test can check for none."""
    attempts: list = []

    def blocked(*args, **_):
        attempts.append(args[1:] or args)
        raise OSError("network is blocked in the offline tests")

    monkeypatch.setattr(socket.socket, "connect", blocked)
    monkeypatch.setattr(socket.socket, "connect_ex", blocked)
    monkeypatch.setattr(socket, "create_connection", blocked)
    monkeypatch.setattr(socket, "getaddrinfo", blocked)
    return attempts


class _Keep(logging.Handler):
    """A handler that keeps each formatted record, with any traceback."""

    def __init__(self, lines: list):
        super().__init__(level=logging.DEBUG)
        self.lines = lines

    def emit(self, record):
        self.lines.append(self.format(record))


@pytest.fixture
def botocore_debug():
    """The botocore logger at DEBUG, with a handler that keeps what botocore logs."""
    lines: list[str] = []
    handler = _Keep(lines)
    logger = logging.getLogger("botocore")
    old_level = logger.level
    logger.setLevel(logging.DEBUG)
    logger.addHandler(handler)
    yield lines
    logger.removeHandler(handler)
    logger.setLevel(old_level)


def forget_guards():
    """Removes the log guard from every logger, so a test sees only the install it makes."""
    loggers = [
        o for o in logging.Logger.manager.loggerDict.values() if isinstance(o, logging.Logger)
    ]
    for logger in loggers + [logging.getLogger(n) for n in runtime.GUARDED_LOGGERS]:
        logger.filters = [f for f in logger.filters if not isinstance(f, runtime._LogGuard)]


def wire_sts(calls: list, account: str = ACCOUNT, expires: float = NOW + 3600):
    """An STS client whose HTTP answers are fixed XML. botocore signs and logs as in real use."""
    sts = boto3.client(
        "sts", aws_access_key_id=KEY_ID, aws_secret_access_key=SECRET, region_name="us-east-1"
    )
    when = datetime.fromtimestamp(expires, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    ns = 'xmlns="https://sts.amazonaws.com/doc/2011-06-15/"'

    def send(request, **_):
        body = request.body.decode() if isinstance(request.body, bytes) else str(request.body)
        if "Action=AssumeRole" in body:
            calls.append("AssumeRole")
            xml = (
                f"<AssumeRoleResponse {ns}><AssumeRoleResult><Credentials>"
                f"<AccessKeyId>{KEY_ID}</AccessKeyId><SecretAccessKey>{SECRET}</SecretAccessKey>"
                f"<SessionToken>{TOKEN}</SessionToken><Expiration>{when}</Expiration>"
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
        return AWSResponse(request.url, 200, {}, _Raw(xml.encode()))

    sts.meta.events.register("before-send", send)
    return sts


@pytest.fixture
def hooks(monkeypatch):
    """Event handlers that every client of make_runtime gets (botocore's own event system)."""
    registered: list[tuple[str, object]] = []
    real = runtime._build_client

    def build(region, keys):
        client = real(region, keys)
        for event, handler in registered:
            client.meta.events.register(event, handler)
        return client

    monkeypatch.setattr(runtime, "_build_client", build)
    return registered


def fake_sts(*responses):
    """An STS client with fake static keys, and a Stubber that holds its replies."""
    sts = boto3.client(
        "sts", aws_access_key_id=KEY_ID, aws_secret_access_key=SECRET, region_name="us-east-1"
    )
    stub = Stubber(sts)
    for method, reply, params in responses:
        stub.add_response(method, reply, expected_params=params)
    return sts, stub


def identity_reply(account: str = ACCOUNT) -> dict:
    return {"UserId": "AIDA" + "0" * 12, "Account": account, "Arn": f"arn:aws:sts::{account}:x"}


def assume_reply(expires: float) -> dict:
    return {
        "Credentials": {
            "AccessKeyId": KEY_ID,
            "SecretAccessKey": SECRET,
            "SessionToken": TOKEN,
            "Expiration": datetime.fromtimestamp(expires, UTC),
        }
    }


ASSUME_PARAMS = {
    "RoleArn": ROLE_ARN,
    "RoleSessionName": "cerberus-console",
    "DurationSeconds": 3600,
}


def route(region: str = "us-east-1") -> dict:
    """The route of one model, as the committed and owner files would give it."""
    canada = region == "ca-central-1"
    return {
        "id": "stub-model",
        "label": "Stub model",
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


def adapter_for(region: str, runtime_for) -> bedrock_adapter.BedrockAdapter:
    adapter = bedrock_adapter.BedrockAdapter(route(region), runtime_for)
    adapter._gated = True  # only the factory sets this, after the gate; the tests stand in for it
    return adapter


def complete(adapter):
    return adapter.complete("system", [{"role": "user", "text": "hello"}], [], 64)


# --- the config, read back from the real client -------------------------------------------------


def test_the_runtime_config_is_the_fixed_values_read_back_from_the_client():
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    assert rt.config == RuntimeConfig(max_attempts=1, connect_timeout=5, read_timeout=30)
    client = runtime._build_client("us-east-1", FakeRole().keys)
    assert client.meta.config.retries == {"total_max_attempts": 1, "mode": "standard"}
    assert client.meta.config.connect_timeout == 5
    assert client.meta.config.read_timeout == 30
    assert client.meta.config.user_agent_extra == "cerberus-console"


def test_the_environment_and_the_config_file_do_not_change_the_retry_settings(
    tmp_path, monkeypatch
):
    monkeypatch.setenv("AWS_MAX_ATTEMPTS", "5")
    monkeypatch.setenv("AWS_RETRY_MODE", "adaptive")
    config_file = tmp_path / "home" / "config"
    config_file.write_text("[default]\nmax_attempts = 9\nretry_mode = adaptive\n")
    client = runtime._build_client("ca-central-1", FakeRole().keys)
    assert client.meta.config.retries == {"total_max_attempts": 1, "mode": "standard"}
    rt = runtime.make_runtime(region="ca-central-1", role_session=FakeRole())
    assert rt.config == RuntimeConfig(max_attempts=1, connect_timeout=5, read_timeout=30)


@pytest.mark.parametrize(
    ("setting", "value"),
    [
        ("connect_timeout", 7),
        ("read_timeout", 31),
        ("retries", {"total_max_attempts": 5, "mode": "standard"}),
        ("retries", None),
    ],
)
def test_a_client_with_other_settings_is_refused_because_the_config_is_read_from_it(
    monkeypatch, setting, value
):
    real = runtime._build_client

    def build(region, keys):
        client = real(region, keys)
        setattr(client.meta.config, setting, value)  # the settings the client reports now
        return client

    monkeypatch.setattr(runtime, "_build_client", build)
    with pytest.raises(RuntimeRefused, match="fixed retry and timeout"):
        runtime.make_runtime(region="us-east-1", role_session=FakeRole())


def test_the_endpoint_is_fixed_per_region_and_an_override_is_refused(monkeypatch):
    client = runtime._build_client("ca-central-1", FakeRole().keys)
    assert client.meta.endpoint_url == "https://bedrock-runtime.ca-central-1.amazonaws.com"
    override = "https://" + CANARY + ".invalid"
    for name in ("AWS_ENDPOINT_URL", "AWS_ENDPOINT_URL_BEDROCK_RUNTIME"):
        monkeypatch.setenv(name, override)
        with pytest.raises(RuntimeRefused) as info:
            runtime.make_runtime(region="us-east-1", role_session=FakeRole())
        assert CANARY not in str(info.value)
        assert info.value.args == ("an endpoint override is set in the environment",)
        monkeypatch.delenv(name)
    # The explicit endpoint wins even when the variables are set (the builder ignores them).
    monkeypatch.setenv("AWS_ENDPOINT_URL", override)
    monkeypatch.setenv("AWS_ENDPOINT_URL_BEDROCK_RUNTIME", override)
    client = runtime._build_client("us-east-1", FakeRole().keys)
    assert client.meta.endpoint_url == "https://bedrock-runtime.us-east-1.amazonaws.com"


@pytest.mark.parametrize("region", ["eu-west-1", "us-east-2", "us-east-1 ", "", "us-gov-west-1"])
def test_a_region_other_than_the_two_allowed_is_refused(region):
    with pytest.raises(RuntimeRefused, match="two allowed Regions"):
        runtime.make_runtime(region=region, role_session=FakeRole())
    assert runtime.runtime_for(role_session=FakeRole())(region) is None


def test_the_runtime_for_makes_one_runtime_per_allowed_region():
    for_region = runtime.runtime_for(role_session=FakeRole())
    first = for_region("ca-central-1")
    assert first is not None and for_region("ca-central-1") is first
    assert for_region("us-east-1") is not first


# --- the surface: converse only, and the allowed request fields ---------------------------------


def test_the_runtime_exposes_converse_and_config_and_no_client():
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    public = {name for name in dir(rt) if not name.startswith("_")}
    assert public == {"config", "converse"}
    for name in ("client", "_client", "converse_stream", "invoke_model"):
        assert not hasattr(rt, name)
    assert not hasattr(rt, "__dict__")  # __slots__: no attribute can be added later


def test_a_request_field_outside_the_allowlist_is_refused_before_any_call(hooks):
    attempts: list = []
    hooks.append(("before-send", http_ok(converse_reply(), attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    with pytest.raises(RuntimeRefused) as info:
        rt.converse(modelId=PROFILE, messages=[], guardrailConfig={"x": 1})
    assert info.value.args == ("the request holds a field that is not allowed",)
    assert attempts == []


def test_the_allowed_fields_reach_the_client_and_the_reply_comes_back(hooks):
    attempts: list = []
    hooks.append(("before-send", http_ok(converse_reply("done"), attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    request = {
        "modelId": PROFILE,
        "system": [{"text": "s"}],
        "messages": [{"role": "user", "content": [{"text": "hi"}]}],
        "inferenceConfig": {"maxTokens": 8, "temperature": 0},
    }
    reply = rt.converse(**request)
    assert reply["stopReason"] == "end_turn"
    assert len(attempts) == 1
    assert attempts[0]["inferenceConfig"] == {"maxTokens": 8, "temperature": 0}


# --- errors: one HTTP attempt, one fixed code, no provider text --------------------------------


ERRORS = [
    ("throttling", 429, "ThrottlingException", "Too many requests", "us-east-1"),
    ("access_denied", 403, "AccessDeniedException", "User is not authorized", "us-east-1"),
    (
        "model_region_unavailable",
        403,
        "AccessDeniedException",
        "Operation not allowed for arn:aws:bedrock:ca-central-1:" + ACCOUNT + ":" + CANARY,
        "ca-central-1",
    ),
    ("validation", 400, "ValidationException", "bad input", "us-east-1"),
]


@pytest.mark.parametrize(("code", "status", "error", "message", "region"), ERRORS)
def test_a_provider_error_is_one_attempt_with_one_fixed_code_and_no_text(
    hooks, caplog, code, status, error, message, region
):
    caplog.set_level(logging.DEBUG, logger="cerberus_investigator")
    attempts: list = []
    hooks.append(("before-send", http_error(error, message, status, attempts)))
    adapter = adapter_for(region, runtime.runtime_for(role_session=FakeRole()))
    with pytest.raises(bedrock_adapter.AdapterError) as info:
        complete(adapter)
    assert info.value.code == code
    assert len(attempts) == 1, "one HTTP attempt: the retry settings hold"
    assert str(info.value) == code and repr(info.value) == f"AdapterError({code!r})"
    for text in (ACCOUNT, "arn:aws", REQUEST_ID, CANARY, message):
        assert text not in caplog.text
        assert text not in str(info.value)


def test_the_real_client_error_holds_the_provider_text_and_the_adapter_drops_it(hooks, caplog):
    caplog.set_level(logging.DEBUG, logger="cerberus_investigator")
    attempts: list = []
    hooks.append(
        (
            "before-send",
            http_error("AccessDeniedException", CANARY + " " + REQUEST_ID, 403, attempts),
        )
    )
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    with pytest.raises(ClientError) as info:
        rt.converse(modelId=PROFILE, messages=[])
    assert CANARY in str(info.value)  # the real error does hold the text ...
    assert REQUEST_ID in str(info.value) or REQUEST_ID in str(info.value.response)
    attempts.clear()
    adapter = adapter_for("us-east-1", runtime.runtime_for(role_session=FakeRole()))
    hooks.clear()
    hooks.append(
        (
            "before-send",
            http_error("AccessDeniedException", CANARY + " " + REQUEST_ID, 403, attempts),
        )
    )
    with pytest.raises(bedrock_adapter.AdapterError) as adapter_info:
        complete(adapter)
    # ... and the adapter's error, its chain and its log do not.
    assert adapter_info.value.__context__ is None
    assert adapter_info.value.__cause__ is None
    assert CANARY not in caplog.text and REQUEST_ID not in caplog.text


@pytest.mark.parametrize(
    ("exc", "code"),
    [
        (ReadTimeoutError(endpoint_url="https://" + CANARY + ".invalid/"), "timeout"),
        (EndpointConnectionError(endpoint_url="https://" + CANARY + ".invalid/"), "connection"),
    ],
)
def test_a_timeout_or_a_connection_error_is_one_attempt_and_a_fixed_code(hooks, caplog, exc, code):
    caplog.set_level(logging.DEBUG, logger="cerberus_investigator")
    attempts: list = []
    hooks.append(("before-send", raise_in(exc, attempts)))
    adapter = adapter_for("us-east-1", runtime.runtime_for(role_session=FakeRole()))
    with pytest.raises(bedrock_adapter.AdapterError) as info:
        complete(adapter)
    assert info.value.code == code
    assert len(attempts) == 1
    assert CANARY not in caplog.text and CANARY not in str(info.value)
    assert info.value.__context__ is None


# --- the role session -------------------------------------------------------------------------


def test_the_role_is_assumed_by_name_with_the_fixed_session_and_duration():
    sts, stub = fake_sts(
        ("get_caller_identity", identity_reply(), None),
        ("assume_role", assume_reply(NOW + 3600), ASSUME_PARAMS),
    )
    with stub:
        keys = RoleSession(sts, clock=lambda: NOW).credentials()
        stub.assert_no_pending_responses()
    assert keys.expires == NOW + 3600


def test_the_role_is_assumed_again_only_under_300_seconds_with_an_injected_clock():
    clock = {"now": NOW}
    sts, stub = fake_sts(
        ("get_caller_identity", identity_reply(), None),
        ("assume_role", assume_reply(NOW + 3600), ASSUME_PARAMS),
        ("get_caller_identity", identity_reply(), None),
        ("assume_role", assume_reply(NOW + 3600 + 3600 - 299), ASSUME_PARAMS),
    )
    with stub:
        session = RoleSession(sts, clock=lambda: clock["now"])
        first = session.credentials()
        clock["now"] = NOW + 3600 - 301  # 301 seconds left: no assume
        assert session.credentials() is first
        clock["now"] = NOW + 3600 - 299  # 299 seconds left: assume again
        second = session.credentials()
        stub.assert_no_pending_responses()
    assert second is not first


def test_the_keys_never_appear_in_a_repr_a_str_a_pickle_or_a_refusal():
    sts, stub = fake_sts(
        ("get_caller_identity", identity_reply(), None),
        ("assume_role", assume_reply(NOW + 3600), ASSUME_PARAMS),
    )
    with stub:
        session = RoleSession(sts, clock=lambda: NOW)
        keys = session.credentials()
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    secrets = (KEY_ID, SECRET, TOKEN, ACCOUNT, ROLE_ARN)
    for obj in (keys, session, rt, rt.config, runtime.Runtime, runtime.runtime_for):
        for text in (repr(obj), str(obj)):
            assert not any(s in text for s in secrets)
    assert not hasattr(keys, "__dict__")
    with pytest.raises(TypeError) as info:
        copy.copy(keys)  # the copy protocol is the pickle protocol: refused too
    assert not any(s in str(info.value) for s in secrets)


def test_a_failed_assume_refuses_with_a_fixed_text_and_no_chained_error():
    sts, stub = fake_sts(
        ("get_caller_identity", identity_reply(), None),
    )
    stub.add_client_error(
        "assume_role",
        service_error_code="AccessDenied",
        service_message=f"not allowed {SECRET} {ROLE_ARN}",
        http_status_code=403,
        expected_params=ASSUME_PARAMS,
    )
    with stub:
        with pytest.raises(RuntimeRefused) as info:
            RoleSession(sts, clock=lambda: NOW).credentials()
    assert info.value.args == ("the role session could not be assumed",)
    for s in (SECRET, ROLE_ARN, ACCOUNT):
        assert s not in str(info.value) and s not in repr(info.value)
    assert info.value.__context__ is None and info.value.__cause__ is None


@pytest.mark.parametrize("account", ["12345", "1234567890", "12345678901a", "1234567890123"])
def test_an_account_that_is_not_twelve_digits_never_reaches_assume_role(account):
    # A queued assume reply and a spy: if the guard let the call through, the spy would record it.
    sts, stub = fake_sts(
        ("get_caller_identity", identity_reply(account), None),
        ("assume_role", assume_reply(NOW + 3600), ASSUME_PARAMS),
    )
    calls: list = []
    real = sts.assume_role

    def spy(**kwargs):
        calls.append(kwargs)
        return real(**kwargs)

    sts.assume_role = spy
    with stub:
        with pytest.raises(RuntimeRefused, match="could not be assumed"):
            RoleSession(sts, clock=lambda: NOW).credentials()
    assert calls == [], "assume_role was called for an account that is not twelve digits"


def test_the_adapter_never_imports_the_runtime_package_or_the_sdk():
    import ast as _ast

    path = REPO / "console" / "cerberus_investigator" / "bedrock_adapter.py"
    names = set()
    for node in _ast.walk(_ast.parse(path.read_text())):
        if isinstance(node, _ast.Import):
            names |= {alias.name.split(".")[0] for alias in node.names}
        elif isinstance(node, _ast.ImportFrom) and node.module and not node.level:
            names.add(node.module.split(".")[0])
    assert not names & {"boto3", "botocore", "cerberus_bedrock_runtime"}


def test_stubber_checks_the_converse_request_and_the_reply_shape(monkeypatch):
    real = runtime._build_client
    stubs = []

    def build(region, keys):
        client = real(region, keys)
        stub = Stubber(client)
        stub.activate()
        stubs.append(stub)
        return client

    monkeypatch.setattr(runtime, "_build_client", build)
    request = {
        "modelId": PROFILE,
        "system": [{"text": "s"}],
        "messages": [{"role": "user", "content": [{"text": "hi"}]}],
        "inferenceConfig": {"maxTokens": 8, "temperature": 0},
    }
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    stubs[0].add_response("converse", converse_reply("done"), expected_params=request)
    assert rt.converse(**request)["stopReason"] == "end_turn"
    stubs[0].add_client_error(
        "converse",
        service_error_code="ThrottlingException",
        service_message="Too many requests",
        http_status_code=429,
        expected_params=request,
    )
    with pytest.raises(ClientError) as info:
        rt.converse(**request)
    assert info.value.response["Error"]["Code"] == "ThrottlingException"
    stubs[0].assert_no_pending_responses()


# --- the owner's login is built on the first turn, never at import or at start ------------------


def test_building_the_owner_session_builds_no_client_and_the_first_credentials_call_builds_one(
    monkeypatch,
):
    sts, stub = fake_sts(
        ("get_caller_identity", identity_reply(), None),
        ("assume_role", assume_reply(NOW + 3600), ASSUME_PARAMS),
    )
    made: list = []

    def counting(service, *args, **kwargs):
        made.append(service)
        return sts

    monkeypatch.setattr(runtime.boto3, "client", counting)
    with stub:
        session = runtime.owner_role_session(clock=lambda: NOW)
        assert made == [], "a client was built when the session was made"
        session.credentials()
        session.credentials()  # the keys are still fresh: no second assume
        stub.assert_no_pending_responses()
    assert made == ["sts"]


def test_no_sdk_client_is_built_by_module_level_code_of_the_runtime():
    tree = ast.parse((PACKAGE / "runtime.py").read_text())
    for node in tree.body:  # a function or class body runs later, not at import
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            continue
        for call in ast.walk(node):
            if isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute):
                assert call.func.attr not in ("client", "resource", "Session"), ast.dump(call)


# --- the log guard (review: botocore at DEBUG printed the access key id and the session token) ---


def test_botocore_debug_logs_hold_no_key_id_secret_or_token(botocore_debug, hooks):
    forget_guards()
    hooks.append(("before-send", http_ok(converse_reply(), [])))
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    rt.converse(modelId=PROFILE, messages=[{"role": "user", "content": [{"text": "hi"}]}])
    calls: list = []
    RoleSession(wire_sts(calls), clock=lambda: NOW).credentials()
    assert calls == ["GetCallerIdentity", "AssumeRole"]
    text = "\n".join(botocore_debug)
    for secret in (KEY_ID, SECRET, TOKEN):
        assert secret not in text


def test_a_botocore_warning_is_redacted_and_a_debug_line_is_dropped(botocore_debug):
    forget_guards()
    runtime._guard_logs()
    key = "ASIA" + "T" * 16  # the shape of a temporary key id, built here
    token = "Q" * 120
    log = logging.getLogger("botocore.endpoint")
    log.debug("debug line %s", key)
    log.warning("ids %s and %s", key, token)
    log.warning("x-amz-security-token: %s", "label-value")
    log.warning("aws_secret_access_key = %s", "secret-value")
    assert len(botocore_debug) == 3, "the DEBUG line was not dropped"
    text = "\n".join(botocore_debug)
    assert "ids <redacted> and <redacted>" in text
    assert "x-amz-security-token: <redacted>" in text
    assert "aws_secret_access_key = <redacted>" in text
    for value in (key, token, "label-value", "secret-value"):
        assert value not in text


def test_the_log_guard_is_installed_once_however_often_it_is_built():
    forget_guards()
    runtime._guard_logs()
    runtime._guard_logs()
    runtime.RoleSession(None)
    runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    for name in ("botocore", "botocore.endpoint", "urllib3"):
        guards = [f for f in logging.getLogger(name).filters if isinstance(f, runtime._LogGuard)]
        assert len(guards) == 1, name


# --- the package's own imports --------------------------------------------------------------------


def test_the_package_imports_only_boto3_botocore_and_the_standard_library():
    allowed_top = set(sys.stdlib_module_names) | {"boto3", "botocore"}
    for path in sorted(PACKAGE.glob("*.py")):
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                assert not node.level, f"{path.name}: a relative import"
                names = [node.module or ""]
            else:
                continue
            for name in names:
                assert name.split(".")[0] in allowed_top, f"{path.name} imports {name}"
