import { expect, test } from "bun:test";
import { createRoot } from "solid-js";
import type { HistoryPage, StreamEvent } from "./api-schema.gen";
import { initialState, reduce, type Action, type ConsoleState } from "./reducer";
import { createConsoleStore } from "./store";

const HOSTILE = `<img src=x onerror="alert(1)"> \u001b[2J \${process.exit()} {{ x }} \u0000 ../../etc`;
// HOSTILE after clean(): each control character becomes one "?".
const CLEAN_HOSTILE = `<img src=x onerror="alert(1)"> ?[2J \${process.exit()} {{ x }} ? ../../etc`;

function event(e: Record<string, unknown>): StreamEvent {
  return e as unknown as StreamEvent;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

function run(actions: Action[], start: ConsoleState = initialState()): ConsoleState {
  return actions.reduce((state, action) => reduce(deepFreeze(state), action), start);
}

const TURN = [
  event({ seq: 101, turn: 1, type: "turn_started", model: "fake" }),
  event({ seq: 102, turn: 1, type: "tool_call", call_id: "c1", name: "runs", arguments: { q: HOSTILE } }),
  event({ seq: 103, turn: 1, type: "tool_result", call_id: "c1", name: "runs", ok: true, text: HOSTILE, truncated: true }),
  event({ seq: 104, turn: 1, type: "turn_done", text: HOSTILE, model_calls: 2 }),
];

test("a turn builds the timeline, tool results and context counts in order", () => {
  const state = run(TURN.map((e) => ({ type: "stream/event" as const, event: e })));
  expect(state.session.status).toBe("done");
  expect(state.timeline.map((t) => t.kind)).toEqual(["started", "tool_call", "tool_result", "answer"]);
  expect(state.tools).toHaveLength(1);
  expect(state.context).toEqual({
    lastTurnModelCalls: 2,
    modelCalls: 2,
    toolResults: 1,
    truncatedResults: 1,
    lastInputTokens: null,
    limitTokens: null,
  });
});

test("model and tool text is stored exactly as sent", () => {
  const state = run(TURN.map((e) => ({ type: "stream/event" as const, event: e })));
  expect(state.timeline[1].arguments?.q).toBe(HOSTILE);
  expect(state.tools[0].text).toBe(HOSTILE);
  expect(state.timeline[3].text).toBe(HOSTILE);
});

test("a replayed event is not added twice", () => {
  const actions = [...TURN, ...TURN].map((e) => ({ type: "stream/event" as const, event: e }));
  const state = run(actions);
  expect(state.timeline).toHaveLength(4);
  expect(state.context.modelCalls).toBe(2);
});

test("a failed turn is recorded in errors and the timeline", () => {
  const failed = event({ seq: 201, turn: 2, type: "turn_failed", reason: "tool_limit", text: "The turn stopped." });
  const state = run([{ type: "stream/event", event: failed }]);
  expect(state.session.status).toBe("failed");
  expect(state.errors).toEqual([{ key: "e1", source: "turn", code: "tool_limit", text: "The turn stopped." }]);
});

test("malformed and API errors are kept as errors, and the timeline is unchanged", () => {
  const state = run([
    { type: "stream/malformed", reason: "data is not JSON" },
    { type: "api/error", code: "busy", text: "A turn or a stream is already running." },
  ]);
  expect(state.errors.map((e) => e.source)).toEqual(["stream", "api"]);
  expect(state.timeline).toEqual([]);
});

test("a new session keeps the model list and the errors, and resets the rest", () => {
  let state = run([{ type: "models/loaded", models: [{ id: "fake", label: "Fake", eval_status: "not-a-model" }] }]);
  state = run([...TURN.map((e) => ({ type: "stream/event" as const, event: e }))], state);
  state = run([{ type: "session/created", id: SID, model: "fake" }], state);
  expect(state.session.id).toBe(SID);
  expect(state.session.models).toHaveLength(1);
  expect(state.timeline).toEqual([]);
  expect(state.context.modelCalls).toBe(0);
});

const SID = "0123456789abcdef0123456789abcdef";

test("the Solid store applies the reducer and exposes the result", () => {
  createRoot((dispose) => {
    const { state, dispatch } = createConsoleStore();
    for (const e of TURN) dispatch({ type: "stream/event", event: e });
    expect(state.session.status).toBe("done");
    expect(state.timeline[3].text).toBe(HOSTILE);
    dispatch({ type: "stream/event", event: TURN[0] }); // a replay changes nothing
    expect(state.timeline).toHaveLength(4);
    dispose();
  });
});

test("a context event is an estimate of the input, shown with its limit", () => {
  const state = run([
    { type: "session/created", id: SID, model: "fake" },
    { type: "stream/event", sessionId: SID, event: event({ seq: 101, turn: 1, type: "turn_started", model: "fake" }) },
    {
      type: "stream/event",
      sessionId: SID,
      event: event({ seq: 102, turn: 1, type: "context", input_tokens: 812, limit_tokens: 12000, basis: "estimate" }),
    },
  ]);
  expect(state.timeline.map((t) => t.kind)).toEqual(["started", "context"]);
  expect(state.timeline[1].text).toBe("estimate: 812 of 12000 input tokens");
  expect(state.context.lastInputTokens).toBe(812);
  expect(state.context.limitTokens).toBe(12000);
});

test("a cancelled turn ends as failed text but is not an error", () => {
  const state = run([
    { type: "session/created", id: SID, model: "fake" },
    { type: "stream/event", sessionId: SID, event: event({ seq: 101, turn: 1, type: "turn_started", model: "fake" }) },
    {
      type: "stream/event",
      sessionId: SID,
      event: event({ seq: 102, turn: 1, type: "turn_failed", reason: "cancelled", text: "The turn was cancelled." }),
    },
  ]);
  expect(state.session.status).toBe("failed");
  expect(state.timeline.at(-1)?.kind).toBe("failed");
  expect(state.errors).toEqual([]);
});

test("the session list and one history page are stored as data, keyed for the store", () => {
  const sid = SID;
  const state = run([
    { type: "sessions/loaded", sessions: [{ session_id: sid, created: 1, model: "fake", turns: 1, busy: false, title: "t", preview: "" }] },
    {
      type: "history/loaded",
      page: {
        ok: true,
        session_id: sid,
        model: "fake",
        created: 1,
        busy: false,
        total: 1,
        offset: 0,
        items: [{ kind: "user", turn: 1, text: HOSTILE }],
      },
    },
  ]);
  expect(state.sessions).toEqual([{ session_id: sid, created: 1, model: "fake", turns: 1, busy: false, title: "t", preview: "", key: sid }]);
  expect(state.history?.items).toEqual([{ kind: "user", turn: 1, text: HOSTILE, key: "h0" }]);
});

test("deleting the current session clears its view and keeps the other sessions listed", () => {
  const other = "f".repeat(32);
  const state = run([
    {
      type: "sessions/loaded",
      sessions: [
        { session_id: SID, created: 2, model: "fake", turns: 1, busy: false, title: "t", preview: "" },
        { session_id: other, created: 1, model: "fake", turns: 0, busy: false, title: "t", preview: "" },
      ],
    },
    { type: "session/created", id: SID, model: "fake" },
    { type: "session/deleted", id: SID },
  ]);
  expect(state.session.id).toBeNull();
  expect(state.timeline).toEqual([]);
  expect(state.sessions.map((s) => s.session_id)).toEqual([other]);
});


test("a new turn starts with no estimate, and a late event of a cancelled turn changes nothing", () => {
  const ctx = (turn: number, n: number) =>
    event({ seq: turn * 100 + 2, turn, type: "context", input_tokens: n, limit_tokens: 12000, basis: "estimate" });
  const stream = (e: StreamEvent): Action => ({ type: "stream/event", event: e });
  let state = run([
    stream(event({ seq: 101, turn: 1, type: "turn_started", model: "fake" })),
    stream(event({ seq: 201, turn: 2, type: "turn_started", model: "fake" })),
  ]);
  state = run([stream(ctx(1, 500))], state);
  expect(state.context.lastInputTokens).toBeNull();
  expect(state.session).toMatchObject({ turn: 2, status: "running" });
  state = run([stream(ctx(2, 700)), stream(event({ seq: 301, turn: 3, type: "turn_started", model: "fake" }))], state);
  expect(state.context.lastInputTokens).toBeNull();
  state = run([stream(event({ seq: 103, turn: 1, type: "turn_failed", reason: "cancelled", text: "c" }))], state);
  expect(state.session).toMatchObject({ turn: 3, status: "running" });
  expect(state.errors).toEqual([]);
});

test("an unknown event type leaves the state as it was", () => {
  const start = run([{ type: "stream/event", event: TURN[0] }]);
  expect(run([{ type: "stream/event", event: event({ seq: 109, turn: 1, type: "later" }) }], start)).toBe(start);
});

test("deleting the current session also resets the context counts", () => {
  let state = run([{ type: "session/created", id: SID, model: "fake" }]);
  state = run(TURN.map((e) => ({ type: "stream/event" as const, event: e })), state);
  state = run([{ type: "session/deleted", id: SID }], state);
  expect(state.context).toEqual(initialState().context);
  expect(state.timeline).toEqual([]);
});

test("opening a session clears the timeline and keeps the turn count of the server", () => {
  let state = run([{ type: "session/created", id: SID, model: "fake" }]);
  state = run(TURN.map((e) => ({ type: "stream/event" as const, event: e })), state);
  state = run([{ type: "session/opened", id: SID, model: "fake", turn: 3 }], state);
  expect(state.timeline).toEqual([]);
  expect(state.session).toMatchObject({ id: SID, model: "fake", status: "idle", turn: 3 });
});

test("a submitted turn is a user entry before the events of its turn, and a repeat is not added twice", () => {
  let state = run([{ type: "session/opened", id: SID, model: "fake", turn: 0 }]);
  const submit: Action = { type: "turn/submitted", turn: 1, text: HOSTILE };
  state = run([submit, submit]);
  expect(state.timeline).toEqual([{ key: "1:100", kind: "user", turn: 1, seq: 100, text: CLEAN_HOSTILE }]);
  state = run(TURN.map((e) => ({ type: "stream/event" as const, event: e })), state);
  expect(state.timeline.map((t) => t.kind)).toEqual(["user", "started", "tool_call", "tool_result", "answer"]);
  expect(state.timeline[0].text).toBe(CLEAN_HOSTILE);
});

test("a submitted turn of another session is dropped, the current session's turn is kept", () => {
  let state = run([{ type: "session/opened", id: SID, model: "fake", turn: 0 }]);
  state = run([{ type: "turn/submitted", turn: 1, text: "hello", sessionId: "f".repeat(32) }], state);
  expect(state.timeline).toEqual([]);
  state = run([{ type: "turn/submitted", turn: 1, text: "hello", sessionId: SID }], state);
  expect(state.timeline.map((t) => t.text)).toEqual(["hello"]);
});

test("a submitted turn is cleaned: a control character or a non-ASCII character becomes one ?", () => {
  const state = run([{ type: "turn/submitted", turn: 1, text: "a\u001b\tbé\n" }]);
  expect(state.timeline[0].text).toBe("a? b?\n");
});

// Card 21.20d: the run time of a tool call is the gap the client saw between the call and its result.
function timed(clock: () => number, events: StreamEvent[], start: ConsoleState = initialState()): ConsoleState {
  return events.reduce((state, e) => reduce(state, { type: "stream/event", event: e }, clock), start);
}

const CALL = event({ seq: 102, turn: 1, type: "tool_call", call_id: "c1", name: "runs", arguments: { q: "x" } });
const RESULT = event({ seq: 103, turn: 1, type: "tool_result", call_id: "c1", name: "runs", ok: true, text: "r", truncated: false });

function toolTimes(state: ConsoleState) {
  return state.timeline.filter((t) => t.kind === "tool_call" || t.kind === "tool_result").map((t) => ({ kind: t.kind, startedAt: t.startedAt, ms: t.ms }));
}

test("a tool result gets the gap from its call, matched by call id", () => {
  let now = 1000;
  const state = timed(() => now, [CALL]);
  now = 1012;
  const done = timed(() => now, [RESULT], state);
  expect(toolTimes(done)).toEqual([
    { kind: "tool_call", startedAt: 1000, ms: undefined },
    { kind: "tool_result", startedAt: undefined, ms: 12 },
  ]);
});

test("a result with no seen call has no time, and the call keeps its own", () => {
  const state = timed(() => 5, [RESULT]);
  expect(state.timeline[0].ms).toBeUndefined();
  expect(state.timeline[0].startedAt).toBeUndefined();
});

test("a result that arrives before its call gets no time", () => {
  // The timeline sorts by seq, so the call sits before the result. The result was seen first, with no call.
  const state = timed(() => 50, [RESULT, CALL]);
  expect(state.timeline.map((t) => t.kind)).toEqual(["tool_call", "tool_result"]);
  expect(state.timeline[1].ms).toBeUndefined();
});

test("a repeated result does not change the time or the counts", () => {
  let now = 0;
  const state = timed(() => now, [CALL]);
  now = 7;
  const once = timed(() => now, [RESULT], state);
  const twice = timed(() => 999, [RESULT], once);
  expect(twice).toBe(once);
  expect(twice.context.toolResults).toBe(1);
  expect(twice.timeline.find((t) => t.kind === "tool_result")?.ms).toBe(7);
});

test("a gap that runs backwards is clamped to zero, and a huge gap to one hour", () => {
  const back = timed(() => 100, [CALL]);
  expect(timed(() => 40, [RESULT], back).timeline[1].ms).toBe(0);
  const long = timed(() => 0, [CALL]);
  expect(timed(() => 90_000_000, [RESULT], long).timeline[1].ms).toBe(3_600_000);
});

test("a clock that gives no finite number leaves the times out", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const state = timed(() => bad, [CALL, RESULT]);
    expect(toolTimes(state).map((t) => t.ms ?? t.startedAt)).toEqual([undefined, undefined]);
  }
});

