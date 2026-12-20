"""The triage tool loop (plan 18.8, ADR 0032 Decisions 8 and 10).

One investigation = one Converse conversation with tools: temperature 0, ONE attempt, at most
6 model calls, one cumulative token Budget (20,000 in, 1,500 out). The loop never makes a call
whose estimated input would break the cap, and it sets maxTokens so the output cap cannot
break. A stop (budget, call count, odd stop reason) returns status `stopped`: the scorer
counts it as a miss and the run never repeats it (ADR 0032 Decision 9).

Tool results are untrusted data: cut to about 2,000 characters by dropping list rows (so a
result stays valid JSON and a cite stays resolvable), checked by a refuse-guard (UUID,
acct token, 12+ digit run, arn, email), escaped (`<` and `>`) and wrapped in `<tool_data>`.
The `run_id` is bound in the tool closure: the model cannot name it, and the tool schema does
not offer it. The client is a seam: any object with `converse_turn(system, messages,
tool_config, max_tokens)` (agent_eval.bedrock.BedrockClient or a fake). No boto3 here.
"""

import json
import math
import re
import time

from . import triage_answer, triage_prompt

MAX_CALLS = 6
MAX_IN_TOKENS = 20_000
MAX_OUT_TOKENS = 1_500
RESULT_CHARS = 2_000
MAX_TOOLS_PER_TURN = 3
CHARS_PER_TOKEN = 2.5  # a conservative guess (more tokens than the real count); unverified (U)

REFUSE = re.compile(
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
    r"|acct_[0-9a-fA-F]{6,}|\d{12,}|arn:aws|[^\s\"@]+@[^\s\"@]+\.[A-Za-z]{2,}"
)


class ToolError(ValueError):
    """A tool call that is refused. The text is fixed."""


def estimate_tokens(text):
    return math.ceil(len(text) / CHARS_PER_TOKEN)


class Budget:
    """The cumulative cap of one investigation."""

    def __init__(self, max_in=MAX_IN_TOKENS, max_out=MAX_OUT_TOKENS, max_calls=MAX_CALLS):
        self.max_in, self.max_out, self.max_calls = max_in, max_out, max_calls
        self.used_in = self.used_out = self.calls = 0

    def refuse(self, est_in):
        """The reason the next call must not start, or None."""
        if self.calls >= self.max_calls:
            return "max_calls"
        if self.used_out >= self.max_out:
            return "output_cap"
        if self.used_in + est_in > self.max_in:
            return "input_cap"
        return None

    def call_max_tokens(self):
        return min(triage_prompt.MAX_OUTPUT_PER_CALL, self.max_out - self.used_out)

    def record(self, tokens_in, tokens_out):
        self.calls += 1
        self.used_in += tokens_in
        self.used_out += tokens_out

    def usage(self):
        return {"calls": self.calls, "input_tokens": self.used_in, "output_tokens": self.used_out}


class BoundTools:
    """The tools of one run. `run_id` lives in the closure, never in a model argument."""

    def __init__(self, run_id, impls):
        self._run_id = run_id
        self._impls = impls  # name -> {"spec": toolSpec dict, "run": f(run_id, args) -> dict}

    def config(self):
        return {"tools": [{"toolSpec": self._impls[n]["spec"]} for n in sorted(self._impls)]}

    def call(self, name, args):
        impl = self._impls.get(name)
        if impl is None:
            raise ToolError("unknown tool")
        props = impl["spec"].get("inputSchema", {}).get("json", {}).get("properties", {})
        if not isinstance(args, dict) or set(args) - set(props) or "run_id" in args:
            raise ToolError("bad tool arguments")
        return impl["run"](self._run_id, dict(args))


def bind_tools(run_id, impls):
    return BoundTools(run_id, impls)


def _longest_list(node, found=None):
    """The longest list in a nested result (as the list object), or None."""
    best = found
    if isinstance(node, dict):
        for value in node.values():
            best = _longest_list(value, best)
    elif isinstance(node, list):
        if node and (best is None or len(node) > len(best)):
            best = node
        for value in node:
            best = _longest_list(value, best)
    return best


def _dumps(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False)


def fit(result, limit=RESULT_CHARS):
    """The result cut to `limit` characters by dropping trailing list rows, still valid JSON."""
    if not isinstance(result, dict):
        result = {"value": result}
    try:
        text = _dumps(result)
    except (TypeError, ValueError):
        return {"error": "result not serialisable"}
    if len(text) <= limit:
        return result
    shown, cut = json.loads(text), 0
    while len(_dumps({**shown, "truncated_rows": cut})) > limit:
        longest = _longest_list(shown)
        if longest is None:
            return {"error": "result too large"}
        longest.pop()
        cut += 1
    return {**shown, "truncated_rows": cut}


def wrap(call_id, result):
    """The text a model sees: JSON of the result inside the data tags, `<` and `>` escaped."""
    body = _dumps(result).replace("<", "\\u003c").replace(">", "\\u003e")
    return f'{triage_prompt.OPEN_TAG} id="{call_id}">\n{body}\n{triage_prompt.CLOSE_TAG}'


