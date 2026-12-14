import { expect, test } from "bun:test";
import { createRoot } from "solid-js";
import type { StreamEvent } from "./api-schema.gen";
import { initialState, reduce, type Action, type ConsoleState } from "./reducer";
import { createConsoleStore } from "./store";

const HOSTILE = `<img src=x onerror="alert(1)"> \u001b[2J \${process.exit()} {{ x }} \u0000 ../../etc`;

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
  expect(state.context).toEqual({ lastTurnModelCalls: 2, modelCalls: 2, toolResults: 1, truncatedResults: 1 });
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
