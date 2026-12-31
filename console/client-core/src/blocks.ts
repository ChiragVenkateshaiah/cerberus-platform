// The tool blocks of the terminal timeline (ADR 0050 D4 and D5, slice 21.22d T3). Pure functions and in-memory
// state only: no UI import, no clipboard, no storage (ADR 0050 D8: pane and fold state are never saved). A block is
// one tool call with its result, the same pairing as tools.ts. Every text here is server text: it is cleaned to
// printable ASCII and newline before a UI shows it (ADR 0041 D5).
import { GLYPHS } from "./design-tokens";
import type { TimelineEntry } from "./reducer";
import { LINE_CHARS } from "./refs";
import { clean } from "./sanitize";
import type { ToolBlocksStart } from "./settings-catalogue";
import { toolHeader, toolPairs, type ToolHeader } from "./tools";

/** The most lines one block shows, the arguments and the result together. A longer block ends with a "more lines" line. Chosen here, not sourced. */
export const BLOCK_MAX_LINES = 200;
/** The longest cell of a table block, in characters. A longer cell is cut. Chosen here, not sourced. */
export const TABLE_CELL_CHARS = 24;
/** The most columns of a table block. A wider table shows its first columns only. Chosen here, not sourced. */
const TABLE_MAX_COLUMNS = 12;
/**
 * The columns a table row may fill when the caller gives no width (finding F-7). The narrowest timeline pane the TUI
 * draws is 48 columns (120 columns with the sidebar and the side panel), so 44 fits there with a margin. Chosen here.
 */
export const DEFAULT_BLOCK_COLUMNS = 44;
/** The most lines of a result that are read and shaped: one more than a block shows, so the cut is known. */
const READ_LINES = BLOCK_MAX_LINES + 1;
/** The most characters of one result line that are read: two lines' worth, so a cut line still shows its cut. */
const READ_CHARS = 2 * LINE_CHARS;
/** The most characters of one argument value that are read: the whole head of a block, before clean. */
const READ_ARGUMENT_CHARS = BLOCK_MAX_LINES * 2 * LINE_CHARS;
/** The line of a block with no result yet. */
export const NO_RESULT_TEXT = "no result yet";
/** The text when leader f or leader c finds no block in the session. */
export const NO_BLOCK_TEXT = "There is no tool block in this session.";
/** The first line of the block panel: the terminal has no clipboard (ADR 0041 D5). */
export const COPY_BY_HAND_TEXT = "Copy this text by hand. The terminal has no clipboard.";

/** The status of a block. "cancelled" is in the glyph set (ADR 0050 D4); no event sets it yet. */
export type BlockStatus = ToolHeader["status"] | "cancelled";

/** One block: its key (the key of its call, or of a result with no call before it), its entries and its header. */
export interface BlockRow {
  readonly key: string;
  readonly call?: TimelineEntry;
  readonly result?: TimelineEntry;
  readonly header: ToolHeader;
}

/** One body line and its colour role. The UI maps the role to a colour; the role is never data. */
export interface BlockLine {
  readonly text: string;
  readonly role: "text" | "dim" | "ok" | "error";
}

/** The blocks of a timeline, in order. A call is a block; a result with no call before it is a block of its own. */
export function blockRows(timeline: readonly TimelineEntry[]): BlockRow[] {
  const pairs = toolPairs(timeline);
  const rows: BlockRow[] = [];
  for (const entry of timeline) {
    if (entry.kind === "tool_call") {
      const result = pairs.resultFor(entry);
      rows.push({ key: entry.key, call: entry, result, header: toolHeader(entry, result) });
    } else if (entry.kind === "tool_result" && pairs.isStandalone(entry)) {
      rows.push({ key: entry.key, result: entry, header: toolHeader(undefined, entry) });
    }
  }
  return rows;
}

/** The glyph of a status (ADR 0050 D4): [..] running, [ok] done, [!!] failed, [--] cancelled. */
export function blockGlyph(status: BlockStatus): string {
  if (status === "running") return GLYPHS.running;
  if (status === "failed") return GLYPHS.failed;
  if (status === "cancelled") return GLYPHS.cancelled;
  return GLYPHS.done;
}

/** The fold marker: "-" when the block is open, "+" when it is folded. */
export function blockFoldMark(open: boolean): string {
  return open ? GLYPHS.open : GLYPHS.folded;
}

/** The text on one line: cleaned, and a newline becomes a space. */
function oneLine(value: string): string {
  return clean(value).replace(/\n/g, " ");
}

/** A line cut to LINE_CHARS characters. A cut line ends with "...". */
function cutLine(text: string, max: number = LINE_CHARS): string {
  return text.length > max ? `${text.slice(0, Math.max(0, max - 3))}...` : text;
}

/**
 * The indent of every body line (finding F-1). A head row has its fold marker at column 2, and an indented body line
 * is a space there, so no body line, result text included, can look like a head row or a focus mark.
 */
const BODY_INDENT = "    ";

