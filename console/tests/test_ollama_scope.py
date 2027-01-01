"""The scope switch and the `provider.ollama` config keys (ADR 0051 D1, D2, D10; step S5b1).

The loader and scope tests need only the standard library. The start tests are in
test_app_server.py, which runs with FastAPI in CI.
"""

import inspect
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
# ruff: noqa: E402  (the imports below need the agents and console paths)
from cerberus_core.gate import gate

from cerberus_investigator import scope
from cerberus_investigator.server_config import ConfigError, load_server_config

CANARY = "CANARY-OLLAMA-5531"
URL = "http://127.0.0.1:11434"
AT = "provider.ollama"


@pytest.fixture
def tree(tmp_path, monkeypatch):
    home = tmp_path / "home"
    repo = tmp_path / "repo"
    (repo / ".git").mkdir(parents=True)
    (home / ".config" / "cerberus").mkdir(parents=True)
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    return SimpleNamespace(home=home, repo=repo, env={"HOME": str(home)})


def _write(folder: Path, data) -> None:
    path = folder / "cerberus.json"
    path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
    os.chmod(path, 0o600)


def _global(tree, data) -> None:
    _write(tree.home / ".config" / "cerberus", data)


def _ollama(tree, ollama, scope_name="generic", **extra) -> None:
    _global(tree, {"scope": scope_name, "provider": {"ollama": ollama}, **extra})


def _full(**changes) -> dict:
    return {"enabled": True, "url": URL, "models": ["small"], "model": "small", **changes}


def _load(tree, **kwargs):
    return load_server_config(tree.repo, env=tree.env, home=tree.home, **kwargs)


def _refused(tree, key: str, **kwargs) -> ConfigError:
    with pytest.raises(ConfigError) as info:
        _load(tree, **kwargs)
    assert info.value.key == key, str(info.value)
    text = str(info.value)
    assert CANARY not in text and "\n" not in text and "\x1b" not in text
    return info.value


# ---- require_generic -------------------------------------------------------------------------


def test_require_generic_passes_generic_only():
    assert scope.require_generic("generic", "provider.ollama") is None
    for other in ("cerberus", "", "GENERIC", "generic "):
        with pytest.raises(ValueError, match="gated by ADR 0043 D3"):
            scope.require_generic(other, "provider.ollama")


# ---- the url ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:11434",
        "http://[::1]:11434",
        "http://127.0.0.1:1",
        "http://[::1]:1",
        "http://127.0.0.1:65535",
        "http://[::1]:65535",
    ],
)
def test_a_loopback_literal_url_loads(tree, url):
    _ollama(tree, _full(url=url))
    assert _load(tree).values["provider"]["ollama"]["url"] == url


@pytest.mark.parametrize(
    "url",
    [
        "http://localhost:11434",
        "http://127.0.0.2:11434",
        "https://127.0.0.1:11434",
        f"http://{CANARY}@127.0.0.1:11434",
        "http://127.0.0.1:11434/api",
        "http://127.0.0.1:11434?a=1",
        "http://127.0.0.1:11434#a",
        "http://[::1%lo]:11434",
        "http://127.0.0.1:0",
        "http://127.0.0.1:65536",
        "http://0127.0.0.1:11434",
        "http://[0:0:0:0:0:0:0:1]:11434",
        "http://127.0.0.1:11434/",
        "http://127.0.0.1:11434\n",
        "http://127.0.0.1:+80",
        "http://127.0.0.1: 80",
        "http://127.0.0.1:\u0661\u0662",
        "http://127.0.0.1:\uff18\uff10",
        "http://127.0.0.1:080",
        "http://127.0.0.1",
        "http://::1:11434",
        "HTTP://127.0.0.1:11434",
        " http://127.0.0.1:11434",
        "http://127x0x0x1:11434",
        "http://127.0.0.1:11434\x00",
        "http://127.0.0.1:\x1b[31m",
        "http://127.0.0.1:" + "1" * 9000,
        "",
        None,
        80,
        True,
        [URL],
        {"host": URL},
    ],
)
def test_any_other_url_is_refused(tree, url):
    _ollama(tree, _full(url=url))
    _refused(tree, f"{AT}.url")
    _ollama(tree, {"url": url}, scope_name="cerberus")  # checked when not enabled too
    _refused(tree, f"{AT}.url")


# ---- the keys --------------------------------------------------------------------------------


