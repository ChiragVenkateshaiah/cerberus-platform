"""The server config loader: cerberus.json(c), global and project (ADR 0050 Amendment 2 D11).

The loader tests need only the standard library. The start-wiring tests live in test_app_server.py.
"""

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
from cerberus_investigator import server_config as cfg
from cerberus_investigator.server_config import ConfigError, load_server_config

CANARY = "CANARY-CONFIG-8842"
MODE_OWNER_ONLY = "600"
MODE_GROUP_WRITE = "620"
MODE_WORLD_WRITE = "602"
MODE_LOOSE_READ = "644"


@pytest.fixture
def tree(tmp_path, monkeypatch):
    """A temp home, a temp git repository and a start folder inside it. Nothing real is read."""
    home = tmp_path / "home"
    home.mkdir()
    repo = tmp_path / "repo"
    (repo / ".git").mkdir(parents=True)
    start = repo / "a" / "b"
    start.mkdir(parents=True)
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    return SimpleNamespace(tmp=tmp_path, home=home, repo=repo, start=start, env={"HOME": str(home)})


def _write(path: Path, text: str, mode: str = MODE_OWNER_ONLY) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    os.chmod(path, int(mode, 8))
    return path


def _global(tree, text: str, name: str = "cerberus.json", mode: str = MODE_OWNER_ONLY) -> Path:
    return _write(tree.home / ".config" / "cerberus" / name, text, mode)


def _project(folder: Path, text: str, name: str = "cerberus.json", mode: str = MODE_OWNER_ONLY):
    return _write(folder / name, text, mode)


def _load(tree, start=None, **kwargs):
    return load_server_config(start or tree.start, env=tree.env, home=tree.home, **kwargs)


def _refused(tree, reason_part: str, start=None, key: str | None = None, **kwargs):
    with pytest.raises(ConfigError) as info:
        _load(tree, start, **kwargs)
    assert reason_part in info.value.reason
    if key is not None:
        assert info.value.key == key
    return str(info.value)


# ---- the folders ---------------------------------------------------------------------------


def test_the_global_folder_uses_xdg_when_it_is_absolute(tmp_path):
    xdg = tmp_path / "xdg"
    got = cfg.global_dir({"XDG_CONFIG_HOME": str(xdg)}, tmp_path / "home")
    assert got == xdg / "cerberus"


def test_the_global_folder_ignores_a_relative_xdg_and_uses_home(tmp_path):
    got = cfg.global_dir({"XDG_CONFIG_HOME": "relative/xdg"}, tmp_path / "home")
    assert got == tmp_path / "home" / ".config" / "cerberus"


def test_the_global_folder_uses_home_when_xdg_is_not_set(tmp_path):
    assert cfg.global_dir({}, tmp_path) == tmp_path / ".config" / "cerberus"


def test_the_global_folder_ignores_an_xdg_value_with_a_nul_byte(tmp_path):
    got = cfg.global_dir({"XDG_CONFIG_HOME": f"{tmp_path}/xdg\x00x"}, tmp_path / "home")
    assert got == tmp_path / "home" / ".config" / "cerberus"


def test_a_relative_xdg_is_ignored_by_the_loader_and_home_is_read(tree):
    _global(tree, '{"agent":"triage"}')
    env = {"HOME": str(tree.home), "XDG_CONFIG_HOME": "relative/xdg"}
    loaded = load_server_config(tree.start, env=env, home=tree.home)
    assert loaded.values["agent"] == "triage"


def test_an_xdg_value_with_a_nul_byte_is_ignored_and_the_loader_does_not_crash(tree):
    _global(tree, '{"agent":"triage"}')
    env = {"HOME": str(tree.home), "XDG_CONFIG_HOME": f"{tree.tmp}/xdg\x00x"}
    loaded = load_server_config(tree.start, env=env, home=tree.home)
    assert loaded.values["agent"] == "triage"


# ---- the defaults and the plain files ------------------------------------------------------


