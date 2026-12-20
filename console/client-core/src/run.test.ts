import { expect, test } from "bun:test";
import { MAX_RUN_STEPS, RUN_NAME_CHARS, runTimeline, type RunFilter } from "./run";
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
