// Pure logic of the run explorer (ported from the vanilla explorer, #283).
// Values come from recorded JSON, so every input is `unknown` and checked before use.
// Nothing here builds markup: every function returns plain strings or plain data.
import {
  findingText,
  fmtInt,
  fmtText,
  fmtTime,
  ID_RE,
  isNum,
  isObject,
  NOT_RECORDED,
  plural,
  type Rec,
  truthText,
  type Tone,
  type Win,
} from "./replay";

export type Run = Rec;
export type Group = "scale" | "launch" | "e1";
export const GROUPS: Group[] = ["scale", "launch", "e1"];
export const GROUP_LABEL: Record<Group, string> = {
  scale: "Scale runs",
  launch: "Launch Day",
  e1: "E1 windows",
};
export const GROUP_NOTE: Record<Group, string> = {
  scale: "Scale runs: recorded runs of synthetic data.",
  launch: "Launch Day runs: recorded runs of synthetic data. They have no end time, run time or cost in the record.",
  e1: "E1 windows: frozen synthetic replay windows. No model is called.",
};

export const NOTE_LINE = "Values are as recorded. A dash means not recorded.";
export const SYNTHETIC_LINE = "Illustrative values / synthetic.";

function own(map: object, key: unknown): key is string {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(map, key);
}

// ---- Text from data: a value in, a fixed-shape string out. ----

function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** A number with thousands commas and a fixed count of decimals. No toLocaleString. */
export function fmtFixed(value: unknown, decimals: number): string {
  if (!isNum(value)) return NOT_RECORDED;
  const abs = Math.abs(value);
  const text = abs >= 1e21 ? BigInt(Math.round(abs)).toString() : abs.toFixed(decimals);
  const [whole, frac] = text.split(".");
  return (value < 0 ? "-" : "") + groupDigits(whole) + (frac ? "." + frac : "");
}

export function fmtNumber(value: unknown): string {
  return Number.isInteger(value) ? fmtInt(value) : fmtFixed(value, 2);
}

export function fmtDuration(value: unknown): string {
  if (!isNum(value) || value < 0) return NOT_RECORDED;
  const tenths = Math.round(value * 10) / 10;
  if (tenths < 60) return `${tenths.toFixed(1)} s`;
  const total = Math.round(value);
  if (total < 3600) return `${Math.floor(total / 60)} min ${total % 60} s`;
  return `${fmtInt(Math.floor(total / 3600))} h ${Math.floor((total % 3600) / 60)} min`;
}

/** "$0.0868 (estimated)": the label shows whenever the record says the cost is an estimate. */
export function fmtUsd(value: unknown, estimated: unknown): string {
  if (!isNum(value)) return NOT_RECORDED;
  const text = (value < 0 ? "-" : "") + "$" + fmtFixed(Math.abs(value), 4);
  return estimated === true ? `${text} (estimated)` : text;
}

function fmtGb(value: unknown): string {
  return isNum(value) ? `${fmtFixed(value, 2)} GB` : NOT_RECORDED;
}

/** One fact of a run: its value with the unit the data names. `estimated` marks money. */
export function fmtFact(value: unknown, unit: unknown, estimated: boolean): string {
  if (typeof value === "string") return fmtText(value);
  if (!isNum(value)) return NOT_RECORDED;
  const tag = estimated ? " (estimated)" : "";
  if (unit === "events") return `${fmtInt(value)} events`;
  if (unit === "events per second") return `${fmtInt(value)} events per second`;
  if (unit === "usd") return fmtUsd(value, estimated);
  if (unit === "usd per million events") return `$${fmtFixed(value, 4)} per million events${tag}`;
  if (unit === "seconds") return fmtDuration(value);
  if (unit === "gb") return fmtGb(value);
  if (unit === "requests" || unit === "minutes") return `${fmtNumber(value)} ${unit}`;
  return fmtNumber(value);
}

/** True for a fact whose figure is derived from the cost estimate. */
export function isMoneyUnit(unit: unknown): boolean {
  return unit === "usd" || unit === "usd per million events";
}

export type Info = { text: string; tone: Tone | "bad" };

const STATUS_TEXT: Record<string, Info> = {
  SUCCEEDED: { text: "Succeeded", tone: "ok" },
  FAILED: { text: "Failed", tone: "bad" },
  COMPLETE: { text: "Complete", tone: "ok" },
  INCOMPLETE: { text: "Incomplete", tone: "warn" },
  RECORDED: { text: "Recorded", tone: "neutral" },
};
const CHECK_TEXT: Record<string, Info> = {
  pass: { text: "Pass", tone: "ok" },
  warn: { text: "Warn", tone: "warn" },
  fail: { text: "Fail", tone: "bad" },
};
const KIND_TEXT: Record<string, string> = {
  demo: "Demo",
  exercise: "Exercise",
  rehearsal: "Rehearsal",
  launch_exercise: "Launch exercise",
  scenario_a: "Scenario A",
  scenario_bcd: "Scenarios B, C, D",
};

/** The word is always shown; the tone comes from the fixed map only. */
export function statusInfo(status: unknown): Info {
  return own(STATUS_TEXT, status)
    ? STATUS_TEXT[status]
    : { text: fmtText(status), tone: "neutral" };
}