def test_no_file_gives_the_defaults_and_nothing_else(tree):
    loaded = _load(tree)
    assert loaded.values == {"scope": "cerberus", "permissions": {}}
    assert loaded.warnings == ()
    assert loaded.sources == ()


def test_a_global_file_loads_and_its_name_is_the_source(tree):
    _global(tree, '{"scope":"generic","model":"fake","agent":"triage"}')
    loaded = _load(tree)
    assert loaded.values["scope"] == "generic"
    assert loaded.values["model"] == "fake"
    assert loaded.values["agent"] == "triage"
    assert loaded.sources == ("cerberus.json",)


def test_a_jsonc_global_file_with_comments_and_a_trailing_comma_loads(tree):
    _global(tree, '// owner file\n{"agent": "triage", /* note */ }\n', name="cerberus.jsonc")
    loaded = _load(tree)
    assert loaded.values["agent"] == "triage"
    assert loaded.sources == ("cerberus.jsonc",)


def test_both_global_names_in_one_folder_are_an_error_that_names_both(tree):
    _global(tree, "{}")
    _global(tree, "{}", name="cerberus.jsonc")
    message = _refused(tree, "both cerberus.json and cerberus.jsonc")
    assert "cerberus.json and cerberus.jsonc" in message


def test_both_project_names_in_one_folder_are_an_error_that_names_both(tree):
    _project(tree.start, "{}")
    _project(tree.start, "{}", name="cerberus.jsonc")
    _refused(tree, "both cerberus.json and cerberus.jsonc")


def test_a_non_object_top_level_is_refused(tree):
    _global(tree, "[1, 2]")
    _refused(tree, "the top level must be an object")


def test_a_file_that_is_not_text_is_refused(tree):
    _global(tree, "")
    path = tree.home / ".config" / "cerberus" / "cerberus.json"
    path.write_bytes(b"\xff\xfe{}")
    _refused(tree, "not UTF-8")


def test_a_jsonc_error_is_refused_with_the_path_and_no_text(tree):
    _global(tree, f'{{"agent": "{CANARY}" "x": 1}}')
    message = _refused(tree, "not valid JSONC")
    assert CANARY not in message


# ---- the file checks ------------------------------------------------------------------------


def test_16384_bytes_load_and_16385_bytes_are_refused(tree):
    base = '{"agent":"triage"}'
    _global(tree, base + " " * (16384 - len(base)))
    assert _load(tree).values["agent"] == "triage"
    _global(tree, base + " " * (16385 - len(base)))
    _refused(tree, "larger than 16384 bytes")


def test_a_symbolic_link_global_file_is_refused(tree):
    target = _write(tree.tmp / "elsewhere.json", '{"agent":"triage"}')
    link = tree.home / ".config" / "cerberus"
    link.mkdir(parents=True)
    os.symlink(target, link / "cerberus.json")
    _refused(tree, "a symbolic link")


def test_a_symbolic_link_project_file_is_refused(tree):
    target = _write(tree.tmp / "elsewhere.json", '{"agent":"triage"}')
    os.symlink(target, tree.start / "cerberus.json")
    _refused(tree, "a symbolic link")


def test_a_fifo_under_the_file_name_is_refused_and_does_not_block(tree):
    folder = tree.home / ".config" / "cerberus"
    folder.mkdir(parents=True)
    os.mkfifo(folder / "cerberus.json", int(MODE_OWNER_ONLY, 8))
    _refused(tree, "not a regular file")


def test_a_folder_under_the_file_name_is_refused(tree):
    (tree.start / "cerberus.json").mkdir()
    _refused(tree, "not a regular file")


def test_a_hard_linked_global_file_is_refused(tree):
    path = _global(tree, '{"agent":"triage"}')
    try:
        os.link(path, path.parent / "second-name.txt")
    except OSError as exc:
        pytest.skip(f"hard links are not possible on this filesystem: {exc}")
    _refused(tree, "more than one link")


def test_a_world_writable_config_folder_still_loads_because_the_folder_is_not_checked(tree):
    _global(tree, '{"agent":"triage"}')
    os.chmod(tree.home / ".config" / "cerberus", int("777", 8))
    assert _load(tree).values["agent"] == "triage"


