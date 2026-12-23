"""The release in the OpenAPI file (21.21 S2): `info.x-cerberus-release` is VERSION.

`info.version` stays "1".

The API version is "1" (owner decision 2026-12-23). The release is an extension key, so a client
generator that reads `info.version` does not change. The key is left out when no VERSION file is
on the way up (an installed copy or a container). No test writes to the repository.
"""

import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
# ruff: noqa: E402  (the imports below need the paths above)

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
    (tmp_path / "VERSION").write_text("9.9.9-test\n", encoding="utf-8")
    nested = tmp_path / "a" / "b"
    nested.mkdir(parents=True)
    assert schema.release_version(nested) == "9.9.9-test"
