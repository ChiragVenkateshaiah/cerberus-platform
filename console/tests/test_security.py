"""The security snapshot (21.9f): the gate, the generator, the committed file. No network, no AWS.

The inputs are small hand-made tool results. A made-up account id and made-up advisories only.
"""

import base64
import copy
import hashlib
import hmac
import json
import re

import pytest

from cerberus_landing import security
from cerberus_landing.showcase import RedactionError, ShowcaseError

REPO = security.REPO
SHA = "0123456789abcdef0123456789abcdef01234567"
WHEN = "2026-12-11T12:00:00Z"
GHSA = "GHSA-cfgh-2345-6789"
CVE = "CVE-2026-12345"
BANNED = ("secure", "production", "clean", "agent")
KEY = b"test-key-0123456789-0123456789-ab"  # a fixed test key, never a real one
ALL_EXITS = {name: 0 for name in security.TOOLS}


def pip_doc(*vulns, name="somepkg"):
    return {
        "dependencies": [
            {"name": name, "version": "1.0.0", "vulns": list(vulns)},
            {"name": "other", "version": "2.0.0", "vulns": []},
        ]
    }


def bun_file(**counts):
    """A valid bun-audit counts file (what bun_audit.py writes), counts only."""
    full = dict.fromkeys(security.SEVERITY_KEYS, 0) | counts
    return {
        "ran": True,
        "version": "1.5.0",
        "date": WHEN,
        "exit_code": 1 if any(full.values()) else 0,
        "counts": full,
        "dropped": 0,
    }


def alert(rule="py/path-injection", sev="high", state="open", path="console/x.py", line=7, n=1):
    return {
        "number": n,
        "state": state,
        "rule": {"id": rule, "security_severity_level": sev, "description": "RAW SCANNER TEXT"},
        "tool": {"name": "CodeQL", "version": "2.20.1"},
        "most_recent_instance": {"location": {"path": path, "start_line": line}},
    }


def build(**kw):
    kw.setdefault("id_key", KEY)
    kw.setdefault("exits", ALL_EXITS)
    return security.build(commit_sha=SHA, generated_at=WHEN, **kw)


def fixed_good():
    """A good document whose findings are all fixed, so each carries a package or advisory."""
    states = {
        f["id"]: {"id": f["id"], "state": "fixed", "fixed_in_pr": 311} for f in good()["findings"]
    }
    return build(
        pip_audit=[pip_doc({"id": "PYSEC-1", "aliases": [CVE]})],
        bun_audit=bun_file(high=1),
        codeql=[[alert(), alert(rule="py/sql-injection", state="fixed", n=2, line=9)]],
        playwright=("1.66.0", 0),
        versions={"pip-audit": "2.10.1"},
        exits={"pip-audit": 1, "codeql": 0},
        states=states,
    )


def good():
    return build(
        pip_audit=[pip_doc({"id": "PYSEC-1", "aliases": [CVE], "description": "RAW TEXT"})],
        bun_audit=bun_file(high=1),
        codeql=[[alert(), alert(rule="py/sql-injection", state="fixed", n=2, line=9)]],
        playwright=("1.66.0", 0),
        versions={"pip-audit": "2.10.1"},
        exits={"pip-audit": 1, "codeql": 0},
        states={},
    )


# ---- the committed file -----------------------------------------------------------------


def test_the_committed_snapshot_passes_the_gate_and_is_honest():
    doc = security.check_committed()
    assert re.fullmatch(r"[0-9a-f]{40}", doc["commit_sha"])
    assert [t["name"] for t in doc["tools"]] == list(security.TOOLS)
    assert "npm-audit" not in json.dumps(doc)
    for tool in doc["tools"]:
        if not tool["ran"]:
            assert tool["exit_code"] is None and tool["reason"] is not None
        else:
            assert tool["reason"] is None
    assert doc["counts"]["total"] == len(doc["findings"])


def test_the_states_file_is_well_formed():
    assert security.read_states(REPO / "observability/showcase/security-states.json") is not None


