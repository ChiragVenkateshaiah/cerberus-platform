"""The freeze set (FROZEN.json and agents/triage/) and the closure checker of cerberus_core."""

import json
from pathlib import Path

import pytest

from cerberus_core import freeze

REPO = Path(__file__).resolve().parents[2]
CORE = REPO / "agents" / "cerberus_core"


def test_frozen_files_holds_every_key_of_the_manifest():
    """Every path listed under `files` in FROZEN.json is in the frozen set (no count is fixed)."""
    listed = json.loads((REPO / "agents/triage/FROZEN.json").read_text())["files"]
    frozen = freeze.frozen_files(REPO)
    assert listed, "the manifest lists no files"
    for rel in listed:
        assert (REPO / rel).resolve() in frozen, rel


def test_frozen_files_adds_everything_under_the_triage_folder():
    """The frozen set is the manifest keys plus every file under agents/triage/."""
    listed = json.loads((REPO / "agents/triage/FROZEN.json").read_text())["files"]
    manifest_part = {(REPO / rel).resolve() for rel in listed}
    triage_part = {p.resolve() for p in (REPO / "agents/triage").rglob("*") if p.is_file()}
    assert freeze.frozen_files(REPO) == manifest_part | triage_part
    assert (REPO / "agents/triage/triage_loop.py").resolve() in triage_part


def test_a_missing_manifest_raises(tmp_path):
    """A repository with no FROZEN.json raises: the set is never guessed."""
    with pytest.raises(FileNotFoundError):
        freeze.frozen_files(tmp_path)


def test_a_planted_file_under_triage_is_frozen_even_when_not_listed(tmp_path):
    """A file under agents/triage/ counts as frozen even when the manifest does not name it."""
    triage = tmp_path / "agents" / "triage"
    triage.mkdir(parents=True)
    (triage / "FROZEN.json").write_text(json.dumps({"files": {}}))
    (triage / "extra.py").write_text("X = 1\n")
    # FROZEN.json is also under agents/triage/, so the manifest itself is in the set.
    assert freeze.frozen_files(tmp_path) == {
        (triage / "extra.py").resolve(),
        (triage / "FROZEN.json").resolve(),
    }


def test_the_core_package_reaches_no_frozen_file():
    """Walking the imports of cerberus_core (and the console it may import) hits no frozen file."""
    core_files = sorted(CORE.glob("*.py"))
    assert core_files, "the package has no files"
    hits = freeze.closure_hits(
        core_files, freeze.frozen_files(REPO), [REPO / "agents", REPO / "console"]
    )
    assert hits == []


def _plant(root, rel, text):
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def test_the_checker_finds_a_direct_frozen_import(tmp_path):
    """A planted module that imports a frozen module is reported."""
    loop = _plant(tmp_path, "agents/triage/triage_loop.py", "X = 1\n")
    _plant(tmp_path, "agents/triage/__init__.py", "")
    planted = _plant(
        tmp_path, "agents/cerberus_core/planted.py", "from triage import triage_loop\n"
    )
    roots = [tmp_path / "agents"]
    hits = freeze.closure_hits([planted], {loop.resolve()}, roots)
    assert hits == [str(loop.resolve())]


def test_the_checker_follows_a_chain_of_imports(tmp_path):
    """A frozen import reached through a helper module is reported too."""
    loop = _plant(tmp_path, "agents/triage/triage_loop.py", "X = 1\n")
    _plant(tmp_path, "agents/triage/__init__.py", "")
    _plant(tmp_path, "agents/cerberus_core/helper.py", "import triage.triage_loop\n")
    entry = _plant(tmp_path, "agents/cerberus_core/entry.py", "from cerberus_core import helper\n")
    _plant(tmp_path, "agents/cerberus_core/__init__.py", "")
    hits = freeze.closure_hits([entry], {loop.resolve()}, [tmp_path / "agents"])
    assert hits == [str(loop.resolve())]


def test_a_clean_module_reaches_no_frozen_file(tmp_path):
    """Standard library imports and the package's own modules are not frozen: no hit."""
    loop = _plant(tmp_path, "agents/triage/triage_loop.py", "X = 1\n")
    clean = _plant(tmp_path, "agents/cerberus_core/clean.py", "import json\nfrom os import path\n")
    assert freeze.closure_hits([clean], {loop.resolve()}, [tmp_path / "agents"]) == []


def test_the_relative_import_form_is_followed(tmp_path):
    """A relative import inside a package is resolved and followed."""
    loop = _plant(tmp_path, "agents/triage/triage_loop.py", "X = 1\n")
    _plant(tmp_path, "agents/triage/__init__.py", "")
    _plant(tmp_path, "agents/cerberus_core/__init__.py", "")
    rel = _plant(tmp_path, "agents/cerberus_core/rel.py", "from ..triage import triage_loop\n")
    hits = freeze.closure_hits([rel], {loop.resolve()}, [tmp_path / "agents"])
    assert hits == [str(loop.resolve())]