def test_a_group_writable_global_file_is_refused(tree):
    _global(tree, "{}", mode=MODE_GROUP_WRITE)
    _refused(tree, "group or world writable")


def test_a_world_writable_project_file_is_refused(tree):
    _project(tree.start, "{}", mode=MODE_WORLD_WRITE)
    _refused(tree, "group or world writable")


def test_a_group_or_world_readable_file_without_write_is_allowed(tree):
    _global(tree, '{"agent":"triage"}', mode=MODE_LOOSE_READ)
    assert _load(tree).values["agent"] == "triage"


def test_a_file_of_another_owner_is_refused(tree, monkeypatch):
    _global(tree, "{}")
    real_uid = os.getuid()
    monkeypatch.setattr(cfg.os, "getuid", lambda: real_uid + 1)
    _refused(tree, "the owner is not the current user")


def test_an_unreadable_file_is_refused(tree):
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        pytest.skip("root reads any file; the unreadable case needs a normal user")
    path = _project(tree.start, "{}")
    os.chmod(path, 0o000)
    try:
        _refused(tree, "unreadable")
    finally:
        os.chmod(path, int(MODE_OWNER_ONLY, 8))


def test_a_start_folder_that_is_missing_is_refused(tree):
    _refused(tree, "the start folder is missing", start=tree.tmp / "missing")


def test_an_unreadable_folder_is_an_error_and_not_a_silent_skip(tree):
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        pytest.skip("root reads any folder; the unreadable case needs a normal user")
    _project(tree.start, '{"agent":"start"}')
    os.chmod(tree.start, 0o000)
    try:
        message = _refused(tree, "cannot be read")
        assert str(tree.start) in message
    finally:
        os.chmod(tree.start, int("700", 8))


def test_a_control_byte_in_the_folder_name_is_shown_as_text(tree):
    start = tree.repo / "a" / "a\x1b[2Jb"
    start.mkdir()
    _project(start, '{"scope":"generic"}')
    message = _refused(tree, "not allowed in a project file", start=start, key="scope")
    assert "\x1b" not in message
    assert "\\x1b" in message


def test_the_error_text_is_one_line_and_holds_no_value(tree):
    _project(tree.start, '{"scope":"generic"}')
    with pytest.raises(ConfigError) as info:
        _load(tree)
    text = str(info.value)
    assert "\n" not in text and "generic" not in text


# ---- the project search ---------------------------------------------------------------------


def test_the_project_file_in_the_start_folder_is_used(tree):
    _project(tree.start, '{"agent":"start"}')
    _project(tree.repo, '{"agent":"root"}')
    assert _load(tree).values["agent"] == "start"


def test_the_search_walks_up_to_the_nearest_file_below_the_git_root(tree):
    _project(tree.repo / "a", '{"agent":"middle"}')
    _project(tree.repo, '{"agent":"root"}')
    loaded = _load(tree)
    assert loaded.values["agent"] == "middle"
    assert loaded.sources == ("cerberus.json",)


def test_the_git_root_itself_is_searched(tree):
    _project(tree.repo, '{"agent":"root"}')
    assert _load(tree).values["agent"] == "root"


def test_a_project_file_above_the_git_root_is_never_read(tree):
    _project(tree.tmp, '{"agent":"above"}')
    assert _load(tree).values == {"scope": "cerberus", "permissions": {}}


def test_a_project_file_above_the_git_root_is_not_read_even_when_it_is_bad(tree):
    _project(tree.tmp, '{"scope":"generic"}')  # would be an error if it were read
    assert _load(tree).values["scope"] == "cerberus"


def test_with_no_git_root_only_the_start_folder_is_searched(tree):
    loose = tree.tmp / "loose" / "work"
    loose.mkdir(parents=True)
    _project(tree.tmp / "loose", '{"agent":"parent"}')  # above the start folder: not read
    assert _load(tree, start=loose).values == {"scope": "cerberus", "permissions": {}}
    _project(loose, '{"agent":"start"}')
    assert _load(tree, start=loose).values["agent"] == "start"


