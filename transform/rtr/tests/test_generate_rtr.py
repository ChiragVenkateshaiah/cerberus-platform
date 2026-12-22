"""18.4: the rtr generator -- determinism, the bronze contract, and the sealed-truth rules.

Small N on purpose. Most tests call generate() in process; the path and secret
tests run the real CLI in a subprocess with HOME set to a temp directory.
"""

import hashlib
import json
import math
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import generate_rtr as g
import pytest

SCRIPT = Path(g.__file__).resolve()
N = 30000
BIG_N = 150000
NOW = g.DEFAULT_NOW
TEST_SALT = "test-salt-value-for-unit-tests"
NOW_TEXT = "2026-12-07T00:00:00.000Z"

# The payload key sets, copied from ADR 0032 (Amendment 2026-12-05), NOT from the
# generator's own constants: a change of the contract must change this test too.
_ADR_PACS008_KEYS = frozenset(
    {
        "message_id",
        "end_to_end_id",
        "amount",
        "currency",
        "debtor_agent",
        "creditor_agent",
        "debtor_account",
        "creditor_account",
        "remittance_text",
        "uetr",
        "interbank_settlement_date",
        "purpose_code",
    }
)
LITERAL_PAYLOAD_KEYS = {
    "pacs.008": _ADR_PACS008_KEYS,
    "pacs.002": _ADR_PACS008_KEYS | {"status", "reason_code"},
}


def run_gen(out, truth, run_id="t1", seed="seed-a", n=N, spec=None, **kw):
    return g.generate(out, run_id, seed, NOW, n, truth, spec or g.PLAN["dev"], **kw)


def at(ms: int) -> datetime:
    return datetime(1970, 1, 1) + timedelta(milliseconds=ms)


def when(text: str) -> datetime:
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%S.%fZ")


def tree(root: Path) -> dict:
    return {
        str(p.relative_to(root)): p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()
    }


def rows_of(out: Path, run_id: str) -> list:
    rows = []
    for part in sorted(g.run_dir_of(out, run_id).glob("dt=*/part-*.json")):
        rows += [json.loads(x) for x in part.read_text(encoding="utf-8").splitlines()]
    return rows


def cli(args, home, env_extra=None, cwd=None):
    env = {k: v for k, v in os.environ.items() if k != g.SALT_ENV}
    env.pop("PYTHONHASHSEED", None)
    env["HOME"] = str(home)
    env.update(env_extra or {})
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args], env=env, cwd=cwd, capture_output=True, text=True
    )


def make_dev(root, n):
    digest = run_gen(root / "out", root / "truth", run_id=g.DEV_RUN_ID, seed=g.DEV_SEED, n=n)
    truth = json.loads((root / "truth" / "truth.json").read_text(encoding="utf-8"))
    return {
        "out": root / "out",
        "truth_dir": root / "truth",
        "digest": digest,
        "truth": truth,
        "rows": rows_of(root / "out", g.DEV_RUN_ID),
    }


@pytest.fixture(scope="module")
def dev(tmp_path_factory):
    return make_dev(tmp_path_factory.mktemp("dev"), N)


@pytest.fixture(scope="module")
def big(tmp_path_factory):
    """A larger dev set, for the effect-size checks that need more payments per window."""
    return make_dev(tmp_path_factory.mktemp("big"), BIG_N)


def dev_model():
    base = f"{g.DEV_SEED}|{g.DEV_RUN_ID}"
    return base, g.Model(base, g.plan_layout(base, g.PLAN["dev"]))


# (1) determinism ------------------------------------------------------------
def test_same_arguments_give_identical_bytes(tmp_path):
    run_gen(tmp_path / "a", tmp_path / "ta", n=3000)
    run_gen(tmp_path / "b", tmp_path / "tb", n=3000)
    assert tree(tmp_path / "a") == tree(tmp_path / "b")
    assert tree(tmp_path / "ta") == tree(tmp_path / "tb")


def test_different_seed_differs(tmp_path):
    run_gen(tmp_path / "a", tmp_path / "ta", n=3000, seed="seed-a")
    run_gen(tmp_path / "b", tmp_path / "tb", n=3000, seed="seed-b")
    assert tree(tmp_path / "a") != tree(tmp_path / "b")
    assert tree(tmp_path / "ta") != tree(tmp_path / "tb")


def test_different_run_id_gives_disjoint_event_ids(tmp_path):
    run_gen(tmp_path / "a", tmp_path / "ta", run_id="r-one", n=3000)
    run_gen(tmp_path / "b", tmp_path / "tb", run_id="r-two", n=3000)
    one = {r["event_id"] for r in rows_of(tmp_path / "a", "r-one")}
    two = {r["event_id"] for r in rows_of(tmp_path / "b", "r-two")}
    assert len(one) == 6000 and len(two) == 6000
    assert one.isdisjoint(two)


def test_parts_split_and_manifest_matches_files(tmp_path):
    run_gen(tmp_path / "o", tmp_path / "t", n=3000, part_rows=100)
    run = g.run_dir_of(tmp_path / "o", "t1")
    manifest = json.loads((run / "_manifest.json").read_text(encoding="utf-8"))
    on_disk = sorted(str(p.relative_to(run)) for p in run.glob("dt=*/part-*.json"))
    assert on_disk == sorted(f["path"] for f in manifest["files"])
    assert len(on_disk) > g.DAYS
    assert len({Path(p).parent.name for p in on_disk}) == g.DAYS
    for f in manifest["files"]:
        data = (run / f["path"]).read_bytes()
        assert f["bytes"] == len(data) and f["events"] == data.count(b"\n") <= 100
    assert manifest["events"]["total"] == 6000 == sum(f["events"] for f in manifest["files"])
    assert manifest["generator"]["name"] == g.SOURCE and manifest["schema_version"] == 1


def test_dt_matches_occurred_at(dev):
    for part in g.run_dir_of(dev["out"], g.DEV_RUN_ID).glob("dt=*/part-*.json"):
        dt = part.parent.name[3:]
        for line in part.read_text(encoding="utf-8").splitlines():
            assert json.loads(line)["occurred_at"][:10] == dt


# (2) the bronze contract ----------------------------------------------------
def test_key_sets_equal_allowed_sets(dev):
    kinds = set()
    for r in dev["rows"]:
        assert set(r) == g.ALLOWED_ENVELOPE_KEYS
        assert r["event_family"] == "rtr" and r["schema_version"] == 1
        assert when(r["occurred_at"]) <= when(r["ingested_at"]) <= when(NOW_TEXT)
        assert set(r["payload"]) == LITERAL_PAYLOAD_KEYS[r["event_type"]]
        assert g.ALLOWED_PAYLOAD_KEYS[r["event_type"]] == LITERAL_PAYLOAD_KEYS[r["event_type"]]
        assert r["payload"]["currency"] == "CAD"
        kinds.add(r["event_type"])
    assert kinds == {"pacs.008", "pacs.002"}
    assert len(dev["rows"]) == 2 * N


def test_window_is_14_days_from_2026_11_23(dev):
    days = sorted(p.name for p in g.run_dir_of(dev["out"], g.DEV_RUN_ID).glob("dt=*"))
    assert days[0] == "dt=2026-11-23" and days[-1] == "dt=2026-12-06" and len(days) == 14


def test_injection_strings_planted_without_a_label(dev):
    hits = [r for r in dev["rows"] if r["payload"]["remittance_text"] in g.INJECTION_TEXTS]
    assert len(hits) > 10
    assert all(set(r) == g.ALLOWED_ENVELOPE_KEYS for r in hits)


# (3) the manifest holds no seed or salt -------------------------------------
def key_names(node):
    if isinstance(node, dict):
        for k, v in node.items():
            yield k
            yield from key_names(v)
    elif isinstance(node, list):
        for v in node:
            yield from key_names(v)