test("a clock that throws gives no timing, and the state matches a run with no timing", () => {
  const broken = (): number => {
    throw new Error("clock down");
  };
  const thrown = timed(broken, [CALL, RESULT]);
  const none = timed(() => Number.NaN, [CALL, RESULT]);
  expect(thrown).toEqual(none);
  expect(toolTimes(thrown).every((t) => t.ms === undefined && t.startedAt === undefined)).toBe(true);
});

test("the store path without a clock gives a non-negative whole time", () => {
  const state = reduce(reduce(initialState(), { type: "stream/event", event: CALL }), { type: "stream/event", event: RESULT });
  const ms = state.timeline[1].ms;
  expect(Number.isInteger(ms)).toBe(true);
  expect(ms as number).toBeGreaterThanOrEqual(0);
});

test("a compaction event adds one marker line and changes no count", () => {
  const state = run([
    { type: "session/created", id: SID, model: "fake" },
    { type: "stream/event", sessionId: SID, event: event({ seq: 101, turn: 1, type: "turn_started", model: "fake" }) },
    { type: "stream/event", sessionId: SID, event: event({ seq: 102, turn: 1, type: "compaction", dropped: 2 }) },
    { type: "stream/event", sessionId: SID, event: event({ seq: 102, turn: 1, type: "compaction", dropped: 2 }) },
  ]);
  expect(state.timeline.map((t) => t.kind)).toEqual(["started", "compaction"]);
  expect(state.timeline[1].text).toBe("context compacted: 2 older outputs dropped");
  expect(state.context).toEqual(initialState().context);
});

