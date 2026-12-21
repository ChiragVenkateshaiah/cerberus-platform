import { expect, test } from "bun:test";
import {
  MAX_RUN_STEPS,
  NO_TIMING_TEXT,
  nextFilterValue,
  RUN_NAME_CHARS,
  RUN_STATUSES,
  RUN_STOP_REASONS,
  runDuration,
  runHeader,
  runLine,
  runTimeline,
  type RunFilter,
} from "./run";
import type { RunStep } from "./api-schema.gen";

function step(over: Partial<RunStep> = {}): RunStep {
  return {
    kind: "model_call",
    turn: 1,
    name: "",
    status: "ok",
    stop_reason: "tool_use",
    tokens_in: 9,
    tokens_out: 0,
    timed: false,
    duration_ms: 0,
    ...over,
  };
}

const TIMELINE: RunStep[] = [
  step(),
  step({ kind: "tool_call", name: "runs", stop_reason: "none" }),
  step({ kind: "tool_call", name: "cost", status: "failed", stop_reason: "none" }),
  step({ status: "failed", stop_reason: "model_unavailable" }),
  step({ status: "ok", stop_reason: "end_turn" }),
  step({ kind: "tool_call", name: "review", status: "not_run", stop_reason: "none" }),
];

const pick = (filter: RunFilter) => runTimeline(TIMELINE, filter).map((s) => `${s.kind}:${s.name}:${s.status}:${s.stop_reason}`);

test("with no filter every step comes back, in server order", () => {
  expect(runTimeline(TIMELINE)).toHaveLength(TIMELINE.length);
  expect(runTimeline(TIMELINE).map((s) => s.name)).toEqual(TIMELINE.map((s) => s.name));
});

test("a status filter keeps only the steps with that status", () => {
  expect(pick({ status: "failed" })).toEqual(["tool_call:cost:failed:none", "model_call::failed:model_unavailable"]);
  expect(pick({ status: "not_run" })).toEqual(["tool_call:review:not_run:none"]);
});

test("a stop reason filter keeps only the steps that ended that way", () => {
  expect(pick({ stopReason: "end_turn" })).toEqual(["model_call::ok:end_turn"]);
  expect(pick({ stopReason: "none" }).map((s) => s.split(":")[0])).toEqual(["tool_call", "tool_call", "tool_call"]);
});

test("both filters together must match", () => {
  expect(pick({ status: "failed", stopReason: "model_unavailable" })).toEqual(["model_call::failed:model_unavailable"]);
  expect(pick({ status: "ok", stopReason: "model_unavailable" })).toEqual([]);
});

test("a status or stop reason the server does not list matches no step", () => {
  expect(runTimeline(TIMELINE, { status: "weird" as RunStep["status"] })).toEqual([]);
  expect(runTimeline(TIMELINE, { stopReason: "made_up" as RunStep["stop_reason"] })).toEqual([]);
});

test("a hostile tool name is one line of printable ASCII, cut to the bound", () => {
  const hostile = "\x1b]52;c;QUFB\x07‮​" + "tool\n".repeat(30) + "\u0000";
  const [row] = runTimeline([step({ kind: "tool_call", name: hostile, stop_reason: "none" })]);
  expect(row.name.length).toBeLessThanOrEqual(RUN_NAME_CHARS);
  expect(row.name).toMatch(/^[\x20-\x7e]*$/);
  expect(row.name).not.toContain("\x1b");
  expect(row.name).not.toContain("\n");
  expect(row.name.startsWith("?]52;c;QUFB")).toBe(true);
});

test("a missing or non-text name shows empty, and the other fields still count", () => {
  const broken = { ...step({ kind: "tool_call", status: "failed", stop_reason: "none" }), name: undefined } as unknown as RunStep;
  const numeric = { ...step({ kind: "tool_call", stop_reason: "none" }), name: 42 } as unknown as RunStep;
  const rows = runTimeline([broken, numeric], { status: "failed" });
  expect(rows.map((r) => r.name)).toEqual([""]);
  expect(runTimeline([numeric]).map((r) => r.name)).toEqual([""]);
});

test("a long timeline is capped at the bound, and the input is not changed", () => {
  const long = Array.from({ length: MAX_RUN_STEPS + 40 }, () => step({ kind: "tool_call", name: "runs", stop_reason: "none" }));
  const before = JSON.stringify(long);
  expect(runTimeline(long)).toHaveLength(MAX_RUN_STEPS);
  expect(runTimeline(long, { status: "ok" })).toHaveLength(MAX_RUN_STEPS);
  expect(JSON.stringify(long)).toBe(before);
});

test("the returned steps are copies: changing one does not change the input", () => {
  const input = [step({ kind: "tool_call", name: "runs", stop_reason: "none" })];
  runTimeline(input)[0].name = "changed";
  expect(input[0].name).toBe("runs");
});

test("an empty timeline gives an empty list", () => {
  expect(runTimeline([], { status: "ok" })).toEqual([]);
});

test("a filter cycles unset, each value in order, then unset again", () => {
  let status = nextFilterValue(RUN_STATUSES, undefined);
  const seen: (string | undefined)[] = [status];
  for (let i = 0; i < RUN_STATUSES.length; i++) {
    status = nextFilterValue(RUN_STATUSES, status);
    seen.push(status);
  }
  expect(seen).toEqual(["ok", "failed", "not_run", undefined]);
  expect(nextFilterValue(RUN_STOP_REASONS, "none")).toBeUndefined();
  expect(nextFilterValue(RUN_STATUSES, "other" as "ok")).toBeUndefined();
});

test("a step with no timing shows no timing, a timed step shows its milliseconds", () => {
  expect(runDuration({ timed: false, duration_ms: 0 })).toBe(NO_TIMING_TEXT);
  expect(runDuration({ timed: true, duration_ms: 120 })).toBe("120 ms");
});

test("a step line has the turn, kind, cleaned name, status, stop reason, tokens and time", () => {
  const line = runLine(step({ kind: "tool_call", turn: 2, name: "runs\u202e\u200b", status: "failed", stop_reason: "internal", tokens_in: 4, tokens_out: 1 }));
  expect(line).toBe(`2 tool_call runs??  failed  internal  in 4 out 1  ${NO_TIMING_TEXT}`);
  expect(line).toMatch(/^[\x20-\x7e]*$/);
});

test("an output count the server did not measure shows a dash, a measured zero shows 0", () => {
  expect(runLine(step({ tokens_in: 9, tokens_out: 0, timed: false }))).toContain("in 9 out -  ");
  expect(runLine(step({ tokens_in: 9, tokens_out: 0, timed: true, duration_ms: 4 }))).toContain("in 9 out 0  ");
  expect(runLine(step({ tokens_in: 9, tokens_out: 3, timed: false }))).toContain("in 9 out 3  ");
});

test("the run header counts steps and turns, and notes a cut list", () => {
  expect(runHeader({ total: 3, turns: 2, truncated: false })).toBe("3 steps in 2 turns");
  expect(runHeader({ total: 150, turns: 9, truncated: true })).toBe(`150 steps in 9 turns. Only the first ${MAX_RUN_STEPS} are listed.`);
});
