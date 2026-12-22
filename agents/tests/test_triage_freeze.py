"""The prompt freeze (plan 18.8 PR C): the hash procedure, the check, regen, freeze, the tag
script and the Makefile guards. No network, no AWS; tmp copies of the repo files."""

import copy
import json
import re

import pytest
from triage_helpers import GOOD_MODEL, freeze_root

from triage import freeze, rtr_tools, triage_loop, triage_prompt, triage_score

REPO = freeze.ROOT
ALL = {"prompt", "tools", "loop", "scorer", "harness", "params", "models"}


def changed(a, b):
    """The hash names that differ between two documents, freeze_hash included."""
    return {k for k in freeze.HASH_KEYS if a["hashes"][k] != b["hashes"][k]}


def base(tmp_path):
    root = freeze_root(tmp_path, models=[GOOD_MODEL])
    return root, freeze.compute(root, models=[GOOD_MODEL])


def test_the_committed_file_equals_a_fresh_compute():
    doc = freeze.load()
    fresh = freeze.compute(models=doc["models"], state=doc["state"])
    assert doc == fresh
    assert freeze.check() == (doc["state"], [])
    assert freeze.path_of().read_text(encoding="utf-8") == freeze.dumps(doc)  # keys sorted, LF
    assert b"\r" not in freeze.path_of().read_bytes()


def test_the_committed_file_is_a_draft_with_one_unset_primary_row_and_no_model_key():
    doc = freeze.load()
    assert doc["state"] == "draft" and doc["schema"] == 1 and doc["window_pad_min"] == 60
    assert "model" not in doc and [m["row"] for m in doc["models"]] == ["primary"]
    assert freeze.is_placeholder(doc["models"][0])
    assert doc["models"][0]["routed_regions"] == []


def test_the_procedure_is_the_documented_one():
    assert freeze.canon({"b": [1, "é"], "a": None}) == b'{"a":null,"b":[1,"\\u00e9"]}'
    with pytest.raises(ValueError):
        freeze.canon({"x": float("nan")})
    assert freeze.sha(b"abc").startswith("sha256:ba7816bf")
    doc = freeze.load()
    top = {
        k: doc["hashes"][k]
        for k in ("prompt", "tools", "loop", "scorer", "harness", "params", "models")
    }
    assert doc["hashes"]["freeze_hash"] == freeze.sha(freeze.canon({"schema": 1, **top}))
    assert doc["hashes"]["models"] == freeze.sha(freeze.canon(doc["models"]))
    pad = freeze.params()
    assert pad["pad_min"] == triage_score.PAD_MIN and pad["max_calls"] == triage_loop.MAX_CALLS
    assert doc["files"]["agents/triage/triage_loop.py"] == freeze.sha(
        (REPO / "agents/triage/triage_loop.py").read_bytes()
    )


def test_the_hash_is_stable(tmp_path):
    root, doc = base(tmp_path)
    assert freeze.compute(root, models=[GOOD_MODEL]) == doc


def test_a_changed_prompt_changes_only_prompt_and_freeze_hash(tmp_path, monkeypatch):
    root, doc = base(tmp_path)
    monkeypatch.setattr(triage_prompt, "SYSTEM_PROMPT", triage_prompt.SYSTEM_PROMPT + " x")
    assert changed(doc, freeze.compute(root, models=[GOOD_MODEL])) == {"prompt", "freeze_hash"}


def test_a_changed_tool_spec_changes_only_tools_and_freeze_hash(tmp_path, monkeypatch):
    root, doc = base(tmp_path)
    spec = copy.deepcopy(rtr_tools.SPECS["series"])
    spec["description"] += " x"
    monkeypatch.setitem(rtr_tools.SPECS, "series", spec)
    assert changed(doc, freeze.compute(root, models=[GOOD_MODEL])) == {"tools", "freeze_hash"}


@pytest.mark.parametrize(
    ("rel", "name"),
    [
        ("agents/triage/rtr_tools.py", "tools"),
        ("agents/triage/tool_sql.py", "tools"),
        ("agents/triage/triage_loop.py", "loop"),
        ("agents/agent_eval/bedrock.py", "loop"),
        ("agents/triage/triage_score.py", "scorer"),
        ("agents/triage/triage_answer.py", "scorer"),
        ("transform/rtr/calibrate.py", "scorer"),
        ("transform/rtr/baselines.py", "scorer"),
        ("agents/agent_eval/live.py", "harness"),
        ("agents/triage/triage_run.py", "harness"),
        ("agents/triage/triage_windows.py", "harness"),
        ("agents/triage/athena_reader.py", "harness"),
        ("transform/rtr/rtr_athena.py", "harness"),
        ("agents/triage/triage_report.py", "harness"),
        ("agents/triage/freeze.py", "harness"),
        ("transform/rtr/rtr_windows.py", "harness"),
    ],
)
def test_a_changed_file_changes_only_its_component_and_freeze_hash(tmp_path, rel, name):
    root, doc = base(tmp_path)
    with (root / rel).open("a", encoding="utf-8") as fh:
        fh.write("# x\n")
    fresh = freeze.compute(root, models=[GOOD_MODEL])
    assert changed(doc, fresh) == {name, "freeze_hash"}
    assert fresh["files"][rel] != doc["files"][rel]