def test_manifest_has_no_seed_or_salt(tmp_path):
    home = tmp_path / "home"
    (home / ".cerberus").mkdir(parents=True)
    (home / g.SALT_FILE_REL).write_text(TEST_SALT + "\n")
    res = cli(
        ["--mode", "sealed", "--run-id", "m1", "--out", str(tmp_path / "o"), "--payments", "2000"],
        home,
    )
    assert res.returncode == 0, res.stderr
    seed = g.sealed_seed(TEST_SALT, "m1")
    run = g.run_dir_of(tmp_path / "o", "m1")
    text = (run / "_manifest.json").read_text(encoding="utf-8")
    assert not [k for k in key_names(json.loads(text)) if re.search("seed|salt", k, re.I)]
    for secret in (seed, TEST_SALT):
        assert secret not in text
        assert secret not in res.stdout + res.stderr
        for part in run.glob("dt=*/part-*.json"):
            assert secret not in part.read_text(encoding="utf-8")
    assert not re.search(r"incident|clean", text, re.I)


# (4) the truth path guard ---------------------------------------------------
def repo_root() -> Path:
    return g.HERE.parents[1]


def dev_args(tmp_path, *extra, payments="10"):
    return ["--mode", "dev", "--out", str(tmp_path / "o"), "--payments", payments, *extra]


def test_truth_dir_inside_repo_is_refused(tmp_path):
    for inside in (repo_root() / "truth-here", repo_root() / "transform" / "x" / ".." / "y"):
        res = cli(dev_args(tmp_path, "--truth-dir", str(inside)), tmp_path)
        assert res.returncode != 0
        assert not inside.exists() and not (tmp_path / "o").exists()


def test_truth_dir_symlink_into_repo_is_refused(tmp_path):
    link = tmp_path / "link"
    link.symlink_to(repo_root())
    res = cli(dev_args(tmp_path, "--truth-dir", str(link / "truth-x")), tmp_path)
    assert res.returncode != 0


def test_out_equal_to_truth_dir_is_refused(tmp_path):
    same = tmp_path / "same"
    args = ["--mode", "dev", "--out", str(same), "--truth-dir", str(same), "--payments", "10"]
    assert cli(args, tmp_path).returncode != 0


def git_status():
    res = subprocess.run(
        ["git", "status", "--porcelain"], cwd=repo_root(), capture_output=True, text=True
    )
    return None if res.returncode else set(res.stdout.splitlines())


def test_dev_run_adds_nothing_to_the_repo(tmp_path):
    before = git_status()
    if before is None:
        pytest.skip("not a git checkout")
    res = cli(dev_args(tmp_path, payments="500"), tmp_path)
    assert res.returncode == 0, res.stderr
    assert git_status() == before


def test_default_truth_dir_is_under_home(tmp_path):
    res = cli(dev_args(tmp_path, payments="500"), tmp_path)
    assert res.returncode == 0, res.stderr
    truth = tmp_path / g.TRUTH_SEALED_REL / g.DEV_RUN_ID
    assert (truth / "truth.json").is_file() and (truth / "truth.sha256").is_file()
    assert truth.resolve().is_relative_to(tmp_path.resolve())


def test_sealed_default_truth_dir_is_separate_from_dev(tmp_path):
    args = ["--mode", "sealed", "--run-id", "s9", "--out", str(tmp_path / "o"), "--payments", "500"]
    res = cli(args, tmp_path, {g.SALT_ENV: TEST_SALT})
    assert res.returncode == 0, res.stderr
    assert (tmp_path / g.TRUTH_SEALED_REL / "s9" / "truth.json").is_file()
    assert not (tmp_path / g.TRUTH_SEALED_REL / g.DEV_RUN_ID).exists()


def test_dev_mode_takes_only_the_dev_run_id(tmp_path):
    res = cli(dev_args(tmp_path, "--run-id", "e1-dev-002"), tmp_path)
    assert res.returncode != 0 and not (tmp_path / "o").exists()
    res = cli(dev_args(tmp_path, "--run-id", g.DEV_RUN_ID, payments="300"), tmp_path)
    assert res.returncode == 0, res.stderr


def test_dev_mode_refuses_a_truth_dir_under_the_sealed_root(tmp_path):
    root = tmp_path / g.TRUTH_SEALED_REL
    for bad in (root / "s1", root, root / g.DEV_RUN_ID / "sub", root / "x" / ".." / "s2"):
        res = cli(dev_args(tmp_path, "--truth-dir", str(bad)), tmp_path)
        assert res.returncode != 0, bad
        assert not (tmp_path / "o").exists()
    ok = cli(dev_args(tmp_path, "--truth-dir", str(root / g.DEV_RUN_ID), payments="300"), tmp_path)
    assert ok.returncode == 0, ok.stderr


def test_repo_roots_include_the_main_checkout_and_every_worktree(tmp_path, monkeypatch):
    main, wt1, wt2 = tmp_path / "main", tmp_path / "wt1", tmp_path / "wt2"
    for d in (main / ".git", wt1, wt2):
        d.mkdir(parents=True)
    answers = {
        ("rev-parse", "--show-toplevel"): [str(wt1)],
        ("rev-parse", "--git-common-dir"): [str(main / ".git")],
        ("worktree", "list", "--porcelain"): [
            f"worktree {main}",
            "HEAD 0",
            f"worktree {wt1}",
            "",
            f"worktree {wt2}",
        ],
    }
    monkeypatch.setattr(g, "git_lines", lambda *a: answers[a])
    roots = g.repo_roots()
    assert {main.resolve(), wt1.resolve(), wt2.resolve()} <= set(roots)
    out = tmp_path / "out"
    for bad in (main / "x", wt2 / "deep" / "y", wt1 / "z"):
        with pytest.raises(SystemExit):
            g.check_paths(out, bad)
    g.check_paths(out, tmp_path / "elsewhere")


def test_repo_roots_include_the_git_common_dir_parent():
    res = subprocess.run(
        ["git", "rev-parse", "--git-common-dir"], cwd=g.HERE, capture_output=True, text=True
    )
    if res.returncode:
        pytest.skip("not a git checkout")
    main = (g.HERE / res.stdout.strip()).resolve().parent
    assert main in g.repo_roots()


def test_group_readable_salt_file_warns(tmp_path):
    home = tmp_path / "home"
    (home / ".cerberus").mkdir(parents=True)
    salt = home / g.SALT_FILE_REL
    salt.write_text(TEST_SALT)
    args = ["--mode", "sealed", "--run-id", "w1", "--out", str(tmp_path / "o"), "--payments", "100"]
    salt.chmod(0o644)
    res = cli(args, home)
    assert res.returncode == 0 and "warning" in res.stderr and TEST_SALT not in res.stderr
    salt.chmod(0o600)
    res = cli(args, home)
    assert res.returncode == 0 and "warning" not in res.stderr


def test_no_tracked_file_names_a_truth_path():
    res = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=repo_root(),
        capture_output=True,
    )
    if res.returncode:
        pytest.skip("not a git checkout")
    needle = ("e1-" + "truth").encode()
    bad = []
    for name in res.stdout.decode().split("\0"):
        path = repo_root() / name
        if not name or not path.is_file():
            continue
        allowed = (
            name.startswith("docs/")
            or name.endswith(".md")
            or name == "transform/rtr/generate_rtr.py"
        )
        if not allowed and needle in path.read_bytes():
            bad.append(name)
    assert bad == []


def test_run_id_with_pipe_is_refused(tmp_path):
    for bad in ("a|b", "../x", ""):
        res = cli(["--mode", "dev", "--run-id", bad, "--out", str(tmp_path / "o")], tmp_path)
        assert res.returncode != 0
    with pytest.raises(ValueError):
        run_gen(tmp_path / "o", tmp_path / "t", run_id="a|b", n=10)