export function checkInfo(status: unknown): Info {
  return own(CHECK_TEXT, status) ? CHECK_TEXT[status] : { text: fmtText(status), tone: "neutral" };
}

export function kindText(kind: unknown): string {
  return own(KIND_TEXT, kind) ? KIND_TEXT[kind] : fmtText(kind);
}

/** The data-check result of a run: Passed, Passed with warnings, Failed with errors. */
export function dqText(dq: unknown): string {
  if (!isObject(dq) || typeof dq.passed !== "boolean") return NOT_RECORDED;
  if (dq.passed) {
    return isNum(dq.warnings) && dq.warnings > 0 ? `Passed, ${plural(dq.warnings, "warning")}` : "Passed";
  }
  return isNum(dq.errors) ? `Failed, ${plural(dq.errors, "error")}` : "Failed";
}

/** One truth item of a window: issuer, type or kind, grade. Empty parts are dropped. */
export function truthLine(item: Rec): string {
  return (
    [item.issuer, item.type ?? item.kind, item.grade]
      .filter((v): v is string => typeof v === "string" && v !== "")
      .join(", ") || NOT_RECORDED
  );
}

/** The two text lines under the id of a list row. Each value comes from a fmt helper or a fixed word. */
export function listLines(group: Group, row: Run): [string, string] {
  if (group === "e1") {
    const steps = Array.isArray(row.steps) ? row.steps.length : null;
    return [truthText(row), `${findingText(row)} - ${fmtInt(steps)} steps`];
  }
  const head = `${kindText(row.kind)} - ${fmtTime(row.start)}`;
  if (group === "launch") {
    return [head, `${fmtInt(row.size_events)} events - data checks: ${dqText(row.dq)}`];
  }
  return [
    head,
    `${fmtInt(row.size_events)} events - ${fmtDuration(row.run_seconds)} - ${fmtUsd(row.cost_usd, row.cost_estimated)}`,
  ];
}

// ---- Groups and lookups ----

export function runsOf(runs: Run[], group: Exclude<Group, "e1">): Run[] {
  return runs.filter((r) => r.family === group);
}

/** The group that holds this id, or null. Run ids and window ids come from the loaded lists. */
export function groupOfId(id: string, runs: Run[], windows: Win[]): Group | null {
  const run = runs.find((r) => r.id === id);
  if (run) return run.family === "launch" ? "launch" : run.family === "scale" ? "scale" : null;
  return windows.some((w) => w.id === id) ? "e1" : null;
}

/** Where the record sits in the repository. A fixed pattern per group; the id passes ID_RE. */
export function sourcePath(group: Group, id: string): string {
  if (!ID_RE.test(id)) return NOT_RECORDED;
  if (group === "scale") return `observability/scale/runs/${id}.json`;
  if (group === "launch") return `observability/launch/runs/${id}/run.json`;
  return `agents/triage/frozen/records/${id}.json`;
}

/** The source path to show: the fixed path, only if the server lists it. Else null (no path). */
export function listedSource(group: Group, id: string, listed: string[]): string | null {
  const path = sourcePath(group, id);
  return path !== NOT_RECORDED && listed.includes(path) ? path : null;
}

// ---- The scale ladder chart ----

export type Bar = { id: string; events: number; seconds: number; cost: unknown; estimated: boolean };

/** Scale runs with a recorded size and run time, smallest first, as chart rows. */
export function ladderBars(runs: Run[]): Bar[] {
  return runsOf(runs, "scale")
    .filter((r): r is Run & { id: string } => typeof r.id === "string" && isNum(r.size_events) && isNum(r.run_seconds))
    .map((r) => ({
      id: r.id,
      events: r.size_events as number,
      seconds: r.run_seconds as number,
      cost: r.cost_usd,
      estimated: r.cost_estimated === true,
    }))
    .sort((a, b) => a.events - b.events || a.seconds - b.seconds);
}

/** Bar length as a percent of the longest run time, 0 to 100. Any input that is not a finite number gives 0. */
export function barPercent(seconds: unknown, max: unknown): number {
  if (!isNum(seconds) || !isNum(max) || max <= 0) return 0;
  const percent = Math.round((seconds / max) * 1000) / 10;
  return Math.max(0, Math.min(100, percent));
}

/** The text alternative of the chart: what it shows and the extremes. */
export function chartSummary(bars: Bar[]): string {
  if (bars.length === 0) return "No scale run has a recorded size and run time.";
  const longest = bars.reduce((a, b) => (b.seconds > a.seconds ? b : a));
  const shortest = bars.reduce((a, b) => (b.seconds < a.seconds ? b : a));
  return (
    `Bar chart of run time for ${plural(bars.length, "scale run")}, ordered by event count from ` +
    `${fmtInt(bars[0].events)} to ${fmtInt(bars[bars.length - 1].events)} events. ` +
    `The longest run took ${fmtDuration(longest.seconds)} for ${fmtInt(longest.events)} events. ` +
    `The shortest took ${fmtDuration(shortest.seconds)} for ${fmtInt(shortest.events)} events.`
  );
}
