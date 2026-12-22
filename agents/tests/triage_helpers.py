"""Shared fakes for the triage tests: a scripted Converse client and bound tools. No AWS."""

import json

WINDOW = {"id": "w01", "from": "2026-11-25T08:30Z", "to": "2026-11-25T12:30Z"}


def tool_use_turn(*calls, tokens=(1000, 50), text=""):
    """A turn where the model asks for tools. calls: (name, input) pairs."""
    content = [{"text": text}] if text else []
    for n, (name, args) in enumerate(calls, 1):
        content.append({"toolUse": {"toolUseId": f"u{n}", "name": name, "input": args}})
    return {
        "message": {"role": "assistant", "content": content},
        "stop_reason": "tool_use",
        "input_tokens": tokens[0],
        "output_tokens": tokens[1],
    }


def answer_turn(answer, tokens=(1500, 120)):
    text = answer if isinstance(answer, str) else json.dumps(answer)
    return {
        "message": {"role": "assistant", "content": [{"text": text}]},
        "stop_reason": "end_turn",
        "input_tokens": tokens[0],
        "output_tokens": tokens[1],
    }


class ScriptedClient:
    """Mimics BedrockClient.converse_turn with a fixed list of turns."""

    def __init__(self, turns):
        self.turns = list(turns)
        self.calls = []

    def converse_turn(self, system, messages, tool_config, max_tokens):
        self.calls.append(
            {
                "system": system,
                "messages": json.loads(json.dumps(messages)),
                "tool_config": tool_config,
                "max_tokens": max_tokens,
            }  # fmt: skip
        )
        if not self.turns:
            raise AssertionError("the script is empty: an unexpected model call")
        return self.turns.pop(0)


SPEC = {
    "name": "series",
    "description": "test tool",
    "inputSchema": {"json": {"type": "object", "properties": {"issuer": {"type": "string"}}}},
}


def impls(result=None, seen=None):
    """One tool, `series`, that returns `result` and records the run id it was bound with."""

    def run(run_id, args):
        if seen is not None:
            seen.append((run_id, args))
        return result if result is not None else {"issuer": "p03", "rows": []}

    return {"series": {"spec": SPEC, "run": run}}


def good_answer(**over):
    base = {
        "finding": True,
        "issuer": "p03",
        "start": "2026-11-25T09:30Z",
        "type": "reject_surge",
        "numbers": [{"label": "reject rate", "value": 0.09, "cite": "t1:rows.0.reject_rate"}],
        "note": "The rate is 0.09.",
    }
    base.update(over)
    return base


RESULT = {"issuer": "p03", "rows": [{"minute": "2026-11-25T09:30Z", "reject_rate": 0.09}]}


# ---- the freeze (18.8 PR C) -----------------------------------------------------------------

GOOD_MODEL = {
    "row": "primary",
    "profile_id": "us.vendor.model-v1:0",
    "model_id": "vendor.model-v1:0",
    "source_region": "ca-central-1",
    "routed_regions": ["ca-central-1"],
    "price_in": 1.0,
    "price_out": 5.0,
    "premium": 0.1,
    "max_usd": 0.5,
    "region_reason": None,
}


def freeze_root(tmp_path, models=None, state="draft"):
    """A tmp copy of the hashed repo files with a FROZEN.json written by freeze.write/freeze.

    `models` None keeps the placeholder row. A `frozen` state needs real models.
    """
    import shutil
    from pathlib import Path

    from triage import freeze

    for rel in (
        *freeze.TOOL_FILES,
        *freeze.LOOP_FILES,
        *freeze.SCORER_FILES,
        *freeze.HARNESS_FILES,
    ):
        target = Path(tmp_path) / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(freeze.ROOT / rel, target)
    models = models or [freeze.placeholder_model()]
    freeze.write(freeze.compute(tmp_path, models=models), tmp_path)
    if state == freeze.FROZEN:
        freeze.freeze(tmp_path)
    return Path(tmp_path)
