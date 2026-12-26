// The import reader (card 21.20r, slice A): a pure parser for a session export file (card 21.20c). It reads the
// text that exportText writes, and it refuses every other file. It does no I/O, calls no route and writes no
// store. The result is a transcript view, not a replay: no item is sent, run or kept. The file is untrusted, so
// each text field gets the clean and mask passes again (threat model row 42).
import { EXPORT_END, EXPORT_TITLE, maskExport } from "./export";
import { clean } from "./sanitize";

/** The largest file, in bytes. A larger file is refused before it is read. */
export const IMPORT_MAX_BYTES = 256 * 1024;
/** The most lines a file may hold. */
export const IMPORT_MAX_LINES = 3000;
/** The longest line, in bytes. */
export const IMPORT_MAX_LINE = 8192;
/** The most items a file may hold. */
export const IMPORT_MAX_ITEMS = 500;
/** The longest model name in the header, in characters. export.ts writes no longer name (EXPORT_MODEL_MAX equals it). */
export const IMPORT_MAX_MODEL = 80;
/** The banner of an imported view: it is a file, not a live session. */
export const IMPORT_BANNER = "Imported file, read only, not a live session";

/** The notice of a file over IMPORT_MAX_BYTES. */
export const IMPORT_TOO_LARGE_TEXT = "The file is over 256 KiB. It is not read.";
/** The notice of a file over IMPORT_MAX_LINES. */
export const IMPORT_TOO_MANY_LINES_TEXT = "The file has over 3000 lines. It is not read.";
/** The notice of a file that is not valid UTF-8. */
export const IMPORT_NOT_UTF8_TEXT = "The file is not valid UTF-8. It is not read.";
/** The notice of a file with no end line (a cut or edited file). */
export const IMPORT_NO_END_TEXT = "The file has no end line. It is not read.";
/** The notice of a file over IMPORT_MAX_ITEMS items. */
export const IMPORT_TOO_MANY_ITEMS_TEXT = "The file has over 500 items. It is not read.";
/** The notice of a Turns line that is smaller than a failed turn in the file. */
export const IMPORT_TURNS_TEXT = "Turns is smaller than a failed turn. It is not read.";
/** The notice of /import in the web client. The file read is terminal only; every client shares this text. */
export const IMPORT_TERMINAL_ONLY_TEXT = "Import is available in the terminal client only.";

/** One item of the file. The text fields are cleaned and masked again. A status is one of two words. */
export type ImportItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "tool_call"; name: string }
  | { kind: "tool_result"; name: string; status: "ok" | "failed"; chars: number }
  | { kind: "failed"; turn: number; reason: string };

export interface ImportView {
  header: { title: string; date: string; model: string; session: string; turns: number };
  items: ImportItem[];
  /** The cut note of a cut export, or null for a complete one. */
  cut: null | { count: number; reason: "size limit" | "page limit" };
}

export type ImportResult = { ok: true; view: ImportView } | { ok: false; notice: string };

const ENCODER = new TextEncoder();

// The lines of a line-level refusal. Each notice is "Line <n> " and one of these fixed texts. No file text is used.
const LINE_LONG = "is over 8 KiB.";
const LINE_CHAR = "has a character this reader refuses.";
const LINE_HEADER = "is not the expected header.";
const LINE_UNKNOWN = "is not a line of an export.";
const LINE_CONTINUE = "continues no message.";
const LINE_AFTER = "comes after the end line.";

// NUL, tab, CR, ESC and the other C0 controls except LF; DEL; C1; the bidi marks and isolates; the byte order mark.
const REFUSED_CHAR = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩﻿]/;
const DATE = /^Date \(UTC\): (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)$/;
const MODEL_PREFIX = "Model: ";
const SESSION = /^Session: ([0-9a-f]{8})$/;
const TURNS = /^Turns: (0|[1-9]\d{0,2})$/;
// The result pattern is tried first, so "tool call: ok, 5 chars" is a result line for a tool named "call".
const RESULT = /^tool ([^:]+): (ok|failed), (\d+) chars$/;
const CALL = /^tool call: ([^:]+)$/;
const YOU = /^you: ([\s\S]*)$/;
const ASSISTANT = /^assistant: ([\s\S]*)$/;
const FAILED = /^turn (\d{1,3}) failed: ([\s\S]*)$/;
const CUT = /^\(cut: (\d{1,6}) items not shown, (size limit|page limit)\)$/;

const bytesOf = (s: string): number => ENCODER.encode(s).byteLength;

const lineRefusal = (n: number, problem: string): ImportResult => ({ ok: false, notice: `Line ${n} ${problem}` });

/** The item of one body line, or null when the line is not a grammar line. Text is kept raw here. */
function parseItem(line: string): ImportItem | null {
  const result = RESULT.exec(line);
  if (result !== null) {
    const chars = Number(result[3]);
    if (!Number.isSafeInteger(chars)) return null;
    return { kind: "tool_result", name: result[1] ?? "", status: result[2] === "ok" ? "ok" : "failed", chars };
  }
  const call = CALL.exec(line);
  if (call !== null) return { kind: "tool_call", name: call[1] ?? "" };
  const you = YOU.exec(line);
  if (you !== null) return { kind: "user", text: you[1] ?? "" };
  const assistant = ASSISTANT.exec(line);
  if (assistant !== null) return { kind: "assistant", text: assistant[1] ?? "" };
  const failed = FAILED.exec(line);
  if (failed !== null) return { kind: "failed", turn: Number(failed[1]), reason: failed[2] ?? "" };
  return null;
}

