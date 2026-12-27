"""Import path for a bare `pytest agents/tests`: the package and the console package.

`make verify` and CI also set PYTHONPATH=agents:console:transform/rtr; these lines make a bare
run work too. 18.8 PR B: the triage tools share transform/rtr/rtr_athena.py, and the fake Athena
uses generate_rtr and tests/rtr_reference.py, so transform/rtr (and its tests dir) join the path.
"""

import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]

# 20.11b (ADR 0049 D5): the Rust oracle harness needs cargo. It is collected only when
# CERBERUS_RUST_ORACLE=1 (the rust-oracle CI job and the verify.sh rust step set it), so the
# generic agents run never builds Rust.
collect_ignore = [] if os.environ.get("CERBERUS_RUST_ORACLE") == "1" else ["test_diff_core_rs.py"]

for sub in ("console", "agents"):
    path = str(ROOT / sub)
    if path not in sys.path:
        sys.path.insert(0, path)

# The shared hostile corpus lives in console/tests (hostile.py has no imports of its own).
_CORPUS = str(ROOT / "console" / "tests")
if _CORPUS not in sys.path:
    sys.path.append(_CORPUS)

# 18.8 PR B (lowest priority, so no module of agents or console is shadowed).
for _sub in ("transform/rtr", "transform/rtr/tests"):
    _path = str(ROOT / _sub)
    if _path not in sys.path:
        sys.path.append(_path)


# The `home` fixture of the hunt tests (test_hunt_*.py). Only this fixture is imported here:
# the support module also has an autouse fixture that must not reach every test in this folder.
from test_hunt_support import home  # noqa: E402,F401


@pytest.fixture(scope="session")
def gold_dir(tmp_path_factory):
    """(folder, gold rows, truth path) of one generator dev set (bronze and truth); built once."""
    from fake_athena_world import build_gold

    base = tmp_path_factory.mktemp("triage_world")
    rows, truth_path = build_gold(base)
    return base, rows, truth_path


@pytest.fixture(scope="session")
def gold_world(gold_dir):
    """(gold rows, truth dict) of the dev set (18.8 PR B fake Athena)."""
    import json

    _, rows, truth_path = gold_dir
    return rows, json.loads(truth_path.read_text(encoding="utf-8"))
