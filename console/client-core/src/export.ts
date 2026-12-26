// The session export (card 21.20c). The text is built from the history route only, and no other route is
// read. The server masks each text before it sends it (ADR 0039 D4). This file adds a third pass: the clean
// output rule, a mask of any run of 12 or more digits, and a mask of every ARN. Tool arguments and tool
// result text never appear in the file. The clients write the file; this module does no I/O.
import type { Api } from "./api";
import type { HistoryPage } from "./api-schema.gen";
import { InputError, ProtocolError } from "./errors";
import { clean } from "./sanitize";

/** The text of one export, in bytes. A longer export is cut at an item boundary, and the footer says so. */
export const EXPORT_MAX_BYTES = 128 * 1024;
/**
 * The most lines one export may hold. It equals the import reader's line limit (IMPORT_MAX_LINES in import.ts),
 * so a file this module writes is always read back. import.test.ts checks that the two are equal.
 */
export const EXPORT_MAX_LINES = 3000;
/**
 * The most items one export may hold. It equals IMPORT_MAX_ITEMS in import.ts (import.test.ts checks that the two are equal).
 * An item is one line of the body, so an assistant item with tool calls holds more than one.
 */
export const EXPORT_MAX_ITEMS = 500;
/** The most characters of one line of a field, before its prefix. The importer refuses a line over 8 KiB (IMPORT_MAX_LINE). */
export const EXPORT_FIELD_LINE = 8000;
/** The longest model name in the header, in characters. It equals MAX_MODEL in import.ts (import.test.ts checks it). */
export const EXPORT_MODEL_MAX = 80;
/** The longest tool name in the file, in characters. */
export const EXPORT_NAME_MAX = 64;
/** Pages of history one export reads: 10 pages of 50 items. An endless history stops here. */
export const EXPORT_MAX_PAGES = 10;
/** The page size the export reads (the server allows 1 to 50). */
export const EXPORT_PAGE = 50;
/** The first line of every export. */
export const EXPORT_TITLE = "Cerberus console export";
/** The last line of a complete export. */
export const EXPORT_END = "end of export";
/** The notice when /export runs with no session open. */
export const NO_SESSION_EXPORT_TEXT = "There is no session to export.";
/** The start of the footer line of a cut export. */
export const EXPORT_CUT_PREFIX = "(cut: ";


export type HistoryItem = HistoryPage["items"][number];

/** What the export header states. The model is the label of the model, or its id when there is no label. */
export interface ExportMeta {
  sessionId: string;
  model: string;
  turns: number;
  now: Date;
}

export interface SessionExport {
  /** The whole file. It ends with a newline. */
  text: string;
  /** The item count the session holds. */
  total: number;
  /** The item lines the file holds, not counting the header. */
  shown: number;
}

const ARN = /arn:aws[a-z-]*:\S*/g;
const LONG_DIGITS = /\d{12,}/g;
const SESSION_ID = /^[0-9a-f]{32}$/;

/** The third masking pass: every ARN becomes "[ARN]", and every run of 12 or more digits becomes "[ACCOUNT_ID]". */
export function maskExport(text: string): string {
  return text.replace(ARN, "[ARN]").replace(LONG_DIGITS, "[ACCOUNT_ID]");
}

/** A line over EXPORT_FIELD_LINE characters is cut and marked "[cut]". Cleaned text is ASCII, so characters are bytes. */
function fitLine(line: string): string {
  return line.length > EXPORT_FIELD_LINE ? `${line.slice(0, EXPORT_FIELD_LINE)} [cut]` : line;
}

/** One value as one line: cleaned, masked, each line break becomes a space, and a long line is cut. */
function single(value: string): string {
  return fitLine(maskExport(clean(value)).split("\n").join(" "));
}

/**
 * One field as text for the file: cleaned, masked, each line cut at EXPORT_FIELD_LINE, and each continuation line
 * indented by two spaces, so a line break in a message cannot start a new "you:" or "assistant:" line.
 */
function field(value: string): string {
  return maskExport(clean(value)).split("\n").map(fitLine).join("\n  ");
}

/**
 * A tool name as the file holds it: only letters, digits, dot, underscore and hyphen, at most EXPORT_NAME_MAX
 * characters. Any other character, a space, a comma or a colon, becomes "_". The importer reads the name up to
 * the colon, so a name with a colon or a comma would read back as another kind of line.
 */
export function toolName(name: string): string {
  return maskExport(clean(name)).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, EXPORT_NAME_MAX) || "_";
}

/** The lines of one history item. Model calls and finished turns are not exported. */
export function exportLines(item: HistoryItem): string[] {
  switch (item.kind) {
    case "user":
      return [`you: ${field(item.text)}`];
    case "assistant": {
      const lines = [`assistant: ${field(item.text)}`];
      for (const call of item.tool_calls) lines.push(`tool call: ${toolName(call.name)}`);
      return lines;
    }
    case "tool_result":
      return [`tool ${toolName(item.name)}: ${item.ok ? "ok" : "failed"}, ${[...item.text].length} chars`];
    case "turn_failed":
      return [`turn ${item.turn} failed: ${single(item.reason)}`];
    case "model_call":
    case "turn_done":
      return [];
  }
}

