"""The API shapes and the OpenAPI document (ADR 0039 D2).

The clients generate their types from the committed `openapi.json`. A test holds it to
`document()` and holds the server's answers to these models. No route serves it.

    python -m cerberus_investigator.schema > console/cerberus_investigator/openapi.json
"""

import json
import re
import sys
from pathlib import Path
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
# The findings and reviews list (approval queue, slice 1; ADR 0025 D7 and D8). Read only.
FINDINGS_MAX = 100  # items in one list; `total` counts all of them before this cut
FINDING_NUMBERS = 5  # numbers shown in one row
FINDING_LABEL_CHARS = 60  # a number label, cleaned
FINDING_TITLE_CHARS = 60  # a row title, fixed text
FINDING_NOTE_CHARS = 200  # a row note, cleaned and cut
NUMBER_CHARS = 24  # a number of a row as text
CITED_CHARS = 24  # 'n of m' as text
# A subject is a window id or a run id. The Rust regex of pydantic has no lookahead, so the
# twelve-digit rule (masking) is checked in findings.py only.
SUBJECT_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"
FINDING_ID_PATTERN = r"^(triage|review):[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"
# The owner decision mark (ADR 0045): one POST, a small body. The note is checked in the app.
DECISION_BODY_BYTES = 2048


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
        "ai_off",
        "eval_running",
        "cap_session",
        "cap_turn",
        "cap_day",
        "cap_month",
        "ledger_error",
        "ledger_missing",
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


class FindingNumber(_Shape):
    """One number of a row, kept only when its cite resolves in the stored result."""

    label: str = Field(max_length=FINDING_LABEL_CHARS, description="Cleaned and cut.")
    value: str = Field(max_length=NUMBER_CHARS, description="The number as text (format 'g').")


class OwnerMark(_Shape):
    """The owner's mark on one row (ADR 0045). A separate field: the status is never changed."""

    mark: Literal["approved", "rejected", "withdrawn", "none"]
    at: str = Field(description="The time of the mark line, UTC. Empty when there is none.")
    note: str = Field(max_length=200, description="The stored note, cleaned. Empty when none.")
    state: Literal["current", "changed", "none"] = Field(
        description="`changed` when the row differs from the marked row. `none` for no mark."
    )


class FindingItem(_Shape):
    """One row of the findings and reviews list. Status is mapped from the record (never a file
    field). A mark is the separate `owner_mark` field (ADR 0045); it never sets the status."""

    id: str = Field(pattern=FINDING_ID_PATTERN)
    kind: Literal["triage", "review"]
    title: str = Field(max_length=FINDING_TITLE_CHARS, description="A fixed template.")
    status: Literal["answered", "stopped", "no_finding", "finding", "reviewed"]
    finding: bool | None = Field(default=None, description="As recorded. Absent when not recorded.")
    cited: str = Field(
        pattern=r"^([0-9]+ of [0-9]+)?$",
        max_length=CITED_CHARS,
        description="Counts only: 'n of m' numbers that resolve. Empty for a review.",
    )
    subject: str = Field(pattern=SUBJECT_PATTERN, description="A window or a run id.")
    numbers: list[FindingNumber] = Field(description=f"At most {FINDING_NUMBERS} numbers.")
    note: str = Field(max_length=FINDING_NOTE_CHARS, description="Cleaned and cut.")
    item_sha256: str | None = Field(
        default=None,
        pattern=r"^[0-9a-f]{64}$",
        description="The hash of the row, sent back with a mark. Only with --decisions.",
    )
    owner_mark: OwnerMark | None = Field(
        default=None, description="Only with --decisions and a valid log. Absent otherwise."
    )


class FindingsList(_Shape):
    """The findings and reviews list. `skipped` counts the files left out (a link, an oversize,
    a bad name, a damaged file); `truncated` is true when `total` is more than the items shown.
    `decisions` is true with --decisions; `marks_ignored` is true when the decisions log is not
    valid (no `owner_mark` is shown then). `scope` is the console scope (ADR 0045 D5)."""

    ok: Literal[True]
    items: list[FindingItem] = Field(description=f"At most {FINDINGS_MAX} items.")
    total: int
    truncated: bool
    skipped: int
    decisions: bool = Field(description="True when the decision marks are on (--decisions).")
    scope: Literal["cerberus", "generic"]
    marks_ignored: bool = Field(description="True when the decisions log is not valid.")
    marks_ignored_lines: int = Field(description="Lines counted in an invalid log; 0 otherwise.")


class DecisionRequest(_Shape):
    """One owner mark. A withdraw is `withdrawn`; an empty note is allowed. The note is checked
    by the app (over 200 characters or a control character is refused with 422)."""

    item_id: str = Field(pattern=FINDING_ID_PATTERN, description="A row id of the list.")
    item_sha256: str = Field(
        pattern=r"^[0-9a-f]{64}$", description="The hash of the row the owner saw (`changed`)."
    )
    mark: Literal["approved", "rejected", "withdrawn"]
    note: str = Field(default="", description="Plain text, at most 200 characters.")


