"""T3 hunt, R1 and R5: the `--bedrock` start path of the server (cerberus_app/server.py).

Offline: the runtime package is replaced by a stub module; no boto3 is needed, no socket opens.
The start must refuse closed with a fixed line, bind nothing, and never print a provider or
exception text.
"""

import json
import os
import sys
import types
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
# ruff: noqa: E402
from fake_bedrock import StubRegions, StubRuntime, full_gates
from hunt_common import no_network  # noqa: F401  (autouse fixture)

from cerberus_app import server
from cerberus_investigator import live_guard, model_catalog, prompt
from eval_inv import runner

CANARY = "SRVCANARY-4471"


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    for name in list(os.environ):
        if name.startswith(("AWS_", "BOTO_", "CERBERUS_")):
            monkeypatch.delenv(name)
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()
    monkeypatch.setattr(model_catalog, "RUNS_DIR", tmp_path / "runs")
    monkeypatch.setattr(model_catalog, "MONEY_OK_WINDOWS", (("2026-12-01", "2026-12-31"),))
    monkeypatch.setattr(model_catalog, "utc_today", lambda: "2026-12-25")


def stub_package(monkeypatch, *, role_error=None):
    """A stand-in for cerberus_bedrock_runtime.runtime (the real one needs boto3)."""
    pkg = types.ModuleType("cerberus_bedrock_runtime")
    mod = types.ModuleType("cerberus_bedrock_runtime.runtime")
    built = []

    def owner_role_session():
        if role_error is not None:
            raise role_error
        built.append("role")
        return object()

    def runtime_for(*, role_session):
        built.append("runtime_for")
        return StubRegions({"us-east-1": StubRuntime()})

    mod.owner_role_session = owner_role_session
    mod.runtime_for = runtime_for
    pkg.runtime = mod
    monkeypatch.setitem(sys.modules, "cerberus_bedrock_runtime", pkg)
    monkeypatch.setitem(sys.modules, "cerberus_bedrock_runtime.runtime", mod)
    return built


def test_without_the_runtime_package_the_start_is_one_fixed_unavailable(monkeypatch):
    monkeypatch.setitem(sys.modules, "cerberus_bedrock_runtime", None)
    with pytest.raises(server._LiveUnavailable) as info:
        server._bedrock_models(dict(os.environ))
    assert "boto3" in str(info.value) and info.value.__cause__ is None


def test_a_role_session_that_fails_to_build_is_a_fixed_unavailable_without_text(monkeypatch):
    stub_package(monkeypatch, role_error=RuntimeError("login failed " + CANARY))
    with pytest.raises(server._LiveUnavailable) as info:
        server._bedrock_models(dict(os.environ))
    assert CANARY not in str(info.value)
    assert info.value.__cause__ is None and info.value.__suppress_context__


def test_a_home_that_cannot_be_found_is_a_fixed_unavailable(monkeypatch):
    stub_package(monkeypatch)

    def no_home():
        raise live_guard.LiveRefused("ai_home")

    monkeypatch.setattr(live_guard, "expected_home", no_home)
    with pytest.raises(server._LiveUnavailable):
        server._bedrock_models(dict(os.environ))


def test_the_start_with_nothing_committed_offers_nothing_and_builds_no_client(monkeypatch):
    built = stub_package(monkeypatch)
    (Path.home() / ".cerberus").mkdir(mode=0o700)
    assert server._bedrock_models(dict(os.environ)) == {}
    assert built == ["role", "runtime_for"]  # lazy objects only: nothing was called


@pytest.mark.parametrize(
    "argv",
    [
        ["--bedrock"],
        ["--bedrock", "--container"],
        ["--bedrock", "--investigator", "--container"],
        ["--bedrock", "--decisions"],
        ["--bedrock", "--investigator", "--host", "0.0.0.0"],
        ["--bedrock", "--investigator", "--port", "0"],
        ["--bedrock", "--investigator", "--port", "99999"],
        ["--bedrock", "--investigator", "--scope", "generic", "--decisions"],
    ],
)
def test_bad_bedrock_flag_combinations_are_refused_before_any_build(monkeypatch, capsys, argv):
    built = stub_package(monkeypatch)
    code = server.main(argv, environ={"HOME": os.environ["HOME"]})
    assert code == 2
    assert built == []


@pytest.mark.parametrize("argv", [["--bedrock=1"], ["--bedrock", "x"], ["--Bedrock"]])
def test_odd_bedrock_flag_forms_are_an_argparse_exit_not_a_start(monkeypatch, argv):
    built = stub_package(monkeypatch)
    with pytest.raises(SystemExit) as info:
        server.main(argv + ["--investigator"], environ={"HOME": os.environ["HOME"]})
    assert info.value.code == 2 and built == []


@pytest.mark.xfail(
    strict=True,
    reason="BUG-7: an owner file with a list or object as source_region makes the loader raise "
    "TypeError (not ConfigRefused); offered_factories does not catch it, so the --bedrock start "
    "dies with a raw traceback instead of the fixed 'live models not offered' line",
)
def test_an_owner_file_with_a_list_region_does_not_crash_the_start(tmp_path, monkeypatch):
    stub_package(monkeypatch)
    rules = runner.load_rules()[1]
    paths = full_gates(tmp_path, key="stub-model", prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules)
    owner = paths["ai_home"] / "console-models.json"
    data = json.loads(owner.read_text())
    data["stub-model"]["source_region"] = ["us-east-1"]
    owner.write_text(json.dumps(data))
    os.chmod(owner, 0o600)
    from cerberus_investigator import bedrock_adapter

    assert (
        bedrock_adapter.offered_factories(
            StubRegions({"us-east-1": StubRuntime()}),
            ai_home=paths["ai_home"],
            committed_path=paths["committed"],
            rows_path=paths["rows"],
            prompt_sha=prompt.PROMPT_SHA256,
            rules_sha=rules,
        )
        == {}
    )
