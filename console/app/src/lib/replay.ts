// Pure logic of the E1 replay (ported from the vanilla player, console.js, #288).
// Values come from recorded JSON, so every input is `unknown` and checked before use.
// Nothing here builds markup: every function returns plain strings or plain data.

export type Rec = Record<string, unknown>;
export type Win = Rec;
export type Step = Rec;

export const NOT_RECORDED = "Not recorded";
export const DASH = "-";
export const UNSUPPORTED = "unsupported, no tool evidence";
export const CITE_RE = /^t(\d+):rows\.(\d+)\.([a-z_]+)$/;
export const COL_RE = /^[a-z_]{1,32}$/;
export const ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const TIME_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$/;
export const STEP_MS = 1200;
const MAX_STEPS = 12;
const MAX_ROWS = 20;
const MAX_COLS = 6;
const MAX_NUMBERS = 8;

export function isObject(value: unknown): value is Rec {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function own(map: object, key: unknown): key is string {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(map, key);
}

export function fmtText(value: unknown): string {
  return typeof value === "string" && value !== "" ? value : NOT_RECORDED;
}

export function fmtInt(value: unknown): string {
  if (!isNum(value)) return NOT_RECORDED;
  const text = Math.abs(Math.round(value)).toString();
  return (value < 0 ? "-" : "") + text.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function plural(n: number, word: string): string {
  return `${fmtInt(n)} ${word}${n === 1 ? "" : "s"}`;
}

/** "2026-11-28T11:58:22Z" -> "2026-11-28 11:58 UTC". Other text stays as it is. */
export function fmtTime(value: unknown): string {
  if (typeof value === "string" && TIME_RE.test(value)) {
    return `${value.slice(0, 10)} ${value.slice(11, 16)} UTC`;
  }
  return fmtText(value);
}

export function cellText(value: unknown): string {
  if (isNum(value)) return Number.isInteger(value) ? fmtInt(value) : String(value);
  return typeof value === "string" && value !== "" ? value : DASH;
}

export type Tone = "ok" | "warn" | "neutral";

const OUTCOME_TEXT: Record<string, { text: string; tone: Tone }> = {
  answered: { text: "Answered", tone: "ok" },
  stopped: { text: "Stopped", tone: "warn" },
};
const STOP_TEXT: Record<string, string> = { input_cap: "input cap" };

export function outcomeInfo(win: Win): { text: string; tone: Tone } {
  const status = win.status;
  if (!own(OUTCOME_TEXT, status)) return { text: fmtText(status), tone: "neutral" };
  const info = OUTCOME_TEXT[status];
  if (status !== "stopped") return info;
  const reason = own(STOP_TEXT, win.stop_reason) ? ` (${STOP_TEXT[win.stop_reason]})` : "";
  return { text: info.text + reason, tone: info.tone };
}

export function findingText(win: Win): string {
  if (!isObject(win.answer)) return "No answer";
  if (win.answer.finding === true) return "Finding";
  return win.answer.finding === false ? "No finding" : NOT_RECORDED;
}

function truthParts(item: unknown): string[] {
  if (!isObject(item)) return [];
  const type = typeof item.type === "string" && item.type !== "" ? item.type : item.kind;
  return [item.issuer, type, item.grade].filter(
    (v): v is string => typeof v === "string" && v !== "",
  );
}

export function truthText(win: Win): string {
  const list = Array.isArray(win.truth) ? win.truth : [];
  const first = truthParts(list[0]).join(", ");
  if (!first) return NOT_RECORDED;
  return list.length > 1 ? `${first} +${list.length - 1} more` : first;
}

// ---- steps, rows, cites ----

export function stepsOf(win: Win): Step[] {
  return (Array.isArray(win.steps) ? win.steps : []).filter(isObject).slice(0, MAX_STEPS);
}

export function rowsOf(step: Step): unknown[] {
  const rows = isObject(step.result_summary) ? step.result_summary.rows : null;
  return Array.isArray(rows) ? rows.slice(0, MAX_ROWS) : [];
}

export function rowCount(step: Step): unknown {
  return isObject(step.result_summary) ? step.result_summary.row_count : null;
}

export function stepLabel(step: Step): string {
  return isNum(step.n) ? `t${fmtInt(step.n)}` : "t?";
}

export type Cite = { step: Step; index: number; col: string };

/** A citation that names a real cell holding the stated value; else null. */
export function resolveCite(win: Win, item: unknown): Cite | null {
  if (!isObject(item) || typeof item.cite !== "string") return null;
  const m = CITE_RE.exec(item.cite);
  if (!m) return null;
  const n = Number(m[1]);
  const index = Number(m[2]);
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(index)) return null;
  const step = stepsOf(win).find((s) => s.n === n);
  if (!step) return null;
  const row = rowsOf(step)[index];
  const col = m[3];
  if (!isObject(row) || !own(row, col) || !isNum(item.value) || row[col] !== item.value) {
    return null;
  }
  return { step, index, col };
}

export function issuerInEvidence(win: Win, issuer: unknown): boolean {
  if (typeof issuer !== "string") return false;
  return stepsOf(win).some((s) => rowsOf(s).some((r) => isObject(r) && r.issuer === issuer));
}

export function numbersOf(win: Win): Rec[] {
  const list = isObject(win.answer) && Array.isArray(win.answer.numbers) ? win.answer.numbers : [];
  return list.filter(isObject).slice(0, MAX_NUMBERS);
}

export function unsupportedCount(win: Win): number {
  return numbersOf(win).filter((n) => resolveCite(win, n) === null).length;
}

export function columnsOf(rows: unknown[]): string[] {
  const cols: string[] = [];
  rows.forEach((row) => {
    if (!isObject(row)) return;
    Object.keys(row).forEach((key) => {
      if (COL_RE.test(key) && !cols.includes(key) && cols.length < MAX_COLS) cols.push(key);
    });
  });
  return cols;
}

// ---- items of a replay ----

export type Item =
  | { kind: "question" }
  | { kind: "tool"; step: Step; index: number }
  | { kind: "answer" }
  | { kind: "stopped" };

/** The items in order. The last one is the answer or the stopped notice. */
export function replayItems(win: Win): Item[] {
  const items: Item[] = [{ kind: "question" }];
  stepsOf(win).forEach((step, index) => items.push({ kind: "tool", step, index }));
  items.push({ kind: win.status === "stopped" ? "stopped" : "answer" });
  return items;
}

/** One short sentence for the live region. */
export function itemSentence(win: Win, item: Item): string {
  if (item.kind === "question") {
    return `Question: review the window from ${fmtTime(win.from)} to ${fmtTime(win.to)}.`;
  }
  if (item.kind === "tool") {
    return `Tool call ${stepLabel(item.step)}: ${fmtText(item.step.tool)}, ${fmtInt(rowCount(item.step))} rows.`;
  }
  if (item.kind === "stopped") return "The investigation stopped. No answer was given.";
  if (!isObject(win.answer)) return "No answer was recorded.";
  const bad = unsupportedCount(win);
  const tail = bad > 0 ? ` ${plural(bad, "number")} unsupported.` : "";
  if (win.answer.finding === true) {
    return `Answer: a finding on issuer ${fmtText(win.answer.issuer)}.${tail}`;
  }
  return `Answer: ${win.answer.finding === false ? "no finding" : "not recorded"}.${tail}`;
}

// ---- player state ----

export type PlayerState = { shown: number; playing: boolean; message: string };
export type PlayerAction =
  | { type: "play" }
  | { type: "tick" }
  | { type: "pause" }
  | { type: "step" }
  | { type: "showAll" }
  | { type: "restart" };

export function initialPlayer(win: Win, reduced: boolean): PlayerState {
  const total = replayItems(win).length;
  return reduced
    ? { shown: total, playing: false, message: `All ${plural(total, "item")} shown.` }
    : { shown: 1, playing: false, message: "" };
}

/** Pure reducer: one transition per control. `reduced` blocks Play and the timer. */
export function playerReducer(win: Win, reduced: boolean) {
  const items = replayItems(win);
  const total = items.length;
  const reveal = (s: PlayerState, playing: boolean): PlayerState => {
    if (s.shown >= total) return { ...s, playing: false };
    const shown = s.shown + 1;
    return {
      shown,
      playing: playing && shown < total,
      message: itemSentence(win, items[s.shown]),
    };
  };
  return (s: PlayerState, a: PlayerAction): PlayerState => {
    switch (a.type) {
      case "play":
        if (reduced || s.playing || s.shown >= total) return s;
        return reveal(s, true);
      case "tick":
        return s.playing ? reveal(s, true) : s;
      case "pause":
        return { ...s, playing: false, message: "Paused." };
      case "step":
        return reveal({ ...s, playing: false }, false);
      case "showAll":
        return { shown: total, playing: false, message: `All ${plural(total, "item")} shown.` };
      case "restart":
        return { shown: 1, playing: false, message: "Replay restarted." };
    }
  };
}
