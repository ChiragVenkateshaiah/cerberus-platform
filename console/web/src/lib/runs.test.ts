import { describe, expect, it } from "bun:test";

import {
  barPercent,
  chartSummary,
  checkInfo,
  dqText,
  fmtDuration,
  fmtFact,
  fmtFixed,
  fmtUsd,
  groupOfId,
  kindText,
  ladderBars,
  listedSource,
  listLines,
  sourcePath,
  statusInfo,
  truthLine,
} from "./runs";
import { parseRuns } from "../recorded-api";
import { GENERATED_FROM, runsBody, RUNS, WINDOWS } from "../test/data";

describe("parseRuns generated_from", () => {
  it("keeps the listed paths and ignores malformed entries", () => {
    expect(parseRuns(runsBody()).sources).toEqual(GENERATED_FROM.map((g) => g.path));
    const odd = { ...runsBody(), generated_from: [{ path: 1 }, null, "x", { path: "a/b.json", sha: "c" }] };
    expect(parseRuns(odd).sources).toEqual(["a/b.json"]);
    expect(parseRuns({ ...runsBody(), generated_from: "nope" }).sources).toEqual([]);
  });
});

describe("text from data", () => {
  it("formats numbers without a locale", () => {
    expect(fmtFixed(100001897, 0)).toBe("100,001,897");
    expect(fmtFixed(0.5176, 4)).toBe("0.5176");
    expect(fmtFixed("x", 2)).toBe("Not recorded");
    expect(fmtFixed(NaN, 2)).toBe("Not recorded");
  });
  it("formats a duration", () => {
    expect(fmtDuration(4.3)).toBe("4.3 s");
    expect(fmtDuration(411.4)).toBe("6 min 51 s");
    expect(fmtDuration(7500)).toBe("2 h 5 min");
    expect(fmtDuration(null)).toBe("Not recorded");
    expect(fmtDuration(-1)).toBe("Not recorded");
  });
  it("labels an estimated cost", () => {
    expect(fmtUsd(0.0868, true)).toBe("$0.0868 (estimated)");
    expect(fmtUsd(0.0868, false)).toBe("$0.0868");
    expect(fmtUsd(null, true)).toBe("Not recorded");
  });
  it("labels money facts as estimates only when told to", () => {
    expect(fmtFact(0.0052, "usd per million events", true)).toBe("$0.0052 per million events (estimated)");
    expect(fmtFact(0.5176, "usd", true)).toBe("$0.5176 (estimated)");
    expect(fmtFact(0.5176, "usd", false)).toBe("$0.5176");
    expect(fmtFact(859.1, "seconds", false)).toBe("14 min 19 s");
    expect(fmtFact(116409, "events per second", false)).toBe("116,409 events per second");
    expect(fmtFact({}, "usd", false)).toBe("Not recorded");
  });
  it("maps statuses and kinds from fixed words; others stay text", () => {
    expect(statusInfo("FAILED")).toEqual({ text: "Failed", tone: "bad" });
    expect(statusInfo("<b>x</b>")).toEqual({ text: "<b>x</b>", tone: "neutral" });
    expect(statusInfo("__proto__").tone).toBe("neutral");
    expect(checkInfo("warn").text).toBe("Warn");
    expect(kindText("scenario_bcd")).toBe("Scenarios B, C, D");
    expect(kindText("constructor")).toBe("constructor");
    expect(dqText({ passed: true, warnings: 1 })).toBe("Passed, 1 warning");
    expect(dqText({ passed: false, errors: 2 })).toBe("Failed, 2 errors");
    expect(dqText({ passed: null })).toBe("Not recorded");
  });
});

