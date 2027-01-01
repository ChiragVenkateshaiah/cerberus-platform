"""A stub Bedrock runtime for the offline adapter tests (plan 21.11e). No AWS, no network.

`StubRuntime(replies)` answers each `converse` call with the next item: a dict is the reply and an
exception instance is raised. It keeps the request of each call. Its `config` reports one attempt
and the 5 and 30 second timeouts (the values the adapter requires; written here as literals, so a
test can see a change). `StubRegions` maps each Region to its StubRuntime, and is the `runtime_for`
of the adapter. `full_gates` writes every committed, owner and eval-row file of one offered model.
The AI home of the live path is `~/.cerberus`: the tests set HOME to a temp folder (an autouse
fixture), so the real home is never used.
"""

import hashlib
import json
import os
import stat
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

from cerberus_investigator import model_catalog

# The spend clock of the offline tests: 2026-12-25 12:00 UTC, in the month of the table (2026-12).
# The ledger month comes from this clock. The real clock is in 2027-01 and is refused (cap_month).
TEST_DAY_EPOCH = datetime(2026, 12, 25, 12, tzinfo=UTC).timestamp()


def pin_spend_clock(monkeypatch) -> None:
    """Make the factories book spend on TEST_DAY_EPOCH, unless a test passes its own clock.

    The default `clock=time.time` is bound when the class is defined, so patching `time.time` does
    not reach it. This wraps `__init__` and fills in `clock` only when the caller leaves it out.
    """
    from cerberus_investigator import bedrock_adapter  # imported here: the agents path is needed

    real_init = bedrock_adapter.BedrockAdapterFactory.__init__

    def init(self, route, runtime_for, **kwargs):
        kwargs.setdefault("clock", lambda: TEST_DAY_EPOCH)
        real_init(self, route, runtime_for, **kwargs)

    monkeypatch.setattr(bedrock_adapter.BedrockAdapterFactory, "__init__", init)


class ClientError(Exception):
    """The shape of a botocore ClientError: a `response` dict with a code and a message."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.response = {"Error": {"Code": code, "Message": message}}


class ReadTimeoutError(Exception):
    """Named as the botocore read timeout (the adapter reads the class name)."""


def runtime_config(**over) -> SimpleNamespace:
    """The config a runtime reports: one attempt, 5 s connect and 30 s read, unless changed."""
    config = {"max_attempts": 1, "connect_timeout": 5, "read_timeout": 30}
    config.update(over)
    return SimpleNamespace(**config)


class StubRuntime:
    def __init__(self, replies=(), config=None):
        self.replies = list(replies)
        self.requests: list[dict] = []
        self.config = runtime_config() if config is None else config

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


def passing_record(row: dict) -> dict:
    """A run record that agrees with `row` (the row without record_sha256).

    It has 20 session cases and one injection case, all passed, and its proposed_row is `row`.
    """
    cases = [
        {"id": f"s{n:02d}", "kind": "session", "passed": True, "rule": "r", "outcome": "ok"}
        for n in range(model_catalog.SESSIONS)
    ]
    cases.append({"id": "i01", "kind": "injection", "passed": True, "rule": "r", "outcome": "ok"})
    return {"run_id": "stub", "date": row["date"], "cases": cases, "proposed_row": dict(row)}


def write_passing_record(records_dir, row: dict) -> str:
    """Write `passing_record(row)` under `records_dir`. Returns the sha256 of the file text."""
    text = json.dumps(passing_record(row), sort_keys=True, indent=2) + "\n"
    path = Path(records_dir) / model_catalog.record_name(row["date"])
    path.write_text(text)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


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
    profile_id: str | None = "us.stub.model-v1:0",
):
    """The committed, owner and eval-row files of one offered model. Returns their paths.

    The committed file holds the profile id and the prices (ADR 0039 D5); the owner file holds
    only the Region choice and the limits. The record file of the row is written here too, under
    `records` (the row's `record_sha256` is its sha256). The values are the test's own.
    """
    tmp_path = Path(tmp_path)
    tmp_path.mkdir(parents=True, exist_ok=True)
    ai_home = Path.home() / ".cerberus"  # the live path's home: HOME is a temp folder in tests
    ai_home.mkdir(parents=True, mode=0o700, exist_ok=True)
    records = Path(model_catalog.RUNS_DIR)  # a test points RUNS_DIR at a temp folder
    records.mkdir(parents=True, exist_ok=True)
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
        "house_rules_sha256": "absent",
        "profile_id": profile_id,
        "corpus_sha256": model_catalog.corpus_sha256(),
    }
    model_row["record_sha256"] = write_passing_record(records, model_row)
    rows.write_text(json.dumps({"rows": [model_row] if passing_row else []}))
    priced = prices is not None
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
                        "profile_id": profile_id,
                        "price_in": prices[0] if priced else None,
                        "price_out": prices[1] if priced else None,
                        "premium": premium if priced else None,
                        "price_page_date": "2026-12-20" if priced else None,
                    }
                ]
            }
        )
    )
    entry = owner or {
        "source_region": "ca-central-1" if canada else "us-east-1",
        "region_reason": "canada_source_confirmed" if canada else "canada_not_confirmed",
        "max_usd": 1.0,
        "canada_confirmed": canada,
    }
    config = ai_home / "console-models.json"
    config.write_text(json.dumps({key: entry}))
    _owner_mode(config)
    return {"ai_home": ai_home, "committed": committed, "rows": rows, "records": records}