def test_make_verify_runs_the_security_check():
    text = (REPO / "orchestration/verify.sh").read_text()
    assert "make security-check" in text


# ---- the generator ----------------------------------------------------------------------


def test_the_generator_output_passes_the_gate_and_never_holds_scanner_text():
    doc = good()
    security.gate(doc)
    text = json.dumps(doc)
    for raw in ("RAW", "SCANNER", "PYSEC", "left-pad@", "https://"):
        assert raw not in text
    by_tool = {f["tool"]: f for f in doc["findings"]}
    # Owner rule: an open finding carries no package and no advisory id.
    for f in doc["findings"]:
        assert f["state"] == "open" and f["package"] is None and f["advisory_id"] is None
    assert by_tool["bun-audit"]["severity"] == "high"
    assert by_tool["pip-audit"]["severity"] == "unknown"
    assert doc["counts"]["total"] == 4
    assert doc["counts"]["open_unknown"] == 1  # 21.9g counts an open unknown like a high one


def test_package_and_advisory_appear_once_fixed_or_accepted():
    doc = fixed_good()
    by_tool = {f["tool"]: f for f in doc["findings"]}
    assert by_tool["pip-audit"]["state"] == "fixed"
    assert by_tool["pip-audit"]["advisory_id"] == CVE  # PYSEC is not allowed; the alias is
    assert by_tool["pip-audit"]["package"] == "somepkg"
    # bun-audit is counts only: its rows stay open, with no package and no advisory, even when
    # a states entry names an id that looks like one of them.
    assert by_tool["bun-audit"]["state"] == "open" and by_tool["bun-audit"]["package"] is None
    pip = next(f for f in good()["findings"] if f["tool"] == "pip-audit")
    acc = build(
        pip_audit=[pip_doc({"id": "PYSEC-1", "aliases": [CVE]})],
        states={pip["id"]: {"id": pip["id"], "state": "accepted", "accepted_reason": "dev_only"}},
    )
    assert acc["findings"][0]["state"] == "accepted" and acc["findings"][0]["package"] == "somepkg"


def test_the_id_is_hmac_sha256_of_tool_rule_and_location_under_the_key():
    doc = build(codeql=[[alert()]])
    expected = hmac.new(KEY, b"codeql\0py/path-injection\0console/x.py:7", hashlib.sha256)
    assert doc["findings"][0]["id"] == expected.hexdigest()
    plain = hashlib.sha256(b"codeql\0py/path-injection\0console/x.py:7").hexdigest()
    assert doc["findings"][0]["id"] != plain  # no rainbow lookup without the key
    other = build(codeql=[[alert()]], id_key=b"k" * 32)
    assert other["findings"][0]["id"] != doc["findings"][0]["id"]


def test_the_id_key_is_required_and_checked(tmp_path):
    with pytest.raises(ShowcaseError):
        security.build(commit_sha=SHA, generated_at=WHEN, id_key=b"short")
    key = tmp_path / "k"
    with pytest.raises(ShowcaseError) as err:  # missing
        security.load_id_key(key)
    assert "head -c 32 /dev/urandom" in str(err.value)
    key.write_text(base64.b64encode(b"x" * 32).decode() + "\n")
    key.chmod(0o644)
    with pytest.raises(ShowcaseError):  # not 0600
        security.load_id_key(key)
    key.chmod(0o600)
    assert security.load_id_key(key) == b"x" * 32
    key.write_bytes(b"raw-key-with-at-least-32-bytes-ok!!")
    assert security.load_id_key(key) == b"raw-key-with-at-least-32-bytes-ok!!"
    key.write_text(base64.b64encode(b"x" * 16).decode())
    with pytest.raises(ShowcaseError):  # under 32 bytes after decoding
        security.load_id_key(key)
    key.write_text("tiny")
    with pytest.raises(ShowcaseError):
        security.load_id_key(key)


