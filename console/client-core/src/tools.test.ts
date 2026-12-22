import { expect, test } from "bun:test";
import { initialState, reduce, type ConsoleState } from "./reducer";
import { toolHeader, toolPairs, TOOL_NAME_CHARS } from "./tools";
import type { StreamEvent } from "./api-schema.gen";

function event(e: Record<string, unknown>): StreamEvent {
  return e as unknown as StreamEvent;
}

function run(events: StreamEvent[], clock: () => number = () => 0): ConsoleState {
  return events.reduce((state, e) => reduce(state, { type: "stream/event", event: e }, clock), initialState());
}

const CALL = event({ seq: 2, turn: 1, type: "tool_call", call_id: "c1", name: "runs", arguments: { q: "x" } });
const RESULT = event({ seq: 3, turn: 1, type: "tool_result", call_id: "c1", name: "runs", ok: true, text: "r", truncated: false });
const FAILED = event({ seq: 5, turn: 1, type: "tool_result", call_id: "c2", name: "cost", ok: false, text: "no", truncated: false });
const CALL2 = event({ seq: 4, turn: 1, type: "tool_call", call_id: "c2", name: "cost", arguments: {} });

test("a result pairs with its call by call id, and a call with no result has none", () => {
  const { timeline } = run([CALL, RESULT, CALL2]);
  const pairs = toolPairs(timeline);
  const [call, result, call2] = timeline;
  expect(pairs.resultFor(call)).toBe(result);
  expect(pairs.resultFor(call2)).toBeUndefined();
  expect(pairs.isStandalone(result)).toBe(false);
});

test("a result that comes before its call stands alone, and the call gets no result", () => {
  const early = event({ seq: 4, turn: 1, type: "tool_result", call_id: "c3", name: "cost", ok: true, text: "r", truncated: false });
  const late = event({ seq: 5, turn: 1, type: "tool_call", call_id: "c3", name: "cost", arguments: {} });
  const { timeline } = run([early, late]);
  const pairs = toolPairs(timeline);
  const [result, call] = timeline;
  expect(result.kind).toBe("tool_result");
  expect(call.kind).toBe("tool_call");
  expect(pairs.isStandalone(result)).toBe(true);
  expect(pairs.resultFor(call)).toBeUndefined();
});

test("the header shows the name cut to 40 characters, the status, and the time", () => {
  // The call is read at 0 and the result at 12: the clock is read once per tool event.
  const ticks = [0, 12];
  const { timeline } = run([CALL, RESULT], () => ticks.shift() ?? 0);
  const [call, result] = timeline;
  const long = "n".repeat(60);
  const header = toolHeader({ ...call, name: long }, { ...result, name: long });
  expect(header.name).toBe("n".repeat(TOOL_NAME_CHARS));
  expect(header).toEqual({ name: "n".repeat(40), status: "ok", failed: false, time: "seen in 12 ms" });
});

test("a failed result is failed and open by default, and a missing time reads n/a", () => {
  const { timeline } = run([FAILED]);
  const failed = toolHeader(undefined, timeline[0]);
  expect(failed).toEqual({ name: "cost", status: "failed", failed: true, time: "time n/a" });
});

test("a call with no result is running and shows no time", () => {
  const { timeline } = run([CALL]);
  expect(toolHeader(timeline[0], undefined)).toEqual({ name: "runs", status: "running", failed: false, time: undefined });
});
