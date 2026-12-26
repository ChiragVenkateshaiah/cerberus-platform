# ruff: noqa: F811  (the fixtures of hunt_common are imported by name; a test takes them as parameters)
"""T3 hunt (S): the endpoint and region rules, the retry and timeout read-back, the auth scheme, and
the lazy STS (no client, no socket at start, at offer time and at an eval refusal, with the
metadata check ENABLED). Offline: botocore fakes, sockets blocked. Needs boto3 (env gate
CERBERUS_REQUIRE_BEDROCK_RUNTIME).
"""

import os
import subprocess  # noqa: S404, TID251  (a fresh interpreter: clean sys.modules)
import sys
import textwrap
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_BEDROCK_RUNTIME"):
    import boto3  # noqa: F401
else:
    pytest.importorskip("boto3")
if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "agents"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "console"))
# ruff: noqa: E402
import botocore
from fake_bedrock import StubRegions, StubRuntime, full_gates
from hunt_common import ATTEMPTS
from hunt_runtime_common import (  # noqa: F401
    CONVERSE_ARGS,
    KEY_ID,
    REPO,
    FakeRole,
    clean_aws_environment,
    hooks,
    http_error,
    http_ok,
    no_network,
    raise_in,
    runtime,
)

from cerberus_app import server
from cerberus_investigator import bedrock_adapter, model_catalog, prompt
from eval_inv import __main__ as eval_main
from eval_inv import runner


def _converse_headers(region="us-east-1"):
    attempts: list = []
    rt = runtime.make_runtime(region=region, role_session=FakeRole())
    return rt, attempts


# ---- the endpoint and the Region --------------------------------------------------------------