def test_a_changed_param_constant_changes_only_params_and_freeze_hash(tmp_path, monkeypatch):
    root, doc = base(tmp_path)
    monkeypatch.setattr(triage_loop, "MAX_CALLS", triage_loop.MAX_CALLS + 1)
    assert changed(doc, freeze.compute(root, models=[GOOD_MODEL])) == {"params", "freeze_hash"}
    monkeypatch.undo()
    monkeypatch.setattr(triage_score, "BAR_CORRECT", 23)
    assert changed(doc, freeze.compute(root, models=[GOOD_MODEL])) == {"params", "freeze_hash"}


def test_a_changed_model_field_changes_only_models_and_freeze_hash(tmp_path):
    root, doc = base(tmp_path)
    other = {**GOOD_MODEL, "max_usd": 0.6}
    assert changed(doc, freeze.compute(root, models=[other])) == {"models", "freeze_hash"}


def test_a_second_model_row_changes_only_models_and_freeze_hash(tmp_path):
    root, doc = base(tmp_path)
    second = {**GOOD_MODEL, "row": "secondary", "profile_id": "us.vendor.other-v1:0"}
    fresh = freeze.compute(root, models=[GOOD_MODEL, second])
    assert changed(doc, fresh) == {"models", "freeze_hash"}
    assert fresh["files"] == doc["files"] and fresh["models"][0] == GOOD_MODEL
    # the order of the rows is part of the hash
    swapped = freeze.compute(root, models=[second, GOOD_MODEL])
    assert swapped["hashes"]["models"] != fresh["hashes"]["models"]


def test_check_reports_drift_with_exit_one_and_names_only(tmp_path, capsys):
    root, _ = base(tmp_path)
    assert freeze.main(["--check"], root=root) == 0
    with (root / "agents/triage/triage_loop.py").open("a", encoding="utf-8") as fh:
        fh.write("# x\n")
    assert freeze.main(["--check"], root=root) == 1
    err = capsys.readouterr().err
    assert "DRIFT in loop, freeze_hash" in err and "files" in err


def test_a_malformed_or_missing_file_exits_two(tmp_path, capsys):
    root, _ = base(tmp_path)
    path = freeze.path_of(root)
    path.write_text("{not json", encoding="utf-8")
    assert freeze.main(["--check"], root=root) == 2
    path.write_text(json.dumps({"schema": 1}), encoding="utf-8")
    assert freeze.main(["--check"], root=root) == 2
    path.unlink()
    assert freeze.main(["--check"], root=root) == 2
    assert "triage freeze:" in capsys.readouterr().err


def test_regen_rewrites_a_draft_and_keeps_the_models(tmp_path):
    root, _ = base(tmp_path)
    with (root / "agents/triage/triage_loop.py").open("a", encoding="utf-8") as fh:
        fh.write("# x\n")
    assert freeze.main(["--check"], root=root) == 1
    assert freeze.main(["--regen"], root=root) == 0
    assert freeze.main(["--check"], root=root) == 0
    assert freeze.load(root)["models"] == [GOOD_MODEL]


def test_regen_creates_a_missing_file_with_one_placeholder_row(tmp_path):
    root, _ = base(tmp_path)
    freeze.path_of(root).unlink()
    assert freeze.main(["--regen"], root=root) == 0
    doc = freeze.load(root)
    assert doc["state"] == "draft" and doc["models"] == [freeze.placeholder_model()]


def test_regen_refuses_when_frozen(tmp_path, capsys):
    root = freeze_root(tmp_path, models=[GOOD_MODEL], state="frozen")
    before = freeze.path_of(root).read_bytes()
    assert freeze.main(["--regen"], root=root) == 2
    assert "frozen" in capsys.readouterr().err
    assert freeze.path_of(root).read_bytes() == before


def test_freeze_sets_the_state_prints_the_tag_commands_and_writes_no_git(tmp_path, capsys):
    root, _ = base(tmp_path)
    assert freeze.main(["--freeze"], root=root) == 0
    out = capsys.readouterr().out
    assert "git tag e1-prompt-freeze" in out and "git push origin e1-prompt-freeze" in out
    assert freeze.load(root)["state"] == "frozen"
    assert freeze.main(["--check"], root=root) == 0
    assert not (root / ".git").exists()
    assert freeze.main(["--freeze"], root=root) == 2  # already frozen


def test_freeze_refuses_while_any_model_field_is_a_placeholder(tmp_path, capsys):
    root = freeze_root(tmp_path)  # the placeholder row
    assert freeze.main(["--freeze"], root=root) == 2
    assert "placeholder" in capsys.readouterr().err
    assert freeze.load(root)["state"] == "draft"
    for field, bad in (("profile_id", "UNSET"), ("model_id", ""), ("source_region", "UNSET"),
                       ("price_in", None), ("premium", None), ("max_usd", None),
                       ("price_out", None), ("region_reason", "UNSET")):  # fmt: skip
        root2 = freeze_root(tmp_path / field, models=[{**GOOD_MODEL, field: bad}])
        assert freeze.main(["--freeze"], root=root2) == 2, field