class DecisionAccepted(_Shape):
    """The mark as stored. `unchanged` is true when the same mark was already the last line."""

    ok: Literal[True]
    unchanged: bool
    owner_mark: OwnerMark


class PolicyRow(_Shape):
    """One row of the tool policy (card 21.20s). Fixed text only; no file, run or query text."""

    kind: Literal["tool", "gated", "mark"]
    name: str = Field(
        pattern=r"^[a-z_ -]{1,40}$", description="A tool, a gated function or a mark."
    )
    reads: str = Field(max_length=160, pattern=r"^[ -~]*$", description="What the row reads.")
    allowed: bool = Field(description="True only for a model tool. Gated rows and marks are false.")
    reason: str = Field(max_length=120, pattern=r"^[ -~]*$", description="A fixed line.")


class PolicyLimits(_Shape):
    """The limits of a turn and a session, read from the loop and the context (never copied)."""

    calls_per_turn: int = Field(description="Tool calls in one user turn.")
    result_bytes: int = Field(description="Bytes of one tool result, cut above this.")
    turn_result_tokens: int = Field(
        description="Tokens of all tool results in one turn (estimate)."
    )
    calls_per_session: int = Field(description="Model calls in one session.")
    arguments: int = Field(description="Arguments of one tool call.")
    message_bytes: int = Field(description="Bytes of one user message.")


class PolicyView(_Shape):
    """The read-only tool policy (card 21.20s). `live` and `decisions` follow the server flags."""

    ok: Literal[True]
    scope: Literal["cerberus", "generic"]
    live: bool = Field(description="True when the server runs with --live.")
    decisions: bool = Field(description="True when the server runs with --decisions.")
    limits: PolicyLimits
    rows: list[PolicyRow] = Field(
        description="The model tools, then the gated rows, then the mark."
    )


RULES_TEXT_CHARS = 2048  # the house rules file: at most 2,048 bytes, printable ASCII (ADR 0046 D2)
RULES_HASH_PATTERN = r"^(absent|sha256:[0-9a-f]{64})$"


class RulesSession(_Shape):
    """The hash and label of the session asked about (ADR 0046 D7). A key is absent when it is not
    known: no session asked, no house rules record, or no turn yet for the label."""

    sha256: str | None = Field(
        default=None, pattern=RULES_HASH_PATTERN, description="The session's recorded hash."
    )
    label: Literal["absent", "present, sent", "present, not sent (no eval row)"] | None = Field(
        default=None, description="The label of the session's last turn. Absent when not known."
    )


class RulesView(_Shape):
    """The house rules file as read now (ADR 0046 D7). Read only; the text is masked, ASCII, and
    present only when `state` is `present`. A refusal gives `absent` and a fixed `reason`."""

    ok: Literal[True]
    state: Literal["absent", "present"]
    reason: (
        Literal[
            "link",
            "owner",
            "mode",
            "size",
            "header",
            "chars",
            "lines",
            "line_len",
            "masked",
            "unreadable",
        ]
        | None
    ) = Field(default=None, description="The refusal code. Absent when no file is refused.")
    sha256: str = Field(pattern=RULES_HASH_PATTERN, description="The hash of the text, or absent.")
    text: str = Field(
        max_length=RULES_TEXT_CHARS,
        pattern=r"^[\n -~]*$",
        description="The masked text when present; empty when absent.",
    )
    session: RulesSession = Field(description="The session asked about. Empty when none is asked.")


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
        "model_unavailable",
        "tool_limit",
        "call_limit",
        "context_limit",
        "cancelled",
        "internal",
        "ai_off",
        "eval_running",
        "cap_session",
        "cap_turn",
        "cap_day",
        "cap_month",
        "ledger_error",
        "ledger_missing",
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
_REQUESTS = (SessionRequest, TurnRequest, EmptyRequest, CancelRequest, DecisionRequest)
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
    FindingsList,
    DecisionAccepted,
    PolicyView,
    RulesView,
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


# The same rule as _SEMVER_RE and MAX_LENGTH in tools/version/check.py. The console does not import
# tools/. console/tests/test_openapi_release.py checks that the two accept the same strings.
_RELEASE_RE = re.compile(
    r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(dev|rc\.(?:0|[1-9][0-9]*)))?"
)
_RELEASE_MAX = 40


