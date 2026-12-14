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

from cerberus_investigator.loop import MAX_MESSAGE_BYTES

TOKEN_HEADER = "X-Cerberus-Token"  # noqa: S105 - a header name, not a secret
MAX_BODY_BYTES = 32 * 1024  # a 4 KB message, with room for JSON escapes


class _Shape(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class SessionRequest(_Shape):
    model: str = Field(default=None, max_length=64)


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


class TurnAccepted(_Shape):
    ok: Literal[True]
    turn: int


class Model(_Shape):
    id: str
    label: str
    eval_status: str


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
    reason: Literal["model_unavailable", "tool_limit", "call_limit", "context_limit", "internal"]
    text: str


EVENTS = (TurnStarted, ToolCallEvent, ToolResultEvent, TurnDone, TurnFailed)
_REQUESTS = (SessionRequest, TurnRequest)
_ANSWERS = (SessionCreated, TurnAccepted, ModelList, Error)


def _ref(model) -> dict:
    return {"$ref": f"#/components/schemas/{model.__name__}"}


def _json(model, description: str) -> dict:
    return {"description": description, "content": {"application/json": {"schema": _ref(model)}}}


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
        {**post, 404: "No session.", 409: "Turn running or session ended.", 503: "Not available."},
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
            "/api/inv/sessions": {"post": created},
            "/api/inv/sessions/{session_id}/turns": {"parameters": [session], "post": turn},
            "/api/inv/sessions/{session_id}/events": {"parameters": [session], "get": events},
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
