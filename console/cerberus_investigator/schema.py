"""The API shapes and the OpenAPI document (ADR 0039 D2).

The clients generate their types from the committed `openapi.json`. A test holds it to
`document()` and holds the server's answers to these models. No route serves it.

    python -m cerberus_investigator.schema > console/cerberus_investigator/openapi.json
"""

import json
import sys
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.json_schema import models_json_schema

from cerberus_investigator import refs
from cerberus_investigator.loop import MAX_MESSAGE_BYTES

TOKEN_HEADER = "X-Cerberus-Token"  # noqa: S105 - a header name, not a secret
MAX_BODY_BYTES = 32 * 1024  # a 4 KB message, with room for JSON escapes
TITLE_CHARS = 60  # a session title in the list (ADR 0043 D1, card 21.20a)
PREVIEW_CHARS = 80  # the last message in the list
RUN_STEPS = 100  # steps shown in one run view; `total` counts all of them (step 21.20n)
RUN_NAME_CHARS = 40  # a tool name in a run step, as the tool block header shows it
MODEL_CHARS = 64  # a model id in a run view; the same bound the request accepts
COST_CHARS = 64  # the cost text a model list carries (Model.cost)


class _Shape(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class SessionRequest(_Shape):
    model: str = Field(default=None, max_length=64)


class EmptyRequest(_Shape):
    """A POST with no fields. The body must still be JSON: `{}`."""


class CancelRequest(_Shape):
    """The turn to stop. A cancel for another turn is refused, so it cannot stop the next one."""

    turn: int


class TurnRequest(_Shape):
    message: str = Field(
        min_length=1,
        max_length=MAX_MESSAGE_BYTES,
        description=f"At most {MAX_MESSAGE_BYTES} bytes of UTF-8. Synthetic text only.",
    )
    model: str = Field(default=None, max_length=64)


class SessionCreated(_Shape):
    ok: Literal[True]
    session_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    model: str


class EvidenceRef(_Shape):
    """One evidence ref of a user message: its label and the line the server built (21.20f)."""

    ref: str = Field(pattern=refs.LABEL, description="A session id, with `#n` for one step.")
    line: str = Field(max_length=refs.LINE_CHARS, description="One line, masked and escaped.")


class TurnAccepted(_Shape):
    ok: Literal[True]
    turn: int
    refs: list[EvidenceRef] = Field(
        default_factory=list, description="The refs sent; at most 3. Not required (additive)."
    )


class SessionSummary(_Shape):
    session_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    created: int
    model: str
    turns: int
    busy: bool
    title: str = Field(max_length=TITLE_CHARS, description="The first user message, cut; masked.")
    preview: str = Field(
        max_length=PREVIEW_CHARS, description="The last message text, cut; masked."
    )


class SessionList(_Shape):
    ok: Literal[True]
    sessions: list[SessionSummary]


class ToolCallRecord(_Shape):
    id: str
    name: str
    arguments: dict[str, str]


class HistoryUser(_Shape):
    kind: Literal["user"]
    turn: int
    text: str
    refs: list[EvidenceRef] = Field(
        default_factory=list, description="The refs sent; at most 3. Not required (additive)."
    )


class HistoryModelCall(_Shape):
    kind: Literal["model_call"]
    turn: int
    input_tokens: int
    limit_tokens: int
    basis: Literal["estimate"]


class HistoryAssistant(_Shape):
    kind: Literal["assistant"]
    turn: int
    text: str
    tool_calls: list[ToolCallRecord]


class HistoryToolResult(_Shape):
    kind: Literal["tool_result"]
    turn: int
    id: str
    name: str
    ok: bool
    text: str


class HistoryTurnDone(_Shape):
    kind: Literal["turn_done"]
    turn: int


class HistoryTurnFailed(_Shape):
    kind: Literal["turn_failed"]
    turn: int
    reason: str


HISTORY_ITEMS = (
    HistoryUser,
    HistoryModelCall,
    HistoryAssistant,
    HistoryToolResult,
    HistoryTurnDone,
    HistoryTurnFailed,
)


class HistoryPage(_Shape):
    """One page of a stored session. Text is masked; `items` is set in `document()`."""

    ok: Literal[True]
    session_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    model: str
    created: int
    busy: bool
    total: int
    offset: int
    items: list[dict]


class RunStep(_Shape):
    """One model call or one tool call of a session, in stored order. No tool output is included."""

    kind: Literal["model_call", "tool_call"]
    turn: int
    name: str = Field(
        max_length=RUN_NAME_CHARS,
        description="The tool name, masked and cut. Empty for a model call.",
    )
    status: Literal["ok", "failed", "not_run"]
    stop_reason: Literal[
        "tool_use",
        "end_turn",
        "model_unavailable",
        "tool_limit",
        "call_limit",
        "context_limit",
        "cancelled",
        "internal",
        "none",
    ] = Field(description="How a model call ended. `none` for a tool call.")
    tokens_in: int = Field(
        description="The input estimate of a model call (ADR 0039 D4). 0 for a tool call."
    )
    tokens_out: int = Field(description="Always 0 in this build: no output count is stored.")
    timed: bool = Field(description="True when `duration_ms` was recorded. Not in this build.")
    duration_ms: int = Field(description="Milliseconds. 0 when `timed` is false.")


class RunView(_Shape):
    """The timeline of one stored session (step 21.20n). Aggregates only; no tool text."""

    ok: Literal[True]
    session_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    model: str = Field(max_length=MODEL_CHARS)
    created: int
    busy: bool
    turns: int
    total: int = Field(description="All steps of the session.")
    truncated: bool = Field(description="True when `total` is more than the steps shown.")
    cost: Literal["none"] = Field(
        description="The fake model costs nothing. No billed count is stored in this build."
    )
    steps: list[RunStep] = Field(description=f"At most {RUN_STEPS} steps, in stored order.")


class CancelAccepted(_Shape):
    ok: Literal[True]
    turn: int


class Deleted(_Shape):
    ok: Literal[True]
    session_id: str = Field(pattern=r"^[0-9a-f]{32}$")


class AwsView(_Shape):
    """One AWS view (ADR 0041 D3). `text` is empty when `available` is false."""

    ok: Literal[True]
    command: Literal["status", "runs", "cost"]
    source: Literal["recorded", "live"]
    available: bool
    text: str


class Model(_Shape):
    id: str
    label: str
    eval_status: str
    cost: str = Field(
        default="",
        max_length=COST_CHARS,
        description=(
            "The model cost as the adapter states it. Empty when no cost is stated. "
            "No amount is computed here."
        ),
    )


class ModelList(_Shape):
    ok: Literal[True]
    models: list[Model]


class Error(_Shape):
    ok: Literal[False]
    error: str
    text: str


class _Event(_Shape):
    seq: int
    turn: int


class TurnStarted(_Event):
    type: Literal["turn_started"]
    model: str


class ToolCallEvent(_Event):
    type: Literal["tool_call"]
    call_id: str
    name: str
    arguments: dict[str, str]


class ToolResultEvent(_Event):
    type: Literal["tool_result"]
    call_id: str
    name: str
    ok: bool
    text: str
    truncated: bool


class TurnDone(_Event):
    type: Literal["turn_done"]
    text: str
    model_calls: int


class TurnFailed(_Event):
    type: Literal["turn_failed"]
    reason: Literal[
        "model_unavailable", "tool_limit", "call_limit", "context_limit", "cancelled", "internal"
    ]
    text: str


class ContextEvent(_Event):
    """Sent before each model call. The count is an estimate (ADR 0039 D4), not a billed usage."""

    type: Literal["context"]
    input_tokens: int
    limit_tokens: int
    basis: Literal["estimate"]


class CompactionEvent(_Event):
    """Sent before a model call that drops older tool outputs to fit the input (ADR 0039 D4)."""

    type: Literal["compaction"]
    dropped: int = Field(description="Outputs of finished turns replaced by a marker. At least 1.")


EVENTS = (
    TurnStarted,
    ContextEvent,
    CompactionEvent,
    ToolCallEvent,
    ToolResultEvent,
    TurnDone,
    TurnFailed,
)
_REQUESTS = (SessionRequest, TurnRequest, EmptyRequest, CancelRequest)
_ANSWERS = (
    SessionCreated,
    TurnAccepted,
    ModelList,
    Error,
    SessionList,
    HistoryPage,
    RunView,
    CancelAccepted,
    Deleted,
    AwsView,
    *HISTORY_ITEMS,
)


def _ref(model) -> dict:
    return {"$ref": f"#/components/schemas/{model.__name__}"}


def _json(model, description: str) -> dict:
    return {"description": description, "content": {"application/json": {"schema": _ref(model)}}}


def _query(name: str, description: str, low: int, high: int) -> dict:
    return {
        "name": name,
        "in": "query",
        "required": False,
        "description": description,
        "schema": {"type": "integer", "minimum": low, "maximum": high},
    }


def _operation(name, summary, ok_status, ok, errors, body=None) -> dict:
    op = {
        "operationId": name,
        "summary": summary,
        "responses": {ok_status: ok, **{str(s): _json(Error, t) for s, t in errors.items()}},
    }
    if body is not None:
        op["requestBody"] = {"required": True, "content": {"application/json": {"schema": body}}}
    return op


def document() -> dict:
    _, defs = models_json_schema(
        [(m, "validation") for m in (*_REQUESTS, *_ANSWERS, *EVENTS)],
        ref_template="#/components/schemas/{model}",
    )
    # The history items are a union on `kind`. Pydantic cannot emit the discriminator the
    # generator reads, so the array is written here.
    defs["$defs"]["HistoryPage"]["properties"]["items"] = {
        "type": "array",
        "items": {
            "oneOf": [_ref(m) for m in HISTORY_ITEMS],
            "discriminator": {"propertyName": "kind"},
        },
    }
    session = {
        "name": "session_id",
        "in": "path",
        "required": True,
        "schema": {"type": "string", "pattern": "^[0-9a-f]{32}$"},
    }
    last_event = {
        "name": "Last-Event-ID",
        "in": "header",
        "required": False,
        "description": "Send only events after this seq. Without it, the latest turn is sent.",
        "schema": {"type": "string", "pattern": "^[0-9]{1,9}$"},
    }
    common = {400: "Refused.", 401: "No valid token.", 403: "Foreign Origin."}
    post = {**common, 413: "Too large.", 415: "Not application/json."}
    stream = {
        "description": "Server-sent events. Each `data` line is one event object; `event` is its "
        "type and `id` its seq. The stream ends after turn_done or turn_failed, or when idle.",
        "content": {
            "text/event-stream": {
                "schema": {
                    "oneOf": [_ref(m) for m in EVENTS],
                    "discriminator": {"propertyName": "type"},
                }
            }
        },
    }
    created = _operation(
        "createSession",
        "Start a session.",
        "201",
        _json(SessionCreated, "Created."),
        {**post, 409: "Too many sessions.", 503: "Not available."},
        _ref(SessionRequest),
    )
    turn = _operation(
        "createTurn",
        "Send one message. The answer arrives on the event stream.",
        "202",
        _json(TurnAccepted, "Accepted."),
        {
            **post,
            404: "No session.",
            409: "Turn running or session ended.",
            422: "An evidence reference could not be resolved. Nothing was sent.",
            503: "Not available.",
        },
        _ref(TurnRequest),
    )
    events = _operation(
        "streamEvents",
        "The event stream of one session.",
        "200",
        stream,
        {**common, 404: "No session.", 409: "A stream is open."},
    )
    events["parameters"] = [last_event]
    models = _operation(
        "listModels", "The offered models.", "200", _json(ModelList, "Models."), common
    )
    sessions = _operation(
        "listSessions",
        "Stored sessions, newest first. A bounded page; text is not included.",
        "200",
        _json(SessionList, "Sessions."),
        common,
    )
    sessions["parameters"] = [_query("limit", "Sessions per page, 1 to 50 (default 20).", 1, 50)]
    history = _operation(
        "getHistory",
        "One stored session: its masked turns, a bounded page at a time.",
        "200",
        _json(HistoryPage, "One page."),
        {**common, 404: "No session."},
    )
    history["parameters"] = [
        session,
        _query("offset", "Items to skip, 0 to 100000 (default 0).", 0, 100000),
        _query("limit", "Items per page, 1 to 50 (default 50).", 1, 50),
    ]
    run = _operation(
        "getRun",
        "One stored session as a timeline: each model call and tool call, with status and stop "
        "reason. Aggregates only; no tool output.",
        "200",
        _json(RunView, "The timeline."),
        {**common, 404: "No session."},
    )
    run["parameters"] = [session]
    cancel = _operation(
        "cancelTurn",
        "Stop the running turn. It ends with turn_failed (cancelled). The session stays usable.",
        "202",
        _json(CancelAccepted, "Cancel requested."),
        {
            **post,
            404: "No session.",
            409: "No turn running, or not this turn.",
            503: "Not available.",
        },
        _ref(CancelRequest),
    )
    delete = _operation(
        "deleteSession",
        "Delete one session file. Refused while a turn or a stream runs.",
        "200",
        _json(Deleted, "Deleted."),
        {**post, 404: "No session.", 409: "Turn or stream running."},
        _ref(EmptyRequest),
    )
    command = {
        "name": "command",
        "in": "path",
        "required": True,
        "description": "status (live, one read with confirm=1), runs or cost (recorded).",
        "schema": {"type": "string", "enum": ["status", "runs", "cost"]},
    }
    aws = _operation(
        "awsView",
        "One AWS view. Shown to the owner only; never stored, never sent to a model.",
        "200",
        _json(AwsView, "The view."),
        {**common, 404: "Unknown command."},
    )
    aws["parameters"] = [
        command,
        _query("confirm", "1 confirms one live status read (required for status).", 0, 1),
    ]
    return {
        "openapi": "3.1.0",
        "info": {
            "title": "Cerberus Console Investigator",
            "version": "1",
            "description": "Local only (127.0.0.1). Fake model only in this version.",
        },
        "security": [{"token": []}],
        "paths": {
            "/api/inv/models": {"get": models},
            "/api/inv/sessions": {"get": sessions, "post": created},
            "/api/inv/sessions/{session_id}/turns": {"parameters": [session], "post": turn},
            "/api/inv/sessions/{session_id}/events": {"parameters": [session], "get": events},
            "/api/inv/sessions/{session_id}/history": {"parameters": [session], "get": history},
            "/api/inv/sessions/{session_id}/run": {"parameters": [session], "get": run},
            "/api/inv/sessions/{session_id}/cancel": {"parameters": [session], "post": cancel},
            "/api/inv/sessions/{session_id}/delete": {"parameters": [session], "post": delete},
            "/api/inv/aws/{command}": {"get": aws},
        },
        "components": {
            "securitySchemes": {"token": {"type": "apiKey", "in": "header", "name": TOKEN_HEADER}},
            "schemas": defs["$defs"],
        },
    }


def render() -> str:
    return json.dumps(document(), indent=2, sort_keys=True) + "\n"


if __name__ == "__main__":
    sys.stdout.write(render())