def _read_release(path: Path) -> str | None:
    """The version in one VERSION file, or None when it is not exactly one strict version line."""
    try:
        # Bytes, not read_text: read_text turns CRLF into LF and would accept it.
        text = path.read_bytes().decode("utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    if not text.endswith("\n") or text.count("\n") != 1:
        return None
    value = text[:-1]
    if len(value) > _RELEASE_MAX or _RELEASE_RE.fullmatch(value) is None:
        return None
    return value


def release_version(start: Path | None = None) -> str | None:
    """The text of the repo VERSION file, found by walking up from `start` (default: this file).

    Returns None when no VERSION file is on the way up (an installed copy or a container), or when
    the file is not one strict version line. The caller then leaves the key out instead of failing
    (21.21 S2). The first VERSION entry found decides, so a directory or a broken link gives None.
    """
    here = Path(__file__).resolve() if start is None else Path(start).resolve()
    for folder in (here, *here.parents):
        candidate = folder / "VERSION"
        # exists() is False for a symlink loop, so is_symlink() keeps it from being skipped.
        if candidate.exists() or candidate.is_symlink():
            return _read_release(candidate)
    return None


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
    # Optional, so the key is absent when no flag is recorded. Pydantic writes anyOf for a
    # nullable field, which the client generator does not read.
    defs["$defs"]["FindingItem"]["properties"]["finding"] = {
        "type": "boolean",
        "description": "As recorded. Absent when not recorded.",
    }
    # The same for the hash: absent unless --decisions is on (ADR 0045 D4).
    defs["$defs"]["FindingItem"]["properties"]["item_sha256"] = {
        "type": "string",
        "pattern": "^[0-9a-f]{64}$",
        "description": "The hash of the row, sent back with a mark. Only with --decisions.",
    }
    # The house rules reason and the session's hash and label are absent when not known (ADR 0046
    # D7). The generator reads no nullable type, so these keys are written here, as the marks are.
    defs["$defs"]["RulesView"]["properties"]["reason"] = {
        "type": "string",
        "enum": [
            "link",
            "owner",
            "mode",
            "size",
            "header",
            "chars",
            "lines",
            "line_len",
            "masked",
            "unreadable",
        ],
        "description": "The refusal code. Absent when no file is refused.",
    }
    defs["$defs"]["RulesSession"]["properties"]["sha256"] = {
        "type": "string",
        "pattern": RULES_HASH_PATTERN,
        "description": "The session's recorded hash. Absent when not known.",
    }
    defs["$defs"]["RulesSession"]["properties"]["label"] = {
        "type": "string",
        "enum": ["absent", "present, sent", "present, not sent (no eval row)"],
        "description": "The label of the session's last turn. Absent when not known.",
    }
    # The same for the mark: absent unless --decisions is on and the log is valid (ADR 0045).
    defs["$defs"]["FindingItem"]["properties"]["owner_mark"] = {
        **_ref(OwnerMark),
        "description": "Only with --decisions and a valid log. Absent otherwise.",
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
    findings = _operation(
        "listFindings",
        "The findings and reviews list: triage answers of the frozen sample and the run reviews "
        "of the recorded runs. Read only; no model call; no query.",
        "200",
        _json(FindingsList, "The list."),
        common,
    )
    decision = _operation(
        "createDecision",
        "Set or withdraw the owner mark of one finding row (ADR 0045). Adds one line to the local "
        "decisions log. Served only with --decisions; otherwise the route is not found.",
        "200",
        _json(DecisionAccepted, "The mark as stored."),
        {
            **post,
            404: "No such row in the list.",
            409: "The row changed, the log is not usable or full, or a mark is being written.",
            422: "The note is over 200 characters or has a control character.",
            429: "Too many marks in one minute.",
        },
        _ref(DecisionRequest),
    )
    policy = _operation(
        "getPolicy",
        "The read-only tool policy: each model tool, the gated functions that are off, the mark, "
        "and the limits of a turn. Fixed text; no model call; no file or run text.",
        "200",
        _json(PolicyView, "The policy."),
        common,
    )
    rules = _operation(
        "getRules",
        "The house rules file as read now, and the hash of the session asked about (ADR 0046 D7). "
        "Read only; no model call. Served only with --house-rules; "
        "otherwise the route is not found.",
        "200",
        _json(RulesView, "The file, its hash, and the session's hash and label."),
        {
            **common,
            404: "No such session, or the route is off (no --house-rules).",
        },
    )
    rules["parameters"] = [
        {
            "name": "session",
            "in": "query",
            "required": False,
            "description": "A session id. Other query names are refused.",
            "schema": {"type": "string", "pattern": "^[0-9a-f]{32}$"},
        }
    ]
    doc = {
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
            "/api/inv/findings": {"get": findings},
            "/api/inv/decisions": {"post": decision},
            "/api/inv/policy": {"get": policy},
            "/api/inv/rules": {"get": rules},
        },
        "components": {
            "securitySchemes": {"token": {"type": "apiKey", "in": "header", "name": TOKEN_HEADER}},
            "schemas": defs["$defs"],
        },
    }
    # The release (VERSION) is an extension key. "version" stays "1": it is the API version.
    release = release_version()
    if release is not None:
        doc["info"]["x-cerberus-release"] = release
    return doc


def render() -> str:
    return json.dumps(document(), indent=2, sort_keys=True) + "\n"


if __name__ == "__main__":
    sys.stdout.write(render())
