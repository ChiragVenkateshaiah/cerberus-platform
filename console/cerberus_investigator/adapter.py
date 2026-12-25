"""The model adapter interface and the fake one (ADR 0039 D5).

`FakeAdapter` replays scripted turns at $0. It holds no state between calls: the step of the
script is the number of model calls already in the current turn, so sessions cannot affect each
other. The Bedrock adapter is step 21.11e.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class ToolCall:
    name: str
    arguments: dict


@dataclass(frozen=True)
class ModelTurn:
    """One whole model response. With no tool call, the turn ends with `text`."""

    text: str = ""
    tool_calls: tuple = ()
    # (input, output) tokens as the provider reports them; None when the adapter reports none.
    usage: tuple[int, int] | None = None


class ModelAdapter(Protocol):
    id: str
    label: str
    eval_status: str
    cost: str  # the cost as the adapter states it, shown as text; "" when none is stated
    serial: bool  # True: one turn in flight on the whole server (S4); the fake adapter is False

    def complete(
        self, system: str, history: list[dict], tools: list[dict], max_output_tokens: int
    ) -> ModelTurn:
        """One model call. `history` ends with the current user message or a tool result."""


FAKE_ANSWER = (
    "This is a scripted reply from the fake model. No model was called and nothing was analysed. "
    "The tool results above come from the recorded run data."
)
DEFAULT_SCRIPT = (
    ModelTurn(tool_calls=(ToolCall("runs", {}),)),
    ModelTurn(tool_calls=(ToolCall("review", {"id": "latest"}),)),
    ModelTurn(text=FAKE_ANSWER),
)
# The demo of a failed tool block (B5 in docs/guides/m1-verification.md). The question must be
# exactly this text, after the cleaning of `loop.bounded`. Any other question, including one that
# only contains it, gets the default script. The run id is malformed, so the real tool refuses it
# with its fixed text.
DEMO_FAILED_TRIGGER = "demo: failed tool"
FAILED_ANSWER = "The tool could not read that record, so I cannot say."
DEMO_FAILED_SCRIPT = (
    ModelTurn(tool_calls=(ToolCall("run", {"id": "-bad-run"}),)),
    ModelTurn(text=FAILED_ANSWER),
)


class FakeAdapter:
    id = "fake"
    label = "Fake model (scripted, no cost)"
    eval_status = "not-a-model"
    cost = "none (fake model)"  # the fake model costs nothing; no ledger or price is involved
    serial = False  # sessions on the fake model may run in parallel (owner decision 2026-12-20)

    def __init__(self, script: Sequence[ModelTurn] = DEFAULT_SCRIPT):
        self.script = tuple(script)

    def complete(self, system, history, tools, max_output_tokens) -> ModelTurn:
        script = self.script
        if script == DEFAULT_SCRIPT and _last_user_text(history) == DEMO_FAILED_TRIGGER:
            script = DEMO_FAILED_SCRIPT
        step = 0
        for message in reversed(history):
            if message["role"] == "user":
                break
            if message["role"] == "assistant":
                step += 1
        return script[step] if step < len(script) else ModelTurn(text=FAKE_ANSWER)


def _last_user_text(history) -> str:
    """The text of the last user message, as the model input has it (masked and cleaned)."""
    for message in reversed(history):
        if message["role"] == "user":
            return message.get("text", "")
    return ""
