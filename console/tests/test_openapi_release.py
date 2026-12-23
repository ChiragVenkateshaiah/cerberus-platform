"""The release in the OpenAPI file (21.21 S2): `info.x-cerberus-release` is VERSION.

`info.version` stays "1".

The API version is "1" (owner decision 2026-12-23). The release is an extension key, so a client
generator that reads `info.version` does not change. The key is left out when no VERSION file is
on the way up (an installed copy or a container). No test writes to the repository.
"""

import importlib.util
import json
import os
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
# ruff: noqa: E402  (the imports below need the paths above)

# schema.py needs pydantic. The plain console job has no app dependencies and skips this file.
# With CERBERUS_REQUIRE_APP (verify, strict CI step) the import must work: no silent skip.
if os.environ.get("CERBERUS_REQUIRE_APP"):
    import pydantic  # noqa: F401
else:
    pytest.importorskip("pydantic")

from cerberus_investigator import schema

VERSION_TEXT = (REPO / "VERSION").read_text(encoding="utf-8").rstrip("\n")
COMMITTED = json.loads(
    (REPO / "console" / "cerberus_investigator" / "openapi.json").read_text(encoding="utf-8")
)


def test_openapi_release_key_equals_version():
    assert schema.document()["info"]["x-cerberus-release"] == VERSION_TEXT
    assert COMMITTED["info"]["x-cerberus-release"] == VERSION_TEXT


def test_openapi_api_version_stays_1():
    assert schema.document()["info"]["version"] == "1"
    assert COMMITTED["info"]["version"] == "1"


def test_release_key_omitted_without_version_file(monkeypatch):
    # No VERSION file on the way up: the key is absent and the document is still whole.
    monkeypatch.setattr(schema, "release_version", lambda: None)
    doc = schema.document()
    assert "x-cerberus-release" not in doc["info"]
    assert doc["info"]["version"] == "1"


def test_release_version_is_found_by_walking_up(tmp_path):
    (tmp_path / "VERSION").write_text("9.9.9-rc.1\n", encoding="utf-8")
    nested = tmp_path / "a" / "b"
    nested.mkdir(parents=True)
    assert schema.release_version(nested) == "9.9.9-rc.1"


# Hostile VERSION files. Each must give None (no key) and must not raise (21.21 S2 review).
HOSTILE = [
    ("crlf", "0.1.0\r\n"),
    ("second line", "0.1.0\nx\n"),
    ("script", "0.1.0\n<script>x</script>\n"),
    ("control character", "0.1.0\x07\n"),
    ("over-long", "0." + "1" * 10000 + ".0\n"),
    ("non-ASCII digits", "٠.1.0\n"),
    ("leading zero", "01.1.0\n"),
    ("v prefix", "v0.1.0\n"),
    ("empty", ""),
    ("no trailing newline", "0.1.0"),
    ("two newlines", "0.1.0\n\n"),
    ("unknown suffix", "0.1.0-test\n"),
    ("two parts", "1.0\n"),
    ("invalid utf-8", b"\xff\n"),
]


@pytest.mark.parametrize("label,raw", HOSTILE, ids=[label for label, _ in HOSTILE])
def test_hostile_version_file_gives_no_key(tmp_path, label, raw):
    data = raw if isinstance(raw, bytes) else raw.encode("utf-8")
    (tmp_path / "VERSION").write_bytes(data)
    assert schema.release_version(tmp_path) is None


def test_hostile_version_file_does_not_reach_the_document(tmp_path, monkeypatch):
    (tmp_path / "VERSION").write_text("0.1.0\n<script>x</script>\n", encoding="utf-8")
    real = schema.release_version
    monkeypatch.setattr(schema, "release_version", lambda: real(tmp_path))
    doc = schema.document()
    assert "x-cerberus-release" not in doc["info"]
    assert "<script>" not in schema.render()


def test_good_version_file_gives_the_key(tmp_path, monkeypatch):
    (tmp_path / "VERSION").write_text("0.1.0-dev\n", encoding="utf-8")
    real = schema.release_version
    monkeypatch.setattr(schema, "release_version", lambda: real(tmp_path))
    assert schema.document()["info"]["x-cerberus-release"] == "0.1.0-dev"


def test_version_directory_gives_none(tmp_path):
    (tmp_path / "VERSION").mkdir()
    assert schema.release_version(tmp_path) is None


def test_version_symlink_loop_gives_none(tmp_path):
    os.symlink(tmp_path / "VERSION", tmp_path / "VERSION")
    assert schema.release_version(tmp_path) is None


SEMVER_TABLE = [
    "0.1.0",
    "0.1.0-dev",
    "10.20.30-rc.0",
    "1.2.3-rc.12",
    "0.1.0\n",
    "v0.1.0",
    "01.1.0",
    "1.01.0",
    "1.0",
    "1.0.0-test",
    "1.0.0-rc.01",
    "1.0.0-rc",
    "٠.1.0",
    "0.1.0\x00",
    "0." + "1" * 40 + ".0",
    "0.1.0 ",
    "",
]


def test_console_and_version_check_accept_the_same_strings():
    # tools/version/check.py owns the rule. The console keeps a copy and does not import tools/.
    path = REPO / "tools" / "version" / "check.py"
    spec = importlib.util.spec_from_file_location("version_check", path)
    check = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(check)
    for text in SEMVER_TABLE:
        try:
            check.parse_version(text)
            theirs = True
        except ValueError:
            theirs = False
        ours = len(text) <= schema._RELEASE_MAX and schema._RELEASE_RE.fullmatch(text) is not None
        assert ours == theirs, repr(text)
