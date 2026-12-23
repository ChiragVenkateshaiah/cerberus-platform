"""Tests for the version check. Stdlib and pytest only.

Each test copies the real version files into a temp root and changes the copy.
No test writes to the repository.
"""

import json
import shutil
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check as v  # noqa: E402

REAL_ROOT = Path(__file__).resolve().parents[2]
COPIED = (
    "VERSION",
    "docs/releases/releases.json",
    "CHANGELOG.md",
    "console/package.json",
    "console/client-core/package.json",
    "console/tui/package.json",
    "console/web/package.json",
    "console/client-core/src/version.gen.ts",
    "console/cerberus_investigator/openapi.json",
    "README.md",
)


@pytest.fixture
def root(tmp_path):
    """A temp copy of the version files, already in sync."""
    for rel in COPIED:
        target = tmp_path / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(REAL_ROOT / rel, target)
    return tmp_path


def _names(root):
    return json.loads((root / v.NAMES_FILE).read_text(encoding="utf-8"))


def _write_names(root, rows):
    (root / v.NAMES_FILE).write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")


def _set_package_version(root, rel, value):
    path = root / rel
    data = json.loads(path.read_text(encoding="utf-8"))
    data["version"] = value
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def test_version_valid_semver():
    assert v.parse_version("0.1.0-dev") == (0, 1, 0, "dev")
    assert v.parse_version("1.0.0") == (1, 0, 0, "")
    assert v.parse_version("12.34.56-rc.3") == (12, 34, 56, "rc.3")
    # The real VERSION moves at every release: it must parse, not equal one fixed string.
    assert v.parse_version(v.read_version(REAL_ROOT))


def test_read_version_refuses_crlf_and_hostile_files(root):
    """The console refuses a CRLF VERSION, so the tool must too (one rule in both places)."""
    for raw in (b"0.1.0\r\n", b"0.1.0\n\n", b"0.1.0", b"0.1.0\n<script>\n", b"\xff\xfe0.1.0\n"):
        (root / "VERSION").write_bytes(raw)
        with pytest.raises(ValueError):
            v.read_version(root)
    (root / "VERSION").write_bytes(b"0.1.0-dev\n")
    assert v.read_version(root) == "0.1.0-dev"


def test_version_matches_name_table(root):
    assert v.check(root) == []
    row = v._find_row(_names(root), v.minor_of("0.1.0-dev"))
    assert row["codename"] == "Acheron"
    assert row["stability"] == "alpha"


def test_missing_name_row_fails(root):
    rows = [row for row in _names(root) if row["version"] != "0.1"]
    _write_names(root, rows)
    errors = v.check(root)
    assert any("no row for minor 0.1" in err for err in errors)


def test_package_json_mismatch_fails(root):
    _set_package_version(root, "console/tui/package.json", "0.0.0")
    errors = v.check(root)
    assert any("console/tui/package.json" in err for err in errors)


def test_missing_package_version_fails_and_sync_adds_it(root):
    path = root / "console/package.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    del data["version"]
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    assert any("console/package.json" in err for err in v.check(root))
    v.sync(root)
    assert v.check(root) == []
    keys = list(json.loads(path.read_text(encoding="utf-8")))
    assert keys[:3] == ["name", "version", "private"]


def test_gen_ts_in_sync(root):
    gen = root / v.GEN_TS_FILE
    assert v.check(root) == []
    gen.write_text(gen.read_text(encoding="utf-8") + "// edited\n", encoding="utf-8")
    assert any(v.GEN_TS_FILE in err for err in v.check(root))
    assert v.sync(root) == [v.GEN_TS_FILE]
    assert v.check(root) == []
    text = gen.read_text(encoding="utf-8")
    assert 'export const CERBERUS_VERSION = "0.1.0-dev";' in text
    assert 'export const CERBERUS_CODENAME = "Acheron";' in text
    assert 'export const CERBERUS_STABILITY = "alpha";' in text


def test_prerelease_suffix_ignored_for_name_lookup():
    assert v.minor_of("0.1.0-dev") == "0.1"
    assert v.minor_of("0.1.0-rc.2") == "0.1"
    assert v.minor_of("0.1.7") == "0.1"


def test_rc_version_checks_against_same_row(root):
    (root / "VERSION").write_text("0.1.0-rc.2\n", encoding="utf-8")
    v.sync(root)
    # The release key and the README status line follow VERSION too (21.21 S2).
    _set_openapi_release(root, "0.1.0-rc.2")
    readme = root / v.README_FILE
    readme.write_text(
        readme.read_text(encoding="utf-8").replace(
            "Version 0.1.0-dev Acheron", "Version 0.1.0-rc.2 Acheron"
        ),
        encoding="utf-8",
    )
    assert v.check(root) == []


def test_changelog_needs_unreleased_heading(root):
    (root / v.CHANGELOG_FILE).write_text("# Changelog\n\n## 0.1.0\n", encoding="utf-8")
    assert any("Unreleased" in err for err in v.check(root))


def test_real_repo_is_in_sync():
    assert v.check(REAL_ROOT) == []


@pytest.mark.parametrize(
    "text",
    [
        "1.0",
        "v0.1.0",
        "0.1.0\n",
        "0.1.0\x00",
        "0.1.0\x1b[31m",
        "0.1.0\x7f",
        "0.1.0-" + "a" * 40,
        "0.1.0-" + "1" * 60,
        "0.1.0-beta",
        "01.2.3",
        "0.1.0.1",
        "",
        None,
        1,
    ],
)
def test_rejects_bad_version_text(text):
    with pytest.raises(ValueError):
        v.parse_version(text)