def test_a_tool_that_ran_needs_an_exit_code():
    with pytest.raises(ShowcaseError):
        security.build(
            commit_sha=SHA,
            generated_at=WHEN,
            id_key=KEY,
            pip_audit=[pip_doc()],
            versions={"pip-audit": "2.10.1"},
        )


def test_an_open_finding_has_no_location_and_a_fixed_alert_needs_a_pr():
    doc = build(codeql=[[alert(), alert(rule="py/sql-injection", state="fixed", n=2, line=9)]])
    by_rule = {f["rule_id"]: f for f in doc["findings"]}
    assert by_rule["py/path-injection"]["state"] == "open"
    assert by_rule["py/path-injection"]["location"] is None
    # The input says fixed, but no pull request names the fix, so it stays open (no location).
    assert by_rule["py/sql-injection"]["state"] == "open"
    assert by_rule["py/sql-injection"]["location"] is None
    fixed_id = by_rule["py/sql-injection"]["id"]
    marked = build(
        codeql=[[alert(rule="py/sql-injection", state="fixed", n=2, line=9)]],
        states={fixed_id: {"id": fixed_id, "state": "fixed", "fixed_in_pr": 310}},
    )
    assert marked["findings"][0]["state"] == "fixed"
    assert marked["findings"][0]["location"] == {"path": "console/x.py", "line": 9}


def test_states_file_marks_fixed_and_accepted_with_location_for_codeql():
    first = build(codeql=[[alert(), alert(rule="py/ssrf", n=2, line=3)]])
    a, b = first["findings"]
    states = {
        a["id"]: {"id": a["id"], "state": "fixed", "fixed_in_pr": 311},
        b["id"]: {"id": b["id"], "state": "accepted", "accepted_reason": "false_positive"},
    }
    doc = build(codeql=[[alert(), alert(rule="py/ssrf", n=2, line=3)]], states=states)
    by = {f["id"]: f for f in doc["findings"]}
    assert by[a["id"]]["state"] == "fixed" and by[a["id"]]["fixed_in_pr"] == 311
    assert by[a["id"]]["location"] == {"path": "console/x.py", "line": 7}
    assert by[b["id"]]["accepted_reason"] == "false_positive"
    assert doc["counts"]["open"] == 0 and doc["counts"]["fixed"] == 1


def test_a_tool_with_no_input_is_ran_false_and_never_invented():
    doc = build()
    assert all(not t["ran"] and t["exit_code"] is None for t in doc["tools"])
    assert doc["findings"] == [] and doc["counts"]["total"] == 0
    keys = {(s["text_key"], s["tool"]) for s in doc["summary"]}
    assert ("tool_not_run", "codeql") in keys and ("tool_reported", "codeql") not in keys


def test_zero_findings_use_the_reported_key_not_clean_wording():
    doc = build(pip_audit=[pip_doc()], versions={"pip-audit": "2.10.1"}, exits={"pip-audit": 0})
    assert doc["counts"]["total"] == 0
    assert {"text_key": "tool_reported", "tool": "pip-audit", "finding_ids": []} in doc["summary"]
    assert not any(word in json.dumps(doc) for word in BANNED)


def test_a_failed_playwright_run_is_a_high_finding():
    doc = build(playwright=("1.66.0", 1))
    assert doc["findings"][0]["tool"] == "playwright-csp"
    assert doc["findings"][0]["severity"] == "high" and doc["counts"]["open_high"] == 1


def test_gh_paginate_output_is_read_as_several_json_values(tmp_path):
    f = tmp_path / "alerts.json"
    f.write_text(json.dumps([alert()]) + json.dumps([alert(n=2, rule="py/ssrf")]))
    pages = security._read_json(f, "code-scanning", many=True)
    doc = build(codeql=pages)
    assert doc["counts"]["total"] == 2
    assert doc["tools"][0]["version"] == "2.20.1"


