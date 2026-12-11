import { describe, expect, it } from "vitest";

import { parseRunId, parseScreen } from "@/hooks/use-route";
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
  sourcePath,
  statusInfo,
} from "@/lib/runs";
import { parseRuns } from "@/lib/api";
import { GENERATED_FROM, runsBody, RUNS, WINDOWS } from "@/test/windows";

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
    const bars = ladderBars(RUNS);
    expect(chartSummary(bars)).toContain("longest run took");
    expect(chartSummary([])).toBe("No scale run has a recorded size and run time.");
  });
});

describe("hash routes", () => {
  it("reads the screen and the run id", () => {
    expect(parseScreen("#/runs")).toBe("runs");
    expect(parseScreen("#/runs/abc")).toBe("runs");
    expect(parseScreen("#/replay/w01")).toBe("replay");
    expect(parseScreen("")).toBe("replay");
    expect(parseScreen("#/runs/a/b")).toBe("replay");
    expect(parseRunId("#/runs/abc-1")).toBe("abc-1");
    expect(parseRunId("#/runs")).toBeNull();
    expect(parseRunId("#/runs/<img>")).toBeNull();
  });
});