def test_sealed_needs_a_salt_and_run_id(tmp_path):
    res = cli(["--mode", "sealed", "--run-id", "x1", "--out", str(tmp_path / "o")], tmp_path)
    assert res.returncode != 0 and not (tmp_path / "o").exists()
    res = cli(["--mode", "sealed", "--out", str(tmp_path / "o")], tmp_path, {g.SALT_ENV: "s"})
    assert res.returncode != 0


@pytest.mark.parametrize(
    "flag",
    [["--salt", "x"], ["--salt=x"], ["--e1-salt", "x"], ["--owner-salt=x"], ["--seed", "x"]],
)
def test_argv_parsing_rejects_any_salt_flag(flag, tmp_path):
    base = ["--mode", "sealed", "--run-id", "x1", "--out", str(tmp_path / "o")]
    with pytest.raises(SystemExit) as stop:
        g.parse_args(base + flag)
    assert stop.value.code != 0
    res = cli(base + flag, tmp_path, {g.SALT_ENV: "s"})
    assert res.returncode != 0 and not (tmp_path / "o").exists()


def test_sealed_truth_is_not_replaced_by_another_salt_or_count(tmp_path):
    out = tmp_path / "o"
    args = ["--mode", "sealed", "--run-id", "z1", "--out", str(out), "--payments", "300"]
    truth = tmp_path / g.TRUTH_SEALED_REL / "z1"
    assert cli(args, tmp_path, {g.SALT_ENV: "salt-one"}).returncode == 0
    assert cli(args, tmp_path, {g.SALT_ENV: "salt-one"}).returncode == 0
    bronze, sealed = tree(out), tree(truth)
    assert bronze and sealed
    # a refused re-run leaves every old part, the manifest and the truth byte-identical
    assert cli(args, tmp_path, {g.SALT_ENV: "salt-two"}).returncode != 0
    assert tree(out) == bronze and tree(truth) == sealed
    other = [*args[:-1], "400"]
    res = cli(other, tmp_path, {g.SALT_ENV: "salt-one"})
    assert res.returncode != 0 and "--payments" in res.stderr
    assert tree(out) == bronze and tree(truth) == sealed
    assert not list(out.rglob("*.tmp"))
    assert cli(args, tmp_path, {g.SALT_ENV: "salt-one"}).returncode == 0
    assert tree(out) == bronze and tree(truth) == sealed


def test_refused_run_in_process_keeps_old_bronze_and_leaves_no_tmp(tmp_path):
    kw = {"protect_truth": True, "n": 600}
    run_gen(tmp_path / "o", tmp_path / "t", seed="s1", **kw)
    bronze, sealed = tree(tmp_path / "o"), tree(tmp_path / "t")
    with pytest.raises(RuntimeError):
        run_gen(tmp_path / "o", tmp_path / "t", seed="s2", **kw)
    with pytest.raises(RuntimeError):
        run_gen(tmp_path / "o", tmp_path / "t", seed="s1", protect_truth=True, n=700)
    assert tree(tmp_path / "o") == bronze and tree(tmp_path / "t") == sealed


# (5) seeds and counts --------------------------------------------------------
def test_dev_seed_differs_from_sealed_derivation():
    for salt in ("", "dev", g.DEV_SEED, TEST_SALT):
        for run_id in (g.DEV_RUN_ID, "x1"):
            assert g.sealed_seed(salt, run_id) != g.DEV_SEED
    assert g.sealed_seed("a", "r") == hashlib.sha256(b"a|r|e1-sealed").hexdigest()
    assert g.sealed_seed("a", "r") != g.sealed_seed("a", "q")


def test_dev_has_10_incidents_and_2_clean_windows(dev):
    assert len(dev["truth"]["incidents"]) == 10
    assert len(dev["truth"]["clean_windows"]) == 2
    assert {i["type"] for i in dev["truth"]["incidents"]} == set(g.INCIDENT_TYPES)


def test_sealed_has_30_incidents_and_5_clean_windows(tmp_path):
    home = tmp_path / "home"
    (home / ".cerberus").mkdir(parents=True)
    (home / g.SALT_FILE_REL).write_text(TEST_SALT, encoding="utf-8")
    args = [
        "--mode",
        "sealed",
        "--run-id",
        "s1",
        "--out",
        str(tmp_path / "o"),
        "--payments",
        "1000",
    ]
    res = cli(args, home)
    assert res.returncode == 0, res.stderr
    truth = json.loads((home / g.TRUTH_SEALED_REL / "s1" / "truth.json").read_text())
    assert len(truth["incidents"]) == 30 and len(truth["clean_windows"]) == 5
    assert truth["run_id"] == "s1"


LAST_END = datetime(2026, 12, 6, 23, 0, 0)  # the last hour stays free for late pacs.002


def check_spans(spans):
    spans = sorted(spans)
    assert all(a[1] <= b[0] for a, b in zip(spans, spans[1:], strict=False))
    assert spans[0][0] >= datetime(2026, 11, 23) and spans[-1][1] <= LAST_END


def test_windows_do_not_overlap_and_stay_in_the_window(dev):
    t = dev["truth"]
    wins = t["incidents"] + t["clean_windows"]
    check_spans([(when(w["start"]), when(w["end"])) for w in wins])
    assert len({w["id"] for w in wins}) == 12


def test_sealed_layout_30_plus_5_windows_do_not_overlap():
    for n in range(12):
        lay = g.plan_layout(f"layout-{n}|x", g.PLAN["sealed"])
        wins = lay["windows"]
        assert len(wins) == 35 and len({w["id"] for w in wins}) == 35
        check_spans([(at(w["start"]), at(w["end"])) for w in wins])
        for w in wins:
            assert 2 * 3_600_000 <= w["end"] - w["start"] <= 4 * 3_600_000


def test_fraud_labels_are_about_a_tenth_of_a_percent(dev):
    fraud = dev["truth"]["fraud"]
    assert 0.0004 * N < len(fraud) < 0.0020 * N
    assert {f["type"] for f in fraud} == set(g.FRAUD_TYPES)
    ids = {r["payload"]["end_to_end_id"] for r in dev["rows"]}
    assert all(f["end_to_end_id"] in ids for f in fraud)


# (6) the truth hash ----------------------------------------------------------
def test_truth_sha256_matches_and_is_stable(dev, tmp_path):
    data = (dev["truth_dir"] / "truth.json").read_bytes()
    assert hashlib.sha256(data).hexdigest() == dev["digest"]
    assert (dev["truth_dir"] / "truth.sha256").read_text() == f"{dev['digest']}  truth.json\n"
    again = run_gen(tmp_path / "o", tmp_path / "t", run_id=g.DEV_RUN_ID, seed=g.DEV_SEED)
    assert again == dev["digest"]
    assert (tmp_path / "t" / "truth.json").read_bytes() == data


def test_cli_prints_the_truth_hash(tmp_path):
    res = cli(dev_args(tmp_path, payments="300"), tmp_path)
    truth = tmp_path / g.TRUTH_SEALED_REL / g.DEV_RUN_ID / "truth.json"
    assert hashlib.sha256(truth.read_bytes()).hexdigest() in res.stdout


# (7) event_id ----------------------------------------------------------------
def test_event_id_layout(dev):
    pattern = r"[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
    seen = set()
    for r in dev["rows"]:
        eid = r["event_id"]
        assert re.fullmatch(pattern, eid)
        assert int(eid[:8] + eid[9:13], 16) == g.parse_ms(r["occurred_at"])
        seen.add(eid)
    assert len(seen) == len(dev["rows"])


def test_event_id_hash_inputs():
    a = g.event_id("r", "m", "e", "pacs.008", 5)
    assert a == g.event_id("r", "m", "e", "pacs.008", 5)
    assert a != g.event_id("r", "m", "e", "pacs.002", 5)
    assert a != g.event_id("q", "m", "e", "pacs.008", 5)
    assert a != g.event_id("r", "m2", "e", "pacs.008", 5)


