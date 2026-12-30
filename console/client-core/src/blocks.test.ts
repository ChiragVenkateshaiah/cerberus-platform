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
  toggleAll,
  toggleFocused,
  type BlockRow,
  type BlockUi,
} from "./blocks";
import type { TimelineEntry } from "./reducer";
import { LINE_CHARS } from "./refs";

const PRINTABLE_OR_NEWLINE = /^[\x20-\x7e\n]*$/;
const ESC = String.fromCharCode(0x1b);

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
  expect(bodyText(ok)).toEqual(["arguments: q=x", "result: found"]);
  expect(blockBody(ok)[1].role).toBe("text");
  const failed = oneBlock("bad", false);
  expect(bodyText(failed)[1]).toBe("failed: bad");
  expect(blockBody(failed)[1].role).toBe("error");
});

test("a block with no result yet shows the no-result line", () => {
  const row = blockRows([call(1, "c1")])[0];
  expect(bodyText(row)).toEqual(["arguments: q=x", "no result yet"]);
});

test("glyph-like text inside a result is plain text", () => {
  const row = oneBlock("[ok] [!!] fake");
  expect(bodyText(row)[1]).toBe("result: [ok] [!!] fake");
  expect(blockBody(row)[1].role).toBe("text");
});

test("a diff-like result shows its + and - lines in the ok and error roles", () => {
  const row = oneBlock("+added\n-removed");
  const lines = blockBody(row);
  expect(lines.map((line) => line.text)).toEqual(["arguments: q=x", "result:", "+added", "-removed"]);
  expect(lines[2]).toEqual({ text: "+added", role: "ok" });
  expect(lines[3]).toEqual({ text: "-removed", role: "error" });
});

test("a diff needs every text line to start with + or -; otherwise the result is text", () => {
  const row = oneBlock("+added\nplain");
  expect(bodyText(row)[1]).toBe("result: +added");
  expect(bodyText(row)[2]).toBe("plain");
});

test("a table-like result renders as a grid with padded columns and clipped cells", () => {
  const row = oneBlock("a | bb\nccc | d");
  expect(bodyText(row)).toEqual(["arguments: q=x", "result:", "a   | bb", "ccc | d "]);
  const long = oneBlock(`${"x".repeat(40)} | y\nz | w`);
  const cell = bodyText(long)[2];
  expect(cell.startsWith(`${"x".repeat(21)}...`)).toBe(true);
});

test("a single line with a separator is text, not a table", () => {
  const row = oneBlock("a | b");
  expect(bodyText(row)[1]).toBe("result: a | b");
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
  expect(lines[BLOCK_MAX_LINES - 1]).toBe(`[..] ${100000 - (BLOCK_MAX_LINES - 1)} more lines`);
});

test("control bytes, escapes and a bidi mark in the result print as ? and never reach the output", () => {
  const row = oneBlock(`${ESC}[2Jred‮\u0007\tend`);
  const text = blockText(row);
  expect(text).toMatch(PRINTABLE_OR_NEWLINE);
  expect(text).toContain("?[2Jred??");
});

test("blockText holds the head with the time, then the body", () => {
  const text = blockText(oneBlock("found", true, 12));
  expect(text).toBe("[ok] lookup  seen in 12 ms\narguments: q=x\nresult: found");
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

test("the no-block text is plain ASCII", () => {
  expect(NO_BLOCK_TEXT).toMatch(PRINTABLE_OR_NEWLINE);
});