def test_enabled_is_false_by_default_and_needs_nothing_else(tree):
    _ollama(tree, {}, scope_name="cerberus")
    assert _load(tree).values["provider"] == {"ollama": {"enabled": False}}


def test_an_empty_provider_object_loads(tree):
    _global(tree, {"provider": {}})
    assert _load(tree).values["provider"] == {}


def test_no_provider_key_gives_no_provider_value(tree):
    _global(tree, {"scope": "generic"})
    assert "provider" not in _load(tree).values


@pytest.mark.parametrize("value", [1, 0, "true", CANARY, None, [], {}])
def test_enabled_must_be_a_boolean(tree, value):
    _ollama(tree, _full(enabled=value))
    _refused(tree, f"{AT}.enabled")


@pytest.mark.parametrize("key", ["url", "models", "model"])
def test_enabled_needs_url_models_and_model(tree, key):
    ollama = _full()
    del ollama[key]
    _ollama(tree, ollama)
    # with no models list, the model check fails first
    _refused(tree, f"{AT}.model" if key == "models" else f"{AT}.{key}")


@pytest.mark.parametrize("value", [True, 5, None, CANARY, [], [{"ollama": {}}]])
def test_a_provider_that_is_not_an_object_is_gated(tree, value):
    _global(tree, {"provider": value})
    _refused(tree, "provider")


@pytest.mark.parametrize("value", [True, 5, None, CANARY, [], "x" * 15000])
def test_ollama_that_is_not_an_object_is_refused(tree, value):
    _ollama(tree, value)
    _refused(tree, AT)


@pytest.mark.parametrize("scope_name", ["cerberus", "generic"])
@pytest.mark.parametrize("name", ["other", "bedrock", "plugin", "openai", "Ollama", "ollama "])
def test_another_provider_key_is_gated_in_both_scopes(tree, scope_name, name):
    _global(tree, {"scope": scope_name, "provider": {"ollama": _full(), name: {}}})
    error = _refused(tree, f"provider.{name if name != 'ollama ' else '<key>'}")
    assert "gated by ADR 0043 D3" in error.reason


@pytest.mark.parametrize("name", ["plugin", "mcp", "shell", "edit", "share"])
def test_generic_plus_a_reserved_key_is_still_refused(tree, name):
    _ollama(tree, _full(), **{name: True})
    assert "gated by ADR 0043 D3" in _refused(tree, name).reason


@pytest.mark.parametrize("name", ["extra", "Url", "headers", "plugin"])
def test_an_unknown_key_inside_ollama_is_an_error(tree, name):
    _ollama(tree, _full(**{name: CANARY}))
    _refused(tree, f"{AT}.{name}")


def test_a_hostile_key_name_is_not_shown(tree):
    _ollama(tree, _full(**{"\x1b[2J": 1}))
    _refused(tree, f"{AT}.<key>")


def test_a_secret_key_inside_ollama_is_refused(tree):
    _ollama(tree, _full(apiKey=CANARY))
    _refused(tree, "apiKey")


# ---- the model names -------------------------------------------------------------------------


def test_8_models_load_and_9_are_refused(tree):
    names = [f"m{n}" for n in range(8)]
    _ollama(tree, _full(models=names, model="m7"))
    assert _load(tree).values["provider"]["ollama"]["models"] == names
    _ollama(tree, _full(models=[*names, "m8"], model="m7"))
    _refused(tree, f"{AT}.models")


@pytest.mark.parametrize("value", [[], "small", None, 5, {"small": 1}])
def test_a_models_value_of_the_wrong_shape_is_refused(tree, value):
    _ollama(tree, _full(models=value))
    _refused(tree, f"{AT}.models")


@pytest.mark.parametrize(
    "name",
    [
        f"reg/{CANARY}",
        "A",
        "-a",
        "a b",
        "a\n",
        "a\x1b[31m",
        "\u00e9",
        "\u0663",
        "",
        "x" * 65,
        "x" * 14000,
        5,
        None,
        ["a"],
    ],
)
def test_a_bad_model_name_is_refused_and_not_echoed(tree, name):
    _ollama(tree, _full(models=[name]))
    _refused(tree, f"{AT}.models")
    _ollama(tree, _full(model=name))
    _refused(tree, f"{AT}.model")


def test_the_default_model_must_be_in_models(tree):
    _ollama(tree, _full(model="other"))
    _refused(tree, f"{AT}.model")