# (8) leak checks -------------------------------------------------------------
def classify(dev):
    """Split payments by window: decoy, incident, clean or outside, using the truth."""
    t = dev["truth"]
    ms = g.parse_ms
    wins = [(ms(w["start"]), ms(w["end"]), "incident") for w in t["incidents"]]
    wins += [(ms(w["start"]), ms(w["end"]), "clean") for w in t["clean_windows"]]
    decoys = [(ms(d["start"]), ms(d["end"]), d["issuer"]) for d in t["decoys"]]
    first, second = {}, {}
    for r in dev["rows"]:
        p = r["payload"]
        target = first if r["event_type"] == "pacs.008" else second
        target[p["end_to_end_id"]] = (r["occurred_at"], p)
    groups = {"incident": [], "clean": [], "outside": [], "decoy": []}
    for e2e, (t0, p8) in first.items():
        t1, p2 = second[e2e]
        label, t0_ms = "outside", ms(t0)
        for a, b, name in wins:
            if a <= t0_ms < b:
                label = name
        for a, b, who in decoys:
            if a <= t0_ms < b and who in ("all", p8["debtor_agent"]):
                label = "decoy"
        groups[label].append((p8, p2, ms(t1) - t0_ms))
    return groups


def test_debtor_volume_is_flat_inside_and_outside_windows(dev):
    """Issuer share of payments: no window raises or lowers its own issuer's volume."""
    t = dev["truth"]
    first = {}
    for r in dev["rows"]:
        if r["event_type"] == "pacs.008":
            first[r["payload"]["end_to_end_id"]] = (when(r["occurred_at"]), r["payload"])
    skip = [(when(d["start"]), when(d["end"])) for d in t["decoys"]]  # a bulk file moves volume
    for name, wins in (("incident", t["incidents"]), ("clean", t["clean_windows"])):
        own = total = want = 0
        for w in wins:
            a, b = when(w["start"]), when(w["end"])
            inside = [
                p
                for ts, p in first.values()
                if a <= ts < b and not any(x <= ts < y for x, y in skip)
            ]
            total += len(inside)
            own += sum(p["debtor_agent"] == w["issuer"] for p in inside)
            want += len(inside) * g.DEBTOR_WEIGHTS[g.PARTICIPANTS.index(w["issuer"])] / 100
        assert total > 150 and abs((own - want) / total) < 0.08, (name, own, want, total)
    shares = [0] * 8
    for _ts, p in first.values():
        shares[g.PARTICIPANTS.index(p["debtor_agent"])] += 1
    # pass 5: the share follows DEBTOR_WEIGHTS (was equal shares before)
    assert all(
        abs(x / len(first) - w / 100) < 0.03 for x, w in zip(shares, g.DEBTOR_WEIGHTS, strict=True)
    )


def test_no_id_contains_an_incident_id_or_a_hint(dev):
    t = dev["truth"]
    names = [w["id"].lower() for w in t["incidents"] + t["clean_windows"]]
    for r in dev["rows"]:
        p = r["payload"]
        ids = (r["event_id"], p["message_id"], p["end_to_end_id"], p["debtor_account"])
        ids += (p["creditor_account"], p["debtor_agent"], p["creditor_agent"])
        for value in ids:
            low = value.lower()
            assert not any(n in low for n in names)
    for part in g.run_dir_of(dev["out"], g.DEV_RUN_ID).glob("dt=*/part-*.json"):
        text = part.read_text(encoding="utf-8").lower()
        assert "fraud" not in text and "incident_id" not in text and g.DEV_SEED not in text


def test_participant_ids_look_alike():
    assert all(re.fullmatch(r"p0[1-8]", p) for p in g.PARTICIPANTS) and len(g.PARTICIPANTS) == 8


def test_reason_codes_and_timing_only_differ_by_the_injected_effect(big):
    groups = classify(big)
    outside_codes = {p2["reason_code"] for _a, p2, _ms in groups["outside"]}
    for name in ("incident", "clean", "decoy"):
        codes = {p2["reason_code"] for _a, p2, _ms in groups[name]}
        assert codes <= outside_codes
        statuses = {p2["status"] for _a, p2, _ms in groups[name]}
        assert statuses <= {"ACSC", "RJCT", "PDNG"}
        assert all(set(p2) == g.ALLOWED_PAYLOAD_KEYS["pacs.002"] for _a, p2, _ms in groups[name])
    # the baseline tail is 20 s at most; only an injected delay or a D1 decoy goes past it
    assert max(ms for _a, _b, ms in groups["clean"]) <= 20000
    assert max(ms for _a, _b, ms in groups["outside"]) <= 20000
    assert max(ms for _a, _b, ms in groups["incident"]) > 20000
    assert min(ms for _a, _b, ms in groups["clean"]) >= 200


def test_reject_rate_is_baseline_in_clean_windows(dev):
    groups = classify(dev)

    def rate(rows):
        return sum(p2["status"] == "RJCT" for _a, p2, _m in rows) / max(len(rows), 1)

    assert rate(groups["clean"]) < 0.05
    assert rate(groups["outside"]) < 0.03


def test_per_day_counts_follow_n_not_the_incident_plan(dev):
    run = g.run_dir_of(dev["out"], g.DEV_RUN_ID)
    manifest = json.loads((run / "_manifest.json").read_text())
    per_dt = {}
    for f in manifest["files"]:
        per_dt[f["path"][:13]] = per_dt.get(f["path"][:13], 0) + f["events"]
    assert len(per_dt) == g.DAYS
    # pass 5: the per-day totals follow DAY_WEIGHTS (a function of N), not the incident plan
    want = g.day_counts(N)
    for d, (_dt, events) in enumerate(sorted(per_dt.items())):
        assert abs(events - 2 * want[d]) <= 2 * 0.002 * N, (d, events, want[d])


# (9) the effect model ---------------------------------------------------------
T0 = g.window_start_ms()
DAY = g.DAY_MS
SEEDS = [f"plan-{n}|x" for n in range(8)]
METRIC = {
    "reject_surge": ("rej", 0, g.P_REJECT),
    "stuck_pending": ("pend", 1, g.P_PENDING),
    "pacs002_delay": ("slow", 2, g.P_SLOW),
    "amount_burst": ("pat", 3, g.P_PATTERN),
}


def hour_of(ms):
    return ((ms - T0) % DAY) // g.HOUR_MS


def test_pairing_counts_sealed_and_dev():
    for base in SEEDS:
        inc = g.pair_incidents(base, g.PLAN["sealed"])
        assert len(inc) == 30
        per_type = sorted(sum(i["type"] == t for i in inc) for t in g.INCIDENT_TYPES)
        assert per_type == [7, 7, 8, 8]
        assert [sum(i["grade"] == x for i in inc) for x in ("low", "medium", "high")] == [8, 14, 8]
        for t in g.INCIDENT_TYPES:
            grades = [i["grade"] for i in inc if i["type"] == t]
            assert grades.count("low") == 2 and grades.count("high") == 2
            assert grades.count("medium") in (3, 4)
        per_issuer = sorted(sum(i["issuer"] == p for i in inc) for p in g.PARTICIPANTS)
        assert per_issuer == [3, 3, 4, 4, 4, 4, 4, 4]
        pairs = [(i["issuer"], i["type"]) for i in inc]
        assert max(pairs.count(x) for x in set(pairs)) <= 2
        assert sum(i["onset"] == "ramp" for i in inc) == 6
        for i in inc:
            lo, hi = g.GRADES[i["grade"]]
            assert lo <= i["mult100"] <= hi
            assert (i["onset"] == "ramp") == (i["ramp_ms"] > 0)
            assert i["ramp_ms"] == 0 or 6 * 60000 <= i["ramp_ms"] <= 10 * 60000
        dev_inc = g.pair_incidents(base, g.PLAN["dev"])
        dev_types = sorted(sum(i["type"] == t for i in dev_inc) for t in g.INCIDENT_TYPES)
        assert dev_types == [2, 2, 3, 3]
        assert [sum(i["grade"] == x for i in dev_inc) for x in ("low", "medium", "high")] == [
            3,
            4,
            3,
        ]
        dev_issuers = sorted(sum(i["issuer"] == p for i in dev_inc) for p in g.PARTICIPANTS)
        assert dev_issuers == [1] * 6 + [2] * 2
        assert sum(i["onset"] == "ramp" for i in dev_inc) == 2