def test_hostile_tool_output_is_dropped_or_refused():
    hostile_pkg = pip_doc({"id": GHSA, "aliases": []}, name="/home/x/../evil")
    doc = build(pip_audit=[hostile_pkg])
    assert doc["findings"] == [] and doc["counts"]["dropped"] == 1
    bad_alert = alert(rule="py/x\nINJECT")
    assert build(codeql=[[bad_alert]])["counts"]["dropped"] == 1
    odd_path = alert(path="/etc/passwd")
    assert build(codeql=[[odd_path]])["findings"][0]["location"] is None
    with pytest.raises(ShowcaseError):
        security.parse_bun_counts({"ran": True, "version": "1.5.0"})
    with pytest.raises(ShowcaseError):
        security.parse_playwright({"version": "1.0", "exit_code": 0, "extra": 1})
    with pytest.raises(ShowcaseError):
        build(versions={"pip-audit": "../../etc"})


def test_a_state_file_with_a_bad_entry_is_refused(tmp_path):
    f = tmp_path / "states.json"
    for bad in (
        {"states": [{"id": "x", "state": "fixed", "fixed_in_pr": 1}]},
        {"states": [{"id": "a" * 64, "state": "accepted", "accepted_reason": "because"}]},
        {"states": [{"id": "a" * 64, "state": "fixed"}]},
        {"states": [{"id": "a" * 64, "state": "fixed", "fixed_in_pr": 1, "note": "x"}]},
        {"other": []},
    ):
        f.write_text(json.dumps(bad))
        with pytest.raises(ShowcaseError):
            security.read_states(f)


def test_the_cli_writes_atomically_and_a_gate_failure_keeps_the_old_file(tmp_path, capsys):
    pip = tmp_path / "pip.json"
    pip.write_text(json.dumps(pip_doc()))
    out = tmp_path / "security.json"
    out.write_text("OLD")
    key = tmp_path / "id.key"
    key.write_bytes(KEY)
    key.chmod(0o600)
    base = ["--pip-audit", str(pip), "--out", str(out), "--states", str(tmp_path / "none.json")]
    base += ["--tool-exit", "pip-audit=0", "--id-key-file", str(key)]
    assert security.main([*base, "--commit-sha", "not-a-sha"]) == 1  # the gate refuses
    assert out.read_text() == "OLD"
    assert not list(tmp_path.glob(".security-*"))
    assert security.main([*base, "--commit-sha", SHA, "--date", WHEN]) == 0
    assert json.loads(out.read_text())["commit_sha"] == SHA
    assert security.main(["--check", "--out", str(out)]) == 0  # --check needs no key
    key.chmod(0o644)
    assert security.main([*base, "--commit-sha", SHA, "--date", WHEN]) == 1  # a loose key refuses
    key.unlink()
    assert security.main([*base, "--commit-sha", SHA, "--date", WHEN]) == 1  # a missing key refuses
    assert "head -c 32 /dev/urandom" in capsys.readouterr().err


def test_output_is_deterministic():
    assert security.render(good()) == security.render(good())


# ---- the gate: accepts good, rejects bad ------------------------------------------------


def gated(doc):
    security.gate(doc)


def broken(mutate, base=good):
    doc = copy.deepcopy(base())
    mutate(doc)
    with pytest.raises(RedactionError) as err:
        gated(doc)
    return str(err.value)


def test_the_gate_accepts_a_good_document():
    gated(good())


def test_an_account_id_like_run_in_a_hex_id_is_not_a_false_positive():
    doc = good()
    # A 64-hex id may hold 12 digits by chance. The exact-hex id and sha are scrubbed first.
    doc["commit_sha"] = "1" * 12 + "a" * 28
    doc["findings"][0]["id"] = "2" * 12 + "b" * 52
    doc["summary"] = security._summary(doc["tools"], doc["findings"])
    doc["counts"] = security._counts(doc["findings"], 0)
    gated(doc)