/** One body line: indented, cut to max characters (LINE_CHARS by default), with its colour role. */
function bodyLine(text: string, role: BlockLine["role"], max: number = LINE_CHARS): BlockLine {
  return { text: cutLine(`${BODY_INDENT}${text}`, max), role };
}

/**
 * The head line of a block: the focus mark ">" or a space, the fold marker, the glyph and the name. The time is not
 * in it; the UI shows the time at the right (blockTime). The name is cleaned, so it is printable ASCII.
 */
export function blockHead(row: BlockRow, open: boolean, focused: boolean): string {
  const mark = focused ? GLYPHS.focused : " ";
  return cutLine(`${mark} ${blockFoldMark(open)} ${blockGlyph(row.header.status)} ${oneLine(row.header.name)}`);
}

/** The time of a block, as the header gives it: "seen in 12 ms", "time n/a", or "" while the call has no result. */
export function blockTime(row: BlockRow): string {
  return row.header.time ?? "";
}

/** The arguments as "key=value" pairs. Each value is cut to its head before clean, so a huge value costs little. */
function argumentsText(entry: TimelineEntry): string {
  return Object.entries(entry.arguments ?? {})
    .map(([key, value]) => `${key}=${String(value).slice(0, READ_ARGUMENT_CHARS)}`)
    .join(" ");
}

/** The shape of a result: a diff (every text line starts with + or -), a table (lines with the same "|" count), or text. */
type Shape = "text" | "diff" | "table";

/** The shape of cleaned result lines. A diff or a table needs at least two lines, so one line is always text. */
function shapeOf(lines: readonly string[]): Shape {
  if (lines.length < 2) return "text";
  const text = lines.filter((line) => line !== "");
  if (text.length >= 2 && text.every((line) => /^[+-]/.test(line))) return "diff";
  const bars = lines[0].split("|").length - 1;
  if (bars >= 1 && lines.every((line) => line.split("|").length - 1 === bars)) return "table";
  return "text";
}

/** A cell cut to max characters, ending with "..." when cut. */
function cutCell(cell: string, max: number): string {
  return cell.length > max ? `${cell.slice(0, Math.max(0, max - 3))}...` : cell;
}

/** A table as a monospace grid: each column is as wide as its longest cell, up to TABLE_CELL_CHARS, and at most TABLE_MAX_COLUMNS. */
function tableLines(lines: readonly string[]): string[] {
  const rows = lines.map((line) => line.split("|").slice(0, TABLE_MAX_COLUMNS).map((cell) => cell.trim()));
  const widths = rows[0].map((_, col) =>
    Math.min(TABLE_CELL_CHARS, rows.reduce((most, row) => Math.max(most, (row[col] ?? "").length), 0)),
  );
  return rows.map((row) => row.map((cell, col) => cutCell(cell, widths[col]).padEnd(widths[col])).join(" | "));
}

/**
 * The head of a result text: its first READ_LINES lines, each cleaned and cut to READ_CHARS, and the exact number of
 * lines of the whole text. The text is scanned for line breaks, but only the head is cleaned, so a 10 MB text costs
 * a scan and a few hundred characters of work.
 */
function headOf(text: string): { lines: string[]; count: number } {
  const lines: string[] = [];
  let count = 0;
  let start = 0;
  for (;;) {
    const newline = text.indexOf("\n", start);
    const stop = newline === -1 ? text.length : newline;
    if (lines.length < READ_LINES) lines.push(clean(text.slice(start, Math.min(stop, start + READ_CHARS))));
    count += 1;
    if (newline === -1) return { lines, count };
    start = newline + 1;
  }
}

/**
 * The arguments and the result of a block, as lines. Every line is indented (BODY_INDENT). Capped at BLOCK_MAX_LINES; a
 * cut block ends with "[..] N more lines". The count of lines is exact for the whole result, and the shape of a result
 * is read from its first lines only. A table row is cut to columns characters, the indent included (finding F-7); the
 * caller passes the usable width of its pane, and the default is DEFAULT_BLOCK_COLUMNS.
 */
export function blockBody(row: BlockRow, columns: number = DEFAULT_BLOCK_COLUMNS): BlockLine[] {
  const lines: BlockLine[] = [];
  let total = 0;
  if (row.call !== undefined) {
    lines.push(bodyLine(oneLine(`arguments: ${argumentsText(row.call)}`), "dim"));
    total += 1;
  }
  if (row.result === undefined) {
    lines.push(bodyLine(NO_RESULT_TEXT, "dim"));
    total += 1;
  } else {
    const failed = row.result.ok !== true;
    const label = failed ? "failed" : "result";
    const role = failed ? "error" : "text";
    const { lines: all, count } = headOf(row.result.text);
    const shape = shapeOf(all);
    // A diff or a table has one label line before its lines; a text has none (its label joins its first line).
    total += count + (shape === "text" ? 0 : 1);
    if (shape === "diff") {
      lines.push(bodyLine(`${label}:`, "dim"));
      for (const line of all) {
        const diffRole = line.startsWith("+") ? "ok" : line.startsWith("-") ? "error" : "text";
        lines.push(bodyLine(line, diffRole));
      }
    } else if (shape === "table") {
      lines.push(bodyLine(`${label}:`, "dim"));
      for (const line of tableLines(all)) lines.push(bodyLine(line, role, columns));
    } else {
      all.forEach((line, index) => {
        lines.push(bodyLine(index === 0 ? `${label}: ${line}` : line, role));
      });
    }
  }
  if (total <= BLOCK_MAX_LINES) return lines;
  const shown = BLOCK_MAX_LINES - 1;
  const more = total - shown;
  return [...lines.slice(0, shown), bodyLine(`[..] ${more} more ${more === 1 ? "line" : "lines"}`, "dim")];
}

