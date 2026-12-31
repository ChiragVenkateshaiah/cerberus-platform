// The tool blocks of the terminal timeline (ADR 0050 D4 and D5): the glyphs, the head and body text, the diff and table
// forms, the caps, the in-memory fold and focus state, and the rule that no printed text holds a byte outside
// printable ASCII and newline (ADR 0041 D5).
import { expect, test } from "bun:test";
import {
  BLOCK_MAX_LINES,
  BLOCK_UI_START,
  blockBody,
  blockGlyph,
  blockHead,
  blockRows,
  blockText,
  blockTime,
  focusedRow,
  focusIndex,
  isBlockOpen,
  moveFocus,
  NO_BLOCK_TEXT,
  pruneBlockUi,
  DEFAULT_BLOCK_COLUMNS,
  startBlockUi,
  toggleAll,
  toggleFocused,
  type BlockRow,
  type BlockUi,
} from "./blocks";
import type { TimelineEntry } from "./reducer";
import { LINE_CHARS } from "./refs";

const PRINTABLE_OR_NEWLINE = /^[\x20-\x7e\n]*$/;
const ESC = String.fromCharCode(0x1b);
/** The start of a block head row: the focus mark, a space, the fold marker, a space, then a glyph (blockHead). */
const HEAD_ROW = /^[> ] [+-] \[(\.\.|ok|!!|--)\] /;

function entry(partial: Partial<TimelineEntry> & Pick<TimelineEntry, "key" | "kind" | "seq">): TimelineEntry {
  return { turn: 1, text: "", ...partial } as TimelineEntry;
}

function call(seq: number, callId: string, name = "lookup", args: Record<string, string> = { q: "x" }): TimelineEntry {
  return entry({ key: `1:${seq}`, kind: "tool_call", seq, callId, name, arguments: args });
}

function result(seq: number, callId: string, text: string, ok = true, ms?: number): TimelineEntry {
  return entry({ key: `1:${seq}`, kind: "tool_result", seq, callId, name: "lookup", ok, text, ms });
}

/** The one block of a timeline with one call and its result. */
function oneBlock(text: string, ok = true, ms?: number): BlockRow {
  const rows = blockRows([call(1, "c1"), result(2, "c1", text, ok, ms)]);
  expect(rows).toHaveLength(1);
  return rows[0];
}

/** The text lines of a body, without roles. */
function bodyText(row: BlockRow): string[] {
  return blockBody(row).map((line) => line.text);
}

test("a call and its result are one block; a result with no call before it is a block of its own", () => {
  const rows = blockRows([call(1, "c1"), result(2, "c1", "found"), result(3, "orphan", "lone", false)]);
  expect(rows.map((row) => row.key)).toEqual(["1:1", "1:3"]);
  expect(rows[0].result?.text).toBe("found");
  expect(rows[1].call).toBeUndefined();
  expect(rows[1].header.failed).toBe(true);
});

test("each glyph is printable ASCII and matches its status (ADR 0050 D4)", () => {
  expect(blockGlyph("running")).toBe("[..]");
  expect(blockGlyph("ok")).toBe("[ok]");
  expect(blockGlyph("failed")).toBe("[!!]");
  expect(blockGlyph("cancelled")).toBe("[--]");
  for (const status of ["running", "ok", "failed", "cancelled"] as const) {
    expect(blockGlyph(status)).toMatch(PRINTABLE_OR_NEWLINE);
  }
});

test("a running block has the running glyph and no time; a done block shows its time", () => {
  const running = blockRows([call(1, "c1")])[0];
  expect(blockHead(running, false, false)).toBe("  + [..] lookup");
  expect(blockTime(running)).toBe("");
  const done = oneBlock("found", true, 12);
  expect(blockHead(done, false, false)).toBe("  + [ok] lookup");
  expect(blockTime(done)).toBe("seen in 12 ms");
  expect(blockTime(oneBlock("found", true))).toBe("time n/a");
});

test("the head shows the focus mark, the fold marker and the glyph", () => {
  const row = oneBlock("found", false);
  expect(blockHead(row, true, true)).toBe("> - [!!] lookup");
  expect(blockHead(row, false, true)).toBe("> + [!!] lookup");
  expect(blockHead(row, true, false)).toBe("  - [!!] lookup");
});

test("a hostile tool name is cleaned: escapes and control bytes become ?, a newline becomes a space", () => {
  // The result carries the name the header shows, so the hostile name is on the result.
  const hostile = { ...result(2, "c1", "ok"), name: `${ESC}[31mli\nnk\u0007` };
  const rows = blockRows([call(1, "c1"), hostile]);
  const head = blockHead(rows[0], false, false);
  expect(head).toContain("?[31mli nk?");
  expect(head).toMatch(PRINTABLE_OR_NEWLINE);
});

