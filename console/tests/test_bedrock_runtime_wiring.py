"""The wiring of the real Bedrock runtime (plan 21.11e, milestone 2 items 6 and 7; ADR 0039 D8).

Who imports the package, the opt-in `--bedrock` flag, the start-up hashes, and the boto3-free
default. Offline: no AWS call, no network, no model. The default start runs in a subprocess, so
its sys.modules is clean. Needs FastAPI (CERBERUS_REQUIRE_APP) and boto3
(CERBERUS_REQUIRE_BEDROCK_RUNTIME).
"""

import ast
import os
import socket
import subprocess  # noqa: S404, TID251  (a fresh interpreter: a clean sys.modules)
import sys
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")
if os.environ.get("CERBERUS_REQUIRE_BEDROCK_RUNTIME"):
    import boto3  # noqa: F401
else:
    pytest.importorskip("boto3")

REPO = Path(__file__).resolve().parents[2]
CONSOLE = REPO / "console"
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(CONSOLE))
# ruff: noqa: E402  (the imports below need the agents and console paths)
from fake_bedrock import StubRegions, full_gates

from cerberus_app import server
from cerberus_investigator import bedrock_adapter, model_catalog, prompt
from eval_inv import __main__ as eval_main

PACKAGE_NAME = "cerberus_bedrock_runtime"
SERVER = CONSOLE / "cerberus_app" / "server.py"
EVAL_MAIN = CONSOLE / "eval_inv" / "__main__.py"
# The only files outside the package and its tests that may import the runtime package.
ALLOWED_IMPORTERS = {SERVER, EVAL_MAIN}
# The AWS SDK files of console/ outside the package (the existing read-only views, plan 21.11e).
EXISTING_SDK_FILES = {CONSOLE / "cerberus_console" / "aws.py", CONSOLE / "cerberus_app" / "live.py"}
PROFILE = "us.stub.model-v1:0"
KEY = "stub-model"


def _python_files():
    """The non-test .py files of console/, minus the runtime package itself."""
    skipped = CONSOLE / "cerberus_bedrock_runtime"
    for path in sorted(CONSOLE.rglob("*.py")):
        if path.is_relative_to(skipped) or "tests" in path.relative_to(CONSOLE).parts:
            continue
        if path.name.startswith("test_"):
            continue
        yield path


def _imports_in(tree: ast.AST):
    """Each (module name, inside a function) of the imports of a tree."""
    inside = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef):
            inside |= {id(child) for child in ast.walk(node)}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield alias.name, id(node) in inside
        elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
            yield node.module, id(node) in inside