def test_freeze_refuses_on_drift(tmp_path):
    root, _ = base(tmp_path)
    with (root / "agents/triage/triage_loop.py").open("a", encoding="utf-8") as fh:
        fh.write("# x\n")
    assert freeze.main(["--freeze"], root=root) == 2
    assert freeze.load(root)["state"] == "draft"


def test_a_hand_edited_frozen_file_gives_exit_one(tmp_path, capsys):
    root = freeze_root(tmp_path, models=[GOOD_MODEL], state="frozen")
    path = freeze.path_of(root)
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["models"][0]["max_usd"] = 9.0  # the models hash no longer matches
    path.write_text(freeze.dumps(doc), encoding="utf-8")
    assert freeze.main(["--check"], root=root) == 1
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["models"][0]["max_usd"] = 0.5
    doc["hashes"]["prompt"] = "0" * 64
    path.write_text(freeze.dumps(doc), encoding="utf-8")
    assert freeze.main(["--check"], root=root) == 1
    assert "prompt" in capsys.readouterr().err


def test_a_frozen_file_with_a_placeholder_is_drift(tmp_path):
    root = freeze_root(tmp_path)
    path = freeze.path_of(root)
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["state"] = "frozen"  # hand edit: state is not hashed
    path.write_text(freeze.dumps(doc), encoding="utf-8")
    assert freeze.main(["--check"], root=root) == 1


def test_check_profile_needs_the_first_row_profile_and_region(tmp_path):
    doc = freeze.load(freeze_root(tmp_path, models=[GOOD_MODEL]))
    freeze.check_profile(doc, GOOD_MODEL["profile_id"], GOOD_MODEL["source_region"])
    good = GOOD_MODEL["profile_id"]
    for pid, region in (
        ("us.vendor.other-v1:0", "ca-central-1"),
        (good, "us-east-1"),
        (None, None),
    ):
        with pytest.raises(freeze.FreezeError):
            freeze.check_profile(doc, pid, region)
    unset = freeze.load(freeze_root(tmp_path / "u"))
    with pytest.raises(freeze.FreezeError):
        freeze.check_profile(unset, "UNSET", "UNSET")


def test_malformed_model_rows_are_refused(tmp_path):
    root, _ = base(tmp_path)
    for models in ([], "x", [{"row": "a"}], [GOOD_MODEL, GOOD_MODEL]):
        with pytest.raises(freeze.FreezeError):
            freeze.compute(root, models=models)


def test_the_module_imports_no_process_or_cloud_module():
    text = (REPO / "agents/triage/freeze.py").read_text(encoding="utf-8")
    assert not re.search(r"^\s*(import|from)\s+(subprocess|boto3|botocore)\b", text, re.M)


# ---- the Makefile and workflow text (the subprocess tests are in orchestration/) ---------------

MAKEFILE = (REPO / "Makefile").read_text(encoding="utf-8")
NEW_TARGETS = (
    "triage-freeze-check",
    "triage-freeze-regen",
    "triage-freeze",
    "triage-dev-run",
    "triage-dev-report",
    "triage-report",
)


def recipe(target):
    match = re.search(rf"^{target}:.*\n((?:\t.*\n)+)", MAKEFILE, re.M)
    assert match, target
    return match.group(1)


def test_no_make_expansion_inside_the_shell_text_of_the_new_targets():
    for target in NEW_TARGETS:
        assert not re.search(r"(?<!\$)\$\(", recipe(target)), target
        assert "$(call" not in recipe(target) and "$(ARGS)" not in recipe(target)


def test_only_the_check_is_wired_into_verify_and_ci():
    verify = (REPO / "orchestration/verify.sh").read_text(encoding="utf-8")
    ci = (REPO / ".github/workflows/code-ci.yml").read_text(encoding="utf-8")
    assert "triage.freeze --check" in verify and "triage.freeze --check" in ci
    for text in (verify, ci):
        for needle in (
            "triage.freeze --regen",
            "triage.freeze --freeze",
            "triage-dev-run",
            "triage_dev",
            "triage.triage_run --run-id",
        ):
            assert needle not in text
    assert "check_freeze_tag.sh" in ci and "tag e1-prompt-freeze" in ci


def test_triage_dev_run_adds_live_and_the_ledger_and_cap_flags_only_when_told():
    text = recipe("triage-dev-run")
    assert 'test "$$LIVE" = 1 && FLAGS="--live"' in text
    assert 'test "$$INIT_LEDGER" = 1' in text and "--allow-higher-cap" in text
    assert "0.25" in text and "0.50" in text


def test_the_freeze_target_checks_the_git_tree_first():
    text = recipe("triage-freeze")
    assert text.index("git status --porcelain") < text.index("triage.freeze --freeze")
    assert (REPO / "orchestration/check_freeze_tag.sh").stat().st_mode & 0o111