test("the arguments and the result are body lines; a failed result has the failed label and the error role", () => {
  const ok = oneBlock("found");
  expect(bodyText(ok)).toEqual(["    arguments: q=x", "    result: found"]);
  expect(blockBody(ok)[1].role).toBe("text");
  const failed = oneBlock("bad", false);
  expect(bodyText(failed)[1]).toBe("    failed: bad");
  expect(blockBody(failed)[1].role).toBe("error");
});

test("a block with no result yet shows the no-result line", () => {
  const row = blockRows([call(1, "c1")])[0];
  expect(bodyText(row)).toEqual(["    arguments: q=x", "    no result yet"]);
});

test("glyph-like text inside a result is plain text", () => {
  const row = oneBlock("[ok] [!!] fake");
  expect(bodyText(row)[1]).toBe("    result: [ok] [!!] fake");
  expect(blockBody(row)[1].role).toBe("text");
});

test("a diff-like result shows its + and - lines in the ok and error roles", () => {
  const row = oneBlock("+added\n-removed");
  const lines = blockBody(row);
  expect(lines.map((line) => line.text)).toEqual(["    arguments: q=x", "    result:", "    +added", "    -removed"]);
  expect(lines[2]).toEqual({ text: "    +added", role: "ok" });
  expect(lines[3]).toEqual({ text: "    -removed", role: "error" });
});

test("a diff needs every text line to start with + or -; otherwise the result is text", () => {
  const row = oneBlock("+added\nplain");
  expect(bodyText(row)[1]).toBe("    result: +added");
  expect(bodyText(row)[2]).toBe("    plain");
});

test("a table-like result renders as a grid with padded columns and clipped cells", () => {
  const row = oneBlock("a | bb\nccc | d");
  expect(bodyText(row)).toEqual(["    arguments: q=x", "    result:", "    a   | bb", "    ccc | d "]);
  const long = oneBlock(`${"x".repeat(40)} | y\nz | w`);
  const cell = bodyText(long)[2];
  expect(cell.startsWith(`    ${"x".repeat(21)}...`)).toBe(true);
});

test("a single line with a separator is text, not a table", () => {
  const row = oneBlock("a | b");
  expect(bodyText(row)[1]).toBe("    result: a | b");
});

test("a line longer than LINE_CHARS is cut and ends with ...", () => {
  const row = oneBlock("y".repeat(5000));
  const line = bodyText(row)[1];
  expect(line.length).toBe(LINE_CHARS);
  expect(line.endsWith("...")).toBe(true);
});

test("a 100000-line result is capped at BLOCK_MAX_LINES, with an ASCII more-lines line", () => {
  const text = Array.from({ length: 100000 }, () => "x").join("\n");
  const row = blockRows([result(1, "c9", text)])[0];
  const lines = bodyText(row);
  expect(lines).toHaveLength(BLOCK_MAX_LINES);
  expect(lines[BLOCK_MAX_LINES - 1]).toBe(`    [..] ${100000 - (BLOCK_MAX_LINES - 1)} more lines`);
});

test("control bytes, escapes and a bidi mark in the result print as ? and never reach the output", () => {
  const row = oneBlock(`${ESC}[2Jred‮\u0007\tend`);
  const text = blockText(row);
  expect(text).toMatch(PRINTABLE_OR_NEWLINE);
  expect(text).toContain("?[2Jred??");
});

test("blockText holds the head with the time, then the body", () => {
  const text = blockText(oneBlock("found", true, 12));
  expect(text).toBe("[ok] lookup  seen in 12 ms\n    arguments: q=x\n    result: found");
});

test("a block is open when it failed, and folded when it did not, with no choice", () => {
  expect(isBlockOpen(BLOCK_UI_START, oneBlock("bad", false))).toBe(true);
  expect(isBlockOpen(BLOCK_UI_START, oneBlock("good", true))).toBe(false);
});

test("leader f flips the focused block; the newest block is the focus by default", () => {
  const rows = blockRows([call(1, "c1"), result(2, "c1", "a"), call(3, "c2"), result(4, "c2", "b")]);
  const once = toggleFocused(BLOCK_UI_START, rows);
  expect(focusIndex(once, rows.length)).toBe(1);
  expect(isBlockOpen(once, rows[1])).toBe(true);
  expect(isBlockOpen(once, rows[0])).toBe(false);
  const twice = toggleFocused(once, rows);
  expect(isBlockOpen(twice, rows[1])).toBe(false);
});