@pytest.fixture(autouse=True)
def clean_aws_environment(tmp_path, monkeypatch):
    """No AWS_* variable of the owner (a profile, a region, an endpoint) reaches these tests."""
    for name in list(os.environ):
        if name.startswith(("AWS_", "BOTO_")):
            monkeypatch.delenv(name)
    home = tmp_path / "home"
    monkeypatch.setenv("AWS_CONFIG_FILE", str(home / "config"))
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", str(home / "credentials"))
    monkeypatch.setenv("AWS_EC2_METADATA_DISABLED", "true")


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Every socket connect and every name lookup fails, in every test of this file. The list holds
    each blocked attempt, so a test can assert that none was made."""
    attempts: list = []

    def blocked(*args, **_):
        attempts.append(args[1:] or args)
        raise OSError("network is blocked in the offline tests")

    monkeypatch.setattr(socket.socket, "connect", blocked)
    monkeypatch.setattr(socket.socket, "connect_ex", blocked)
    monkeypatch.setattr(socket, "create_connection", blocked)
    monkeypatch.setattr(socket, "getaddrinfo", blocked)
    return attempts


@pytest.fixture(autouse=True)
def clean_home(tmp_path, monkeypatch):
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setattr(model_catalog, "RUNS_DIR", tmp_path / "runs")
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", (("2026-12-01", "2026-12-31"),))
    monkeypatch.setattr(model_catalog, "utc_today", lambda: "2026-12-25")


def test_only_the_server_and_the_eval_harness_import_the_package_and_only_in_a_function():
    importers = set()
    for path in _python_files():
        for name, in_function in _imports_in(ast.parse(path.read_text())):
            if name.split(".")[0] == PACKAGE_NAME:
                importers.add(path)
                assert in_function, f"{path.name} imports the runtime at module level"
    assert importers == ALLOWED_IMPORTERS


def test_only_the_existing_views_import_the_aws_sdk_outside_the_package():
    sdk = set()
    for path in _python_files():
        for name, _ in _imports_in(ast.parse(path.read_text())):
            if name.split(".")[0] in ("boto3", "botocore"):
                sdk.add(path)
    assert sdk == EXISTING_SDK_FILES


def test_the_server_imports_no_sdk_and_no_runtime_at_module_level():
    for name, in_function in _imports_in(ast.parse(SERVER.read_text())):
        if name.split(".")[0] in ("boto3", "botocore", PACKAGE_NAME):
            assert in_function, f"server.py imports {name} at module level"


def test_the_bedrock_flag_is_a_store_true_with_no_default_on():
    tree = ast.parse(SERVER.read_text())
    calls = [
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and getattr(node.func, "attr", "") == "add_argument"
        and node.args
        and isinstance(node.args[0], ast.Constant)
        and node.args[0].value == "--bedrock"
    ]
    assert len(calls) == 1
    keywords = {kw.arg: kw.value for kw in calls[0].keywords}
    assert set(keywords) <= {"action", "help"}
    assert ast.literal_eval(keywords["action"]) == "store_true"


def test_the_default_start_never_imports_boto3(tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html>")
    script = (
        "import sys\n"
        "from pathlib import Path\n"
        "import uvicorn\n"
        "from cerberus_app import server\n"
        f"server.WEB_DIST = Path({str(dist)!r})\n"
        "uvicorn.run = lambda *a, **k: print('RUN', 'boto3' in sys.modules,"
        " any(m.startswith('cerberus_bedrock_runtime') for m in sys.modules))\n"
        "sys.exit(server.main([]))\n"
    )
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path / "home")}
    env["PYTHONPATH"] = os.pathsep.join([str(REPO / "agents"), str(CONSOLE)])
    done = subprocess.run(  # noqa: S603  (fixed argv: this interpreter and a fixed script)
        [sys.executable, "-c", script],
        cwd=CONSOLE,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert done.returncode == 0, done.stderr[-400:]
    assert "RUN False False" in done.stdout


def test_bedrock_without_boto3_starts_nothing_and_says_why(monkeypatch, capsys, tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html>")
    monkeypatch.setattr(server, "WEB_DIST", dist)
    monkeypatch.setitem(sys.modules, "boto3", None)  # an import of boto3 now fails
    for name in [m for m in sys.modules if m.startswith(PACKAGE_NAME)]:
        monkeypatch.delitem(sys.modules, name)
    monkeypatch.setattr(server, "_bind", lambda *a: pytest.fail("the port was bound"))
    rc = server.main(["--investigator", "--bedrock"], environ={})
    assert rc == 1
    err = capsys.readouterr().err
    assert "Cannot start: --bedrock needs boto3" in err
    assert "Traceback" not in err


def test_bedrock_needs_the_investigator_and_is_refused_in_container_mode(capsys):
    assert server.main(["--bedrock"], environ={}) == 2
    assert "--bedrock needs --investigator" in capsys.readouterr().err
    assert server.main(["--container", "--investigator", "--bedrock"], environ={}) == 2


class _FakeSock:
    def close(self):
        pass


def _start_with_bedrock(monkeypatch, tmp_path, capsys):
    """The `--investigator --bedrock` start, with the port and the server stubbed out."""
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html>")
    monkeypatch.setattr(server, "WEB_DIST", dist)
    monkeypatch.setattr(server, "_bind", lambda *a: _FakeSock())
    served: list = []

    class FakeServer:
        def __init__(self, config):
            self.config = config

        def run(self, sockets):
            served.append(sockets)

    import uvicorn

    monkeypatch.setattr(uvicorn, "Server", FakeServer)
    rc = server.main(["--investigator", "--bedrock"], environ={})
    return rc, served


def test_the_start_with_bedrock_and_no_offer_builds_no_client_and_makes_no_connect(
    monkeypatch, tmp_path, capsys, no_network
):
    import boto3

    # IMDS stays on: a client build that reached the credential chain would try it.
    monkeypatch.delenv("AWS_EC2_METADATA_DISABLED", raising=False)
    assert "AWS_EC2_METADATA_DISABLED" not in os.environ
    made: list = []

    def no_client(service, *args, **kwargs):
        made.append(service)
        raise AssertionError("a client was built at start")

    monkeypatch.setattr(boto3, "client", no_client)
    rc, served = _start_with_bedrock(monkeypatch, tmp_path, capsys)
    assert rc == 0, capsys.readouterr().err
    assert len(served) == 1, "the server did not start"
    assert made == [], "boto3.client was called at start"
    assert no_network == [], "a connect was attempted at start"


def test_the_eval_live_refusal_builds_no_client_and_makes_no_connect(
    monkeypatch, tmp_path, capsys, no_network
):
    import boto3

    monkeypatch.delenv("AWS_EC2_METADATA_DISABLED", raising=False)
    made: list = []

    def no_client(service, *args, **kwargs):
        made.append(service)
        raise AssertionError("a client was built by the eval refusal")

    monkeypatch.setattr(boto3, "client", no_client)
    monkeypatch.setattr(eval_main, "RUNTIME_FOR", None)
    rc = eval_main.main(
        ["--model", KEY, "--live"],
        env={eval_main.MONEY_ENV: model_catalog.utc_today(), "HOME": str(tmp_path / "home")},
        records_dir=tmp_path / "runs",
    )
    assert rc == 2
    assert "not offered" in capsys.readouterr().err
    assert made == [] and no_network == []


def test_a_failed_owner_login_refuses_the_start_with_one_fixed_line(monkeypatch, tmp_path, capsys):
    from cerberus_bedrock_runtime import runtime as bedrock_runtime

    def malformed(*args, **kwargs):
        raise ValueError("MALFORMED-CANARY " + str(tmp_path))

    monkeypatch.setattr(bedrock_runtime, "owner_role_session", malformed)
    rc, served = _start_with_bedrock(monkeypatch, tmp_path, capsys)
    assert rc == 1 and served == []
    err = capsys.readouterr().err
    assert "Cannot start: --bedrock could not read the owner's login" in err
    assert "Traceback" not in err
    assert "MALFORMED-CANARY" not in err and str(tmp_path) not in err


def test_the_default_model_list_is_empty_today_and_a_changed_prompt_offers_nothing(monkeypatch):
    # The committed catalog has no prices, so nothing is offered (ADR 0039 D5). The prompt hash is
    # read at each start: a changed prompt gives nothing either.
    assert server._bedrock_models({}) == {}
    monkeypatch.setattr(prompt, "PROMPT_SHA256", "sha256:" + "0" * 64)
    assert server._bedrock_models({}) == {}


def test_a_model_with_a_passing_row_is_offered_and_a_changed_prompt_is_not(tmp_path, monkeypatch):
    rules = model_catalog.rules_sha256()
    assert rules is not None, "the committed rules hash must match rules.json"
    paths = full_gates(
        tmp_path / "gates",
        key=KEY,
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules,
        profile_id=PROFILE,
    )
    ai_home = paths["ai_home"]
    runtime_for = StubRegions({})

    def offered(prompt_sha):
        return bedrock_adapter.offered_factories(
            runtime_for,
            ai_home=ai_home,
            committed_path=paths["committed"],
            rows_path=paths["rows"],
            prompt_sha=prompt_sha,
            rules_sha=rules,
            clock=lambda: "2026-12-25",
        )

    assert set(offered(prompt.PROMPT_SHA256)) == {KEY}
    assert offered("sha256:" + "0" * 64) == {}


def test_the_start_offers_a_passing_model_only_while_the_prompt_is_current(tmp_path, monkeypatch):
    # The same start path as --bedrock, with the committed files of this test. A passing row on the
    # current prompt is offered; the same row after the prompt hash changes is not.
    from cerberus_investigator import app as investigator_app

    rules = model_catalog.rules_sha256()
    paths = full_gates(
        tmp_path / "gates",
        key=KEY,
        prompt_sha=prompt.PROMPT_SHA256,
        rules_sha=rules,
        profile_id=PROFILE,
    )
    monkeypatch.setattr(model_catalog, "COMMITTED_FILE", str(paths["committed"]))  # absolute: the
    monkeypatch.setattr(model_catalog, "ROWS_FILE", str(paths["rows"]))  # join keeps it
    ai_home = paths["ai_home"]
    assert set(investigator_app.live_models_at_start(StubRegions({}), ai_home=ai_home)) == {KEY}
    monkeypatch.setattr(prompt, "PROMPT_SHA256", "sha256:" + "0" * 64)
    assert investigator_app.live_models_at_start(StubRegions({}), ai_home=ai_home) == {}


def test_the_rules_hash_is_none_when_the_committed_hash_differs(tmp_path):
    (tmp_path / "rules.json").write_text("{}")
    (tmp_path / "rules.sha256").write_text("0" * 64 + "\n")
    assert model_catalog.rules_sha256(tmp_path) is None
    assert model_catalog.rules_sha256(tmp_path / "missing") is None


def test_eval_live_without_boto3_refuses_with_one_fixed_line(monkeypatch, capsys, tmp_path):
    monkeypatch.setitem(sys.modules, "boto3", None)
    for name in [m for m in sys.modules if m.startswith(PACKAGE_NAME)]:
        monkeypatch.delitem(sys.modules, name)
    monkeypatch.setattr(eval_main, "RUNTIME_FOR", None)
    today = model_catalog.utc_today()
    rc = eval_main.main(
        ["--model", KEY, "--live"],
        env={eval_main.MONEY_ENV: today, "HOME": str(tmp_path / "home")},
        records_dir=tmp_path / "runs",
    )
    assert rc == 2
    assert "needs boto3" in capsys.readouterr().err
