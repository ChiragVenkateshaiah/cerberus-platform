"""The load scale for the per-subprocess timeouts (LAUNCH_TEST_TIMEOUT_SCALE, conftest.py)."""

import pytest
from conftest import DEFAULT_TIMEOUT_SCALE, MAX_TIMEOUT_SCALE, scaled, timeout_scale_from


@pytest.mark.parametrize(
    ("raw", "want"),
    [
        (None, 3),  # unset: the default
        ("", 3),
        ("   ", 3),
        ("abc", 3),  # not an integer: the default
        ("2.5", 3),
        ("1", 1),
        (" 5 ", 5),  # spaces around a number are ignored
        ("10", 10),
        ("0", 1),  # clamped to the range
        ("-4", 1),
        ("11", 10),
        ("999", 10),
    ],
)
def test_scale_parsing(raw, want):
    assert timeout_scale_from(raw) == want


def test_default_and_maximum():
    assert DEFAULT_TIMEOUT_SCALE == 3
    assert MAX_TIMEOUT_SCALE == 10


def test_scaled_reads_the_environment(monkeypatch):
    monkeypatch.setenv("LAUNCH_TEST_TIMEOUT_SCALE", "4")
    assert scaled(60) == 240
    monkeypatch.delenv("LAUNCH_TEST_TIMEOUT_SCALE")
    assert scaled(60) == 180