describe("groups and source", () => {
  it("finds the group of an id from the loaded lists only", () => {
    expect(groupOfId("exercise-20261007T145442Z", RUNS, WINDOWS)).toBe("scale");
    expect(groupOfId("dl-1000000-20261127t125900z", RUNS, WINDOWS)).toBe("launch");
    expect(groupOfId("w01", RUNS, WINDOWS)).toBe("e1");
    expect(groupOfId("nope", RUNS, WINDOWS)).toBeNull();
    expect(groupOfId("__proto__", RUNS, WINDOWS)).toBeNull();
  });
  it("builds the source path from a fixed pattern and a valid id", () => {
    expect(sourcePath("scale", "a-1")).toBe("observability/scale/runs/a-1.json");
    expect(sourcePath("launch", "a-1")).toBe("observability/launch/runs/a-1/run.json");
    expect(sourcePath("e1", "w01")).toBe("agents/triage/frozen/records/w01.json");
    expect(sourcePath("scale", "../x")).toBe("Not recorded");
  });
  it("shows a source path only if the server lists it", () => {
    const listed = ["observability/scale/runs/a-1.json"];
    expect(listedSource("scale", "a-1", listed)).toBe("observability/scale/runs/a-1.json");
    expect(listedSource("scale", "a-2", listed)).toBeNull();
    expect(listedSource("launch", "a-1", listed)).toBeNull();
    expect(listedSource("scale", "../x", ["Not recorded"])).toBeNull();
    expect(listedSource("scale", "a-1", [])).toBeNull();
  });
});

describe("list lines and truth items", () => {
  it("builds the two lines of a scale, launch and window row", () => {
    const scale = {
      id: "exercise-1",
      family: "scale",
      kind: "exercise",
      start: "2026-10-07T14:54:42Z",
      size_events: 1000,
      run_seconds: 4.3,
      cost_usd: 0.0868,
      cost_estimated: true,
    };
    expect(listLines("scale", scale)).toEqual([
      "Exercise - 2026-10-07 14:54 UTC",
      "1,000 events - 4.3 s - $0.0868 (estimated)",
    ]);
    const launch = { id: "dl-1", family: "launch", kind: "launch_exercise", start: "x", size_events: 5, dq: { passed: true, warnings: 1 } };
    expect(listLines("launch", launch)).toEqual(["Launch exercise - x", "5 events - data checks: Passed, 1 warning"]);
    const win = { id: "w01", status: "answered", truth: [{ issuer: "Acme", type: "fraud", grade: "x" }], answer: { finding: true }, steps: [{}, {}] };
    expect(listLines("e1", win)).toEqual(["Acme, fraud, x", "Finding - 2 steps"]);
  });
  it("joins the parts of a truth item and drops the empty ones", () => {
    expect(truthLine({ issuer: "A", kind: "k" })).toBe("A, k");
    expect(truthLine({ issuer: "A", type: "", grade: "g" })).toBe("A, g");
    expect(truthLine({})).toBe("Not recorded");
    expect(truthLine({ type: 3 })).toBe("Not recorded");
  });
});

describe("the chart data", () => {
  it("orders the scale runs by event count and drops runs without a size or time", () => {
    const bars = ladderBars(RUNS);
    expect(bars.length).toBeGreaterThan(5);
    for (let i = 1; i < bars.length; i++) expect(bars[i].events).toBeGreaterThanOrEqual(bars[i - 1].events);
    expect(ladderBars([{ id: "a", family: "scale", size_events: 1, run_seconds: null }])).toEqual([]);
  });
  it("scales bars to the longest run and states the extremes", () => {
    expect(barPercent(50, 100)).toBe(50);
    expect(barPercent(0, 100)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
    expect(barPercent(500, 100)).toBe(100);
  });
  it("gives a bar length in 0 to 100 for any input, and never NaN", () => {
    expect(barPercent(NaN, 100)).toBe(0);
    expect(barPercent(Infinity, Infinity)).toBe(0);
    expect(barPercent(-Infinity, 100)).toBe(0);
    expect(barPercent(-5, 100)).toBe(0);
    expect(barPercent(0, 0)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
    expect(barPercent(1e308, 1e308)).toBe(100);
    expect(barPercent(1e308, 1e-308)).toBe(100);
    expect(barPercent(1, 1e308)).toBe(0);
    expect(barPercent("5", 100)).toBe(0);
    expect(barPercent(5, null)).toBe(0);
    expect(barPercent(null, 100)).toBe(0);
  });
  it("states the chart extremes", () => {
    const bars = ladderBars(RUNS);
    expect(chartSummary(bars)).toContain("longest run took");
    expect(chartSummary([])).toBe("No scale run has a recorded size and run time.");
  });
});