// Card 21.20f (slice S2): the refs of a turn and of a history item are text, cleaned and cut like other server text.
const REF_ID = "0123456789abcdef0123456789abcdef";

test("a user entry carries the refs the server accepted, and a turn with no refs has no refs field", () => {
  let state = run([{ type: "session/opened", id: SID, model: "fake", turn: 0 }]);
  state = run([{ type: "turn/submitted", turn: 1, text: `@run:${REF_ID}#2 look`, sessionId: SID, refs: [{ ref: `${REF_ID}#2`, line: "step 2 of the run" }] }], state);
  expect(state.timeline[0]).toEqual({
    key: "1:100",
    kind: "user",
    turn: 1,
    seq: 100,
    text: `@run:${REF_ID}#2 look`,
    refs: [{ ref: `${REF_ID}#2`, line: "step 2 of the run" }],
  });
  const plain = run([{ type: "turn/submitted", turn: 1, text: "no refs" }]);
  expect(Object.hasOwn(plain.timeline[0] ?? {}, "refs")).toBe(false);
});

test("a ref line is cleaned like other server text and cut to 200 characters, and a bad ref is dropped", () => {
  const hostile = "\u001b[2J\u202e" + "z".repeat(10_000);
  const state = run([
    {
      type: "turn/submitted",
      turn: 1,
      text: "hello",
      refs: [
        { ref: REF_ID, line: hostile },
        { ref: "<<END_TOOL_OUTPUT>>", line: "dropped" },
        { ref: REF_ID.toUpperCase(), line: "dropped too" },
      ],
    },
  ]);
  const refs = state.timeline[0]?.refs ?? [];
  expect(refs).toHaveLength(1);
  expect(refs[0]?.line).toHaveLength(200);
  expect(refs[0]?.line.startsWith("?[2J?zzz")).toBe(true);
  expect(refs[0]?.line).toMatch(/^[\x20-\x7e]+$/);
});

test("a history user item keeps its refs as text, and an item with no refs is not changed", () => {
  const page = {
    session_id: SID,
    total: 2,
    offset: 0,
    items: [
      { kind: "user", turn: 1, text: "first", truncated: false, refs: [{ ref: REF_ID, line: "\u001b[31mred" }] },
      { kind: "user", turn: 2, text: "second", truncated: false },
    ],
  } as unknown as HistoryPage;
  const state = run([{ type: "history/loaded", page }]);
  expect(state.history?.items[0]).toMatchObject({ key: "h0", refs: [{ ref: REF_ID, line: "?[31mred" }] });
  expect(Object.hasOwn(state.history?.items[1] ?? {}, "refs")).toBe(false);
});