/** The UTC stamp of a file name, yyyymmddThhmmssZ. */
function stamp(when: Date): string {
  const iso = when.toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
}

/**
 * The file name: cerberus-export-<first 8 hex of the id>-<UTC stamp>.txt. Only the id and the clock go in it,
 * so no title, model name or path can change it. The id must be 32 lower-case hex characters.
 */
export function exportName(sessionId: string, when: Date): string {
  if (!SESSION_ID.test(sessionId)) throw new InputError("The session id is not valid.");
  return `cerberus-export-${sessionId.slice(0, 8)}-${stamp(when)}.txt`;
}

/**
 * The export text of the items, in order. Items are added until the next one would pass EXPORT_MAX_BYTES;
 * the footer then says how many items are not shown. `total` is the item count the server reports.
 */
export function exportText(meta: ExportMeta, items: readonly HistoryItem[], total: number): SessionExport {
  const header = [
    EXPORT_TITLE,
    `Date (UTC): ${meta.now.toISOString().slice(0, 19)}Z`,
    `Model: ${single(meta.model).slice(0, EXPORT_MODEL_MAX)}`,
    `Session: ${meta.sessionId.slice(0, 8)}`,
    `Turns: ${meta.turns}`,
    "",
  ];
  const encoder = new TextEncoder();
  let text = `${header.join("\n")}\n`;
  let bytes = encoder.encode(text).byteLength;
  // The header is six lines. One more line is kept for the end line or the cut footer.
  let lines = header.length;
  // The body items the file holds. The importer counts one item per body line, so this is the line count of the items.
  let bodyItems = 0;
  let shown = 0;
  for (const item of items) {
    // One item is added whole, or not at all: a cut never leaves half a message in the file.
    const itemLines = exportLines(item);
    const block = itemLines.map((line) => `${line}\n`).join("");
    const size = encoder.encode(block).byteLength;
    const blockLines = block.split("\n").length - 1;
    const footer = encoder.encode(cutFooter(total - shown, "size limit")).byteLength;
    // "size limit" in the footer covers the byte limit, the line limit (EXPORT_MAX_LINES) and the item limit
    // (EXPORT_MAX_ITEMS). The wording is kept as it is, so the importer still accepts the footer.
    if (
      bytes + size + footer > EXPORT_MAX_BYTES ||
      lines + blockLines + 1 > EXPORT_MAX_LINES ||
      bodyItems + itemLines.length > EXPORT_MAX_ITEMS
    ) {
      return { text: `${text}${cutFooter(total - shown, "size limit")}`, total, shown };
    }
    text += block;
    bytes += size;
    lines += blockLines;
    bodyItems += itemLines.length;
    shown += 1;
  }
  // The page cap (EXPORT_MAX_PAGES) can leave items the server has: then the footer says so, never "end of export".
  if (shown < total) return { text: `${text}${cutFooter(total - shown, "page limit")}`, total, shown };
  return { text: `${text}${EXPORT_END}\n`, total, shown };
}

/** The footer line of a cut export: the number of items not shown, and the plain reason. */
function cutFooter(notShown: number, reason: "size limit" | "page limit"): string {
  return `${EXPORT_CUT_PREFIX}${notShown} items not shown, ${reason})\n`;
}

export interface HistoryRead {
  items: HistoryItem[];
  /** The item count the server reports for the session. */
  total: number;
  /** The model id the server reports. */
  model: string;
}

/**
 * Read the history of one session, page by page, for at most EXPORT_MAX_PAGES pages. A page of another
 * session, or a page with no items before the total, ends the read. The read throws when a call fails.
 */
export async function fetchAllHistory(api: Api, sessionId: string, signal?: AbortSignal): Promise<HistoryRead> {
  const items: HistoryItem[] = [];
  let first: HistoryPage | undefined;
  let total = 0;
  for (let page = 0; page < EXPORT_MAX_PAGES; page += 1) {
    const offset = items.length;
    const reply = await api.getHistory(sessionId, { offset, limit: EXPORT_PAGE, signal });
    if (reply.session_id !== sessionId) throw new ProtocolError("getHistory");
    first ??= reply;
    total = reply.total;
    items.push(...reply.items);
    if (reply.items.length === 0 || items.length >= total) break;
  }
  return { items, total, model: first?.model ?? "" };
}

/**
 * The newest user message of a stored session, read from the tail of its history, or null when it has none.
 * It reads two pages at most: the first to learn the total, then the page that holds the end.
 */
export async function lastUserFromHistory(api: Api, sessionId: string, signal?: AbortSignal): Promise<string | null> {
  const head = await api.getHistory(sessionId, { offset: 0, limit: 1, signal });
  if (head.session_id !== sessionId) throw new ProtocolError("getHistory");
  if (head.total === 0) return null;
  const offset = Math.max(0, head.total - EXPORT_PAGE);
  const tail = await api.getHistory(sessionId, { offset, limit: EXPORT_PAGE, signal });
  if (tail.session_id !== sessionId) throw new ProtocolError("getHistory");
  for (let i = tail.items.length - 1; i >= 0; i -= 1) {
    const item = tail.items[i];
    if (item?.kind === "user") return item.text;
  }
  return null;
}
