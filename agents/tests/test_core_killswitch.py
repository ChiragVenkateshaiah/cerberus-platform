"""The kill switch of cerberus_core: env, file, no cache, fail closed (ADR 0039 D6)."""

import os
from pathlib import Path

from cerberus_core import killswitch


def test_the_env_variable_blocks_the_call(tmp_path):
    """A non-empty CERBERUS_AI_OFF turns the kill switch on."""
    assert killswitch.off(env={"CERBERUS_AI_OFF": "1"}, ai_home=tmp_path) is True


def test_the_value_zero_also_turns_it_on(tmp_path):
    """A CERBERUS_AI_OFF of '0' is non-empty, so it is ON: only an empty value is off."""
    assert killswitch.off(env={"CERBERUS_AI_OFF": "0"}, ai_home=tmp_path) is True


def test_an_empty_env_value_does_not_block(tmp_path):
    """An empty CERBERUS_AI_OFF is not set, so it does not turn the kill switch on."""
    assert killswitch.off(env={"CERBERUS_AI_OFF": ""}, ai_home=tmp_path) is False


def test_the_kill_file_blocks_the_call(tmp_path):
    """The file .ai-off in the ai home turns the kill switch on."""
    (tmp_path / ".ai-off").write_text("")
    assert killswitch.off(env={}, ai_home=tmp_path) is True


def test_a_file_created_between_two_calls_blocks_the_second(tmp_path):
    """The state is read on every call: a file made after the first call is seen by the second."""
    assert killswitch.off(env={}, ai_home=tmp_path) is False
    (tmp_path / ".ai-off").write_text("")
    assert killswitch.off(env={}, ai_home=tmp_path) is True


def test_removing_the_kill_file_turns_it_off_again(tmp_path):
    """Nothing is cached in either direction: removing the file reopens the switch."""
    (tmp_path / ".ai-off").write_text("")
    assert killswitch.off(env={}, ai_home=tmp_path) is True
    (tmp_path / ".ai-off").unlink()
    assert killswitch.off(env={}, ai_home=tmp_path) is False


def test_a_missing_ai_home_is_not_off(tmp_path):
    """A folder that does not exist means the file is not there (not found is not an error)."""
    assert killswitch.off(env={}, ai_home=tmp_path / "absent") is False


def test_an_unreadable_path_fails_closed(tmp_path, monkeypatch):
    """Any stat error other than not-found turns the kill switch on."""

    def denied(path):
        raise PermissionError(13, "denied")

    monkeypatch.setattr(killswitch.os, "lstat", denied)
    assert killswitch.off(env={}, ai_home=tmp_path) is True


def test_a_path_through_a_regular_file_fails_closed(tmp_path):
    """A path that runs through a file (not a folder) is an odd path, so it is on."""
    plain = tmp_path / "plain"
    plain.write_text("x")
    assert killswitch.off(env={}, ai_home=plain) is True


def test_a_dangling_symlink_turns_it_on(tmp_path):
    """A symlink whose target is missing still exists as a link, so the switch is on."""
    os.symlink(tmp_path / "nowhere", tmp_path / ".ai-off")
    assert killswitch.off(env={}, ai_home=tmp_path) is True


def test_a_symlink_loop_turns_it_on(tmp_path):
    """A link that points to itself is a link that exists, so the switch is on."""
    os.symlink(".ai-off", tmp_path / ".ai-off")
    assert killswitch.off(env={}, ai_home=tmp_path) is True


def test_a_directory_named_kill_file_turns_it_on(tmp_path):
    """Anything at the kill path that exists counts as on, even a folder."""
    (tmp_path / ".ai-off").mkdir()
    assert killswitch.off(env={}, ai_home=tmp_path) is True


def test_a_regular_file_named_kill_file_turns_it_on(tmp_path):
    """A plain file at the kill path is on (the existing rule, stated for lstat)."""
    (tmp_path / ".ai-off").write_text("")
    assert killswitch.off(env={}, ai_home=tmp_path) is True


def test_the_home_comes_from_the_env_when_no_path_is_given(tmp_path):
    """CERBERUS_AI_HOME sets the folder that holds the kill file."""
    (tmp_path / ".ai-off").write_text("")
    assert killswitch.off(env={"CERBERUS_AI_HOME": str(tmp_path)}) is True


def test_the_default_home_is_dot_cerberus_under_the_user_home():
    """Without CERBERUS_AI_HOME the folder is ~/.cerberus (the path is only computed here)."""
    assert killswitch.default_home(env={}) == Path.home() / ".cerberus"