def test_a_relative_start_folder_is_resolved_with_realpath(tree, monkeypatch):
    _project(tree.start, '{"agent":"start"}')
    monkeypatch.chdir(tree.start)
    loaded = load_server_config(".", env=tree.env, home=tree.home)
    assert loaded.values["agent"] == "start"


# ---- the strict rules of a project file -----------------------------------------------------


def test_scope_in_a_project_file_is_an_error(tree):
    _project(tree.start, '{"scope":"generic"}')
    _refused(tree, "not allowed in a project file", key="scope")


def test_an_allow_in_a_project_file_is_an_error(tree):
    _project(tree.start, '{"permissions":{"bash":"allow"}}')
    _refused(tree, "may only deny", key="permissions.bash")


def test_an_ask_in_a_project_file_is_an_error(tree):
    _project(tree.start, '{"permissions":{"bash":"ask"}}')
    _refused(tree, "may only deny", key="permissions.bash")


def test_a_deny_in_a_project_file_is_allowed(tree):
    _project(tree.start, '{"permissions":{"bash":"deny"}}')
    assert _load(tree).values["permissions"] == {"bash": "deny"}


def test_an_unknown_key_in_a_project_file_is_an_error(tree):
    _project(tree.start, '{"zzz":1}')
    _refused(tree, "not allowed in a project file", key="zzz")


def test_an_unknown_key_in_the_global_file_is_a_warning_and_not_an_error(tree):
    _global(tree, '{"zzz":1,"agent":"triage"}')
    loaded = _load(tree)
    assert loaded.values["agent"] == "triage"
    assert len(loaded.warnings) == 1
    assert "zzz" in loaded.warnings[0]


def test_a_model_not_in_the_global_list_is_an_error_in_the_project(tree):
    _global(tree, '{"models":["alpha","beta"]}')
    _project(tree.start, '{"model":"gamma"}')
    _refused(tree, "not in the global models list", key="model")


def test_a_model_in_the_global_list_is_allowed_in_the_project(tree):
    _global(tree, '{"models":["alpha","beta"]}')
    _project(tree.start, '{"model":"beta"}')
    assert _load(tree).values["model"] == "beta"


def test_the_fake_model_is_allowed_in_the_project_with_no_global_list(tree):
    _project(tree.start, '{"model":"fake"}')
    assert _load(tree).values["model"] == "fake"


def test_a_real_model_name_with_no_global_list_is_an_error_in_the_project(tree):
    _project(tree.start, '{"model":"alpha"}')
    _refused(tree, "not in the global models list", key="model")


@pytest.mark.parametrize("key", ["plugin", "mcp", "shell", "edit", "share", "provider"])
def test_a_gated_key_in_the_global_file_is_refused(tree, key):
    _global(tree, f'{{"{key}": true}}')
    _refused(tree, "gated by ADR 0043 D3", key=key)


@pytest.mark.parametrize("key", ["plugin", "mcp", "shell", "edit", "share", "provider"])
def test_a_gated_key_in_the_project_file_is_refused(tree, key):
    _project(tree.start, f'{{"{key}": true}}')
    _refused(tree, "gated by ADR 0043 D3", key=key)


def test_a_gated_key_is_refused_before_any_other_check(tree):
    _project(tree.start, '{"plugin": 1, "scope": "generic"}')
    _refused(tree, "gated by ADR 0043 D3", key="plugin")


# ---- secret-like keys and the substitution text ---------------------------------------------


@pytest.mark.parametrize("key", ["token", "key", "secret", "password", "apiKey", "TOKEN", "ApiKey"])
def test_a_secret_like_key_is_refused_at_depth_three_in_either_file(tree, key):
    text = f'{{"zz":{{"yy":{{"{key}":"{CANARY}"}}}}}}'
    _global(tree, text)
    message = _refused(tree, "secret-like key is not allowed", key=key)
    assert CANARY not in message
    tree.home.joinpath(".config", "cerberus", "cerberus.json").unlink()
    _project(tree.start, text)
    _refused(tree, "secret-like key is not allowed", key=key)