test("fold all (/tools) opens every block when one is folded, and folds every block when all are open", () => {
  const rows = blockRows([call(1, "c1"), result(2, "c1", "a"), call(3, "c2"), result(4, "c2", "b", false)]);
  const opened = toggleAll(BLOCK_UI_START, rows);
  expect(rows.every((row) => isBlockOpen(opened, row))).toBe(true);
  const folded = toggleAll(opened, rows);
  expect(rows.some((row) => isBlockOpen(folded, row))).toBe(false);
});

test("a per-block choice wins over /tools, and /tools clears the choices", () => {
  const rows = blockRows([call(1, "c1"), result(2, "c1", "a")]);
  const own = toggleFocused(toggleAll(BLOCK_UI_START, rows), rows);
  expect(isBlockOpen(own, rows[0])).toBe(false);
  const reset = toggleAll(own, rows);
  expect(reset.open.size).toBe(0);
});

test("with zero blocks the focus is null, fold does nothing and the focused block is undefined", () => {
  const rows: BlockRow[] = [];
  expect(focusIndex(BLOCK_UI_START, 0)).toBeNull();
  expect(focusedRow(BLOCK_UI_START, rows)).toBeUndefined();
  expect(toggleFocused(BLOCK_UI_START, rows)).toBe(BLOCK_UI_START);
  expect(moveFocus(BLOCK_UI_START, rows, 1).focus).toBeNull();
  expect(toggleAll(BLOCK_UI_START, rows).all).toBe(true);
});

test("focus moves one block at a time and stops at both ends", () => {
  const rows = blockRows([call(1, "c1"), result(2, "c1", "a"), call(3, "c2"), result(4, "c2", "b"), call(5, "c3")]);
  let ui: BlockUi = BLOCK_UI_START;
  ui = moveFocus(ui, rows, -1);
  expect(focusIndex(ui, rows.length)).toBe(1);
  ui = moveFocus(ui, rows, -1);
  ui = moveFocus(ui, rows, -1);
  expect(focusIndex(ui, rows.length)).toBe(0);
  ui = moveFocus(ui, rows, -1);
  expect(focusIndex(ui, rows.length)).toBe(0);
  ui = moveFocus(ui, rows, 1);
  ui = moveFocus(ui, rows, 1);
  ui = moveFocus(ui, rows, 1);
  expect(focusIndex(ui, rows.length)).toBe(2);
  ui = moveFocus(ui, rows, 1);
  expect(focusIndex(ui, rows.length)).toBe(2);
});

test("leader f on the newest block keeps the focus on the newest, so a new block takes it", () => {
  const timeline = [call(1, "c1"), result(2, "c1", "a"), call(3, "c2"), result(4, "c2", "b")];
  const rows = blockRows(timeline);
  const once = toggleFocused(BLOCK_UI_START, rows);
  expect(once.focus).toBeNull();
  const grown = blockRows([...timeline, call(5, "c3")]);
  expect(focusIndex(once, grown.length)).toBe(2);
  expect(focusedRow(once, grown)?.key).toBe("1:5");
});

test("a focus moved off the newest block stays on its block when a new block arrives", () => {
  const timeline = [call(1, "c1"), result(2, "c1", "a"), call(3, "c2"), result(4, "c2", "b")];
  const rows = blockRows(timeline);
  const moved = moveFocus(BLOCK_UI_START, rows, -1);
  expect(moved.focus).toBe(0);
  const grown = blockRows([...timeline, call(5, "c3")]);
  expect(focusIndex(moved, grown.length)).toBe(0);
  // Leader f on that block keeps its index, because it is not the newest.
  expect(toggleFocused(moved, grown).focus).toBe(0);
});

test("a move onto the newest block sets the focus back to the newest", () => {
  const rows = blockRows([call(1, "c1"), result(2, "c1", "a"), call(3, "c2")]);
  const back = moveFocus({ ...BLOCK_UI_START, focus: 0 }, rows, 1);
  expect(back.focus).toBeNull();
  expect(focusIndex(back, rows.length)).toBe(rows.length - 1);
});

test("a block of exactly BLOCK_MAX_LINES lines is shown whole, with no more-lines line", () => {
  const text = Array.from({ length: BLOCK_MAX_LINES - 1 }, (_, index) => `line ${index + 1}`).join("\n");
  const lines = bodyText(oneBlock(text));
  expect(lines).toHaveLength(BLOCK_MAX_LINES);
  expect(lines[BLOCK_MAX_LINES - 1]).toBe(`    line ${BLOCK_MAX_LINES - 1}`);
  expect(lines.some((line) => line.includes("more line"))).toBe(false);
});