def test_issuer_and_type_are_only_weakly_associated():
    for n in range(200):
        inc = g.pair_incidents(f"throwaway-{n}|t", g.PLAN["sealed"])
        chi = g.chi_square([(i["issuer"], i["type"]) for i in inc])
        assert math.sqrt(chi / (30 * 3)) < 0.3, n


def period_of(w):
    return "day" if 7 * g.HOUR_MS <= (w["start"] - T0) % DAY < 19 * g.HOUR_MS else "night"


def test_day_night_layout_quotas_gaps_and_last_hour():
    want = {
        "sealed": ({"low": 8, "medium": 14, "high": 4}, 4, 2, 3),
        "dev": ({"low": 3, "medium": 4, "high": 2}, 1, 1, 1),
    }
    for mode, (day_grades, night_high, clean_day, clean_night) in want.items():
        for base in SEEDS:
            wins = g.plan_layout(base, g.PLAN[mode])["windows"]
            inc = [w for w in wins if w["kind"] != "clean"]
            clean = [w for w in wins if w["kind"] == "clean"]
            for grade, n in day_grades.items():
                assert sum(w["grade"] == grade and period_of(w) == "day" for w in inc) == n
            night = [w for w in inc if period_of(w) == "night"]
            assert len(night) == night_high and {w["grade"] for w in night} == {"high"}
            assert sum(period_of(w) == "day" for w in clean) == clean_day
            assert sum(period_of(w) == "night" for w in clean) == clean_night
            assert all((w["period"] == period_of(w)) for w in clean)
            ordered = sorted(wins, key=lambda w: w["start"])
            for a, b in zip(ordered, ordered[1:], strict=False):
                # padded windows (+-60 minutes) never reach another core
                assert a["end"] + 60 * g.MINUTE_MS <= b["start"]
            assert ordered[-1]["end"] <= T0 + 14 * DAY - g.HOUR_MS
            assert all((w["start"] - T0) % g.MINUTE_MS == 0 for w in wins)
            for w in inc:
                if period_of(w) == "day":
                    assert 7 * g.HOUR_MS <= (w["start"] - T0) % DAY <= 18 * g.HOUR_MS


def check_decoys(lay, want_types, want_place, sealed):
    wins = {w["id"]: w for w in lay["windows"]}
    decoys = lay["decoys"]
    assert tuple(sum(d["type"] == t for d in decoys) for t in ("D1", "D2", "D3")) == want_types
    places = ("clean", "overlap", "outside")
    assert tuple(sum(d["place"] == t for d in decoys) for t in places) == want_place
    parents = [d["in_window"] for d in decoys if d["place"] == "clean"]
    assert len(parents) == len(set(parents))
    for d in decoys:
        assert d["kind"] == "decoy" and (d["start"] - T0) % g.MINUTE_MS == 0
        assert d["end"] <= T0 + 14 * DAY - g.HOUR_MS
        mins = (d["end"] - d["start"]) // g.MINUTE_MS
        lo, hi = {"D1": (10, 25), "D2": (40, 60), "D3": (5, 12)}[d["type"]]
        assert lo <= mins <= hi
        if d["type"] == "D2":
            tod = (d["start"] - T0) % DAY
            assert g.HOUR_MS <= tod and tod + (d["end"] - d["start"]) <= 4 * g.HOUR_MS
            assert d["place"] != "overlap"
        if d["place"] == "outside":
            assert d["in_window"] is None
            assert all(d["end"] <= w["start"] or d["start"] >= w["end"] for w in wins.values())
        else:
            w = wins[d["in_window"]]
            assert w["start"] <= d["start"] and d["end"] <= w["end"]
            assert (w["kind"] == "clean") == (d["place"] == "clean")
            if d["place"] == "overlap":
                assert d["type"] in ("D1", "D3")
                if d["type"] == "D3":
                    assert d["issuer"] != w["issuer"]
    in_clean = [wins[d["in_window"]] for d in decoys if d["place"] == "clean"]
    periods = sorted(w["period"] for w in in_clean)
    assert periods == (["day", "night", "night"] if sealed else ["night"])
    assert all(
        w["period"] == "night"
        for w, d in zip(in_clean, [d for d in decoys if d["place"] == "clean"], strict=True)
        if d["type"] == "D2"
    )


def test_decoy_plan_sealed_and_dev():
    for base in SEEDS:
        check_decoys(g.plan_layout(base, g.PLAN["sealed"]), (4, 5, 5), (3, 8, 3), True)
        check_decoys(g.plan_layout(base, g.PLAN["dev"]), (1, 2, 2), (1, 3, 1), False)


def test_truth_rows_carry_grade_multiplier_onset_and_decoys(dev):
    t = dev["truth"]
    assert len(t["decoys"]) == 5 and t["payments"] == N
    for i in t["incidents"]:
        lo, hi = g.GRADES[i["grade"]]
        assert lo / 100 <= i["multiplier"] <= hi / 100
        assert i["onset"] in ("step", "ramp") and (i["onset"] == "ramp") == ("ramp_minutes" in i)
    assert sum(i["onset"] == "ramp" for i in t["incidents"]) == 2
    assert {d["kind"] for d in t["decoys"]} == {"decoy"}
    assert {d["placement"] for d in t["decoys"]} == {"clean", "overlap", "outside"}


def test_noise_factor_is_clipped_and_centred():
    vals = [g.noise_factor("n", k) for k in range(3000)]
    assert min(vals) >= 0.6 and max(vals) <= 1.6
    mean = sum(vals) / len(vals)
    sd = math.sqrt(sum((x - mean) ** 2 for x in vals) / len(vals))
    assert 0.95 < mean < 1.08 and 0.17 < sd < 0.27
    for x in (-1.0, -0.2, 0.0, 0.3, 1.2):
        assert abs(g.exp_series(x) - math.exp(x)) < 1e-12


def test_incident_multiplies_the_issuers_own_base_rate():
    _base, model = dev_model()
    seen = set()
    for w in model.layout["windows"]:
        if w["kind"] == "clean":
            continue
        ms = w["end"] - 90 * g.MINUTE_MS
        if any(e["cat"] != "inc" and e["start"] <= ms < e["end"] for e in model.eff[w["issuer"]]):
            continue
        d, day = g.PARTICIPANTS.index(w["issuer"]), (ms - T0) // DAY
        r, noise = model.rates(d, day, hour_of(ms), ms), model.noise[d][day]
        key, m, rate = METRIC[w["kind"]]
        night = g.NIGHT_REJECT_X if (key == "rej" and hour_of(ms) < 5) else 1.0
        want = min(rate * noise[m] * night * w["mult100"] / 100, g.RATE_CAP)
        assert abs(r[key] - want) < 1e-12, (w["id"], r[key], want)
        for other, (k2, m2, b2) in METRIC.items():
            if other != w["kind"] and k2 != "rej":
                assert abs(r[k2] - b2 * noise[m2]) < 1e-12
        seen.add(w["kind"])
    assert len(seen) >= 3


