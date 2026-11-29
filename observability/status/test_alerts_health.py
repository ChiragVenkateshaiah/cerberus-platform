"""Tests for observability/alerts/alerts_health.py: canned AMP replies, no AWS.

The script lives next to the rules file; its tests sit here so the existing
status pytest runs (make verify and the code-ci status-tests job) cover it.
Run: pytest observability/status
"""

import json
import sys
from pathlib import Path

import aws_send
import pytest

ALERTS_DIR = Path(__file__).resolve().parents[1] / "alerts"
sys.path.insert(0, str(ALERTS_DIR))

import alerts_health  # noqa: E402

WORKSPACE_ID = "ws-11111111-2222-3333-4444-5555555555ab"
BASE = f"https://aps-workspaces.us-east-1.amazonaws.com/workspaces/{WORKSPACE_ID}/"
SECRETS = ("Authorization", "SESSIONTOKENFAKE", "X-Amz-Security-Token", WORKSPACE_ID)
NAMES = sorted(alerts_health.expected_names())


def rule(name, health="ok", error=""):
    return {"name": name, "health": health, "state": "inactive", "lastError": error}


def rules_reply(rules, groups=1):
    grp = [{"name": "cerberus-status", "file": "x", "rules": rules}] if groups else []
    return json.dumps({"status": "success", "data": {"groups": grp}})


def alerts_reply(alerts=()):
    return json.dumps({"status": "success", "data": {"alerts": list(alerts)}})


GOOD = rules_reply([rule(n) for n in NAMES])


class FakeTarget:
    replies = {}

    def __init__(self, session):
        self.base = BASE

    def call(self, method, url, body=None, headers=None):
        assert method == "GET"
        return self.replies[url.removeprefix(BASE)]


def go(monkeypatch, rules=(200, GOOD), alerts=None):
    alerts = alerts or (200, alerts_reply())
    FakeTarget.replies = {"api/v1/rules": rules, "api/v1/alerts": alerts}
    monkeypatch.setattr(aws_send, "Target", FakeTarget)
    out = []
    code = alerts_health.run(session=object(), out=out.append)
    text = "\n".join(out)
    for secret in SECRETS:
        assert secret not in text
    return code, text


def test_rules_file_has_names():
    assert "CerberusErrorBudgetBurn" in NAMES


def test_all_ok(monkeypatch):
    firing = {"state": "firing", "labels": {"alertname": "CerberusRunFailed", "execution": "e1"}}
    code, text = go(monkeypatch, alerts=(200, alerts_reply([firing])))
    assert code == 0
    assert "all rules ok" in text
    assert "CerberusRunFailed execution=e1" in text


def test_unhealthy_rule(monkeypatch):
    rules = [rule(n) for n in NAMES]
    rules[0] = rule(NAMES[0], "err", "query exceeds the limit")
    code, text = go(monkeypatch, rules=(200, rules_reply(rules)))
    assert code == 1
    assert f"{NAMES[0]}: health is 'err'" in text
    assert "query exceeds the limit" in text


def test_last_error_with_health_ok(monkeypatch):
    rules = [rule(n) for n in NAMES]
    rules[1] = rule(NAMES[1], "ok", "late error")
    code, text = go(monkeypatch, rules=(200, rules_reply(rules)))
    assert code == 1
    assert "lastError: late error" in text


def test_no_groups(monkeypatch):
    code, text = go(monkeypatch, rules=(200, rules_reply([], groups=0)))
    assert code == 1
    assert "not loaded" in text


def test_403(monkeypatch):
    code, text = go(monkeypatch, rules=(403, '{"message":"denied"}'))
    assert code == 1
    assert "needs the aps:ListRules grant: root paste pending" in text


def test_alerts_call_not_200(monkeypatch):
    code, text = go(monkeypatch, alerts=(500, "boom"))
    assert code == 1
    assert "HTTP 500" in text


@pytest.mark.parametrize("reply", ["not json", "[]", '{"status":"error"}', '{"status":"success"}'])
def test_malformed(monkeypatch, reply):
    code, text = go(monkeypatch, rules=(200, reply))
    assert code == 1
    assert "FAIL" in text


