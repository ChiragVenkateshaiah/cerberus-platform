"""The /api/inv routes as a small ASGI app (ADR 0039 D2, D3).

It sits inside `cerberus_app.server.Guard`, which already refused a wrong Host and a foreign
Origin and adds the security headers. Order here: token, path, method, content type, size, body.
Nothing of a request is read before the token matched, and no refusal holds request text.

A request with no Origin passes the Guard, so the token is what stops it (ADR 0039 D3). A process
of the same OS user can read the token file; that is not covered.
"""

import asyncio
import hmac
import json
import logging
import re
import threading
import time
from collections import deque
from datetime import UTC, datetime
from pathlib import Path

from cerberus_core.gate import GatedAdapter, gate, load_allowlist
from pydantic import ValidationError

from cerberus_app import live as live_mode
from cerberus_console import api as console_api
from cerberus_console import config, sanitize
from cerberus_console.sources import Sources
from cerberus_investigator import (
    bedrock_adapter,
    context,
    decisions,
    findings,
    house_rules,
    loop,
    model_catalog,
    policy,
    refs,
    schema,
)
from cerberus_investigator import prompt as model_prompt
from cerberus_investigator import scope as investigator_scope
from cerberus_investigator import store as session_files
from cerberus_investigator.adapter import FakeAdapter
from cerberus_investigator.bedrock_adapter import BedrockAdapterFactory
from cerberus_investigator.live_guard import LiveRefused
from cerberus_investigator.prompt import PROMPT_SHA256
from cerberus_investigator.store import (
    SESSION_ID,
    SessionLimit,
    Store,
    StoreError,
    hold_lock,
    write_token,
)

log = logging.getLogger(__name__)

ALLOWLIST_PATH = Path(__file__).with_name("allowlist.json")  # the models a real adapter may use
PREFIX = "/api/inv"
STREAM_IDLE_SECONDS = 60.0
BODY_SECONDS = 10.0
_POLL_SECONDS = 0.02
_TERMINAL = ("turn_done", "turn_failed")
# A stored text shown in a history page is cut to this many characters (about 2 KiB).
HISTORY_TEXT_CHARS = 2048
# A stored count (a turn, a token count) is an int from 0 to this bound: JavaScript's largest exact
# integer (Number.MAX_SAFE_INTEGER), so the web client reads every count it is sent.
MAX_COUNT = 2**53 - 1
_HISTORY_TYPES = ("user", "model_call", "assistant", "tool_result", "turn_done", "turn_failed")
_ID = "([0-9a-f]{32})"
AWS_NO_LIVE = "Live status is off. Start the app with --live to read it."
MARK_WINDOW_SECONDS = 60.0  # the rate cap of marks: MARK_LIMIT requests in this window (ADR 0045)
MARK_LIMIT = 30

_ROUTES = (
    (re.compile(r"/api/inv/models"), "GET", "_models"),
    (re.compile(r"/api/inv/sessions"), "GET", "_list"),
    (re.compile(r"/api/inv/sessions"), "POST", "_create"),
    (re.compile(rf"/api/inv/sessions/{_ID}/turns"), "POST", "_turn"),
    (re.compile(rf"/api/inv/sessions/{_ID}/events"), "GET", "_events"),
    (re.compile(rf"/api/inv/sessions/{_ID}/history"), "GET", "_history"),
    # Any id shape matches here, so a bad id is refused with 400 and not missed with 404.
    (re.compile(r"/api/inv/sessions/([^/]+)/run"), "GET", "_run"),
    (re.compile(rf"/api/inv/sessions/{_ID}/cancel"), "POST", "_cancel"),
    (re.compile(rf"/api/inv/sessions/{_ID}/delete"), "POST", "_delete"),
    (re.compile(r"/api/inv/aws/(status|runs|cost)"), "GET", "_aws"),
    (re.compile(r"/api/inv/findings"), "GET", "_findings"),
    (re.compile(r"/api/inv/decisions"), "POST", "_decide"),
    (re.compile(r"/api/inv/policy"), "GET", "_policy"),
    (re.compile(r"/api/inv/rules"), "GET", "_rules"),
)

_TEXT = "That request is not allowed."
_ERRORS = {
    "refused": (400, _TEXT),
    "unauthorized": (401, _TEXT),
    "not_found": (404, "Not found."),
    "method_not_allowed": (405, "That method is not allowed."),
    "bad_ref": (422, "An evidence reference could not be resolved. Nothing was sent."),
    "busy": (409, "A turn or a stream is already running."),
    "not_running": (409, "No turn is running."),
    "session_ended": (409, "This session has used all of its model calls."),
    "session_limit": (409, "There are too many sessions."),
    "too_large": (413, "The request is too large."),
    "media_type": (415, "Send application/json."),
    "unavailable": (503, "Not available right now."),
    # The decision marks (ADR 0045). Fixed texts: no path, no file content.
    "item_unknown": (404, "That item is not in the list."),
    "item_changed": (409, "The item changed. Reload the list."),
    "note_refused": (422, "The note is over 200 characters or has control characters."),
    "marks_busy": (409, "A mark is being written."),
    "log_unusable": (409, "The decision log is not usable. Move the file and restart."),
    "log_full": (409, "The decision log is full. Move the file and restart."),
    "rate_limited": (429, "Too many marks. Wait a minute."),
}


class Refuse(Exception):
    def __init__(self, error: str, allow: str | None = None):
        super().__init__(error)
        self.error = error
        self.allow = allow


class _Gone(Exception):
    """The client disconnected while it sent the body."""