def test_a_64_character_name_loads_also_after_the_prefix(tree):
    name = "x" * 64
    _ollama(tree, _full(models=[name], model=name), model=f"ollama:{name}")
    assert _load(tree).values["model"] == f"ollama:{name}"
    _write(tree.repo, {"model": f"ollama:{name}"})
    assert _load(tree).values["model"] == f"ollama:{name}"
    _write(tree.repo, {"model": f"ollama:{name}x"})
    _refused(tree, "model")


def test_a_65_character_name_is_refused(tree):
    name = "x" * 65
    _ollama(tree, _full(models=[name], model=name))
    _refused(tree, f"{AT}.models")


# ---- the top-level model key and the project file --------------------------------------------


def test_a_project_file_may_set_a_listed_ollama_model(tree):
    _ollama(tree, _full(models=["small", "qwen:0.5b"]))
    _write(tree.repo, {"model": "ollama:qwen:0.5b"})
    assert _load(tree).values["model"] == "ollama:qwen:0.5b"


@pytest.mark.parametrize("value", ["ollama:other", "ollama:", "ollama:ollama:small", "ollama:A"])
def test_an_unlisted_ollama_model_is_refused_in_any_layer(tree, value):
    _ollama(tree, _full())
    _write(tree.repo, {"model": value})
    _refused(tree, "model")
    (tree.repo / "cerberus.json").unlink()
    _refused(tree, "model", overrides={"model": value})
    _ollama(tree, _full(), model=value)
    _refused(tree, "model")


def test_the_general_models_list_does_not_allow_an_ollama_model(tree):
    _global(tree, {"models": ["ollama:small"]})
    _write(tree.repo, {"model": "ollama:small"})
    _refused(tree, "model")


@pytest.mark.parametrize(
    "value", [True, {}, {"ollama": {}}, {"ollama": {"enabled": False}}, {"ollama": _full()}]
)
def test_a_project_file_may_not_hold_a_provider_key(tree, value):
    _ollama(tree, _full())
    _write(tree.repo, {"provider": value})
    assert "gated by ADR 0043 D3" in _refused(tree, "provider").reason


def test_a_start_flag_may_not_hold_a_provider_key(tree):
    _refused(tree, "provider", overrides={"provider": {"ollama": {}}})


def test_a_project_file_may_not_set_the_scope(tree):
    _write(tree.repo, {"scope": "generic"})
    _refused(tree, "scope")


# ---- the scope -------------------------------------------------------------------------------


def test_enabled_in_generic_loads(tree):
    _ollama(tree, _full())
    assert _load(tree).values["scope"] == "generic"


@pytest.mark.parametrize("set_scope", [{}, {"scope": "cerberus"}])
def test_enabled_in_the_cerberus_scope_stops_the_start(tree, set_scope):
    _global(tree, {**set_scope, "provider": {"ollama": _full()}})
    error = _refused(tree, f"{AT}.enabled")
    assert "gated by ADR 0043 D3" in error.reason
    assert error.path == str(tree.home / ".config" / "cerberus" / "cerberus.json")


def test_enabled_narrowed_to_cerberus_by_the_flag_stops_the_start(tree):
    _ollama(tree, _full())
    _refused(tree, f"{AT}.enabled", overrides={"scope": "cerberus"})


def test_not_enabled_is_fine_when_narrowed(tree):
    _ollama(tree, _full(enabled=False))
    assert _load(tree, overrides={"scope": "cerberus"}).values["scope"] == "cerberus"


# ---- never shipped, and the gate -------------------------------------------------------------


def test_the_image_does_not_hold_the_investigator_or_the_ollama_adapter():
    # ADR 0051 D10: ollama_adapter.py goes in cerberus_investigator, which no line copies in.
    lines = (REPO / "console/Dockerfile").read_text().splitlines()
    copies = [line for line in lines if line.startswith(("COPY ", "ADD "))]
    assert copies
    assert not [c for c in copies if "cerberus_investigator" in c or "ollama" in c]
    assert not [c for c in copies if c.split()[1] in (".", "console", "console/")]
    allow = (REPO / "console/Dockerfile.dockerignore").read_text().splitlines()
    assert "*" in allow
    assert not [a for a in allow if "cerberus_investigator" in a or "ollama" in a]


def test_the_core_gate_does_not_read_the_scope():
    # gate() and the Bedrock path are the same in both scopes (ADR 0051 D1, D3).
    # Only gate() is read: ADR 0051 D3 adds a local_gate(adapter, config, scope) beside it.
    assert "scope" not in inspect.getsource(gate)