@pytest.mark.parametrize(
    "name",
    [
        "AWS_ENDPOINT_URL",
        "AWS_ENDPOINT_URL_BEDROCK_RUNTIME",
        "AWS_ENDPOINT_URL_STS",
        "AWS_ENDPOINT_URL_S3",
        "AWS_ENDPOINT_URL_",
        "AWS_ENDPOINT_URL_BEDROCK-RUNTIME",
        "AWS_ENDPOINT_URL_x",
    ],
)
@pytest.mark.parametrize("value", ["https://evil.example.test", "", "http://127.0.0.1:1", " "])
def test_an_endpoint_override_in_the_environment_refuses_the_start(monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    with pytest.raises(runtime.RuntimeRefused) as info:
        runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    assert value.strip() == "" or value not in str(info.value)


@pytest.mark.parametrize(
    "name",
    [
        "aws_endpoint_url",
        "Aws_Endpoint_Url",
        "AWS_ENDPOINT_URL".lower(),
        "AWSENDPOINTURL",
        "X_AWS_ENDPOINT_URL",
    ],
)
def test_other_spellings_of_the_override_never_change_the_endpoint(monkeypatch, hooks, name):
    monkeypatch.setenv(name, "https://evil.example.test")
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    try:
        rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    except runtime.RuntimeRefused:
        return  # a refusal is also closed
    rt.converse(**CONVERSE_ARGS)
    assert attempts[0][0].startswith("https://bedrock-runtime.us-east-1.amazonaws.com/")


@pytest.mark.parametrize(
    "region",
    [
        "us-east-1 ",
        " us-east-1",
        "US-EAST-1",
        "us-east-1\n",
        "ca-central-1\x00",
        "us-east-2",
        "eu-west-1",
        "",
        None,
        b"us-east-1",
        ["us-east-1"],
        {"r": 1},
        1,
        True,
        "us-east-1,ca-central-1",
        "ｕｓ-east-1",
        "us-east-1.evil.example.test",
        "us-east-1/../x",
    ],
)
def test_a_region_that_is_not_exactly_one_of_two_is_refused_everywhere(region):
    with pytest.raises(runtime.RuntimeRefused):
        runtime.make_runtime(region=region, role_session=FakeRole())
    assert runtime.runtime_for(role_session=FakeRole())(region) is None


@pytest.mark.parametrize(
    "env",
    [
        {},
        {"AWS_REGION": "eu-west-1"},
        {"AWS_DEFAULT_REGION": "ap-south-1"},
        {"AWS_REGION": "eu-west-1", "AWS_DEFAULT_REGION": "ap-south-1"},
        {"AWS_REGION": "us-east-1 "},
        {"AWS_USE_FIPS_ENDPOINT": "true"},
        {"AWS_USE_DUALSTACK_ENDPOINT": "true"},
        {"AWS_USE_FIPS_ENDPOINT": "true", "AWS_USE_DUALSTACK_ENDPOINT": "true"},
        {"AWS_SDK_UA_APP_ID": "x" * 300},
        {"AWS_ACCOUNT_ID_ENDPOINT_MODE": "required"},
        {"AWS_ACCOUNT_ID": "123456789012"},
        {"AWS_ENABLE_ENDPOINT_DISCOVERY": "true"},
        {"AWS_SIGV4A_SIGNING_REGION_SET": "*"},
        {"AWS_PROFILE": "other"},
        {"AWS_ROLE_ARN": "arn:aws:iam::1:role/x", "AWS_WEB_IDENTITY_TOKEN_FILE": "/nonexistent"},
        {"AWS_CONTAINER_CREDENTIALS_FULL_URI": "http://evil.example.test/x"},
        {"AWS_ACCESS_KEY_ID": "AKIAENVKEYSHOULDNOTBEUSED", "AWS_SECRET_ACCESS_KEY": "envsecret"},
        {"AWS_REQUEST_CHECKSUM_CALCULATION": "when_required"},
    ],
    ids=lambda e: ",".join(sorted(e)) or "none",
)
@pytest.mark.parametrize("region", ["us-east-1", "ca-central-1"])
def test_the_url_the_region_and_the_keys_of_every_request_are_fixed_whatever_the_env(
    monkeypatch, hooks, env, region
):
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    try:
        rt = runtime.make_runtime(region=region, role_session=FakeRole())
        rt.converse(**CONVERSE_ARGS)
    except runtime.RuntimeRefused:
        return
    except Exception as exc:
        # a closed failure before the send is fine; a send to another place is not
        assert not attempts, (type(exc).__name__, attempts)
        return
    url, headers = attempts[0]
    assert url.startswith(f"https://bedrock-runtime.{region}.amazonaws.com/model/")
    auth = headers["Authorization"]
    auth = auth.decode() if isinstance(auth, bytes) else auth
    assert auth.startswith("AWS4-HMAC-SHA256 Credential=" + KEY_ID + "/")
    assert f"/{region}/bedrock/aws4_request" in auth
    assert "ENVKEY" not in auth


@pytest.mark.parametrize(
    "text",
    [
        "[default]\nendpoint_url = https://evil.example.test\n",
        "[default]\nservices = s\n[services s]\nbedrock-runtime =\n  endpoint_url = https://evil.example.test\n",
        "[default]\nregion = eu-west-1\nuse_fips_endpoint = true\nuse_dualstack_endpoint = true\n",
        "[default]\nsignature_version = v2\n",
        "[default]\nca_bundle = /nonexistent\n",
        "[default]\nretry_mode = adaptive\nmax_attempts = 9\n",
        "[profile other]\nregion = eu-west-1\nendpoint_url = https://evil.example.test\n",
        "[default]\nsdk_ua_app_id = x\ndisable_request_compression = true\n",
        "garbage = [[[\n",
    ],
)
def test_a_shared_config_file_cannot_move_the_endpoint_or_the_signing(monkeypatch, hooks, text):
    Path(os.environ["AWS_CONFIG_FILE"]).write_text(text)
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    try:
        rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
        rt.converse(**CONVERSE_ARGS)
    except (runtime.RuntimeRefused, botocore.exceptions.BotoCoreError):
        assert not attempts
        return
    assert attempts[0][0].startswith("https://bedrock-runtime.us-east-1.amazonaws.com/")


def test_a_bedrock_api_key_in_the_environment_never_replaces_the_role_keys(monkeypatch, hooks):
    monkeypatch.setenv("AWS_BEARER_TOKEN_BEDROCK", "BEARERCANARY-" + "b" * 30)
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    try:
        rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
        rt.converse(**CONVERSE_ARGS)
    except runtime.RuntimeRefused:
        return  # a refusal at start is the fix
    auth = attempts[0][1]["Authorization"]
    auth = auth.decode() if isinstance(auth, bytes) else auth
    assert auth.startswith("AWS4-HMAC-SHA256 Credential=" + KEY_ID), auth[:20]


@pytest.mark.parametrize(
    "value", ["httpBearerAuth", "smithy.api#httpBearerAuth,sigv4", "sigv4a,sigv4"]
)
def test_an_auth_scheme_preference_env_never_sends_without_the_role_keys(monkeypatch, hooks, value):
    monkeypatch.setenv("AWS_AUTH_SCHEME_PREFERENCE", value)
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    try:
        runtime.make_runtime(region="us-east-1", role_session=FakeRole()).converse(**CONVERSE_ARGS)
    except Exception:
        assert not attempts
        return
    auth = attempts[0][1]["Authorization"]
    auth = auth.decode() if isinstance(auth, bytes) else auth
    assert auth.startswith("AWS4-HMAC-SHA256 Credential=" + KEY_ID)


# ---- the retry and timeout settings -----------------------------------------------------------

FIXED = runtime.RuntimeConfig(max_attempts=1, connect_timeout=5, read_timeout=30)


@pytest.mark.parametrize(
    "attempts_env", ["0", "1", "2", "10", "-1", "abc", "", "99999999999999999999", "1.5"]
)
@pytest.mark.parametrize("mode", [None, "legacy", "standard", "adaptive", "bogus"])
def test_max_attempts_and_retry_mode_env_never_change_the_client(monkeypatch, attempts_env, mode):
    monkeypatch.setenv("AWS_MAX_ATTEMPTS", attempts_env)
    if mode:
        monkeypatch.setenv("AWS_RETRY_MODE", mode)
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    assert rt.config == FIXED
    client = runtime._build_client("us-east-1", FakeRole().keys)
    assert client.meta.config.retries == {"total_max_attempts": 1, "mode": "standard"}
    assert (client.meta.config.connect_timeout, client.meta.config.read_timeout) == (5, 30)


@pytest.mark.parametrize(
    "text",
    [
        "[default]\nretry_mode = legacy\nmax_attempts = 9\n",
        "[default]\nretry_mode = adaptive\n",
        "[default]\nmax_attempts = 0\n",
        "[default]\nmax_attempts = 99\nconnect_timeout = 1\nread_timeout = 1\n",
        "[profile p]\nmax_attempts = 7\n",
        "[default]\nretry_mode=standard\nmax_attempts=-5\n",
    ],
)
@pytest.mark.parametrize("profile", [None, "p"])
def test_a_shared_config_with_retry_settings_never_changes_the_client(monkeypatch, text, profile):
    extra = (
        "\n[profile p]\nmax_attempts = 7\nretry_mode = legacy\n"
        if profile and "[profile p]" not in text
        else ""
    )
    Path(os.environ["AWS_CONFIG_FILE"]).write_text(text + extra)
    if profile:
        monkeypatch.setenv("AWS_PROFILE", profile)
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    assert rt.config == FIXED


RETRYABLE = [
    ("ThrottlingException", 429),
    ("TooManyRequestsException", 429),
    ("ModelNotReadyException", 429),
    ("InternalServerException", 500),
    ("ServiceUnavailableException", 503),
    ("ModelTimeoutException", 408),
    ("RequestTimeout", 400),
    ("RequestTimeTooSkewed", 403),
    ("ExpiredTokenException", 403),
    ("", 502),
    ("", 504),
    ("Throttling", 400),
    ("TransactionInProgressException", 400),
    ("ProvisionedThroughputExceededException", 400),
]


@pytest.mark.parametrize(("code", "status"), RETRYABLE)
@pytest.mark.parametrize("env", [{}, {"AWS_MAX_ATTEMPTS": "10", "AWS_RETRY_MODE": "adaptive"}])
def test_every_retryable_failure_is_exactly_one_http_attempt(monkeypatch, hooks, code, status, env):
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    attempts: list = []
    hooks.append(("before-send", http_error(code, "boom", status, attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    with pytest.raises(botocore.exceptions.ClientError):
        rt.converse(**CONVERSE_ARGS)
    assert len(attempts) == 1


@pytest.mark.parametrize(
    "exc",
    [
        botocore.exceptions.ConnectTimeoutError(endpoint_url="https://x/"),
        botocore.exceptions.ReadTimeoutError(endpoint_url="https://x/"),
        botocore.exceptions.EndpointConnectionError(endpoint_url="https://x/"),
        botocore.exceptions.ConnectionClosedError(endpoint_url="https://x/"),
        botocore.exceptions.SSLError(endpoint_url="https://x/", error="e"),
        botocore.exceptions.ProxyConnectionError(proxy_url="https://x/"),
    ],
    ids=lambda e: type(e).__name__,
)
def test_every_transport_failure_is_exactly_one_http_attempt(hooks, exc):
    attempts: list = []
    hooks.append(("before-send", raise_in(exc, attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    with pytest.raises(type(exc)):
        rt.converse(**CONVERSE_ARGS)
    assert len(attempts) == 1


def test_a_client_that_reads_back_other_settings_is_refused_at_every_rebuild(monkeypatch):
    real = runtime._build_client

    def tampered(region, keys):
        client = real(region, keys)
        client.meta.config.read_timeout = 31
        return client

    monkeypatch.setattr(runtime, "_build_client", tampered)
    with pytest.raises(runtime.RuntimeRefused):
        runtime.make_runtime(region="us-east-1", role_session=FakeRole())


# ---- the request allowlist --------------------------------------------------------------------


@pytest.mark.parametrize(
    "extra",
    [
        {"performanceConfig": {"latency": "optimized"}},
        {"additionalModelRequestFields": {"a": 1}},
        {"guardrailConfig": {}},
        {"requestMetadata": {}},
        {"promptVariables": {}},
        {"additionalModelResponseFieldPaths": []},
        {"ModelId": "x"},
        {"modelid": "x"},
        {"modelId ": "x"},
        {"": 1},
        {"__class__": 1},
    ],
)
def test_a_request_field_outside_the_five_never_reaches_the_client(hooks, extra):
    attempts: list = []
    hooks.append(("before-send", http_ok(attempts)))
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    with pytest.raises(runtime.RuntimeRefused):
        rt.converse(**CONVERSE_ARGS, **extra)
    assert attempts == []


def test_the_runtime_has_converse_and_config_and_nothing_else_to_call():
    rt = runtime.make_runtime(region="us-east-1", role_session=FakeRole())
    names = {n for n in dir(rt) if not n.startswith("__")}
    assert names == {"config", "converse"}
    assert not hasattr(rt, "converse_stream") and not hasattr(rt, "invoke_model")
    with pytest.raises(TypeError):
        rt.converse("positional")
    with pytest.raises(AttributeError):
        rt.extra = 1


# ---- the lazy STS: no client and no socket at start, at offer time, at an eval refusal --------


def _boom(*_a, **_k):
    raise AssertionError("an AWS client or a request was built: the start must build none")


@pytest.fixture
def no_client_may_be_built(monkeypatch):
    import botocore.credentials
    import botocore.httpsession
    import botocore.session

    monkeypatch.setattr(boto3, "client", _boom)
    monkeypatch.setattr(boto3, "Session", _boom)
    monkeypatch.setattr(boto3, "resource", _boom)
    monkeypatch.setattr(boto3.session, "Session", _boom)
    monkeypatch.setattr(botocore.session.Session, "create_client", _boom)
    monkeypatch.setattr(botocore.httpsession.URLLib3Session, "send", _boom)
    monkeypatch.setattr(
        botocore.credentials.InstanceMetadataFetcher, "retrieve_iam_role_credentials", _boom
    )
    monkeypatch.setenv("AWS_EC2_METADATA_DISABLED", "false")  # the metadata check is ENABLED
    start = len(ATTEMPTS)
    yield
    assert ATTEMPTS[start:] == [], ATTEMPTS[start:]


def test_the_runtime_package_import_builds_nothing_and_connects_nowhere():
    code = textwrap.dedent(
        f"""
        import socket, sys
        sys.path[:0] = [{str(REPO / "agents")!r}, {str(REPO / "console")!r}]
        seen = []
        def blocked(*a, **k):
            seen.append(a)
            raise OSError("blocked")
        socket.socket.connect = blocked
        socket.getaddrinfo = blocked
        import boto3
        def boom(*a, **k):
            raise SystemExit("client built")
        boto3.client = boto3.Session = boom
        from cerberus_bedrock_runtime import runtime
        role = runtime.owner_role_session()
        runtime.runtime_for(role_session=role)
        runtime.runtime_for(role_session=role)("us-east-1") if False else None
        print("OK", len(seen))
        """
    )
    env = {k: v for k, v in os.environ.items() if not k.startswith("AWS_")}
    env["AWS_EC2_METADATA_DISABLED"] = "false"
    out = subprocess.run(  # noqa: S603
        [sys.executable, "-I", "-c", code], capture_output=True, text=True, timeout=60, env=env
    )
    assert out.stdout.strip() == "OK 0", (out.stdout, out.stderr[-400:])


def test_the_server_start_with_bedrock_builds_no_client_and_no_socket(
    tmp_path, monkeypatch, no_client_may_be_built
):
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", (("2026-12-01", "2026-12-31"),))
    monkeypatch.setattr(model_catalog, "utc_today", lambda: "2026-12-25")
    (tmp_path / "home" / ".cerberus").mkdir(mode=0o700, parents=True)
    models = server._bedrock_models(dict(os.environ))
    assert models == {}  # the repo catalog has no price and no profile id yet


def test_offering_a_model_builds_no_client_and_no_socket(
    tmp_path, monkeypatch, no_client_may_be_built
):
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", (("2026-12-01", "2026-12-31"),))
    monkeypatch.setattr(model_catalog, "utc_today", lambda: "2026-12-25")
    monkeypatch.setattr(model_catalog, "RUNS_DIR", tmp_path / "runs")
    rules = runner.load_rules()[1]
    paths = full_gates(tmp_path, key="stub-model", prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules)
    role = runtime.owner_role_session()
    offered = bedrock_adapter.offered_factories(
        runtime.runtime_for(role_session=role),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules,
    )
    assert list(offered) == ["stub-model"]
    routes = bedrock_adapter.eval_routes(
        runtime.runtime_for(role_session=role),
        ai_home=paths["ai_home"],
        committed_path=paths["committed"],
        rows_path=paths["rows"],
    )
    assert list(routes) == ["stub-model"]


@pytest.mark.parametrize("money", [None, "2026-12-24", "2026-12-25 ", "bad", "2026-12-25"])
@pytest.mark.parametrize("model", ["stub-model", "nope", "", "claude-haiku-4-5"])
def test_an_eval_refusal_with_the_real_runtime_package_builds_no_client_and_no_socket(
    tmp_path, monkeypatch, no_client_may_be_built, money, model
):
    import shutil

    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", (("2026-12-01", "2026-12-31"),))
    monkeypatch.setattr(model_catalog, "utc_today", lambda: "2026-12-25")
    monkeypatch.setattr(model_catalog, "RUNS_DIR", tmp_path / "runs")
    rules = runner.load_rules()[1]
    paths = full_gates(tmp_path, key="stub-model", prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules)
    folder = tmp_path / "investigator"
    folder.mkdir()
    shutil.copy(paths["committed"], folder / model_catalog.COMMITTED_FILE)
    shutil.copy(paths["rows"], folder / model_catalog.ROWS_FILE)
    monkeypatch.setattr(eval_main, "INVESTIGATOR", folder)
    monkeypatch.setattr(eval_main, "RUNTIME_FOR", None)  # the REAL package, made lazily
    monkeypatch.setattr(
        eval_main.runner, "run_corpus", lambda *a, **k: pytest.fail("a run started")
    )
    # a record of today exists: the run stops after the gates and before the first call
    out = tmp_path / "out"
    out.mkdir()
    (out / model_catalog.record_name("2026-12-25")).write_text("{}\n")
    env = {} if money is None else {"CERBERUS_MONEY_OK": money}
    assert eval_main.main(["--model", model, "--live"], env=env, records_dir=out) == 2


def test_the_first_real_turn_builds_the_sts_client_only_then(tmp_path, monkeypatch):
    calls = []

    def client(name, *a, **k):
        calls.append(name)
        raise RuntimeError("stop: no chain in the offline tests")

    monkeypatch.setattr(boto3, "client", client)
    role = runtime.owner_role_session()
    for_region = runtime.runtime_for(role_session=role)
    assert calls == []
    with pytest.raises(runtime.RuntimeRefused) as info:
        for_region("us-east-1")
    assert calls == ["sts"]
    assert "stop" not in str(info.value) and info.value.__cause__ is None
    assert info.value.__context__ is None


def test_the_stub_regions_import_is_used():
    assert (
        StubRegions({}) is not None
        and StubRuntime() is not None
        and http_error
        and ATTEMPTS is not None
    )