def test_the_gate_rejects_an_absolute_path_in_a_location():
    doc = build(
        codeql=[[alert()]],
        states={
            build(codeql=[[alert()]])["findings"][0]["id"]: {
                "id": "x",
                "state": "accepted",
                "accepted_reason": "dev_only",
            }
        },
    )
    f = doc["findings"][0]
    f["state"], f["accepted_reason"] = "accepted", "dev_only"
    f["location"] = {"path": "/etc/passwd", "line": 1}
    doc["counts"] = security._counts(doc["findings"], 0)
    with pytest.raises(RedactionError):
        gated(doc)
    for path in (
        "/home/me/x.py",
        "console/../x.py",
        "C:\\x.py",
        "https://evil.example/x.py",
        "other/x.py",
    ):
        f["location"] = {"path": path, "line": 1}
        with pytest.raises(RedactionError):
            gated(doc)


def test_the_gate_rejects_a_url_a_12_digit_id_and_a_local_path_in_any_string():
    for value in ("https://evil.example/x", "x://y", "123456789012", "see /home/me/x", "a@b.c"):

        def put(doc, value=value):
            doc["findings"][0]["package"] = value

        message = broken(put, fixed_good)
        assert value not in message  # the message never holds the value


def test_the_gate_rejects_an_open_finding_with_a_package_or_advisory():
    def package(doc):
        doc["findings"][0]["package"] = "somepkg"

    def advisory(doc):
        doc["findings"][0]["advisory_id"] = GHSA

    assert "open finding carries a package or advisory" in broken(package)
    assert "open finding carries a package or advisory" in broken(advisory)


def test_the_gate_rejects_an_open_finding_with_a_location():
    def put(doc):
        f = doc["findings"][0]
        f["state"], f["location"] = "open", {"path": "console/x.py", "line": 1}

    assert "open finding carries a location" in broken(put)


def test_the_gate_rejects_inconsistent_states():
    def fixed_no_pr(doc):
        doc["findings"][0]["state"] = "fixed"

    def accepted_no_reason(doc):
        doc["findings"][0]["state"] = "accepted"

    def reason_on_open(doc):
        doc["findings"][0]["accepted_reason"] = "dev_only"

    def pr_on_open(doc):
        doc["findings"][0]["fixed_in_pr"] = 5

    for mutate in (fixed_no_pr, accepted_no_reason, reason_on_open, pr_on_open):
        broken(mutate)


def test_the_gate_rejects_oversized_fields():
    def long_package(doc):
        doc["findings"][0]["package"] = "a" * 101

    def long_version(doc):
        doc["tools"][1]["version"] = "1" * 33

    def long_rule(doc):
        doc["findings"][0]["rule_id"] = "r" * 81

    def too_many(doc):
        doc["findings"] = [dict(doc["findings"][0], id=f"{i:064x}") for i in range(501)]
        doc["counts"] = security._counts(doc["findings"], 0)
        doc["summary"] = []

    for mutate in (long_package, long_version, long_rule, too_many):
        broken(mutate, fixed_good)


def test_the_gate_rejects_bad_enums_and_patterns():
    def sev(doc):
        doc["findings"][0]["severity"] = "severe"

    def state(doc):
        doc["findings"][0]["state"] = "closed"

    def tool(doc):
        doc["tools"][0]["name"] = "zap"

    def reason(doc):
        doc["findings"][0]["accepted_reason"] = "because"

    def advisory(doc):
        doc["findings"][0]["advisory_id"] = "PYSEC-2026-1"

    def package(doc):
        doc["findings"][0]["package"] = "Bad Name!"

    def rule(doc):
        doc["findings"][0]["rule_id"] = "bad rule\n"

    def sha(doc):
        doc["commit_sha"] = "ABC"

    def text_key(doc):
        doc["summary"][0]["text_key"] = "all_clean"

    def stamp(doc):
        doc["generated_at"] = "yesterday"

    for mutate in (sev, state, tool, reason, advisory, package, rule, sha, text_key, stamp):
        broken(mutate, fixed_good)