def _run_tool(tools, name, args):
    try:
        result = tools.call(name, args)
    except ToolError as exc:
        return {"error": str(exc)}
    except Exception:  # fixed text only: a tool failure never echoes its message
        return {"error": "tool failed"}
    result = fit(result)
    try:
        if REFUSE.search(_dumps(result)):
            return {"error": "result refused"}
    except (TypeError, ValueError):
        return {"error": "result not serialisable"}
    return result


def _outcome(status, reason, raw, transcript, budget, timings, validation=None):
    return {
        "status": status,
        "stop_reason": reason,
        "raw_answer": raw,
        "transcript": transcript,
        "usage": budget.usage(),
        "validation": validation,
        "latency_ms": timings,
    }


def _timed(clock, fn, *args):
    """(fn(*args), its elapsed whole milliseconds or None). Never raises on a clock.

    fn runs exactly once. Its own exceptions propagate unchanged. A clock read that raises
    (any Exception, not KeyboardInterrupt) or gives no usable number gives None, so the timing
    is dropped and the investigation goes on with the same answer.
    """
    try:
        start = clock()
    except Exception:
        start = None
    result = fn(*args)
    try:
        elapsed = round((clock() - start) * 1000)
    except Exception:
        elapsed = None
    return result, elapsed


def _text_of(message):
    return "".join(b["text"] for b in message["content"] if isinstance(b, dict) and "text" in b)


def investigate(client, window, tools, budget=None, clock=None):
    """Run one investigation. Returns a plain dict (the record body); never raises on a stop.

    status: answered | bad_reply | stopped. A client or setup failure (BedrockError) propagates
    to the caller, which books the worst case and stops the run.

    `latency_ms` (outside the record, read by triage_run for the sidecar only) holds the elapsed
    milliseconds of each model call and of each tool call (keyed by its call id). `clock` is a
    seam for tests; it defaults to time.monotonic.
    """
    budget = Budget() if budget is None else budget
    clock = time.monotonic if clock is None else clock
    timings = {"model_calls": [], "tools": {}}
    system = triage_prompt.SYSTEM_PROMPT
    config = tools.config()
    user = triage_prompt.build_user_prompt(window)
    messages = [{"role": "user", "content": [{"text": user}]}]
    transcript = []
    est_in = estimate_tokens(system + user + _dumps(config))
    while True:
        reason = budget.refuse(est_in)
        if reason:
            return _outcome("stopped", reason, None, transcript, budget, timings)
        turn, ms = _timed(
            clock, client.converse_turn, system, messages, config, budget.call_max_tokens()
        )
        if ms is not None:
            timings["model_calls"].append(ms)
        budget.record(turn["input_tokens"], turn["output_tokens"])
        message = turn["message"]
        messages.append(message)
        if budget.used_in > budget.max_in:
            return _outcome("stopped", "input_cap_exceeded", None, transcript, budget, timings)
        stop = turn["stop_reason"]
        if stop == "end_turn":
            return _finish(message, transcript, window, budget, timings)
        if stop != "tool_use":
            return _outcome("stopped", "stop_reason_" + re.sub(r"\W", "", stop)[:20], None,
                            transcript, budget, timings)  # fmt: skip
        uses = [b["toolUse"] for b in message["content"] if isinstance(b, dict) and "toolUse" in b]
        if not uses or budget.calls >= budget.max_calls:
            return _outcome("stopped", "max_calls" if uses else "no_tool_use", None,
                            transcript, budget, timings)  # fmt: skip
        blocks, added = [], 0
        for n, use in enumerate(uses):
            call_id = f"t{len(transcript) + 1}"
            if n >= MAX_TOOLS_PER_TURN:
                result = {"error": "too many tool calls in one turn"}
            else:
                result, ms = _timed(clock, _run_tool, tools, use.get("name"), use.get("input", {}))
                if ms is not None:
                    timings["tools"][call_id] = ms
            args = use.get("input") if isinstance(use.get("input"), dict) else {}
            transcript.append({"id": call_id, "name": str(use.get("name"))[:40],
                               "args": args, "result": result})  # fmt: skip
            text = wrap(call_id, result)
            added += estimate_tokens(text)
            blocks.append(
                {"toolResult": {"toolUseId": use["toolUseId"], "content": [{"text": text}]}}
            )
        messages.append({"role": "user", "content": blocks})
        est_in = turn["input_tokens"] + estimate_tokens(_dumps(message)) + added


def _finish(message, transcript, window, budget, timings):
    text = _text_of(message)
    try:
        raw = triage_answer.parse_reply(text)
        validation = triage_answer.validate(raw, transcript, window)
    except triage_answer.AnswerError:
        return _outcome("bad_reply", "unparseable_or_malformed", None, transcript, budget, timings)
    return _outcome("answered", None, raw, transcript, budget, timings, validation)