/** The whole block as plain text, one line per row, for a copy by hand (ADR 0041 D5). columns is as in blockBody. */
export function blockText(row: BlockRow, columns: number = DEFAULT_BLOCK_COLUMNS): string {
  const head = `${blockGlyph(row.header.status)} ${oneLine(row.header.name)}`;
  const time = blockTime(row);
  const first = time === "" ? head : `${head}  ${time}`;
  return [first, ...blockBody(row, columns).map((line) => line.text)].join("\n");
}

/**
 * The block state of the terminal (ADR 0050 D5). In memory only: it is never saved (ADR 0050 D8, ADR 0045).
 * focus is an index into the block rows, or null for the newest block. all is the /tools choice: true opens every
 * block, false folds every block, null keeps each block at its default. open holds one choice per block key, set by
 * leader f. A new object is made on each change, so the state is never edited in place.
 */
export interface BlockUi {
  readonly focus: number | null;
  readonly all: boolean | null;
  readonly open: ReadonlyMap<string, boolean>;
}

export const BLOCK_UI_START: BlockUi = { focus: null, all: null, open: new Map() };

/**
 * The block view state at the start of a session (ADR 0052 D1). auto leaves every choice unset, so a failed block
 * opens and the rest fold. open opens all, and folded folds all, as /tools does. Nothing is saved (ADR 0050 D8).
 */
export function startBlockUi(start: ToolBlocksStart): BlockUi {
  if (start === "auto") return BLOCK_UI_START;
  return { focus: null, all: start === "open", open: new Map() };
}

/** True when a block is open: its own choice, else the /tools choice, else open only when it failed. */
export function isBlockOpen(ui: BlockUi, row: BlockRow): boolean {
  const own = ui.open.get(row.key);
  if (own !== undefined) return own;
  return ui.all ?? row.header.failed;
}

/** The focused index of the state for count blocks: the newest block when no focus is set, or null with no block. */
export function focusIndex(ui: BlockUi, count: number): number | null {
  if (count === 0) return null;
  if (ui.focus === null) return count - 1;
  return Math.min(Math.max(ui.focus, 0), count - 1);
}

/** The focused block, or undefined when the session has no block. */
export function focusedRow(ui: BlockUi, rows: readonly BlockRow[]): BlockRow | undefined {
  const index = focusIndex(ui, rows.length);
  return index === null ? undefined : rows[index];
}

/** The focus as state: null when the block at index is the newest, so a new block takes the focus; else the index. */
function focusState(index: number, count: number): number | null {
  return index === count - 1 ? null : index;
}

/** Move the focus one block up (step -1) or down (step 1). It stops at the first and the last block. */
export function moveFocus(ui: BlockUi, rows: readonly BlockRow[], step: 1 | -1): BlockUi {
  const count = rows.length;
  if (count === 0) return { ...ui, focus: null };
  const current = focusIndex(ui, count) ?? 0;
  return { ...ui, focus: focusState(Math.min(Math.max(current + step, 0), count - 1), count) };
}

/** Fold or unfold the focused block (leader f). It also sets the focus to that block. With no block, nothing changes. */
export function toggleFocused(ui: BlockUi, rows: readonly BlockRow[]): BlockUi {
  const index = focusIndex(ui, rows.length);
  if (index === null) return ui;
  const row = rows[index];
  const open = new Map(ui.open);
  open.set(row.key, !isBlockOpen(ui, row));
  return { ...ui, focus: focusState(index, rows.length), open };
}

/** The state without the open choices of blocks that are gone. The same object is returned when none is gone (ADR 0050 D5). */
export function pruneBlockUi(ui: BlockUi, rows: readonly BlockRow[]): BlockUi {
  if (ui.open.size === 0) return ui;
  const keys = new Set(rows.map((row) => row.key));
  if ([...ui.open.keys()].every((key) => keys.has(key))) return ui;
  return { ...ui, open: new Map([...ui.open].filter(([key]) => keys.has(key))) };
}

/** Fold or unfold every block (/tools): open all when any block is folded or none is shown; otherwise fold all. */
export function toggleAll(ui: BlockUi, rows: readonly BlockRow[]): BlockUi {
  const openAll = rows.length === 0 || rows.some((row) => !isBlockOpen(ui, row));
  return { focus: ui.focus, all: openAll, open: new Map() };
}