def test_missing_rule(monkeypatch):
    code, text = go(monkeypatch, rules=(200, rules_reply([rule(n) for n in NAMES[1:]])))
    assert code == 1
    assert f"rule {NAMES[0]} is in status.rules.yaml but missing in AMP" in text


def test_extra_rule(monkeypatch):
    rules = [rule(n) for n in NAMES] + [rule("SomethingElse")]
    code, text = go(monkeypatch, rules=(200, rules_reply(rules)))
    assert code == 1
    assert "rule SomethingElse is in AMP but not in status.rules.yaml" in text


def test_oversized(monkeypatch):
    code, text = go(monkeypatch, rules=(200, "x" * aws_send.READ_MAX))
    assert code == 1
    assert "larger than" in text


ACCOUNT = "123456789012"
ARN = f"arn:aws:sts::{ACCOUNT}:assumed-role/cerberus-admin/session"


def leaks(text):
    return ACCOUNT in text or "arn:aws" in text or WORKSPACE_ID in text


def test_target_init_error_prints_no_message(monkeypatch, capsys):
    class Boom:
        def __init__(self, session):
            try:
                raise ValueError("AccessDenied")
            except ValueError as cause:
                raise aws_send.AwsError(
                    f"cannot list AMP workspaces: {ARN} account {ACCOUNT} {WORKSPACE_ID}"
                ) from cause

    monkeypatch.setattr(aws_send, "Target", Boom)
    out = []
    assert alerts_health.run(session=object(), out=out.append) == 1
    captured = capsys.readouterr()
    seen = "\n".join(out) + captured.out + captured.err
    assert not leaks(seen)
    assert "ValueError" in seen


@pytest.mark.parametrize("status", [500, 403])
def test_reply_body_redacted(monkeypatch, status, capsys):
    body = f"{ARN} account {ACCOUNT} {WORKSPACE_ID}"
    code, text = go(monkeypatch, alerts=(status, body))
    captured = capsys.readouterr()
    assert code == 1
    assert not leaks(text + captured.out + captured.err)
    if status == 500:
        assert "HTTP 500" in text
        assert "<REDACTED>" in text


def test_alerts_call_403(monkeypatch):
    code, text = go(monkeypatch, alerts=(403, '{"message":"denied"}'))
    assert code == 1
    assert "alerts: HTTP 403" in text


def test_health_absent(monkeypatch):
    rules = [rule(n) for n in NAMES]
    del rules[0]["health"]
    code, text = go(monkeypatch, rules=(200, rules_reply(rules)))
    assert code == 1
    assert f"rule {NAMES[0]}: health is None" in text


def test_health_unknown(monkeypatch):
    rules = [rule(n) for n in NAMES]
    rules[0] = rule(NAMES[0], "unknown")
    code, text = go(monkeypatch, rules=(200, rules_reply(rules)))
    assert code == 1
    assert f"rule {NAMES[0]}: health is 'unknown'" in text


def test_empty_expected_names_fails(monkeypatch, tmp_path):
    empty = tmp_path / "rules.yaml"
    empty.write_text("groups: []\n")
    FakeTarget.replies = {"api/v1/rules": (200, GOOD), "api/v1/alerts": (200, alerts_reply())}
    monkeypatch.setattr(aws_send, "Target", FakeTarget)
    out = []
    assert alerts_health.run(session=object(), rules_file=empty, out=out.append) == 1
    text = "\n".join(out)
    assert "no rule names parsed" in text
    assert "all rules ok" not in text


def test_name_regex_quotes_and_comments(tmp_path):
    f = tmp_path / "r.yaml"
    f.write_text(
        "rules:\n"
        "  - alert: Plain\n"
        '  - alert: "Double"  # note\n'
        "  - alert: 'Single'\n"
        "  - record: Rec # trailing\n"
        "    expr: x\n"
    )
    assert alerts_health.expected_names(f) == {"Plain", "Double", "Single", "Rec"}


def test_no_credentials_in_output(monkeypatch):
    class Err(FakeTarget):
        def call(self, *args, **kwargs):
            raise aws_send.AwsError(f"request to {BASE} failed")

    monkeypatch.setattr(aws_send, "Target", Err)
    out = []
    assert alerts_health.run(session=object(), out=out.append) == 1
    text = "\n".join(out)
    assert WORKSPACE_ID not in text
    assert "<WORKSPACE_ID>" in text