/**
 * Read the text of one export file. Refuses (never cleans and accepts) a file that is over the caps, holds a
 * control, bidi or BOM character, has a line that is not in the grammar, or has no end line. A cut file is accepted.
 */
export function parseExport(text: string): ImportResult {
  if (text.length > IMPORT_MAX_BYTES || bytesOf(text) > IMPORT_MAX_BYTES) return { ok: false, notice: IMPORT_TOO_LARGE_TEXT };
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines.length > IMPORT_MAX_LINES) return { ok: false, notice: IMPORT_TOO_MANY_LINES_TEXT };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (bytesOf(line) > IMPORT_MAX_LINE) return lineRefusal(i + 1, LINE_LONG);
    if (REFUSED_CHAR.test(line)) return lineRefusal(i + 1, LINE_CHAR);
  }

  // The header: six lines in this order, the sixth blank.
  const at = (i: number): string => lines[i] ?? "";
  if (at(0) !== EXPORT_TITLE) return lineRefusal(1, LINE_HEADER);
  const date = DATE.exec(at(1));
  if (date === null || Number.isNaN(Date.parse(date[1] ?? ""))) return lineRefusal(2, LINE_HEADER);
  if (!at(2).startsWith(MODEL_PREFIX)) return lineRefusal(3, LINE_HEADER);
  const model = at(2).slice(MODEL_PREFIX.length);
  if ([...model].length > IMPORT_MAX_MODEL) return lineRefusal(3, LINE_HEADER);
  const session = SESSION.exec(at(3));
  if (session === null) return lineRefusal(4, LINE_HEADER);
  const turnsLine = TURNS.exec(at(4));
  if (turnsLine === null) return lineRefusal(5, LINE_HEADER);
  if (at(5) !== "") return lineRefusal(6, LINE_HEADER);
  const turns = Number(turnsLine[1]);

  // The body: items, continuation lines, then exactly one end line, with nothing after it.
  const items: ImportItem[] = [];
  let cut: ImportView["cut"] | undefined;
  let largestFailed = 0;
  for (let i = 6; i < lines.length; i += 1) {
    const line = at(i);
    const n = i + 1;
    if (cut !== undefined) return lineRefusal(n, LINE_AFTER);
    if (line === EXPORT_END) {
      cut = null;
      continue;
    }
    const footer = CUT.exec(line);
    if (footer !== null) {
      cut = { count: Number(footer[1]), reason: footer[2] === "size limit" ? "size limit" : "page limit" };
      continue;
    }
    if (line.startsWith("  ")) {
      const last = items[items.length - 1];
      if (last?.kind !== "user" && last?.kind !== "assistant") return lineRefusal(n, LINE_CONTINUE);
      last.text += `\n${line.slice(2)}`;
      continue;
    }
    const item = parseItem(line);
    if (item === null) return lineRefusal(n, LINE_UNKNOWN);
    if (items.length >= IMPORT_MAX_ITEMS) return { ok: false, notice: IMPORT_TOO_MANY_ITEMS_TEXT };
    if (item.kind === "failed") largestFailed = Math.max(largestFailed, item.turn);
    items.push(item);
  }
  if (cut === undefined) return { ok: false, notice: IMPORT_NO_END_TEXT };
  if (largestFailed > turns) return { ok: false, notice: IMPORT_TURNS_TEXT };

  // The second pass: the file is untrusted, so every text field is cleaned and masked again.
  const safe = (value: string): string => maskExport(clean(value));
  const shown = items.map((item): ImportItem => {
    switch (item.kind) {
      case "user":
        return { kind: "user", text: safe(item.text) };
      case "assistant":
        return { kind: "assistant", text: safe(item.text) };
      case "tool_call":
        return { kind: "tool_call", name: safe(item.name) };
      case "tool_result":
        return { kind: "tool_result", name: safe(item.name), status: item.status, chars: item.chars };
      case "failed":
        return { kind: "failed", turn: item.turn, reason: safe(item.reason) };
    }
  });
  return {
    ok: true,
    view: {
      header: { title: EXPORT_TITLE, date: date[1] ?? "", model: safe(model), session: session[1] ?? "", turns },
      items: shown,
      cut,
    },
  };
}

/**
 * Read the bytes of one export file. The size check comes first, then the strict UTF-8 decode. The byte order
 * mark is kept (ignoreBOM), so parseExport refuses it. Invalid UTF-8 is refused with its own notice.
 */
export function parseExportBytes(bytes: Uint8Array): ImportResult {
  if (bytes.byteLength > IMPORT_MAX_BYTES) return { ok: false, notice: IMPORT_TOO_LARGE_TEXT };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { ok: false, notice: IMPORT_NOT_UTF8_TEXT };
  }
  return parseExport(text);
}