def test_a_key_that_only_contains_a_secret_word_is_not_refused_as_a_secret(tree):
    _global(tree, '{"monkey":1}')  # unknown: a warning, not a secret refusal
    assert len(_load(tree).warnings) == 1


def test_braces_substitution_text_stays_text_and_is_never_expanded(tree, monkeypatch):
    monkeypatch.setenv("CERBERUS_CONFIG_TEST_VALUE", CANARY)
    for text in (
        '{"agent":"{env:CERBERUS_CONFIG_TEST_VALUE}"}',
        '{"agent":"{file:/etc/passwd}"}',
    ):
        _global(tree, text)
        message = _refused(tree, "name must match")
        assert CANARY not in message
        tree.home.joinpath(".config", "cerberus", "cerberus.json").unlink()


def test_braces_substitution_in_a_permission_name_is_refused(tree):
    _global(tree, '{"permissions":{"{env:X}":"deny"}}')
    _refused(tree, "tool name does not match", key="permissions")


# ---- the v1 schema ------------------------------------------------------------------------


@pytest.mark.parametrize(
    "name",
    [
        "a/b",
        "gpt\n",
        "gpt\n\n",
        "\u0663abc",  # an Arabic-Indic digit is not ASCII
        "\u00c9cole",
        "\u0430gent",  # a Cyrillic letter that looks like a Latin one
        "UPPER",
        "",
        "-start",
        "a b",
        "x" * 65,
        "gpt\x1b[31m",
        "{env:X}",
    ],
)
def test_a_bad_model_name_is_refused_and_the_value_is_not_echoed(tree, name):
    _global(tree, f'{{"model": {json_string(name)}}}')
    message = _refused(tree, "name must match", key="model")
    assert name == "" or name not in message


def json_string(value: str) -> str:
    return json.dumps(value)


def test_a_value_of_15000_characters_is_refused_and_not_echoed(tree):
    huge = "q" * 14000 + CANARY
    _global(tree, f'{{"agent":"{huge}"}}')
    message = _refused(tree, "name must match", key="agent")
    assert CANARY not in message and "qqqq" not in message


def test_a_64_character_model_name_loads_and_65_is_refused(tree):
    _global(tree, f'{{"model":"{"x" * 64}"}}')
    assert len(_load(tree).values["model"]) == 64
    _global(tree, f'{{"model":"{"x" * 65}"}}')
    _refused(tree, "name must match", key="model")


def test_a_model_name_with_dot_colon_and_dash_loads(tree):
    _global(tree, '{"model":"ollama:qwen2.5-coder"}')
    assert _load(tree).values["model"] == "ollama:qwen2.5-coder"
    _global(tree, '{"model":"a_b"}')  # the v1 pattern allows an underscore
    assert _load(tree).values["model"] == "a_b"


def test_the_models_list_of_8_loads_and_9_is_refused(tree):
    names = [f"m{n}" for n in range(8)]
    _global(tree, json.dumps({"models": names}))
    assert _load(tree).values["models"] == names
    names.append("m8")
    _global(tree, json.dumps({"models": names}))
    _refused(tree, "models must be a list of 1 to 8", key="models")


def test_an_empty_models_list_is_refused(tree):
    _global(tree, '{"models":[]}')
    _refused(tree, "models must be a list of 1 to 8", key="models")


def test_a_models_entry_that_is_not_a_name_is_refused(tree):
    _global(tree, '{"models":["ok", "a/b"]}')
    _refused(tree, "name must match", key="models")


def test_scope_values_and_their_refusal(tree):
    _global(tree, '{"scope":"bogus"}')
    _refused(tree, 'scope must be "cerberus" or "generic"', key="scope")
    _global(tree, '{"scope":5}')
    _refused(tree, 'scope must be "cerberus" or "generic"', key="scope")


def test_a_permission_value_outside_the_three_is_refused(tree):
    _global(tree, '{"permissions":{"bash":"maybe"}}')
    _refused(tree, "must be", key="permissions.bash")