class _Session:
    def __init__(self):
        self.adapters: dict = {}  # model key -> the gated adapter of this session (live models)
        self.events: list[dict] = []  # the latest turn only
        self.busy = False
        self.streaming = False
        self.turn = 0
        self.cancel = threading.Event()  # set by POST .../cancel; cleared when a turn starts
        # The house rules label of the session (ADR 0046 D6), or None when the session has no file.
        self.house_label = None


def _ints(scope, spec: dict[str, tuple[int, int, int]]) -> dict[str, int]:
    """The query string: only the names in `spec`, each once, digits only, within bounds."""
    values = {name: default for name, (_, _, default) in spec.items()}
    seen = set()
    for pair in scope.get("query_string", b"").decode("latin-1").split("&"):
        if pair == "":
            continue
        name, sep, value = pair.partition("=")
        if not sep or name not in spec or name in seen:
            raise Refuse("refused")
        seen.add(name)
        low, high, _ = spec[name]
        if not (value.isascii() and value.isdigit() and len(value) <= 6):
            raise Refuse("refused")
        if not low <= int(value) <= high:
            raise Refuse("refused")
        values[name] = int(value)
    return values


def _text(value) -> str:
    """A stored text for a page: masked again, printable, cut to the page bound.

    The text is cut to eight bounds before it is masked, so a long text costs little time.
    """
    text = value[: HISTORY_TEXT_CHARS * 8] if isinstance(value, str) else ""
    return loop.bounded(text, HISTORY_TEXT_CHARS)[0]


def _count_ok(value) -> bool:
    """A stored count: an int from 0 to MAX_COUNT. A bool is not a count."""
    return type(value) is int and 0 <= value <= MAX_COUNT


def _stored_calls(value) -> list[dict]:
    """The tool calls of a stored assistant record that are objects with an object of arguments.

    A damaged call is dropped, so one bad record does not fail a history or a run view.
    """
    if type(value) is not list:
        return []
    return [c for c in value if isinstance(c, dict) and isinstance(c.get("arguments", {}), dict)]


def _title_preview(records: list[dict]) -> tuple[str, str]:
    """The list title (first user message) and preview (last message), both masked and cut.

    Whitespace is collapsed, so a title is one line. No message gives the fixed title.
    """

    def flat(record: dict) -> str:
        return " ".join(_text(record.get("text")).split())

    texts = [r for r in records if r.get("t") in ("user", "assistant")]
    first = next((flat(r) for r in records if r.get("t") == "user" and flat(r)), "")
    last = next((flat(r) for r in reversed(texts) if flat(r)), "")
    return (first[: schema.TITLE_CHARS] or "(no message yet)", last[: schema.PREVIEW_CHARS])


def _shown(record: dict) -> bool:
    """Whether a stored record is a history item. Cheap, so a page renders only its own items."""
    kind = record.get("t")
    if kind not in _HISTORY_TYPES or not _count_ok(record.get("turn")):
        return False
    if kind == "model_call":  # one written before the token counts existed has none
        return _count_ok(record.get("input_tokens")) and _count_ok(record.get("limit_tokens"))
    return True


def _item(record: dict) -> dict:
    """One stored record as a history item. Text is masked again here (ADR 0039 D4)."""
    kind, turn = record.get("t"), record.get("turn")
    if kind == "user":
        return {
            "kind": kind,
            "turn": turn,
            "text": _text(record.get("text")),
            "refs": _shown_refs(record.get("refs")),
        }
    if kind == "model_call":
        return {
            "kind": kind,
            "turn": turn,
            "input_tokens": record["input_tokens"],
            "limit_tokens": record["limit_tokens"],
            "basis": "estimate",
        }
    if kind == "assistant":
        calls = [
            {
                "id": _text(c.get("id")),
                "name": _text(c.get("name")),
                "arguments": {
                    _text(str(k)): _text(str(v)) for k, v in c.get("arguments", {}).items()
                },
            }
            for c in _stored_calls(record.get("tool_calls"))
        ]
        return {"kind": kind, "turn": turn, "text": _text(record.get("text")), "tool_calls": calls}
    if kind == "tool_result":
        return {
            "kind": kind,
            "turn": turn,
            "id": _text(record.get("id")),
            "name": _text(record.get("name")),
            "ok": record.get("ok") is True,
            "text": _text(record.get("text")),
        }
    if kind == "turn_done":
        return {"kind": kind, "turn": turn}
    return {"kind": kind, "turn": turn, "reason": _text(record.get("reason"))}  # turn_failed


def _run_name(value, cap: int = schema.RUN_NAME_CHARS) -> str:
    """A tool name or a model id in a run view: masked, one line, cut to `cap` characters."""
    return " ".join(_text(value).split())[:cap]


def _run_steps(records: list[dict]) -> list[dict]:
    """One step per model call and per tool call, in stored order (step 21.20n).

    Only kinds, names, statuses, stop reasons and counts leave this function. No tool output and
    no model text is read into a step. A model call with no answer takes the reason of its
    turn_failed record, and only a reason in loop.FAILURES is shown; anything else is `internal`.
    """
    steps = []
    open_model = None  # the model call that no answer or failure has closed yet
    open_calls = {}  # tool call id -> its step, until its result comes
    for record in records[1:]:
        kind, turn = record.get("t"), record.get("turn")
        if kind == "model_call" and type(record.get("input_tokens")) is int:
            open_model = _run_step("model_call", turn, "", record["input_tokens"])
            steps.append(open_model)
        elif kind == "assistant" and open_model is not None:
            calls = _stored_calls(record.get("tool_calls"))  # a damaged call is no call
            open_model["status"] = "ok"
            open_model["stop_reason"] = "tool_use" if calls else "end_turn"
            open_model = None
            for call in calls:
                step = _run_step("tool_call", turn, _run_name(call.get("name")), 0)
                open_calls[str(call.get("id", ""))] = step
                steps.append(step)
        elif kind == "tool_result":
            step = open_calls.pop(str(record.get("id", "")), None)
            if step is not None:
                step["status"] = "ok" if record.get("ok") is True else "failed"
        elif kind == "turn_failed" and open_model is not None:
            reason = record.get("reason")
            open_model["status"] = "failed"
            open_model["stop_reason"] = reason if reason in loop.FAILURES else "internal"
            open_model = None
    return steps