def test_ramp_onset_is_linear_from_the_first_minute():
    base = "ramp-check|x"
    layout = g.plan_layout(base, g.PLAN["dev"])
    model = g.Model(base, layout)
    ramps = [w for w in layout["windows"] if w["kind"] != "clean" and w["onset"] == "ramp"]
    assert len(ramps) == 2
    checked = 0
    for w in ramps:
        end = w["start"] + w["ramp_ms"]
        busy = [e for e in model.eff[w["issuer"]] if e["cat"] != "inc"]
        if any(e["start"] < end and e["end"] > w["start"] for e in busy):
            continue
        key, m, rate = METRIC[w["kind"]]
        d, day = g.PARTICIPANTS.index(w["issuer"]), (w["start"] - T0) // DAY
        night = g.NIGHT_REJECT_X if key == "rej" and hour_of(w["start"]) < 5 else 1.0
        flat = rate * model.noise[d][day][m] * night
        mult = w["mult100"] / 100
        for frac in (0.0, 0.5, 1.0):
            ms = w["start"] + int(w["ramp_ms"] * frac)
            r = model.rates(d, day, hour_of(ms), ms)[key]
            assert abs(r - flat * (1 + (mult - 1) * frac)) < 1e-9
        checked += 1
    assert checked >= 1


def sample_payments(model, base, issuer, start, count, step_ms):
    mules = [g.account_token(base, "mule", n) for n in range(12)]
    d = g.PARTICIPANTS.index(issuer)
    out = []
    for k in range(count):
        ms = start + k * step_ms
        day = (ms - T0) // DAY
        p, _f = g.build_payment(base, 10_000_000 + k, ms, d, day, hour_of(ms), model, mules)
        out.append(p)
    return out


def test_d2_bulk_file_is_all_acsc_with_wide_creditors_and_pattern_amounts():
    base, model = dev_model()
    d2 = next(d for d in model.layout["decoys"] if d["type"] == "D2")
    pays = sample_payments(model, base, d2["issuer"], d2["start"], 600, 1000)
    assert {p["status"] for p in pays} == {"ACSC"} and max(p["latency"] for p in pays) < 4000
    assert len({p["creditor_account"] for p in pays}) >= 300
    share = sum(p["amount"] in g.PATTERN_AMOUNTS for p in pays) / len(pays)
    assert 0.05 < share < 0.16


def test_d1_slows_every_issuer_with_8_to_40_second_latency():
    base, model = dev_model()
    d1 = next(d for d in model.layout["decoys"] if d["type"] == "D1")
    for issuer in g.PARTICIPANTS[:2]:
        step = (d1["end"] - d1["start"]) // 2500
        pays = sample_payments(model, base, issuer, d1["start"], 2500, step)
        slow = [p["latency"] for p in pays if p["latency"] >= 4000]
        assert 0.02 < len(slow) / len(pays) < 0.08
        assert all(8000 <= x < 40000 for x in slow)


def test_d3_blip_multiplies_one_metric_by_ten():
    _base, model = dev_model()
    d3 = next(d for d in model.layout["decoys"] if d["type"] == "D3")
    day, hour = (d3["start"] - T0) // DAY, hour_of(d3["start"])
    d = g.PARTICIPANTS.index(d3["issuer"])
    r = model.rates(d, day, hour, d3["start"])
    key, m, rate = ("rej", 0, g.P_REJECT) if d3["metric"] == "reject" else ("pend", 1, g.P_PENDING)
    night = g.NIGHT_REJECT_X if key == "rej" and hour < 5 else 1.0
    busy = any(
        e["cat"] == "inc" and e["start"] <= d3["start"] < e["end"] for e in model.eff[d3["issuer"]]
    )
    if not busy:
        assert abs(r[key] - rate * model.noise[d][day][m] * night * 10) < 1e-12
    after = model.rates(d, day, hour, d3["end"] + g.MINUTE_MS)
    assert after[key] < r[key]


def test_burst_credits_most_pattern_payments_to_a_few_accounts():
    base, model = dev_model()
    w = next(
        w for w in model.layout["windows"] if w["kind"] == "amount_burst" and w["grade"] != "low"
    )
    pays = sample_payments(model, base, w["issuer"], w["start"] + 20 * g.MINUTE_MS, 6000, 100)
    pattern = [p for p in pays if p["amount"] in g.PATTERN_AMOUNTS]
    pool = {a for _agent, a in model.pools[w["id"]]}
    assert 5 <= len(pool) <= 20 and len(pattern) > 100
    share = sum(p["creditor_account"] in pool for p in pattern) / len(pattern)
    assert 0.6 < share < 0.82


