import { expect, test } from "bun:test";
import {
  BAD_ID_TEXT,
  compareRuns,
  NO_DIFFERENCES_TEXT,
  NO_OPEN_SESSION_TEXT,
  parseCompareArgs,
  replyMismatch,
  REPLY_MISMATCH_TEXT,
  SAME_SESSION_TEXT,
  USAGE_TEXT,
} from "./compare";
import type { RunStep, RunView } from "./api-schema.gen";
import { RUN_NAME_CHARS } from "./run";

const SID = "0123456789abcdef0123456789abcdef";
const OTHER = "fedcba9876543210fedcba9876543210";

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

function run(steps: RunStep[], over: Partial<RunView> = {}): RunView {
  return {
    ok: true,
    session_id: SID,
    model: "fake",
    created: 1,
    busy: false,
    turns: 1,
    total: steps.length,
    truncated: false,
    cost: "none",
    steps,
    ...over,
  };
}

const BASE: RunStep[] = [
  step(),
  step({ kind: "tool_call", name: "runs", stop_reason: "none" }),
  step({ kind: "tool_call", name: "cost", status: "failed", stop_reason: "none" }),
];

/** A small deterministic generator, so the property test gives the same cases on every run. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

function randomRun(next: () => number): RunView {
  const kinds: RunStep["kind"][] = ["model_call", "tool_call"];
  const statuses: RunStep["status"][] = ["ok", "failed", "not_run"];
  const reasons: RunStep["stop_reason"][] = ["tool_use", "end_turn", "none", "cancelled"];
  const names = ["runs", "cost", "status", "", "a\tb", "x".repeat(60)];
  const count = Math.floor(next() * 12);
  const steps = Array.from({ length: count }, () =>
    step({
      kind: kinds[Math.floor(next() * kinds.length)],
      name: names[Math.floor(next() * names.length)],
      status: statuses[Math.floor(next() * statuses.length)],
      stop_reason: reasons[Math.floor(next() * reasons.length)],
      tokens_in: Math.floor(next() * 1000),
      tokens_out: Math.floor(next() * 1000),
      duration_ms: Math.floor(next() * 1000),
    }),
  );
  return run(steps, { truncated: next() < 0.5 });
}

test("two equal runs have no differences", () => {
  const result = compareRuns(run(BASE), run(BASE));
  expect(result.identical).toBe(true);
  expect(result.summary).toBe(NO_DIFFERENCES_TEXT);
  expect(result.rows.every((row) => row.side === "both" && row.changes.length === 0)).toBe(true);
});

test("property: compare(x, x) has no changes, for many generated runs", () => {
  const next = generator(20260320);
  for (let i = 0; i < 200; i += 1) {
    const x = randomRun(next);
    const result = compareRuns(x, x);
    expect(result.identical).toBe(true);
    expect(result.rows.every((row) => row.changes.length === 0 && row.side === "both")).toBe(true);
    expect(result.truncated).toBe(x.truncated);
  }
});

test("rows pair by index and only the changed fields are listed", () => {
  const right = run([step(), step({ kind: "tool_call", name: "status", stop_reason: "none" }), BASE[2]]);
  const result = compareRuns(run(BASE), right);
  expect(result.identical).toBe(false);
  expect(result.rows[0].changes).toEqual([]);
  expect(result.rows[1].changes).toEqual([{ field: "name", left: "runs", right: "status" }]);
  expect(result.rows[2].changes).toEqual([]);
});

test("tokens_in, status, stop_reason and kind are compared", () => {
  const right = run([step({ tokens_in: 10, status: "not_run", stop_reason: "end_turn", kind: "tool_call" })]);
  const [row] = compareRuns(run([step()]), right).rows;
  expect(row.changes.map((c) => c.field)).toEqual(["kind", "status", "stop_reason", "tokens_in"]);
  expect(row.changes.find((c) => c.field === "tokens_in")).toEqual({ field: "tokens_in", left: "9", right: "10" });
});

test("tokens_out, duration_ms and cost are never a difference, only the timing and cost text", () => {
  const right = run(BASE.map((s) => ({ ...s, tokens_out: 500, duration_ms: 9000, timed: true })), { cost: "none" });
  const result = compareRuns(run(BASE), right);
  expect(result.identical).toBe(true);
  expect(result.timing).toBe("no timing");
  expect(result.cost).toBe("no cost");
  expect(JSON.stringify(result.rows)).not.toContain("9000");
});

test("tail rows on the longer side are flagged one-sided", () => {
  const longer = compareRuns(run(BASE), run(BASE.slice(0, 1)));
  expect(longer.identical).toBe(false);
  expect(longer.rows.map((r) => r.side)).toEqual(["both", "left_only", "left_only"]);
  expect(longer.rows[1].changes).toEqual([]);
  const other = compareRuns(run(BASE.slice(0, 1)), run(BASE));
  expect(other.rows.map((r) => r.side)).toEqual(["both", "right_only", "right_only"]);
});

test("truncated is set when either side is truncated", () => {
  expect(compareRuns(run(BASE, { truncated: true }), run(BASE)).truncated).toBe(true);
  expect(compareRuns(run(BASE), run(BASE, { truncated: true })).truncated).toBe(true);
  expect(compareRuns(run(BASE), run(BASE)).truncated).toBe(false);
});

test("hostile names are cleaned: ANSI, bidi override, markup, a 10 KB name and non-text values", () => {
  const ansi = "\x1b]52;c;QUFB\x07\x1b[2Jrm";
  const bidi = "‮evil⁦x";
  const markup = "<img src=x onerror=alert(1)>";
  const huge = "tool ".repeat(2000);
  const left = run([
    step({ kind: "tool_call", name: ansi, stop_reason: "none" }),
    step({ kind: "tool_call", name: bidi, stop_reason: "none" }),
    step({ kind: "tool_call", name: markup, stop_reason: "none" }),
    step({ kind: "tool_call", name: huge, stop_reason: "none" }),
  ]);
  const right = run([
    step({ kind: "tool_call", name: "plain", stop_reason: "none" }),
    step({ kind: "tool_call", name: "plain", stop_reason: "none" }),
    step({ kind: "tool_call", name: "plain", stop_reason: "none" }),
    step({ kind: "tool_call", name: "plain", stop_reason: "none" }),
  ]);
  const result = compareRuns(left, right);
  for (const row of result.rows) {
    for (const change of row.changes) {
      expect(change.left).toMatch(/^[\x20-\x7e]*$/);
      expect(change.left.length).toBeLessThanOrEqual(RUN_NAME_CHARS);
      expect(change.left).not.toContain("\x1b");
    }
  }
  expect(result.rows[0].changes[0].left.startsWith("?]52;c;QUFB")).toBe(true);
  expect(result.rows[1].changes[0].left.startsWith("?evil")).toBe(true);
  expect(result.rows[2].changes[0].left).toBe(markup.slice(0, RUN_NAME_CHARS));
  expect(result.rows[3].changes[0].left.length).toBe(RUN_NAME_CHARS);
});

test("an unknown enum value shows '?' and a non-number token count shows '?'", () => {
  const weird = run([
    { ...step(), kind: "other", status: "weird", stop_reason: "made_up", tokens_in: "12" } as unknown as RunStep,
  ]);
  const [row] = compareRuns(weird, run([step()])).rows;
  expect(row.changes).toEqual([
    { field: "kind", left: "?", right: "model_call" },
    { field: "status", left: "?", right: "ok" },
    { field: "stop_reason", left: "?", right: "tool_use" },
    { field: "tokens_in", left: "?", right: "9" },
  ]);
});

test("non-string names, non-object steps and a non-list steps value do not throw", () => {
  const odd = run([{ ...step(), name: 42 } as unknown as RunStep, null as unknown as RunStep, "x" as unknown as RunStep]);
  const result = compareRuns(odd, run([step({ name: "" }), step(), step()]));
  expect(result.rows[0].changes).toEqual([]);
  const notList = { ...run(BASE), steps: "oops" } as unknown as RunView;
  expect(compareRuns(notList, run(BASE)).rows.every((row) => row.side === "right_only")).toBe(true);
});

test("numbers are clamped to safe integers", () => {
  const big = run([step({ tokens_in: Number.MAX_SAFE_INTEGER * 10 }), step({ tokens_in: -5 }), step({ tokens_in: 3.7 })]);
  const rows = compareRuns(big, run([step({ tokens_in: Number.MAX_SAFE_INTEGER }), step({ tokens_in: 0 }), step({ tokens_in: 3 })])).rows;
  expect(rows.map((r) => r.changes.length)).toEqual([0, 0, 0]);
  const nan = run([step({ tokens_in: Number.NaN })]);
  expect(compareRuns(nan, run([step()])).rows[0].changes).toEqual([{ field: "tokens_in", left: "?", right: "9" }]);
});

test("the inputs are not changed", () => {
  const left = run(BASE);
  const right = run(BASE.slice(0, 2));
  const before = JSON.stringify([left, right]);
  compareRuns(left, right);
  expect(JSON.stringify([left, right])).toBe(before);
});

test("a reply for the requested session is shown, and any other reply is refused", () => {
  expect(replyMismatch(SID, run(BASE))).toBeNull();
  expect(replyMismatch(SID, run(BASE, { session_id: OTHER }))).toBe(REPLY_MISMATCH_TEXT);
  expect(replyMismatch(SID, { ok: true })).toBe(REPLY_MISMATCH_TEXT);
  expect(replyMismatch(SID, null)).toBe(REPLY_MISMATCH_TEXT);
});

test("/compare with two ids gives those two, in order", () => {
  expect(parseCompareArgs(`/compare ${SID} ${OTHER}`, null)).toEqual({ kind: "compare", left: SID, right: OTHER });
});

test("/compare with one id uses the open session as the left side", () => {
  expect(parseCompareArgs(`/compare ${OTHER}`, SID)).toEqual({ kind: "compare", left: SID, right: OTHER });
  expect(parseCompareArgs(`  /compare   ${OTHER}  `, SID)).toEqual({ kind: "compare", left: SID, right: OTHER });
});

test("/compare keeps an id with a 12-digit run in it, so the id is not changed before the check", () => {
  // 32 hex characters with a run of 12 digits between letters: a valid id, which must not be masked.
  const withRun = "abcdef123456789012abcdefabcdefab";
  expect(parseCompareArgs(`/compare ${withRun} ${OTHER}`, null)).toEqual({ kind: "compare", left: withRun, right: OTHER });
  expect(parseCompareArgs(`/compare ${withRun}`, SID)).toEqual({ kind: "compare", left: SID, right: withRun });
});

test("/compare with one id and no open session gives a notice", () => {
  expect(parseCompareArgs(`/compare ${OTHER}`, null)).toEqual({ kind: "notice", text: NO_OPEN_SESSION_TEXT });
  expect(parseCompareArgs(`/compare ${OTHER}`, "short")).toEqual({ kind: "notice", text: NO_OPEN_SESSION_TEXT });
});

test("the same id twice, or the open session with its own id, gives the same-session notice", () => {
  expect(parseCompareArgs(`/compare ${SID} ${SID}`, null)).toEqual({ kind: "notice", text: SAME_SESSION_TEXT });
  expect(parseCompareArgs(`/compare ${SID}`, SID)).toEqual({ kind: "notice", text: SAME_SESSION_TEXT });
});

test("bad and short ids give the fixed id notice", () => {
  const bad = [
    `/compare short ${OTHER}`,
    `/compare ${OTHER} ${"A".repeat(32)}`,
    `/compare ${SID}0 ${OTHER}`,
    `/compare \x1b]52;c;QUFB\x07 ${OTHER}`,
    `/compare ${"0".repeat(31)}`,
  ];
  for (const line of bad) {
    expect(parseCompareArgs(line, SID)).toEqual({ kind: "notice", text: BAD_ID_TEXT });
  }
});

test("no id, or three ids, gives the usage notice", () => {
  expect(parseCompareArgs("/compare", SID)).toEqual({ kind: "notice", text: USAGE_TEXT });
  expect(parseCompareArgs(`/compare ${SID} ${OTHER} ${SID}`, null)).toEqual({ kind: "notice", text: USAGE_TEXT });
  expect(parseCompareArgs(`/runs ${SID}`, SID)).toEqual({ kind: "notice", text: USAGE_TEXT });
});
