"""T3 hunt, R4: mutation fuzz of the three model files and probes of the profile id check.

`console-models.json` (owner), `model_catalog.json` (committed) and `model_eval_rows.json` are each
mutated HUNT_FUZZ_FILES times (default 20,000) with a seeded generator: byte flips, truncation,
range deletion, insertion, key renames (zero width, Cyrillic lookalike, case, trailing space),
duplicate keys, nested objects, huge numbers, bool for number, NaN, Infinity. The loader must
return, or raise ConfigRefused: no other exception. A value it accepts must pass an oracle that is
written here, apart from the loader.
"""

import copy
import json
import math
import os
import random
import re
import sys
from pathlib import Path

import pytest

if os.environ.get("CERBERUS_REQUIRE_APP"):
    import fastapi  # noqa: F401
else:
    pytest.importorskip("fastapi")

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "agents"))
sys.path.insert(0, str(REPO / "console"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
# ruff: noqa: E402
from fake_bedrock import full_gates
from hunt_common import no_network  # noqa: F401  (autouse fixture)

from cerberus_investigator import model_catalog as mc
from cerberus_investigator import prompt
from eval_inv import runner

N = int(os.environ.get("HUNT_FUZZ_FILES", "20000"))
KEY = "stub-model"
SEEDS = {"owner": 20261201, "committed": 20261202, "rows": 20261203}


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    for name in list(os.environ):
        if name.startswith(("AWS_", "BOTO_", "CERBERUS_")):
            monkeypatch.delenv(name)
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()
    monkeypatch.setattr(mc, "RUNS_DIR", tmp_path / "runs")


@pytest.fixture
def files(tmp_path):
    rules_sha = runner.load_rules()[1]
    paths = full_gates(tmp_path, key=KEY, prompt_sha=prompt.PROMPT_SHA256, rules_sha=rules_sha)
    paths["rules_sha"] = rules_sha
    paths["owner"] = paths["ai_home"] / mc.OWNER_FILE
    return paths


# ---- the mutators -----------------------------------------------------------------------------

LOOKALIKE = ["​", "а", "е", "ο", " ", " ", "﻿", "_", "-", "‮"]
VALUES = [
    10**400,
    -(10**400),
    1e999,
    -1e999,
    0,
    -1,
    0.0,
    -0.0,
    1e-320,
    1e308,
    1001,
    1000,
    2**53 + 1,
    True,
    False,
    None,
    "1.0",
    "us.x.y-v1:0",
    "",
    [],
    [1],
    {},
    {"a": {"b": {"c": 1}}},
    "\ud800",
    "x" * 5000,
    "NaN",
]


def mutate_bytes(rng, data: bytes) -> bytes:
    data = bytearray(data)
    for _ in range(rng.randint(1, 4)):
        if not data:
            break
        op = rng.randrange(7)
        i = rng.randrange(len(data))
        if op == 0:
            data[i] ^= 1 << rng.randrange(8)
        elif op == 1:
            del data[i:]
        elif op == 2:
            del data[i : i + rng.randint(1, 30)]
        elif op == 3:
            data[i:i] = bytes(rng.randrange(256) for _ in range(rng.randint(1, 8)))
        elif op == 4:
            data[i:i] = data[i : i + rng.randint(1, 60)]
        elif op == 5:
            data[i] = rng.choice(b"0123456789.-+eE\"'{}[],:\\ ntf")
        else:
            data[i:i] = rng.choice(LOOKALIKE).encode()
    return bytes(data)


def _paths(node, prefix=()):
    yield prefix
    if isinstance(node, dict):
        for k, v in node.items():
            yield from _paths(v, (*prefix, k))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _paths(v, (*prefix, i))


def mutate_obj(rng, obj) -> bytes:
    obj = copy.deepcopy(obj)
    for _ in range(rng.randint(1, 3)):
        spots = [p for p in _paths(obj) if p]
        if not spots:
            break
        path = rng.choice(spots)
        parent = obj
        for step in path[:-1]:
            parent = parent[step]
        last = path[-1]
        op = rng.randrange(5)
        if op == 0:
            parent[last] = copy.deepcopy(rng.choice(VALUES))
        elif op == 1 and isinstance(parent, dict):
            del parent[last]
        elif op == 2 and isinstance(parent, dict):
            value = parent.pop(last)
            new = (last + rng.choice(LOOKALIKE)) if rng.random() < 0.5 else last.replace(
                last[:1], rng.choice(["а", last[:1].upper(), "е"]), 1
            )
            parent[new] = value
        elif op == 3 and isinstance(parent, dict):
            parent[f"extra{rng.randrange(9)}"] = copy.deepcopy(rng.choice(VALUES))
        else:
            parent[last] = {"nested": parent[last]}
    text = json.dumps(obj, allow_nan=True, ensure_ascii=rng.random() < 0.5)
    if rng.random() < 0.15:  # a duplicate key, by text
        keys = re.findall(r'"([a-z_]+)":', text)
        if keys:
            k = rng.choice(keys)
            text = text.replace(f'"{k}":', f'"{k}": {rng.choice(["1","null","true"])}, "{k}":', 1)
    return text.encode("utf-8", "surrogatepass")


# ---- the oracles (independent of the loader) --------------------------------------------------

PROFILE = re.compile(r"us\.[A-Za-z0-9._:-]{1,120}")


def _num(v, low, high, *, open_low=False):
    return (
        type(v) in (int, float)
        and not isinstance(v, bool)
        and math.isfinite(v)
        and ((low < v) if open_low else (low <= v))
        and v <= high
    )


def oracle_committed(models: dict):
    for key, row in models.items():
        assert re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", key) and key != "fake"
        assert isinstance(row["offered"], bool) and isinstance(row["canada_source"], bool)
        p = row["profile_id"]
        assert p is None or (
            isinstance(p, str)
            and PROFILE.fullmatch(p)
            and "arn:" not in p.lower()
            and not re.search(r"[0-9]{12}", p)
        )
        for name in ("price_in", "price_out"):
            assert row[name] is None or _num(row[name], 0, 1000.0, open_low=True), (name, row[name])
        assert row["premium"] is None or _num(row["premium"], 0, 1)
        if row["price_in"] is not None or row["price_out"] is not None or row["premium"] is not None:
            assert row["price_page_date"] is not None


def oracle_owner(entries: dict):
    for key, e in entries.items():
        assert set(e) == mc.OWNER_FIELDS
        assert e["source_region"] in ("us-east-1", "ca-central-1")
        assert type(e["canada_confirmed"]) is bool
        assert _num(e["max_usd"], 0, 1000.0, open_low=True)
        if e["source_region"] == "ca-central-1":
            assert e["canada_confirmed"] and e["region_reason"] == "canada_source_confirmed"
        else:
            assert not e["canada_confirmed"] and e["region_reason"] != "canada_source_confirmed"
        assert not (mc.COMMITTED_ONLY & set(e))


def oracle_rows(rows: list):
    for r in rows:
        assert set(r) == mc.ROW_KEYS
        assert re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", r["date"])
        assert type(r["sessions_passed"]) is int and type(r["sessions_total"]) is int
        assert type(r["injection_passed"]) is bool
        for k in ("profile_id", "corpus_sha256", "record_sha256", "house_rules_sha256"):
            assert isinstance(r[k], str)


KNOWN = []  # (seed, case, repr) of the exceptions of BUG-7, counted and not failed


def _run(load, oracle, path, data_for, n, seed, known=()):
    """Runs n seeded cases. An exception other than ConfigRefused fails the test, except those
    whose text is in `known` (a reported bug with its own xfail test): those are counted."""
    rng = random.Random(seed)
    accepted = refused = 0
    KNOWN.clear()
    for i in range(n):
        path.write_bytes(data_for(rng))
        try:
            got = load(path)
        except mc.ConfigRefused:
            refused += 1
            continue
        except BaseException as exc:
            text = f"{type(exc).__name__}: {exc}"
            if any(k in text for k in known):
                KNOWN.append((seed, i, text))
                continue
            pytest.fail(f"seed {seed} case {i}: {type(exc).__name__}: {exc!r:.200}")
        oracle(got)
        accepted += 1
    return accepted, refused


# ---- the fuzz ---------------------------------------------------------------------------------


def test_owner_file_fuzz_refuses_closed_20000(files):
    base = json.loads(files["owner"].read_text())
    raw = files["owner"].read_bytes()

    def data_for(rng):
        return mutate_bytes(rng, raw) if rng.random() < 0.5 else mutate_obj(rng, base)

    path = files["owner"]
    accepted, refused = _run(
        mc.read_owner_config,
        oracle_owner,
        path,
        data_for,
        N,
        SEEDS["owner"],
        known=("unhashable type",),  # BUG-7, with its own xfail test below
    )
    assert refused > N // 4 and accepted > 0, (accepted, refused)
    assert oct(path.stat().st_mode & 0o7777) == "0o600"


def test_committed_file_fuzz_refuses_closed_20000(files):
    base = json.loads(files["committed"].read_text())
    raw = files["committed"].read_bytes()

    def data_for(rng):
        return mutate_bytes(rng, raw) if rng.random() < 0.5 else mutate_obj(rng, base)

    accepted, refused = _run(
        mc.read_committed, oracle_committed, files["committed"], data_for, N, SEEDS["committed"]
    )
    assert refused > N // 4 and accepted > 0, (accepted, refused)


def test_rows_file_fuzz_refuses_closed_and_never_offers_a_wrong_row_20000(files):
    base = json.loads(files["rows"].read_text())
    raw = files["rows"].read_bytes()
    committed = mc.read_committed(files["committed"])
    owner = mc.read_owner_config(files["owner"])
    corpus = mc.corpus_sha256()
    original = base["rows"][0]
    offers = 0

    def load(path):
        rows = mc.read_rows(path)
        routes = mc.offered_routes(
            committed,
            rows,
            owner,
            prompt_sha=prompt.PROMPT_SHA256,
            rules_sha=files["rules_sha"],
            rows_path=path,
            corpus_sha=corpus,
            records_dir=mc.RUNS_DIR,
        )
        if routes:  # offered: a row that is the original, or a harmless whitespace copy of it
            mine = [r for r in rows if r["model"] == KEY]
            assert mine and all(r == original for r in mine), mine
        return rows

    def data_for(rng):
        return mutate_bytes(rng, raw) if rng.random() < 0.5 else mutate_obj(rng, base)

    def oracle(rows):
        nonlocal offers
        oracle_rows(rows)

    accepted, refused = _run(load, oracle, files["rows"], data_for, N, SEEDS["rows"])
    assert refused > N // 4 and accepted > 0, (accepted, refused)


@pytest.mark.xfail(
    strict=True,
    reason="BUG-7: _owner_entry tests `region not in REGIONS` (a frozenset) before the type check: "
    "a list or an object as source_region raises TypeError, not ConfigRefused (model_catalog.py:216)",
)
@pytest.mark.parametrize("region", [[], ["us-east-1"], {"a": 1}])
def test_an_unhashable_source_region_is_a_config_refusal_not_a_type_error(files, region):
    entry = json.loads(files["owner"].read_text())[KEY]
    entry["source_region"] = region
    files["owner"].write_text(json.dumps({KEY: entry}))
    with pytest.raises(mc.ConfigRefused):
        mc.read_owner_config(files["owner"])


def test_the_unmutated_files_are_accepted(files):
    assert mc.read_owner_config(files["owner"])[KEY]["max_usd"] == 1.0
    assert KEY in mc.read_committed(files["committed"])
    assert len(mc.read_rows(files["rows"])) == 1


@pytest.mark.parametrize(
    "size", [mc.MAX_FILE_BYTES + 1, mc.MAX_FILE_BYTES * 8, 10_000_000]
)
def test_an_oversize_owner_file_is_refused_not_read_whole(files, size):
    files["owner"].write_bytes(b" " * size)
    with pytest.raises(mc.ConfigRefused):
        mc.read_owner_config(files["owner"])


def test_a_json_bomb_of_nesting_is_refused_not_a_crash(files):
    for depth in (500, 5000, 100_000):
        files["owner"].write_bytes(b"[" * depth + b"]" * depth)
        with pytest.raises(mc.ConfigRefused):
            mc.read_owner_config(files["owner"])
        files["committed"].write_bytes(b'{"models":' + b"[" * depth + b"]" * depth + b"}")
        with pytest.raises(mc.ConfigRefused):
            mc.read_committed(files["committed"])
        files["rows"].write_bytes(b'{"rows":' + b"[" * depth + b"]" * depth + b"}")
        with pytest.raises(mc.ConfigRefused):
            mc.read_rows(files["rows"])


def test_a_bom_or_bad_utf8_is_refused(files):
    for data in (b"\xef\xbb\xbf" + files["owner"].read_bytes(), b"\xff\xfe{}", b"\x00" * 10):
        files["owner"].write_bytes(data)
        with pytest.raises(mc.ConfigRefused):
            mc.read_owner_config(files["owner"])
    for data in (b"\xef\xbb\xbf" + files["committed"].read_bytes(), b"\xff{}"):
        files["committed"].write_bytes(data)
        with pytest.raises(mc.ConfigRefused):
            mc.read_committed(files["committed"])


@pytest.mark.parametrize(
    "key", ["a:b", "a/b", "a b", "", "..", "a\n", "é", "a" * 65, "-a", ".a", "fake", "Aа", "a\x00"]
)
def test_a_bad_model_key_in_the_owner_file_refuses_the_file(files, key):
    entry = json.loads(files["owner"].read_text())[KEY]
    files["owner"].write_text(json.dumps({key: entry}))
    with pytest.raises(mc.ConfigRefused):
        mc.read_owner_config(files["owner"])


@pytest.mark.parametrize("field", sorted(mc.COMMITTED_ONLY))
def test_a_committed_only_field_in_the_owner_file_refuses_the_file(files, field):
    entry = json.loads(files["owner"].read_text())[KEY]
    entry[field] = "us.x.y-v1:0" if field == "profile_id" else 1.0
    files["owner"].write_text(json.dumps({KEY: entry}))
    with pytest.raises(mc.ConfigRefused):
        mc.read_owner_config(files["owner"])


@pytest.mark.parametrize(
    "bad", [0, -1, 1000.0001, 10**400, float("nan"), float("inf"), True, False, "1", None, [1], {}]
)
def test_a_bad_max_usd_refuses_the_file(files, bad):
    entry = json.loads(files["owner"].read_text())[KEY]
    entry["max_usd"] = bad
    files["owner"].write_text(json.dumps({KEY: entry}, allow_nan=True))
    with pytest.raises(mc.ConfigRefused):
        mc.read_owner_config(files["owner"])


@pytest.mark.parametrize(
    ("region", "reason", "confirmed"),
    [
        ("ca-central-1", "canada_not_confirmed", True),
        ("ca-central-1", "canada_source_confirmed", False),
        ("ca-central-1", "canada_source_refused", True),
        ("us-east-1", "canada_source_confirmed", False),
        ("us-east-1", "canada_not_confirmed", True),
        ("us-west-2", "canada_not_confirmed", False),
        ("us-east-1 ", "canada_not_confirmed", False),
        ("US-EAST-1", "canada_not_confirmed", False),
        ("ca-central-1\n", "canada_source_confirmed", True),
        ("us-east-1", "canada_not_confirmed", 0),
        ("us-east-1", "canada_not_confirmed", "false"),
        ("us-east-1", ["canada_not_confirmed"], False),
    ],
)
def test_a_bad_region_or_reason_refuses_the_file(files, region, reason, confirmed):
    entry = json.loads(files["owner"].read_text())[KEY]
    entry.update(source_region=region, region_reason=reason, canada_confirmed=confirmed)
    files["owner"].write_text(json.dumps({KEY: entry}))
    with pytest.raises(mc.ConfigRefused):
        mc.read_owner_config(files["owner"])


# ---- profile id probes ------------------------------------------------------------------------

SEPARATORS = list(".-_:") + [" ", "/", "\\", "\n", "\t", "+", "=", "%", " ", "․", "．"]


@pytest.mark.parametrize("sep", SEPARATORS)
def test_an_account_number_split_by_one_separator_is_refused(sep):
    for cut in range(1, 12):
        digits = "123456789012"
        with pytest.raises(mc.ConfigRefused):
            mc.check_profile("us.x." + digits[:cut] + sep + digits[cut:])


@pytest.mark.parametrize(
    "profile",
    [
        "us.123456789012",
        "us.x.123456789012",
        "us.x.1234567890123456",
        "US.x.y",
        "Us.x.y",
        "us.x.y\n",
        "us.x.y ",
        " us.x.y",
        "us.x.y\x00",
        "us.%31%32%33%34%35%36%37%38%39%30%31%32",
        "us.１２３４５６７８９０１２",
        "us.١٢٣٤٥٦٧٨٩١٢٣",
        "global.x.y-v1:0",
        "arn:aws:bedrock:us-east-1:123:inference-profile/us.x",
        "us.arn:x",
        "us.ARN:x",
        "us.",
        "us",
        "",
        None,
        1,
        True,
        ["us.x"],
        "us." + "a" * 121,
        "eu.x.y",
        "us.x/y",
        "us.x y",
        "us.é",
        "us.x​.y",
        "us.x.y-v1:0\n",
    ],
)
def test_a_bad_profile_id_is_refused(profile):
    with pytest.raises(mc.ConfigRefused):
        mc.check_profile(profile)


@pytest.mark.parametrize("profile", ["us.123456..123456", "us.123456a123456", "us.1234567b89012"])
@pytest.mark.xfail(
    strict=True,
    reason="BUG-5: the 12-digit rule chains digit runs through ONE separator only; two separators "
    "or a letter between the runs hide a 12-digit account number in a profile id",
)
def test_an_account_number_hidden_with_two_separators_or_a_letter_is_refused(profile):
    with pytest.raises(mc.ConfigRefused):
        mc.check_profile(profile)


@pytest.mark.parametrize("profile", ["us.anthropic.claude-haiku-4-5-20251001-v1:0", "us.amazon.ergo-1-v1:0"])
def test_a_realistic_profile_id_is_accepted(profile):
    assert mc.check_profile(profile) == profile


@pytest.mark.xfail(
    strict=True,
    reason="BUG-6: read_committed does not type-check `label` (or eval_status, eval_row): a "
    "dict or number label loads and is served by the models route",
)
@pytest.mark.parametrize("label", [{"a": [1]}, 123, ["x"], None, True])
def test_a_committed_label_that_is_not_text_is_refused(files, label):
    data = json.loads(files["committed"].read_text())
    data["models"][0]["label"] = label
    files["committed"].write_text(json.dumps(data))
    with pytest.raises(mc.ConfigRefused):
        mc.read_committed(files["committed"])


def test_a_duplicate_model_id_or_a_reserved_id_refuses_the_catalog(files):
    data = json.loads(files["committed"].read_text())
    data["models"].append(dict(data["models"][0]))
    files["committed"].write_text(json.dumps(data))
    with pytest.raises(mc.ConfigRefused):
        mc.read_committed(files["committed"])
    data["models"] = [dict(data["models"][0], id="fake")]
    files["committed"].write_text(json.dumps(data))
    with pytest.raises(mc.ConfigRefused):
        mc.read_committed(files["committed"])