def test_a_permission_tool_name_with_a_newline_is_refused(tree):
    _global(tree, '{"permissions":{"bash\\n":"deny"}}')
    _refused(tree, "tool name does not match", key="permissions")


def test_a_lone_surrogate_in_a_value_is_refused_by_the_parser(tree):
    _global(tree, '{"agent":"\\ud800"}')
    _refused(tree, "a string holds a lone surrogate")


# ---- the merge ------------------------------------------------------------------------------


def test_the_precedence_is_defaults_then_global_then_project_then_flags(tree):
    _global(tree, '{"models":["alpha","beta"],"model":"alpha","agent":"g"}')
    _project(tree.start, '{"model":"beta","agent":"p"}')
    loaded = _load(tree)
    assert loaded.values["model"] == "beta" and loaded.values["agent"] == "p"
    flagged = _load(tree, overrides={"agent": "flag"})
    assert flagged.values["agent"] == "flag" and flagged.values["model"] == "beta"


def test_objects_deep_merge_and_the_project_wins_per_tool(tree):
    _global(tree, '{"permissions":{"bash":"allow","edit_file":"ask"}}')
    _project(tree.start, '{"permissions":{"bash":"deny"}}')
    assert _load(tree).values["permissions"] == {"bash": "deny", "edit_file": "ask"}


def test_arrays_replace_and_do_not_join(tree):
    _global(tree, '{"models":["alpha","beta","gamma"]}')
    assert _load(tree, overrides={"models": ["delta"]}).values["models"] == ["delta"]


def test_the_overrides_win_over_every_file(tree):
    _global(tree, '{"scope":"generic"}')
    assert _load(tree, overrides={"scope": "cerberus"}).values["scope"] == "cerberus"


def test_overrides_are_checked_and_an_unknown_key_is_an_error(tree):
    with pytest.raises(ConfigError) as info:
        _load(tree, overrides={"zzz": 1})
    assert info.value.key == "zzz"
    assert "start flags" in str(info.value)


def test_overrides_refuse_a_gated_key_and_a_secret_key(tree):
    _refused(tree, "gated by ADR 0043 D3", overrides={"mcp": 1})
    _refused(tree, "secret-like key", overrides={"x": {"Password": "v"}})


def test_the_merged_values_do_not_share_objects_with_the_inputs(tree):
    overrides = {"permissions": {"bash": "deny"}}
    loaded = _load(tree, overrides=overrides)
    loaded.values["permissions"]["bash"] = "allow"
    assert overrides == {"permissions": {"bash": "deny"}}


def test_the_config_holds_no_file_text_and_no_path(tree):
    _global(tree, f'{{"agent":"triage","zzz":"{CANARY}"}}')
    loaded = _load(tree)
    assert CANARY not in repr(loaded)
    assert all("/" not in source for source in loaded.sources)


# ---- the error text ------------------------------------------------------------------------


def test_no_error_text_holds_a_value(tree):
    cases = [
        f'{{"scope":"{CANARY}"}}',
        f'{{"model":"{CANARY}"}}',
        f'{{"permissions":{{"bash":"{CANARY}"}}}}',
        f'{{"models":["{CANARY}/x"]}}',
    ]
    for text in cases:
        _global(tree, text)
        with pytest.raises(ConfigError) as info:
            _load(tree)
        assert CANARY not in str(info.value)
        tree.home.joinpath(".config", "cerberus", "cerberus.json").unlink()


def test_a_project_model_refusal_does_not_echo_the_model(tree):
    _project(tree.start, '{"model":"canary-model-1"}')
    with pytest.raises(ConfigError) as info:
        _load(tree)
    assert "canary-model-1" not in str(info.value)
    assert info.value.key == "model"


def test_the_text_of_a_config_error_names_the_path_and_the_key(tree):
    _project(tree.start, '{"scope":"generic"}')
    message = _refused(tree, "not allowed in a project file", key="scope")
    assert os.path.realpath(tree.start / "cerberus.json") in message
    assert message.endswith("(scope)")