def test_bad_version_file_is_an_error(root):
    (root / "VERSION").write_text("v0.1.0-dev\n", encoding="utf-8")
    assert any(err.startswith("VERSION:") for err in v.check(root))
    with pytest.raises(ValueError):
        v.sync(root)


def test_version_file_must_be_one_line(root):
    (root / "VERSION").write_text("0.1.0-dev", encoding="utf-8")
    assert any(err.startswith("VERSION:") for err in v.check(root))


BAD_ROWS = [
    ("codename with a control character", {"codename": "Ach\x07eron"}),
    ("codename too long", {"codename": "A" * 100}),
    ("codename with a digit", {"codename": "Acheron1"}),
    ("version as a number", {"version": 0.1}),
    ("version with patch", {"version": "0.1.0"}),
    ("version with control character", {"version": "0.1\x00"}),
    ("status not in the list", {"status": "shipped"}),
    ("status as a list", {"status": ["planned"]}),
    ("date not a date", {"date": "2026-13-40"}),
    ("date as a number", {"date": 20261223}),
    ("stability not in the list", {"stability": "gamma"}),
    ("milestone as a string", {"milestone": "1"}),
    ("milestone as a bool", {"milestone": True}),
    ("milestone out of range", {"milestone": 3}),
    ("extra field", {"owner": "someone"}),
]
GOOD_ROW = {
    "version": "0.1",
    "codename": "Acheron",
    "status": "planned",
    "date": None,
    "stability": "alpha",
    "milestone": 1,
}


@pytest.mark.parametrize("label, change", BAD_ROWS, ids=[row[0] for row in BAD_ROWS])
def test_hostile_names_row_rejected(tmp_path, label, change):
    row = dict(GOOD_ROW, **change)
    path = tmp_path / "releases.json"
    path.write_text(json.dumps([row]), encoding="utf-8")
    with pytest.raises(ValueError):
        v.load_names(path)


def test_names_row_missing_a_field_rejected(tmp_path):
    row = dict(GOOD_ROW)
    del row["date"]
    path = tmp_path / "releases.json"
    path.write_text(json.dumps([row]), encoding="utf-8")
    with pytest.raises(ValueError, match="exactly the fields"):
        v.load_names(path)


def test_hostile_names_file_shapes_rejected(tmp_path):
    path = tmp_path / "releases.json"
    for body in ('{"version": "0.1"}', '["not a row"]', "[1, 2]", "not json", "[]x"):
        path.write_text(body, encoding="utf-8")
        with pytest.raises(ValueError):
            v.load_names(path)


def test_duplicate_version_rejected(tmp_path):
    row = {
        "version": "0.1",
        "codename": "Acheron",
        "status": "planned",
        "date": None,
        "stability": "alpha",
        "milestone": 1,
    }
    path = tmp_path / "releases.json"
    path.write_text(json.dumps([row, dict(row, codename="Styx")]), encoding="utf-8")
    with pytest.raises(ValueError, match="duplicate"):
        v.load_names(path)


def test_hostile_names_file_is_a_check_error(root):
    (root / v.NAMES_FILE).write_text('[{"version": 1}]', encoding="utf-8")
    errors = v.check(root)
    assert any(err.startswith(v.NAMES_FILE) for err in errors)


def _set_openapi_release(root, value):
    path = root / v.OPENAPI_FILE
    data = json.loads(path.read_text(encoding="utf-8"))
    data["info"][v.RELEASE_KEY] = value
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def test_openapi_release_key_mismatch_fails(root):
    _set_openapi_release(root, "0.0.0")
    errors = v.check(root)
    assert any(v.OPENAPI_FILE in err and v.RELEASE_KEY in err for err in errors)


def test_openapi_release_key_missing_fails(root):
    path = root / v.OPENAPI_FILE
    data = json.loads(path.read_text(encoding="utf-8"))
    del data["info"][v.RELEASE_KEY]
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    assert any(v.RELEASE_KEY in err for err in v.check(root))


def test_openapi_release_key_matching_passes(root):
    _set_openapi_release(root, v.read_version(root))
    assert v.check(root) == []


def test_missing_readme_status_line_fails(root):
    readme = root / v.README_FILE
    text = readme.read_text(encoding="utf-8")
    readme.write_text(
        text.replace("Version 0.1.0-dev Acheron (alpha)", "Version 0.0.9 Acheron (alpha)"),
        encoding="utf-8",
    )
    assert any(
        v.README_FILE in err and "Version 0.1.0-dev Acheron (alpha)" in err for err in v.check(root)
    )


def test_readme_status_line_matching_passes(root):
    readme = root / v.README_FILE
    text = readme.read_text(encoding="utf-8")
    assert "Version 0.1.0-dev Acheron (alpha)" in text
    assert v.check(root) == []
    readme.write_text(text.replace("Version 0.1.0-dev Acheron (alpha)", ""), encoding="utf-8")
    assert any(v.README_FILE in err for err in v.check(root))


def test_missing_openapi_file_is_not_an_error(root):
    (root / v.OPENAPI_FILE).unlink()
    assert v.check(root) == []