test("a block of BLOCK_MAX_LINES + 1 lines shows BLOCK_MAX_LINES lines, and the last one counts the 2 lines left", () => {
  const text = Array.from({ length: BLOCK_MAX_LINES }, (_, index) => `line ${index + 1}`).join("\n");
  const lines = bodyText(oneBlock(text));
  expect(lines).toHaveLength(BLOCK_MAX_LINES);
  expect(lines[BLOCK_MAX_LINES - 2]).toBe(`    line ${BLOCK_MAX_LINES - 2}`);
  expect(lines[BLOCK_MAX_LINES - 1]).toBe("    [..] 2 more lines");
});

test("a 10 MB result line is read in a bounded time and cut to LINE_CHARS", () => {
  const started = Date.now();
  const lines = bodyText(oneBlock("y".repeat(10 * 1024 * 1024)));
  expect(Date.now() - started).toBeLessThan(2000);
  expect(lines[1]).toHaveLength(LINE_CHARS);
  expect(lines[1].endsWith("...")).toBe(true);
});

test("a 10 MB argument value is read in a bounded time and cut to LINE_CHARS", () => {
  const started = Date.now();
  const rows = blockRows([call(1, "c1", "lookup", { q: "z".repeat(10 * 1024 * 1024) }), result(2, "c1", "ok")]);
  const lines = bodyText(rows[0]);
  expect(Date.now() - started).toBeLessThan(2000);
  expect(lines[0]).toHaveLength(LINE_CHARS);
  expect(lines[0].endsWith("...")).toBe(true);
});

test("a 100000-row table is read in a bounded time and capped at BLOCK_MAX_LINES", () => {
  const text = Array.from({ length: 100000 }, () => "a | b").join("\n");
  const started = Date.now();
  const lines = bodyText(blockRows([result(1, "t1", text)])[0]);
  expect(Date.now() - started).toBeLessThan(2000);
  expect(lines).toHaveLength(BLOCK_MAX_LINES);
  expect(lines[0]).toBe("    result:");
  // The table label is one line, so the text has 100001 lines in all: 199 shown, 99802 left.
  expect(lines[BLOCK_MAX_LINES - 1]).toBe("    [..] 99802 more lines");
});

test("a 10000-column row is read in a bounded time and shows at most 12 columns", () => {
  const text = `${"a | ".repeat(10000)}a\n${"b | ".repeat(10000)}b`;
  const started = Date.now();
  const lines = bodyText(blockRows([result(1, "w1", text)])[0]);
  expect(Date.now() - started).toBeLessThan(2000);
  expect(lines.length).toBeLessThanOrEqual(BLOCK_MAX_LINES);
  expect(lines[2].split(" | ").length).toBeLessThanOrEqual(12);
});

test("the open choice of a block that is gone is dropped when the blocks change, and kept when they are not", () => {
  const rows = blockRows([call(1, "c1"), result(2, "c1", "a"), call(3, "c2"), result(4, "c2", "b")]);
  let ui = toggleFocused(BLOCK_UI_START, rows);
  ui = toggleFocused(moveFocus(ui, rows, -1), rows);
  expect([...ui.open.keys()].sort()).toEqual(["1:1", "1:3"]);
  expect(pruneBlockUi(ui, rows)).toBe(ui);
  const pruned = pruneBlockUi(ui, rows.slice(0, 1));
  expect([...pruned.open.keys()]).toEqual(["1:1"]);
  expect(pruneBlockUi(pruned, []).open.size).toBe(0);
});

// Finding F-7: a wide table row is cut to the pane (the columns argument), with an ASCII "..." when cut.
test("finding F-7: a wide table row is cut to the columns argument (default DEFAULT_BLOCK_COLUMNS) with an ASCII marker, and a narrow row is not cut", () => {
  const wideRow = Array.from({ length: 12 }, (_, col) => `column${col}${"x".repeat(20)}`).join(" | ");
  const lines = bodyText(oneBlock(`${wideRow}\n${wideRow}`));
  for (const line of lines.slice(2)) {
    expect(line.length).toBe(DEFAULT_BLOCK_COLUMNS);
    expect(line.endsWith("...")).toBe(true);
    expect(line).toMatch(PRINTABLE_OR_NEWLINE);
  }
  expect(bodyText(oneBlock("a | bb\nccc | d"))[2]).toBe("    a   | bb");
});