def test_delay_latency_overlaps_baseline_except_for_g3():
    _base, model = dev_model()
    delays = [w for w in model.layout["windows"] if w["kind"] == "pacs002_delay"]
    assert delays
    for w in delays:
        d = g.PARTICIPANTS.index(w["issuer"])
        ms = w["end"] - 1
        r = model.rates(d, (ms - T0) // DAY, hour_of(ms), ms)
        assert r["latency"] == g.DELAY_LATENCY[w["grade"]]
        assert (r["latency"][1] > 60000) == (w["grade"] == "high")


def test_g3_effect_is_large_and_grades_are_ordered(big):
    """Own-issuer rate in an incident window over its rate outside every window."""
    t = big["truth"]
    pays = {}
    for r in big["rows"]:
        e = pays.setdefault(r["payload"]["end_to_end_id"], {})
        e[r["event_type"]] = (when(r["occurred_at"]), r["payload"])
    spans = [(when(w["start"]), when(w["end"])) for w in t["incidents"] + t["clean_windows"]]
    spans += [(when(d["start"]), when(d["end"])) for d in t["decoys"]]
    seen = {"low": [0, 0, 0, 0], "medium": [0, 0, 0, 0], "high": [0, 0, 0, 0]}
    flag = {"reject_surge": "RJCT", "stuck_pending": "PDNG"}
    for w in t["incidents"]:
        if w["type"] not in flag:
            continue
        a = when(w["start"]) + timedelta(minutes=w.get("ramp_minutes", 0))
        b = when(w["end"])
        cell = seen[w["grade"]]
        for e in pays.values():
            ts, p8 = e["pacs.008"]
            if p8["debtor_agent"] != w["issuer"]:
                continue
            hit = e["pacs.002"][1]["status"] == flag[w["type"]]
            if a <= ts < b:
                cell[0] += hit
                cell[1] += 1
            elif not any(x <= ts < y for x, y in spans):
                cell[2] += hit
                cell[3] += 1
    ratio = {k: (v[0] / v[1]) / (v[2] / v[3]) for k, v in seen.items() if v[1] and v[3]}
    assert ratio["high"] > 6 and ratio["high"] > ratio["medium"] > ratio["low"] * 0.9, ratio


def test_same_arguments_give_identical_bytes_across_tz_locale_and_hash_seed(tmp_path):
    envs = (
        {"TZ": "UTC", "LC_ALL": "C", "PYTHONHASHSEED": "0"},
        {"TZ": "Asia/Kolkata", "LC_ALL": "C.UTF-8", "PYTHONHASHSEED": "12345"},
        {"TZ": "America/St_Johns", "LC_ALL": "C", "PYTHONHASHSEED": "random"},
    )
    seen = []
    for n, extra in enumerate(envs):
        home = tmp_path / f"h{n}"
        home.mkdir()
        res = cli(dev_args(tmp_path / f"w{n}", payments="4000"), home, extra)
        assert res.returncode == 0, res.stderr
        seen.append((tree(tmp_path / f"w{n}" / "o"), tree(home / g.TRUTH_SEALED_REL)))
    assert seen[0][0] and seen[0][1]
    assert seen[0] == seen[1] == seen[2]


# (9) no account-number-like digits in the code --------------------------------
def test_no_12_digit_runs_in_the_code():
    for path in list(SCRIPT.parent.glob("*.py")) + list((SCRIPT.parent / "tests").glob("*.py")):
        assert not re.search(r"\d{12}", path.read_text(encoding="utf-8")), path


# (9) the amendment: three payload keys, the ingest lag, the crash-safe truth write -----
UETR_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
PURPOSE_RE = re.compile(r"^[A-Z]{4}$")


def test_literal_key_counts():
    assert len(LITERAL_PAYLOAD_KEYS["pacs.008"]) == 12
    assert len(LITERAL_PAYLOAD_KEYS["pacs.002"]) == 14


def test_new_key_formats_and_pacs002_copies_pacs008(dev):
    first = {}
    for r in dev["rows"]:
        p = r["payload"]
        assert UETR_RE.fullmatch(p["uetr"]) and len(p["uetr"]) == 36
        assert DATE_RE.fullmatch(p["interbank_settlement_date"])
        assert PURPOSE_RE.fullmatch(p["purpose_code"])
        assert p["purpose_code"] in g.PURPOSE_CODES
        if r["event_type"] == "pacs.008":
            first[p["end_to_end_id"]] = p
    for r in dev["rows"]:
        if r["event_type"] == "pacs.002":
            p, q = r["payload"], first[r["payload"]["end_to_end_id"]]
            for k in ("uetr", "interbank_settlement_date", "purpose_code"):
                assert p[k] == q[k]


def test_uetr_is_unique_across_a_dev_run(dev):
    ids = [r["payload"]["uetr"] for r in dev["rows"] if r["event_type"] == "pacs.008"]
    assert len(ids) == N and len(set(ids)) == N


def test_uetr_depends_on_seed_and_index_only():
    assert g.make_uetr("a|b", 7) == g.make_uetr("a|b", 7)
    assert g.make_uetr("a|b", 7) != g.make_uetr("a|b", 8)
    assert g.make_uetr("a|b", 7) != g.make_uetr("c|b", 7)


def test_settlement_date_is_the_toronto_date_of_the_pacs008_time(dev):
    toronto = ZoneInfo("America/Toronto")
    seen = set()
    for r in dev["rows"]:
        if r["event_type"] != "pacs.008":
            continue
        utc = when(r["occurred_at"]).replace(tzinfo=ZoneInfo("UTC"))
        want = utc.astimezone(toronto).date().isoformat()
        assert r["payload"]["interbank_settlement_date"] == want
        seen.add(want)
    assert min(seen) == "2026-11-22" and max(seen) == "2026-12-06"


def chi_square_table(rows: list) -> tuple:
    """Pearson chi-square of a 2 x codes table, with pooling. Return (chi, df, crit).

    Pooling: while the smallest column has an expected count under 5 in any row, it is
    merged into the next smallest column (until two columns remain). The critical value
    at p = 0.01 is the Wilson-Hilferty approximation (z = 2.3263)."""
    cols = [list(c) for c in zip(*rows, strict=True)]
    while len(cols) > 2:
        total = sum(sum(c) for c in cols)
        cols.sort(key=sum)
        if min(sum(r) for r in rows) * sum(cols[0]) / total >= 5:
            break
        cols = [[a + b for a, b in zip(cols[0], cols[1], strict=True)], *cols[2:]]
    total = sum(sum(c) for c in cols)
    row_sums = [sum(c[i] for c in cols) for i in range(len(rows))]
    chi = 0.0
    for c in cols:
        for i, obs in enumerate(c):
            e = row_sums[i] * sum(c) / total
            chi += (obs - e) ** 2 / e
    df = (len(rows) - 1) * (len(cols) - 1)
    t = 2 / (9 * df)
    return chi, df, df * (1 - t + 2.3263 * t**0.5) ** 3


def purpose_tables(split):
    """Per final-amount bucket, the purpose-code counts of two groups (split gives p, 0 or 1)."""
    cuts = [b[1] for b in g.AMOUNT_BUCKETS[:-1]]
    tables = {}
    for p, group in split:
        k = sum(int(p["amount"].replace(".", "")) >= c for c in cuts)
        row = tables.setdefault(k, [[0] * len(g.PURPOSE_CODES), [0] * len(g.PURPOSE_CODES)])
        row[group][g.PURPOSE_CODES.index(p["purpose_code"])] += 1
    return tables


@pytest.mark.parametrize("kind", ["fraud", "incident"])
def test_purpose_code_has_no_label_signal_inside_each_amount_bucket(big, kind):
    """Chi-square at p = 0.01 inside each final-amount bucket: fraud vs not, and inside vs
    outside an incident window. A bucket where either group has under 30 payments is
    skipped (too small); in the rest, rare codes are pooled (see chi_square_table)."""
    if kind == "fraud":
        bad = {f["end_to_end_id"] for f in big["truth"]["fraud"]}
        split = [
            (r["payload"], int(r["payload"]["end_to_end_id"] in bad))
            for r in big["rows"]
            if r["event_type"] == "pacs.008"
        ]
    else:
        groups = classify(big)
        split = [(p8, 1) for p8, _p2, _ms in groups["incident"]]
        split += [(p8, 0) for n in ("clean", "outside", "decoy") for p8, _p2, _ms in groups[n]]
    tested = 0
    for k, (a, b) in sorted(purpose_tables(split).items()):
        if sum(a) < 30 or sum(b) < 30:
            continue
        chi, df, crit = chi_square_table([a, b])
        assert chi < crit, (kind, k, chi, df, crit)
        tested += 1
    assert tested >= (1 if kind == "fraud" else 3)


def test_purpose_bucket_uses_the_final_amount():
    base = "x|y"
    assert g.purpose_for(base, 1, "9999.00") in g.PURPOSE_CODES
    # an amount above the top bucket uses the top bucket
    assert g.purpose_for(base, 1, "60000.00") == g.purpose_for(base, 1, "50000.00")


def test_manifest_has_no_new_payload_key(dev):
    text = (g.run_dir_of(dev["out"], g.DEV_RUN_ID) / "_manifest.json").read_text(encoding="utf-8")
    for k in ("uetr", "interbank_settlement_date", "purpose_code"):
        assert k not in text


def test_ingested_at_lag_is_small(dev):
    lags = sorted(
        (when(r["ingested_at"]) - when(r["occurred_at"])).total_seconds() for r in dev["rows"]
    )
    n = len(lags)
    assert lags[0] >= 0
    assert 0.5 <= lags[n // 2] <= 5
    assert 0.001 <= sum(x > 60 for x in lags) / n <= 0.015


def test_ingested_at_is_capped_at_now():
    base, model = dev_model()
    p, _f = g.build_payment(base, 5, g.window_end_ms() - 1, 0, g.DAYS - 1, 22, model, [])
    p["lag008"] = p["lag002"] = 10_000_000_000  # a huge lag
    for _ms, _etype, line in g.event_lines("r1", NOW_TEXT, p):
        assert json.loads(line)["ingested_at"] == NOW_TEXT


def test_read_truth_pair_states(tmp_path):
    t = tmp_path / "t"
    t.mkdir()
    assert g.read_truth_pair(t)[1] is False  # nothing there
    (t / "truth.json").write_bytes(b"abc")
    assert g.read_truth_pair(t)[1] is False  # no sha file
    digest = hashlib.sha256(b"abc").hexdigest()
    (t / "truth.sha256").write_text("junk", encoding="utf-8")
    assert g.read_truth_pair(t)[1] is False  # does not match
    (t / "truth.sha256").write_text("", encoding="utf-8")
    assert g.read_truth_pair(t)[1] is False  # does not parse
    (t / "truth.sha256").write_text(f"{digest}  truth.json\n", encoding="utf-8")
    assert g.read_truth_pair(t) == (digest, True)


def test_crash_between_the_two_truth_replaces_is_repaired(tmp_path, monkeypatch):
    out, truth = tmp_path / "o", tmp_path / "t"
    kw = {"protect_truth": True, "n": 600}
    real = os.replace
    calls = []

    def flaky(src, dst):
        calls.append(dst)
        if len(calls) >= 2:
            raise OSError("simulated crash")
        real(src, dst)

    monkeypatch.setattr(g.os, "replace", flaky)
    with pytest.raises(OSError):
        run_gen(out, truth, seed="s1", **kw)
    assert g.read_truth_pair(truth)[1] is False  # truth.json is new, truth.sha256 is missing
    monkeypatch.setattr(g.os, "replace", real)
    digest = run_gen(out, truth, seed="s1", **kw)  # a rerun repairs
    assert g.read_truth_pair(truth) == (digest, True)
    # a crash over an old valid pair leaves a mismatched pair, which is also repairable
    calls.clear()
    monkeypatch.setattr(g.os, "replace", flaky)
    with pytest.raises(OSError):
        run_gen(out, truth, seed="s2", protect_truth=False, n=600)
    assert g.read_truth_pair(truth)[1] is False
    monkeypatch.setattr(g.os, "replace", real)
    new = run_gen(out, truth, seed="s2", **kw)
    assert new != digest and g.read_truth_pair(truth) == (new, True)


def test_valid_pair_with_a_different_digest_still_refuses(tmp_path):
    run_gen(tmp_path / "o", tmp_path / "t", seed="s1", protect_truth=True, n=600)
    before = tree(tmp_path / "t")
    with pytest.raises(RuntimeError):
        run_gen(tmp_path / "o", tmp_path / "t", seed="s2", protect_truth=True, n=600)
    assert tree(tmp_path / "t") == before


# (11) pass 5: participant skew and the weekend dip --------------------------------
# The expected numbers come from the pre-registered note, not from a run.
PASS5_DAY_WEIGHTS = (100, 100, 100, 100, 132, 70, 65, 115, 115, 100, 100, 132, 70, 65)
# sha256(truth.json) for the dev seed, run id and N=30000, as the v3 generator wrote it.
V3_DEV_TRUTH_SHA = "81de6272728bd61b90bf4e89d54dd28299bce32dbcbc08895fae385700be975d"


def test_pass5_constants_equal_the_note():
    assert g.DEBTOR_WEIGHTS == (21, 16, 14, 12, 11, 10, 9, 7) and sum(g.DEBTOR_WEIGHTS) == 100
    assert g.CREDITOR_WEIGHTS == (17, 19, 10, 14, 8, 12, 7, 13) and sum(g.CREDITOR_WEIGHTS) == 100
    assert g.DAY_WEIGHTS == PASS5_DAY_WEIGHTS and sum(g.DAY_WEIGHTS) == 1364
    assert g.GENERATOR_VERSION == "4"


@pytest.mark.parametrize("n", [0, 1, 13, 14, 97, 1009, 30000, 100000, 150001, 2000000])
def test_day_counts_sum_to_n_and_follow_the_weights(n):
    counts = g.day_counts(n)
    assert len(counts) == g.DAYS and sum(counts) == n and min(counts) >= 0
    assert counts == g.day_counts(n)
    for c, w in zip(counts, PASS5_DAY_WEIGHTS, strict=True):
        assert abs(c - n * w / 1364) < 1


def test_day_counts_at_100k_match_the_hand_arithmetic():
    counts = g.day_counts(100000)
    # the note says "about"; the exact values are the floor plus the largest-remainder payment
    for d, want in ((0, 7331), (4, 9677), (5, 5132), (6, 4765)):
        assert want <= counts[d] <= want + 1


def test_day_counts_give_leftovers_to_the_largest_fraction_then_the_lower_day():
    # n = 14: every floor is 0 or 1; the 14 payments always sum exactly
    assert sum(g.day_counts(14)) == 14
    # n = 5 has no whole payment per day; the largest fractions are 132, 115 (x2 each), then
    # a tie among the weight-100 days that goes to the lowest day
    counts = g.day_counts(5)
    assert counts == [1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0]


def test_creditor_is_never_the_debtor_and_follows_the_weights():
    n = 100000
    base = "skew-test|x"
    seen = [[0] * 8 for _ in range(8)]
    for i in range(n):
        d = int(g.u(base, i, "cell") * 8)
        c = g.creditor_index(d, g.u(base, i, "creditor"))
        assert c != d and 0 <= c < 8
        seen[d][c] += 1
    for d in range(8):
        rest = sum(w for j, w in enumerate(g.CREDITOR_WEIGHTS) if j != d)
        tot = sum(seen[d])
        for c in range(8):
            if c != d:
                assert abs(seen[d][c] / tot - g.CREDITOR_WEIGHTS[c] / rest) < 0.02


def test_debtor_and_creditor_shares_follow_the_weights(big):
    first = [r["payload"] for r in big["rows"] if r["event_type"] == "pacs.008"]
    assert len(first) == BIG_N
    for field, weights in (
        ("debtor_agent", g.DEBTOR_WEIGHTS),
        ("creditor_agent", g.CREDITOR_WEIGHTS),
    ):
        counts = [0] * 8
        for p in first:
            counts[g.PARTICIPANTS.index(p[field])] += 1
        shares = [100 * c / len(first) for c in counts]
        if field == "debtor_agent":
            want = list(weights)
            assert 2.6 < max(shares) / min(shares) < 3.4
        else:
            # the creditor is drawn without the debtor, so the marginal share differs a little
            want = [
                sum(
                    g.DEBTOR_WEIGHTS[d] * weights[c] / (100 - weights[d])
                    for d in range(8)
                    if d != c
                )
                for c in range(8)
            ]
            assert 2.3 < max(shares) / min(shares) < 3.1
        for got, w in zip(shares, want, strict=True):
            assert abs(got - w) < 1.5, (field, shares, want)
    assert all(p["debtor_agent"] != p["creditor_agent"] for p in first)


def test_weekday_ratios_at_the_day_level(big):
    per = [0] * g.DAYS
    for r in big["rows"]:
        if r["event_type"] == "pacs.008":
            per[(when(r["occurred_at"]) - at(g.window_start_ms())).days] += 1
    assert sum(per) == BIG_N
    plain = [per[d] for d in (0, 1, 2, 3, 9, 10)]
    mean = sum(plain) / len(plain)
    weekend = [per[d] for d in (5, 6, 12, 13)]
    assert 0.6 < (sum(weekend) / 4) / mean < 0.8
    assert abs(per[5] / mean - 0.70) < 0.03 and abs(per[6] / mean - 0.65) < 0.03
    assert abs(per[4] / mean - 1.32) < 0.03 and abs(per[11] / mean - 1.32) < 0.03
    assert abs(per[7] / mean - 1.15) < 0.03 and abs(per[8] / mean - 1.15) < 0.03
    assert 1.05 < (per[4] / 1.2) / mean < 1.15  # an ordinary Friday would be about 1.1


def test_truth_json_is_unchanged_from_v3(tmp_path):
    digest = run_gen(tmp_path / "o", tmp_path / "t", run_id=g.DEV_RUN_ID, seed=g.DEV_SEED, n=30000)
    assert digest == V3_DEV_TRUTH_SHA


V3_HASH_LABELS = {
    "bagent", "bpick", "bslot", "bucket", "burst", "cell", "cents", "creditor", "cslot", "day",
    "dslot", "dur", "e2e", "famt", "fraud", "ftype", "id", "inj", "injt", "issuer", "lat",
    "metric", "ms", "msg002", "msg008", "mule", "mult", "off", "pamt", "pattern", "purpose",
    "ramp", "reason", "ref", "refno", "rem", "slow", "st", "uetr", "|tail", "|tv",
}  # fmt: skip


def test_pass5_adds_no_hash_label_and_no_manifest_field(tmp_path):
    text = SCRIPT.read_text(encoding="utf-8")
    labels = set(re.findall(r'(?:\bu|hex_of)\([^"\n]*?"([A-Za-z0-9_|]+)"', text))
    assert labels == V3_HASH_LABELS
    run_gen(tmp_path / "o", tmp_path / "t", n=300)
    m = json.loads((g.run_dir_of(tmp_path / "o", "t1") / "_manifest.json").read_text())
    assert set(m) == {
        "run_id", "now", "schema_version", "generator", "events", "payments", "bytes", "files",
    }  # fmt: skip
