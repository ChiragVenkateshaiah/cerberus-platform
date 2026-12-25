"""A stub Bedrock runtime for the offline adapter tests (plan 21.11e). No AWS, no network.

`StubRuntime(replies)` answers each `converse` call with the next item: a dict is the reply and an
exception instance is raised. It keeps the request of each call. `StubRegions` maps each Region to
its StubRuntime, and is the `runtime_for` of the adapter. `full_gates` writes every committed and
owner file of one offered model into a temp folder, with values the test makes up.
"""

import json
import os
import stat


class ClientError(Exception):
    """The shape of a botocore ClientError: a `response` dict with a code and a message."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.response = {"Error": {"Code": code, "Message": message}}


class ReadTimeoutError(Exception):
    """Named as the botocore read timeout (the adapter reads the class name)."""


class StubRuntime:
    def __init__(self, replies=()):
        self.replies = list(replies)
        self.requests: list[dict] = []

    def converse(self, **kwargs):
        self.requests.append(kwargs)
        if not self.replies:
            raise AssertionError("no scripted reply left")
        item = self.replies.pop(0)
        if isinstance(item, BaseException):
            raise item
        return item


class StubRegions:
    """The runtime_for of the adapter: one StubRuntime per Region. `asked` keeps each call."""

    def __init__(self, runtimes=None):
        self.runtimes = dict(runtimes or {})
        self.asked: list[str] = []

    def __call__(self, region):
        self.asked.append(region)
        return self.runtimes.get(region)


def usage_block(tokens_in: int, tokens_out: int) -> dict:
    return {
        "inputTokens": tokens_in,
        "outputTokens": tokens_out,
        "totalTokens": tokens_in + tokens_out,
    }


def text_reply(text: str, stop: str = "end_turn", usage=(100, 20)) -> dict:
    return {
        "output": {"message": {"role": "assistant", "content": [{"text": text}]}},
        "stopReason": stop,
        "usage": usage_block(*usage),
    }


def tool_reply(name: str, arguments: dict, tool_id: str = "stub-1", text=None, usage=(100, 20)):
    content = [{"text": text}] if text else []
    content.append({"toolUse": {"toolUseId": tool_id, "name": name, "input": arguments}})
    return {
        "output": {"message": {"role": "assistant", "content": content}},
        "stopReason": "tool_use",
        "usage": usage_block(*usage),
    }


def _owner_mode(path) -> None:
    os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)


def full_gates(
    tmp_path,
    *,
    key: str = "stub-model",
    prompt_sha: str,
    rules_sha: str,
    canada: bool = False,
    canada_source: bool | None = None,
    offered: bool = True,
    passing_row: bool = True,
    owner: dict | None = None,
    prices=(1.0, 1.0),
    premium: float = 0.0,
):
    """The committed and owner files of one offered model, in `tmp_path`. Returns their paths.

    The values are the test's own. No real profile id, Region reason or price is committed.
    """
    ai_home = tmp_path / "ai-home"
    ai_home.mkdir(parents=True, mode=0o700, exist_ok=True)
    rows = tmp_path / "rows.json"
    committed = tmp_path / "committed.json"
    model_row = {
        "model": key,
        "date": "2026-12-25",
        "sessions_passed": 20,
        "sessions_total": 20,
        "injection_passed": True,
        "prompt_sha256": prompt_sha,
        "rules_sha256": rules_sha,
    }
    rows.write_text(json.dumps({"rows": [model_row] if passing_row else []}))
    committed.write_text(
        json.dumps(
            {
                "models": [
                    {
                        "id": key,
                        "label": "Stub model",
                        "offered": offered,
                        "canada_source": canada if canada_source is None else canada_source,
                        "eval_row": rows.name,
                        "eval_status": "pending",
                        "profile_id": None,
                        "price_in": None,
                        "price_out": None,
                        "premium": None,
                    }
                ]
            }
        )
    )
    entry = owner or {
        "profile_id": "us.stub.model-v1:0",
        "source_region": "ca-central-1" if canada else "us-east-1",
        "region_reason": "canada_source_confirmed" if canada else "canada_not_confirmed",
        "price_in": prices[0],
        "price_out": prices[1],
        "premium": premium,
        "max_usd": 1.0,
        "canada_confirmed": canada,
    }
    config = ai_home / "console-models.json"
    config.write_text(json.dumps({key: entry}))
    _owner_mode(config)
    return {"ai_home": ai_home, "committed": committed, "rows": rows}