def test_the_gate_rejects_extra_and_missing_fields_and_wrong_types():
    def extra_field(doc):
        doc["findings"][0]["title"] = "raw scanner text"

    def extra_top(doc):
        doc["note"] = "x"

    def missing(doc):
        del doc["counts"]

    def wrong_type(doc):
        doc["tools"][0]["ran"] = "yes"

    def float_line(doc):
        doc["findings"][0]["location"] = None
        doc["tools"][0]["exit_code"] = 1.5

    for mutate in (extra_field, extra_top, missing, wrong_type, float_line):
        broken(mutate)
    for not_a_doc in (None, [], "text", 7):
        with pytest.raises(RedactionError):
            gated(not_a_doc)


def test_the_gate_rejects_counts_summary_and_tool_inconsistencies():
    def counts(doc):
        doc["counts"]["open"] += 1

    def summary_id(doc):
        doc["summary"][0]["finding_ids"] = ["f" * 64]

    def dup(doc):
        doc["findings"].append(copy.deepcopy(doc["findings"][0]))

    def not_run(doc):
        doc["tools"][0]["ran"] = False
        doc["tools"][0]["exit_code"] = None
        doc["findings"][-1]["tool"] = "codeql"

    def exit_no_run(doc):
        doc["tools"][0]["ran"] = False
        doc["findings"] = [f for f in doc["findings"] if f["tool"] != "codeql"]
        doc["counts"] = security._counts(doc["findings"], 0)

    def reported_but_not_run(doc):  # tool_reported for a tool that did not run
        doc["tools"][0]["ran"] = False
        doc["tools"][0]["exit_code"] = None
        doc["findings"] = [f for f in doc["findings"] if f["tool"] != "codeql"]
        doc["counts"] = security._counts(doc["findings"], 0)
        doc["summary"] = security._summary(doc["tools"], doc["findings"])
        for s in doc["summary"]:
            if s["tool"] == "codeql":
                s["text_key"] = "tool_reported"

    def not_run_but_ran(doc):  # tool_not_run while the tool ran and has findings
        for s in doc["summary"]:
            if s["tool"] == "pip-audit":
                s["text_key"] = "tool_not_run"

    def tool_ids_differ(doc):
        for s in doc["summary"]:
            if s["tool"] == "pip-audit":
                s["finding_ids"] = []

    def state_ids_differ(doc):
        for s in doc["summary"]:
            if s["text_key"] == "open_findings":
                s["finding_ids"] = s["finding_ids"][:-1]

    def ran_without_exit(doc):
        doc["tools"][1]["exit_code"] = None

    for mutate in (
        counts,
        summary_id,
        dup,
        not_run,
        exit_no_run,
        reported_but_not_run,
        not_run_but_ran,
        tool_ids_differ,
        state_ids_differ,
        ran_without_exit,
    ):
        broken(mutate)


def test_the_gate_rejects_hostile_strings_and_keys():
    for hostile in ("arn:aws:iam::x", "s3://bucket", "x" * 40 + "\u202e", "bearer abc", "10.0.0.1"):

        def put(doc, hostile=hostile):
            doc["findings"][0]["package"] = hostile

        broken(put, fixed_good)

    def key(doc):
        doc["findings"][0]["injected\nkey::error::https://x"] = 1

    message = broken(key)
    assert "\n" not in message and "::" not in message
    assert "injected" not in message  # the hostile key text is never echoed


def test_the_gate_error_names_rules_and_paths_but_not_values():
    def put(doc):
        doc["findings"][0]["package"] = "SECRET-VALUE-https://evil.example"

    assert "SECRET-VALUE" not in broken(put, fixed_good)


def test_the_wording_rules_hold_for_every_enum_and_key():
    words = [*security.TOOLS, *security.SEVERITIES, *security.STATES, *security.TEXT_KEYS]
    words += list(security.ACCEPTED_REASONS)
    for word in words:
        assert not any(b in word for b in BANNED), word


def test_the_text_key_set_is_what_the_summary_uses():
    used = {s["text_key"] for s in good()["summary"]}
    assert used <= set(security.TEXT_KEYS)
