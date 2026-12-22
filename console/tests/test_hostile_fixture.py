"""The hostile fixture drift guard (21.19 PR A).

console/web/src/test/hostile.json must be the exact output of gen_hostile_fixture.py, which
writes it from console/tests/hostile.py DATA_STRINGS. Offline: it reads files and never
touches the network.
"""

import gen_hostile_fixture as gen


def test_web_fixture_matches_the_generator():
    assert gen.is_fresh(gen.OUT), "hostile.json is stale: run console/tests/gen_hostile_fixture.py"


def test_a_drifted_copy_is_refused(tmp_path):
    copy = tmp_path / "hostile.json"
    copy.write_text(gen.render(), encoding="utf-8")
    assert gen.is_fresh(copy)
    copy.write_text(gen.render() + " ", encoding="utf-8")
    assert not gen.is_fresh(copy)