def _run_step(kind: str, turn, name: str, tokens_in: int) -> dict:
    """A step not yet answered: `not_run` until its result or failure is stored."""
    return {
        "kind": kind,
        "turn": turn if type(turn) is int else 0,
        "name": name,
        "status": "not_run",
        "stop_reason": "none",
        "tokens_in": tokens_in,
        "tokens_out": 0,
        "timed": False,
        "duration_ms": 0,
    }


def _run_body(records: list[dict], busy: bool) -> tuple[dict, list[dict]]:
    """The run view without its session id, and every step (not only the shown ones)."""
    steps = _run_steps(records)
    header = records[0]
    body = {
        "model": _run_name(header["model"], schema.MODEL_CHARS),
        "created": int(header["created"]),
        "busy": busy,
        "turns": loop.turns(records),
        "total": len(steps),
        "truncated": len(steps) > schema.RUN_STEPS,
        "cost": "none",
        "steps": steps[: schema.RUN_STEPS],
    }
    return body, steps


def run_view(records: list[dict], busy: bool) -> dict:
    """The run view of one stored session (step 21.20n). `_run` and ref resolution both use it."""
    return _run_body(records, busy)[0]


def _ref_line(records: list[dict], ref_id: str, n: int | None) -> str | None:
    """The fixed line of one ref (21.20f), or None when step `n` is not in the run view.

    Only the allowlisted fields of `run_view` are read. The id part is the first 8 characters: a
    run of 12 digits cannot fit there, so masking never changes it.
    """
    view, steps = _run_body(records, False)
    short = ref_id[:8]
    model = context.escape(view["model"])
    if n is None:
        ok = sum(1 for s in steps if s["status"] == "ok")
        failed = sum(1 for s in steps if s["status"] == "failed")
        not_run = sum(1 for s in steps if s["status"] == "not_run")
        line = (
            f"run {short}: {model} | {view['turns']} turns | {view['total']} steps | "
            f"ok {ok}, failed {failed}, not_run {not_run}"
        )
    else:
        if n > len(view["steps"]):
            return None
        step = view["steps"][n - 1]
        name = context.escape(_run_name(step["name"]))
        label = " ".join(part for part in (step["kind"], name) if part)
        tail = step["stop_reason"]
        if tail == "none":
            tail = f"tokens in {step['tokens_in']}"
        line = (
            f"run {short} step {n} of {view['total']}: {label} | {step['status']} | "
            f"turn {step['turn']} | {tail}"
        )
    return line[: refs.LINE_CHARS]


def _shown_refs(value) -> list[dict]:
    """The stored refs of a history item, read again: a damaged or old record shows no ref."""
    if not isinstance(value, list):
        return []
    shown = []
    for item in value[: refs.MAX_REFS]:
        if isinstance(item, dict) and re.fullmatch(refs.LABEL, str(item.get("ref", ""))):
            line = loop.bounded(str(item.get("line", "")), refs.LINE_CHARS)[0]
            shown.append({"ref": str(item["ref"]), "line": line})
    return shown