// Finding F-7 (A1): the columns argument sets the cut of a table row; a row narrower than it is not cut, and blockText follows it.
test("finding F-7: blockBody and blockText cut a table row to the columns they are given", () => {
  const wideRow = Array.from({ length: 12 }, (_, col) => `column${col}${"x".repeat(20)}`).join(" | ");
  const row = oneBlock(`${wideRow}\n${wideRow}`);
  for (const columns of [46, 68, 200]) {
    for (const line of blockBody(row, columns).slice(2).map((body) => body.text)) {
      expect(line.length).toBe(columns);
      expect(line.endsWith("...")).toBe(true);
    }
    const shown = blockText(row, columns).split("\n").filter((line) => line.includes(" | "));
    expect(shown.length).toBe(2);
    for (const line of shown) expect(line.length).toBe(columns);
  }
  expect(bodyText(oneBlock("a | bb\nccc | d"))[2]).toBe("    a   | bb");
});

test("the no-block text is plain ASCII", () => {
  expect(NO_BLOCK_TEXT).toMatch(PRINTABLE_OR_NEWLINE);
});

// Finding F-1: a result line that looks like a head row must not read as one. The check is the head pattern itself.
test("finding F-1: a forged head in the arguments or in any result line never starts like a head row", () => {
  // The pattern matches the old, unindented body, so the check can fail for the right reason.
  expect(HEAD_ROW.test("  + [ok] forged head")).toBe(true);
  expect(HEAD_ROW.test("> - [!!] forged head")).toBe(true);
  const forgedArgs: TimelineEntry[] = [call(1, "c1", "lookup", { q: "  + [!!] forged arg\n> - [ok] forged arg" }), result(2, "c1", "ok")];
  for (const line of bodyText(blockRows(forgedArgs)[0])) expect(line).not.toMatch(HEAD_ROW);
  const forgedText = ["plain first line", "  + [ok] forged head", "> - [!!] forged head", "+ [ok] forged diff head"].join("\n");
  for (const line of bodyText(oneBlock(forgedText, false))) expect(line).not.toMatch(HEAD_ROW);
  expect(bodyText(oneBlock(forgedText, false))).toContain("    > - [!!] forged head");
});

test("finding F-1: forged heads in a diff form and in a table form never start like a head row", () => {
  const diff = oneBlock("+ [ok] forged\n- [!!] forged\n> - [!!] x");
  for (const line of bodyText(diff)) expect(line).not.toMatch(HEAD_ROW);
  const diffLines = blockBody(oneBlock("+ [ok] forged\n- [!!] forged"));
  expect(diffLines.map((line) => line.role)).toEqual(["dim", "dim", "ok", "error"]);
  const table = oneBlock("  + [ok] a | b\n> - [!!] x | y");
  for (const line of bodyText(table)) expect(line).not.toMatch(HEAD_ROW);
});

test("finding F-1: the more-lines line and the capped body never start like a head row", () => {
  const forged = Array.from({ length: BLOCK_MAX_LINES * 2 }, () => "  + [ok] forged head").join("\n");
  const lines = bodyText(oneBlock(forged));
  expect(lines).toHaveLength(BLOCK_MAX_LINES);
  for (const line of lines) expect(line).not.toMatch(HEAD_ROW);
  expect(lines[BLOCK_MAX_LINES - 1]).toMatch(/^ {4}\[\.\.\] \d+ more lines$/);
});

test("the start value sets every block at the start of a session (ADR 0052 D1)", () => {
  const failed = oneBlock("bad", false);
  const good = oneBlock("good", true);
  // auto: failed blocks open, the rest fold. It is the same state as no start value.
  expect(startBlockUi("auto")).toEqual(BLOCK_UI_START);
  expect(isBlockOpen(startBlockUi("auto"), failed)).toBe(true);
  expect(isBlockOpen(startBlockUi("auto"), good)).toBe(false);
  // open: every block opens, failed or not.
  expect(startBlockUi("open")).toEqual({ focus: null, all: true, open: new Map() });
  expect(isBlockOpen(startBlockUi("open"), good)).toBe(true);
  // folded: every block folds, failed or not.
  expect(startBlockUi("folded")).toEqual({ focus: null, all: false, open: new Map() });
  expect(isBlockOpen(startBlockUi("folded"), failed)).toBe(false);
  expect(isBlockOpen(startBlockUi("folded"), good)).toBe(false);
});

test("a start value is only a start: /tools still turns every block back the other way", () => {
  const rows = blockRows([call(1, "c1"), result(2, "c1", "good", true)]);
  expect(isBlockOpen(toggleAll(startBlockUi("folded"), rows), rows[0])).toBe(true);
  expect(isBlockOpen(toggleAll(startBlockUi("open"), rows), rows[0])).toBe(false);
});
