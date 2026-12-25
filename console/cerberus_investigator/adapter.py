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


class FakeAdapter:
    id = "fake"
    label = "Fake model (scripted, no cost)"
    eval_status = "not-a-model"
    cost = "none (fake model)"  # the fake model costs nothing; no ledger or price is involved
    serial = False  # sessions on the fake model may run in parallel (owner decision 2026-12-20)

    def __init__(self, script: Sequence[ModelTurn] = DEFAULT_SCRIPT):
        self.script = tuple(script)

    def complete(self, system, history, tools, max_output_tokens) -> ModelTurn:
        step = 0
        for message in reversed(history):
            if message["role"] == "user":
                break
            if message["role"] == "assistant":
                step += 1
        return self.script[step] if step < len(self.script) else ModelTurn(text=FAKE_ANSWER)