def _wire(body: dict) -> bytes:
    return json.dumps(body, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode()


def _header(scope, name: bytes) -> list[str]:
    return [v.decode("latin-1") for k, v in scope["headers"] if k == name]


def _aws_view(command: str, source: str, available: bool, text: str) -> dict:
    return {
        "ok": True,
        "command": command,
        "source": source,
        "available": available,
        "text": text,
    }


def _lines(value, path=()) -> list[str]:
    """`path: value` lines of gated data, in key order. A list item is named by its index."""
    if isinstance(value, dict):
        return [line for k, v in value.items() for line in _lines(v, (*path, str(k)))]
    if isinstance(value, list):
        return [line for i, v in enumerate(value) for line in _lines(v, (*path, str(i)))]
    shown = value if isinstance(value, str) else json.dumps(value)
    return [f"{'.'.join(path) or '(root)'}: {shown}"]


async def _send_json(send, status: int, body: dict, extra=()):
    raw = _wire(body)
    headers = [
        (b"content-type", b"application/json; charset=utf-8"),
        (b"content-length", str(len(raw)).encode()),
        *extra,
    ]
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": raw})


def _unique(pairs):
    out = dict(pairs)
    if len(out) != len(pairs):
        raise ValueError("duplicate key")
    return out


def _no_constant(_name):
    raise ValueError("not JSON")


class Investigator:
    def __init__(
        self,
        token: str,
        store: Store,
        adapter=None,
        *,
        registry_factory=loop.build_registry,
        stream_idle: float = STREAM_IDLE_SECONDS,
        body_seconds: float = BODY_SECONDS,
        live=None,
        decisions_dir: Path | None = None,
        scope: str = investigator_scope.DEFAULT,
        clock=time.monotonic,
        wall=lambda: datetime.now(UTC),
        live_models=None,
        house_rules_dir: Path | None = None,
    ):
        if len(token) < 32:
            raise ValueError("token too short")
        self._token = token.encode()
        self.store = store
        # The one write of `adapter` (ADR 0039 D8). The fake passes unwrapped; others need the gate.
        self.adapter = gate(
            adapter or FakeAdapter(), load_allowlist(ALLOWLIST_PATH), fake_type=FakeAdapter
        )
        # The live models offered now, by key: one factory each (bedrock_adapter); none by default.
        self.live_models = dict(live_models or {})
        # Only a factory of bedrock_adapter (its for_session runs the core gate). Any other value
        # would hand an ungated adapter to the loop, so it refuses here, at construction.
        if any(type(f) is not BedrockAdapterFactory for f in self.live_models.values()):
            raise ValueError("live models: each one must be a BedrockAdapterFactory")
        self.registry_factory = registry_factory
        self.stream_idle = stream_idle
        self.body_seconds = body_seconds
        self.live = live  # the `Live` reader of --live (ADR 0041 D3), or None
        # The state folder of the decision marks, or None when they are off (ADR 0045 D1).
        self.decisions_dir = decisions_dir
        self.scope = investigator_scope.parse(scope)
        # The folder of the house rules file, or None when the flag is off (ADR 0046 D2, D11).
        self.house_rules_dir = house_rules_dir
        self._clock = clock  # the rate cap of marks (injected in tests)
        self._wall = wall  # the time of a mark line, UTC (injected in tests)
        self._decision_lock = threading.Lock()  # one mark written at a time; a second is 409
        self._mark_times: deque[float] = deque()
        self._lock = threading.Lock()
        self._sessions: dict[str, _Session] = {}
        # One turn in flight on the whole server (S4), for an adapter with `serial` set (a real
        # model). A second turn then gets 409 busy until the first ends. The fake adapter does not.
        self._slot = threading.Lock()
        self.state_lock = None  # the open lock file of build(); it lasts as long as the server

    # ---- the gate ------------------------------------------------------------------

    def _authorised(self, scope) -> bool:
        values = _header(scope, schema.TOKEN_HEADER.lower().encode())
        return len(values) == 1 and hmac.compare_digest(values[0].encode("latin-1"), self._token)

    async def __call__(self, scope, receive, send):
        started = False

        async def tracked(message):
            nonlocal started
            started = True
            await send(message)

        try:
            if not self._authorised(scope):
                raise Refuse("unauthorized")
            allowed = []
            for pattern, method, name in _ROUTES:
                match = pattern.fullmatch(scope["path"])
                if match is None:
                    continue
                if name == "_decide" and self.decisions_dir is None:  # off: no such route
                    continue
                if name == "_rules" and self.house_rules_dir is None:  # off: no such route
                    continue
                if scope["method"] == method:
                    await getattr(self, name)(scope, receive, tracked, *match.groups())
                    return
                allowed.append(method)
            if allowed:
                raise Refuse("method_not_allowed", allow=", ".join(allowed))
            raise Refuse("not_found")
        except Refuse as exc:
            status, text = _ERRORS[exc.error]
            extra = [(b"allow", exc.allow.encode())] if exc.allow else []
            body = {"ok": False, "error": exc.error, "text": text}
            await _send_json(tracked, status, body, extra)
        except _Gone:
            return
        except Exception as exc:  # the type name only, and no traceback
            log.warning("investigator request failed: %s", type(exc).__name__)
            if not started:
                status, text = _ERRORS["unavailable"]
                await _send_json(send, status, {"ok": False, "error": "unavailable", "text": text})

    async def _body(self, scope, receive, shape, limit: int = schema.MAX_BODY_BYTES):
        kinds = _header(scope, b"content-type")
        parts = [p.strip().lower() for p in kinds[0].split(";")] if len(kinds) == 1 else [""]
        if parts[0] != "application/json" or parts[1:] not in ([], ["charset=utf-8"]):
            raise Refuse("media_type")
        if any(v.lower() != "identity" for v in _header(scope, b"content-encoding")):
            raise Refuse("media_type")
        for declared in _header(scope, b"content-length"):
            if not (declared.isascii() and declared.isdigit()):
                raise Refuse("refused")
            if int(declared) > limit:
                raise Refuse("too_large")
        raw = bytearray()
        try:
            async with asyncio.timeout(self.body_seconds):
                while True:
                    message = await receive()
                    if message["type"] != "http.request":
                        raise _Gone
                    raw += message.get("body", b"")
                    if len(raw) > limit:
                        raise Refuse("too_large")
                    if not message.get("more_body", False):
                        break
        except TimeoutError:
            raise Refuse("refused") from None
        try:
            parsed = json.loads(
                raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_no_constant
            )
            message = parsed.get("message") if isinstance(parsed, dict) else None
            if isinstance(message, str) and len(message.encode()) > loop.MAX_MESSAGE_BYTES:
                raise Refuse("too_large")  # a lone surrogate raises here: refused
            return shape.model_validate(parsed)
        except (ValueError, ValidationError, RecursionError):
            raise Refuse("refused") from None

    # ---- the routes ----------------------------------------------------------------

    def _model(self, asked: str | None) -> str:
        if asked is None or asked == self.adapter.id:
            return self.adapter.id
        if asked in self.live_models:
            return asked  # a live model is offered only when every gate passed (bedrock_adapter)
        raise Refuse("refused")  # only an offered model

    def _adapter_for(self, model: str, state: _Session, session_id: str):
        """The adapter of this turn: the fake, or the session's gated adapter of a live model."""
        if model == self.adapter.id:
            return self.adapter
        factory = self.live_models[model]
        try:
            factory.check_live()  # the AI home, the default kill switch and the eval lock, per turn
        except LiveRefused:
            raise Refuse("refused") from None
        adapter = state.adapters.get(model)
        if adapter is None:
            adapter = factory.for_session(session_id)
            if type(adapter) is not GatedAdapter:
                raise Refuse("refused")  # never an ungated adapter (ADR 0039 D8)
            state.adapters[model] = adapter
        return adapter

    def _house_send(self, model: str, records: list[dict]) -> str | None:
        """The house rules hash this turn is approved with, or None: not sent (ADR 0046 D6).

        The fake model gets it. A live model gets it only with a passing row for its exact hash.
        The loop checks this hash again at each model call, against the same records it sends.
        """
        record = loop.house_record(records)
        if record is None or record.get("sha256") == house_rules.ABSENT:
            return None
        sha = record.get("sha256")
        if model == self.adapter.id:
            return sha
        factory = self.live_models.get(model)
        return sha if factory is not None and factory.house_rows_pass(sha) else None

    def _purge(self) -> None:
        """Delete expired files and forget their event buffers. Call with the lock held."""
        busy = {sid for sid, s in self._sessions.items() if s.busy}
        self.store.purge(keep=busy)
        for sid in list(self._sessions):
            state = self._sessions[sid]
            # The header only: a full read of every file on every request blocks the event loop.
            if not (state.busy or state.streaming) and not self.store.exists(sid):
                del self._sessions[sid]

    def _state(self, session_id: str) -> tuple[_Session, list[dict]]:
        """The session and its records, or a 404. Call with the lock held.

        A busy session gets one more read when the first fails. The store lock keeps a read from
        meeting a half-written record (store.py, `_FILE_LOCK`), so a second failure is real damage.
        An idle session gets no second read: a damaged idle file is a 404.
        """
        self._purge()
        records = self.store.records(session_id)
        state = self._sessions.get(session_id)
        if records is None and state is not None and state.busy:
            records = self.store.records(session_id)
        if records is None:
            raise Refuse("not_found")
        return self._sessions.setdefault(session_id, _Session()), records

    async def _models(self, scope, receive, send):
        a = self.adapter
        models = [{"id": a.id, "label": a.label, "eval_status": a.eval_status, "cost": a.cost}]
        for key, live in self.live_models.items():
            models.append(
                {"id": key, "label": live.label, "eval_status": live.eval_status, "cost": live.cost}
            )
        await _send_json(send, 200, {"ok": True, "models": models})

    async def _create(self, scope, receive, send):
        body = await self._body(scope, receive, schema.SessionRequest)
        model = self._model(body.model)
        with self._lock:
            self._purge()
            house = None
            if self.house_rules_dir is not None:  # read now; an edit applies to new sessions only
                loaded = house_rules.load(self.house_rules_dir)
                house = (loaded.sha256, loaded.text)
            try:
                session_id = self.store.create(model, PROMPT_SHA256, house=house)
            except SessionLimit:
                raise Refuse("session_limit") from None
        await _send_json(send, 201, {"ok": True, "session_id": session_id, "model": model})

    def _evidence(self, message: str) -> list[dict]:
        """The refs of one message, each with its line frozen now (21.20f). Call without the lock.

        Any ref that does not resolve refuses the whole message. Only the other sessions' files are
        read, each distinct id once per call; nothing is written. `store.records` takes only the
        file lock, so the event loop waits at most for one append or one read of a file. Call this
        before the lock and the turn slot.
        """
        found = refs.find(message)
        if len(found) > refs.MAX_REFS:
            raise Refuse("bad_ref")
        read = {}  # session id -> its records, or None: unknown, damaged, linked or oversize
        evidence = []
        for ref_id, n in found:
            if ref_id not in read:
                read[ref_id] = self.store.records(ref_id)
            records = read[ref_id]
            line = None if records is None else _ref_line(records, ref_id, n)
            if line is None:
                raise Refuse("bad_ref")
            evidence.append({"ref": refs.label(ref_id, n), "line": line})
        return evidence

    async def _turn(self, scope, receive, send, session_id):
        body = await self._body(scope, receive, schema.TurnRequest)
        model = self._model(body.model)
        # Before the lock and the slot: a refused message holds nothing, writes nothing (21.20f D3).
        evidence = self._evidence(body.message)
        with self._lock:
            state, records = self._state(session_id)
            # The model of a turn must be the model of the session header (created with it). A
            # turn of another model, or with no model on a live session, is refused (fail closed).
            if model != records[0]["model"]:
                raise Refuse("refused")
            if state.busy:
                raise Refuse("busy")
            if max(loop.model_calls(records), loop.turns(records)) >= loop.MAX_MODEL_CALLS:
                raise Refuse("session_ended")
            adapter = self._adapter_for(model, state, session_id)
            house_send = self._house_send(model, records)
            state.house_label = _house_label(records, house_send)
            # S4: a serial adapter (a real model) runs one turn at a time on the server. A missing
            # flag counts as serial, so an unknown adapter fails closed.
            serial = getattr(adapter, "serial", True) is True
            if serial and not self._slot.acquire(blocking=False):
                raise Refuse("busy")
            turn = loop.turns(records) + 1
            text = loop.bounded(body.message, loop.MAX_MESSAGE_BYTES)[0]
            try:
                self.store.append(
                    session_id, {"t": "user", "turn": turn, "text": text, "refs": evidence}
                )
            except (OSError, StoreError):
                if serial:
                    self._slot.release()
                raise Refuse("unavailable") from None
            state.busy = True
            state.turn = turn
            state.cancel.clear()
            state.events = []
            self._emit(state, turn, {"type": "turn_started", "model": model})
        worker = threading.Thread(
            target=self._work,
            args=(session_id, state, turn, serial, adapter, house_send),
            name="inv-turn",
            daemon=True,
        )
        try:
            worker.start()
        except RuntimeError:
            with self._lock:
                state.busy = False
            if serial:
                self._slot.release()
            raise Refuse("unavailable") from None
        await _send_json(send, 202, {"ok": True, "turn": turn, "refs": evidence})

    @staticmethod
    def _emit(state: _Session, turn: int, event: dict) -> None:
        """Add one event. Call with the lock held.

        seq is turn * 100 + position, so it keeps rising across a server restart (a turn has
        at most sixteen events: a start, four model calls (each a compaction and a context count),
        three tool pairs and an end).
        """
        seq = turn * 100 + len(state.events) + 1
        state.events.append({**event, "seq": seq, "turn": turn})

    def _work(
        self, session_id: str, state: _Session, turn: int, serial: bool, adapter, house_send=None
    ) -> None:
        def emit(event: dict):
            with self._lock:
                self._emit(state, turn, event)

        try:
            outcome = loop.run_turn(
                self.store,
                session_id,
                turn,
                adapter,
                emit,
                self.registry_factory,
                cancelled=state.cancel.is_set,
                house_send=house_send,
            )
            with self._lock:  # free the session in the same step as the last event
                state.busy = False
                self._emit(state, turn, outcome)
        finally:
            if serial:
                self._slot.release()  # the server's one turn slot (S4)

    async def _list(self, scope, receive, send):
        limit = _ints(scope, {"limit": (1, 100, 20)})["limit"]
        sessions = []
        read = 0  # bytes read for this request; a file past the total is left out (S1)
        with self._lock:
            self._purge()
            for sid, header in self.store.listing()[:limit]:
                room = min(session_files.LIST_FILE_BYTES, session_files.LIST_REQUEST_BYTES - read)
                raw = self.store.raw(sid, room)
                if raw is None:
                    continue
                read += len(raw)  # charged before the parse: a damaged file costs its bytes too
                records = session_files.parse(raw)
                if records is None:
                    continue
                state = self._sessions.get(sid)
                title, preview = _title_preview(records)
                sessions.append(
                    {
                        "session_id": sid,
                        "created": int(header["created"]),
                        "model": _run_name(header["model"], schema.MODEL_CHARS),
                        "turns": loop.turns(records),
                        "busy": state is not None and state.busy,
                        "title": title,
                        "preview": preview,
                    }
                )
        await _send_json(send, 200, {"ok": True, "sessions": sessions})

    async def _history(self, scope, receive, send, session_id):
        page = _ints(scope, {"offset": (0, 100000, 0), "limit": (1, 50, 50)})
        with self._lock:
            state, records = self._state(session_id)
            busy = state.busy
        items = [r for r in records[1:] if _shown(r)]
        shown = [_item(r) for r in items[page["offset"] : page["offset"] + page["limit"]]]
        header = records[0]
        body = {
            "ok": True,
            "session_id": session_id,
            "model": _run_name(header["model"], schema.MODEL_CHARS),
            "created": int(header["created"]),
            "busy": busy,
            "total": len(items),
            "offset": page["offset"],
            "items": shown,
        }
        await _send_json(send, 200, body)

    async def _run(self, scope, receive, send, session_id):
        """Step 21.20n: one stored session as a timeline. Read only. Bad id 400, unknown 404."""
        _ints(scope, {})  # no query for this view
        if not SESSION_ID.fullmatch(session_id):
            raise Refuse("refused")
        with self._lock:
            state, records = self._state(session_id)
            busy = state.busy
        body = {"ok": True, "session_id": session_id, **run_view(records, busy)}
        await _send_json(send, 200, body)

    async def _cancel(self, scope, receive, send, session_id):
        body = await self._body(scope, receive, schema.CancelRequest)
        with self._lock:
            state, _ = self._state(session_id)
            if not state.busy or body.turn != state.turn:  # a late cancel never stops the next turn
                raise Refuse("not_running")
            state.cancel.set()  # the worker checks this at each safe point and ends the turn
            turn = state.turn
        await _send_json(send, 202, {"ok": True, "turn": turn})

    async def _delete(self, scope, receive, send, session_id):
        await self._body(scope, receive, schema.EmptyRequest)
        with self._lock:
            state, _ = self._state(session_id)
            if state.busy or state.streaming:
                raise Refuse("busy")
            try:
                deleted = self.store.delete(session_id)
            except OSError:
                raise Refuse("unavailable") from None
            if not deleted:
                raise Refuse("not_found")
            self._sessions.pop(session_id, None)
        await _send_json(send, 200, {"ok": True, "session_id": session_id})

    async def _events(self, scope, receive, send, session_id):
        last = _header(scope, b"last-event-id")
        if last and not (len(last) == 1 and re.fullmatch(r"[0-9]{1,9}", last[0])):
            raise Refuse("refused")
        cursor = int(last[0]) if last else 0
        with self._lock:
            state, _ = self._state(session_id)
            if state.streaming:
                raise Refuse("busy")
            state.streaming = True

        async def gone():
            while (await receive())["type"] != "http.disconnect":
                pass

        watcher = None
        try:
            watcher = asyncio.ensure_future(gone())
            headers = [(b"content-type", b"text/event-stream; charset=utf-8")]
            await send({"type": "http.response.start", "status": 200, "headers": headers})
            quiet_since = time.monotonic()
            while not watcher.done():
                with self._lock:
                    fresh = [e for e in state.events if e["seq"] > cursor]
                for event in fresh:
                    cursor = event["seq"]
                    frame = b"id: %d\nevent: %s\ndata: %s\n\n" % (
                        cursor,
                        event["type"].encode(),
                        _wire(event),
                    )
                    await send({"type": "http.response.body", "body": frame, "more_body": True})
                    quiet_since = time.monotonic()
                if fresh and fresh[-1]["type"] in _TERMINAL:
                    break
                if time.monotonic() - quiet_since >= self.stream_idle:
                    break
                await asyncio.wait({watcher}, timeout=_POLL_SECONDS)
            # Free the slot first: a client may open the next stream as soon as this one ends.
            with self._lock:
                state.streaming = False
            state = None
            await send({"type": "http.response.body", "body": b""})
        finally:
            if state is not None:
                with self._lock:
                    state.streaming = False
            if watcher is not None:
                watcher.cancel()

    async def _findings(self, scope, receive, send):
        """The findings and reviews list (approval queue, slice 1): read only, no model call."""
        _ints(scope, {})  # no query for this list
        result = await asyncio.to_thread(findings.collect)
        if self.decisions_dir is None:
            result.update(decisions=False, marks_ignored=False, marks_ignored_lines=0)
        else:
            marks = await asyncio.to_thread(decisions.read, self.decisions_dir)
            decisions.annotate(result, marks)
            result["decisions"] = True
        result["scope"] = self.scope
        await _send_json(send, 200, {"ok": True, **result})

    async def _policy(self, scope, receive, send):
        """Card 21.20s: the read-only tool policy. Fixed text; no model call.

        The tools come from the registry, so a new tool shows at once. Each flag is the
        server's own, never the request's.
        """
        _ints(scope, {})  # no query for this view
        registry = await asyncio.to_thread(self.registry_factory)
        result = policy.collect(
            registry, self.scope, self.live is not None, self.decisions_dir is not None
        )
        await _send_json(send, 200, {"ok": True, **result})

    async def _rules(self, scope, receive, send):
        """ADR 0046 D7: the house rules file as read now, and the session's recorded hash and label.

        Read only; no model call. The file is read at each request, never cached. Fixed texts only.
        """
        session_id = _rules_session(scope)
        loaded = await asyncio.to_thread(house_rules.load, self.house_rules_dir)
        session: dict = {}
        if session_id is not None:
            with self._lock:
                state, records = self._state(session_id)
                record = loop.house_record(records)
                if record is not None:
                    sha = record.get("sha256")
                    if not (isinstance(sha, str) and re.fullmatch(schema.RULES_HASH_PATTERN, sha)):
                        # A damaged hash reads as absent, so the route shows a valid hash only.
                        record = {"t": "house_rules", "sha256": house_rules.ABSENT}
                    session["sha256"] = record["sha256"]
                    label = _rules_label(record, state)
                    if label is not None:
                        session["label"] = label
        body = {
            "ok": True,
            "state": loaded.state,
            "sha256": loaded.sha256,
            "text": loaded.text,
            "session": session,
        }
        if loaded.reason is not None:
            body["reason"] = loaded.reason
        await _send_json(send, 200, body)

    async def _decide(self, scope, receive, send):
        """ADR 0045: one owner mark. One line in the decisions log, or none when unchanged."""
        body = await self._body(
            scope, receive, schema.DecisionRequest, limit=schema.DECISION_BODY_BYTES
        )
        # The rate cap: every request that passed the body check counts; 30 in 60 s is the limit.
        # Only this loop thread touches the times, so no lock is needed here.
        now = self._clock()
        while self._mark_times and now - self._mark_times[0] > MARK_WINDOW_SECONDS:
            self._mark_times.popleft()
        limited = len(self._mark_times) >= MARK_LIMIT
        self._mark_times.append(now)
        if limited:
            raise Refuse("rate_limited")
        if not self._decision_lock.acquire(blocking=False):
            raise Refuse("marks_busy")
        # The worker releases the lock when it ends, so a cancelled request does not free it while
        # the thread still writes. The thread is started at once here: a not-yet-run coroutine
        # (asyncio.to_thread) could be cancelled before its thread starts, and then nothing would
        # release the lock. If the thread cannot start, release the lock here.
        try:
            work = asyncio.get_running_loop().run_in_executor(None, self._mark_locked, body)
        except BaseException:
            self._decision_lock.release()
            raise
        result = await work
        await _send_json(send, 200, result)

    def _mark_locked(self, body: schema.DecisionRequest) -> dict:
        """The thread of `_decide`: one mark, then the mark lock is released, even on an error."""
        try:
            return self._mark(body)
        finally:
            self._decision_lock.release()

    def _mark(self, body: schema.DecisionRequest) -> dict:
        """The checks of one mark, in order, then the write. Call with the mark lock held.

        A refusal writes nothing. An unchanged mark (the same mark, hash and note as the last line;
        or a withdraw with no mark) writes nothing and answers `unchanged`.
        """
        listed = findings.collect()
        row = next((i for i in listed["items"] if i["id"] == body.item_id), None)
        if row is None:
            raise Refuse("item_unknown")
        item_sha = decisions.item_hash(row)
        if body.item_sha256 != item_sha:
            raise Refuse("item_changed")
        note = decisions.clean_note(body.note)
        if note is None:
            raise Refuse("note_refused")
        marks = decisions.read(self.decisions_dir)
        if not marks.valid:
            raise Refuse("log_unusable")
        last = marks.latest.get(body.item_id)
        if body.mark == "withdrawn":
            unchanged = last is None or last["mark"] == "withdrawn"
        else:
            same = (last["mark"], last["item_sha256"], last["note"]) if last else None
            unchanged = same == (body.mark, item_sha, note)
        if unchanged:
            return {"ok": True, "unchanged": True, "owner_mark": decisions.state_of(row, last)}
        try:
            line = decisions.append(
                self.decisions_dir, marks, body.item_id, item_sha, body.mark, note, self._wall()
            )
        except decisions.DecisionError as exc:
            raise Refuse("log_full" if exc.reason == "full" else "log_unusable") from None
        return {"ok": True, "unchanged": False, "owner_mark": decisions.state_of(row, line)}

    async def _aws(self, scope, receive, send, command):
        """ADR 0041 D3: the AWS views for the owner. Shown only; never stored or sent to a model."""
        if command != "status":
            _ints(scope, {})  # no query for the recorded views
            sources = Sources(config.RUNS_DIR)
            resp = await asyncio.to_thread(console_api.dispatch, [command], sources)
            view = _aws_view(command, "recorded", False, "")
            if resp.body.get("ok") is True:
                try:
                    live_mode.gate(resp.body["data"])
                except live_mode.LiveGateError:
                    log.warning("a recorded view failed the gate")  # fixed text: no result
                else:
                    view = _aws_view(command, "recorded", True, resp.body["text"])
            await _send_json(send, 200, view)
            return
        confirm = _ints(scope, {"confirm": (0, 1, 0)})["confirm"]
        if self.live is None:
            await _send_json(send, 200, _aws_view(command, "live", False, AWS_NO_LIVE))
            return
        if confirm != 1:  # each live status read is an owner choice (ADR 0039 D4)
            raise Refuse("refused")
        view = _aws_view(command, "live", False, "")
        try:
            result = await asyncio.to_thread(self.live.status)
        except live_mode.LiveGateError:
            log.warning("a live result failed the gate")  # fixed text: no result
            result = {"available": False}
        if result.get("available") is True:
            text = sanitize.clean_text("\n".join(_lines(result["data"])))
            view = _aws_view(command, "live", True, text)
        await _send_json(send, 200, view)


def _rules_session(scope) -> str | None:
    """The one optional query name, `session`, with a session id checked as a path id. Any other
    query is refused (400)."""
    query = scope.get("query_string", b"").decode("latin-1")
    if query == "":
        return None
    name, sep, value = query.partition("=")
    if name != "session" or not sep or not SESSION_ID.fullmatch(value):
        raise Refuse("refused")
    return value


def _rules_label(record: dict, state: _Session) -> str | None:
    """The label of a session's house rules for the route: `absent` from the record, else the label
    of the last turn (None before the first turn). Same words as `_house_label`."""
    if record.get("sha256") == house_rules.ABSENT:
        return "absent"
    return state.house_label


def _house_label(records: list[dict], send: str | None) -> str | None:
    """The house rules label of a turn, for the clients (ADR 0046 D6). None: no file in session."""
    record = loop.house_record(records)
    if record is None:
        return None
    if record.get("sha256") == house_rules.ABSENT:
        return "absent"
    return "present, sent" if send is not None else "present, not sent (no eval row)"


def live_models_at_start(runtime_for, *, ai_home) -> dict:
    """The live models offered at start (`--bedrock`), with the prompt and rules hashes read now.

    `runtime_for` comes from the runtime package; this module imports no AWS SDK. A changed prompt
    or a changed rules file offers no model (bedrock_adapter.offered_factories, ADR 0039 D8).
    """
    investigator_dir = Path(model_catalog.__file__).resolve().parent
    return bedrock_adapter.offered_factories(
        runtime_for,
        ai_home=ai_home,
        committed_path=investigator_dir / model_catalog.COMMITTED_FILE,
        rows_path=investigator_dir / model_catalog.ROWS_FILE,
        prompt_sha=model_prompt.PROMPT_SHA256,
        rules_sha=model_catalog.rules_sha256(),
    )


def build(
    state_dir: Path | None = None,
    *,
    live=None,
    decisions: bool = False,
    scope: str = "cerberus",
    house_rules: bool = False,
    live_models=None,
) -> Investigator:
    """Start-up: the state lock, private folders, expired sessions deleted, a new token.

    The lock comes first (S2): a second server on the same folder raises AlreadyRunning before it
    purges a session or replaces the token. Fake model only, unless `live_models` is given.

    `live` is the `Live` reader of --live, or None. It serves only the AWS status view.
    `decisions` turns on the owner decision marks in the same folder (ADR 0045); off by default.
    `house_rules` reads the house rules file of the same folder at each session create (ADR 0046);
    it runs in the cerberus scope only, and is off by default.
    `live_models` is the dict of BedrockAdapterFactory objects of `--bedrock` (None by default).
    """
    if house_rules and scope != "cerberus":
        raise ValueError("house rules need the cerberus scope")
    if decisions and scope != "cerberus":
        raise ValueError("decision marks need the cerberus scope")
    state_dir = state_dir or Path.home() / ".cerberus"
    lock = hold_lock(state_dir)
    store = Store(state_dir)
    store.purge()
    inv = Investigator(
        write_token(state_dir),
        store,
        live=live,
        decisions_dir=state_dir if decisions else None,
        scope=scope,
        house_rules_dir=state_dir if house_rules else None,
        live_models=live_models,
    )
    inv.state_lock = lock
    return inv
