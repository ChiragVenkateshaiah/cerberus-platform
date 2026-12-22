"""The frozen sample (plan 18.8, like 14.3c): fresh run equals the committed report; fixtures
hold no sealed truth and no machine path; the Converse additions and the CLI."""

import re

import pytest

from agent_eval import bedrock
from triage import frozen, triage_cli, triage_prompt

FIXTURE_FILES = sorted(frozen.DIR.rglob("*.json"))


def test_the_committed_report_equals_a_fresh_run():
    md, js = frozen.texts(frozen.run())
    assert (frozen.OUT_DIR / frozen.REPORT_MD).read_text(encoding="utf-8") == md
    assert (frozen.OUT_DIR / frozen.REPORT_JSON).read_text(encoding="utf-8") == js


def test_main_checks_by_default_and_exits_one_on_drift(tmp_path, capsys):
    assert frozen.main([]) == 0
    assert frozen.main([], out_dir=tmp_path) == 1  # nothing committed there
    assert "differs" in capsys.readouterr().err
    assert frozen.main(["--write"], out_dir=tmp_path) == 0
    assert frozen.main([], out_dir=tmp_path) == 0


def test_write_twice_gives_the_same_bytes(tmp_path):
    frozen.write(frozen.run(), tmp_path)
    first = [(tmp_path / n).read_bytes() for n in (frozen.REPORT_MD, frozen.REPORT_JSON)]
    frozen.write(frozen.run(), tmp_path)
    assert first == [(tmp_path / n).read_bytes() for n in (frozen.REPORT_MD, frozen.REPORT_JSON)]


def test_a_broken_fixture_exits_two(tmp_path, capsys):
    assert frozen.main([], directory=tmp_path) == 2
    assert "score error" in capsys.readouterr().err


def test_there_are_eight_fixtures_and_they_say_synthetic():
    records = [p for p in FIXTURE_FILES if p.parent.name == "records"]
    assert len(records) == 8
    assert '"synthetic": true' in (frozen.DIR / "truth.json").read_text(encoding="utf-8")


@pytest.mark.parametrize("path", FIXTURE_FILES, ids=lambda p: p.name)
def test_fixtures_hold_no_sealed_truth_and_no_machine_path(path):
    text = path.read_text(encoding="utf-8")
    for needle in (
        ".cerberus",
        "e1-" + "truth",
        "e1-dev-001",
        "e1-salt",
        "/home/",
        "/Users/",
        "arn:aws",
    ):
        assert needle not in text
    assert not re.search(r"\d{12}", text)


def test_the_committed_report_has_no_path_clock_or_fence():
    text = (frozen.OUT_DIR / frozen.REPORT_MD).read_text(encoding="utf-8")
    text += (frozen.OUT_DIR / frozen.REPORT_JSON).read_text(encoding="utf-8")
    assert "/home/" not in text and "```" not in text
    assert not re.search(r"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d", text)  # no clock


def test_the_prompt_defines_the_incident_and_the_three_decoys_and_gives_no_label():
    p = triage_prompt.SYSTEM_PROMPT
    assert "60 minutes or more" in p and "network-wide" in p
    assert "many-payee batch" in p and "shorter than 15 minutes" in p
    assert "DATA" in p and "tool_data" in p
    user = triage_prompt.build_user_prompt({"id": "w01", "from": "A", "to": "B"})
    assert "w01" in user and "incident" not in user.lower()


# ---- Converse additions (bedrock.py) ------------------------------------------------------


class FakeRuntime:
    def __init__(self, response=None, raises=None):
        self.response, self.raises, self.calls = response, raises, []

    def converse(self, **kwargs):
        self.calls.append(kwargs)
        if self.raises:
            raise self.raises
        return self.response


RESPONSE = {
    "output": {"message": {"role": "assistant", "content": [{"text": "hi"}]}},
    "stopReason": "end_turn",
    "usage": {"inputTokens": 10, "outputTokens": 2},
}


def test_converse_turn_sends_tool_config_and_returns_the_message():
    rt = FakeRuntime(RESPONSE)
    client = bedrock.BedrockClient(rt, "us.vendor.model-v1:0")
    cfg = {"tools": []}
    msgs = [{"role": "user", "content": [{"text": "x"}]}]
    out = client.converse_turn("sys", msgs, cfg, 300)
    assert out["stop_reason"] == "end_turn" and out["input_tokens"] == 10
    sent = rt.calls[0]
    assert sent["toolConfig"] == cfg and sent["messages"] == msgs
    assert sent["inferenceConfig"] == {"temperature": 0, "maxTokens": 300}


def test_converse_turn_errors_have_fixed_text():
    leaky = RuntimeError("arn:aws:iam::123456789012:role/x")
    client = bedrock.BedrockClient(FakeRuntime(raises=leaky), "us.vendor.model-v1:0")
    with pytest.raises(bedrock.BedrockError) as exc:
        client.converse_turn("s", [], {}, 1)
    assert "123456789012" not in str(exc.value)
    bad = bedrock.BedrockClient(FakeRuntime({"output": {}}), "us.vendor.model-v1:0")
    with pytest.raises(bedrock.BedrockError):
        bad.converse_turn("s", [], {}, 1)


def test_the_sweep_defaults_of_make_runtime_are_unchanged():
    import inspect

    sig = inspect.signature(bedrock.make_runtime)
    assert sig.parameters["region"].default == "us-east-1"
    assert sig.parameters["role_name"].default == "cerberus-ops-agent"
    assert sig.parameters["session_seconds"].default == 900


@pytest.mark.parametrize("bad", [{"region": "nowhere"}, {"role_name": "a/b"},
                                 {"session_seconds": 10}, {"session_seconds": True}])  # fmt: skip
def test_make_runtime_checks_its_arguments_before_any_boto3_import(bad):
    with pytest.raises(bedrock.BedrockError):
        bedrock.make_runtime(**bad)


def test_tool_result_message_shape():
    m = bedrock.tool_result_message("u1", "data")
    assert m["role"] == "user"
    assert m["content"][0]["toolResult"] == {"toolUseId": "u1", "content": [{"text": "data"}]}


# ---- the CLI ------------------------------------------------------------------------------


@pytest.mark.parametrize("argv", [[], ["inc-1"], ["bad id!"], ["x" * 200]])
def test_the_cli_is_fail_open(argv, capsys):
    assert triage_cli.main(argv, env={}) == 0
    assert "Nothing was run" in capsys.readouterr().out
