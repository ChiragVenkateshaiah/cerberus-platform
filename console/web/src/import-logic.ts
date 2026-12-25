// The import read of the web client (card 21.20r, web side). No JSX and no DOM calls here, so bun test can import it.
// The file is read in the browser only: no fetch, no upload and no store write. The parser is the shared
// client-core parser (parseExportBytes). Each imported item becomes one timeline entry of the kind the live
// transcript uses, so the same Timeline renderer shows both. Every text is data and goes through SafeText there.
import {
  IMPORT_MAX_BYTES,
  IMPORT_TOO_LARGE_TEXT,
  initialState,
  parseExportBytes,
  type ConsoleState,
  type ImportResult,
  type ImportView,
  type TimelineEntry,
} from "console-client-core";

/** The notice of a file the browser cannot read. The file name and the browser error are not shown. */
export const IMPORT_READ_FAILED_TEXT = "The file could not be read. Nothing was read.";
/** The text of the empty state: no file is picked yet. */
export const IMPORT_PICK_TEXT = "Choose an export file. Nothing is sent.";
/** The text of an imported file with no items. */
export const IMPORT_EMPTY_TEXT = "The file has no items.";
/** The text shown while the picked file is read and parsed. It goes when the file is shown or refused. */
export const IMPORT_READING_TEXT = "Reading the file...";

/** What the import dialog shows: nothing picked, a refused file with its fixed notice, or a parsed view. */
export type ImportShown = { state: "empty" } | { state: "refused"; notice: string } | { state: "ready"; view: ImportView };

/**
 * Read one picked file. A file over the size limit is refused before it is read. The bytes stay in this page:
 * nothing is sent, and the parser returns a view or a fixed notice.
 */
export async function readImportFile(file: Blob): Promise<ImportResult> {
  if (file.size > IMPORT_MAX_BYTES) return { ok: false, notice: IMPORT_TOO_LARGE_TEXT };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { ok: false, notice: IMPORT_READ_FAILED_TEXT };
  }
  return parseExportBytes(bytes);
}

/** The cut note of a cut file: how many items are not shown, and the plain reason. Same wording as the terminal. */
export function importCutText(cut: NonNullable<ImportView["cut"]>): string {
  return `The file is cut: ${cut.count} items not shown, ${cut.reason}.`;
}

/** The header facts as text lines: the date, the model, the eight-character session id and the turns. */
export function importHeaderLines(view: ImportView): string[] {
  const { date, model, session, turns } = view.header;
  return [`Date (UTC): ${date}`, `Model: ${model}`, `Session: ${session}`, `Turns: ${turns}`];
}

/**
 * The timeline entries of an imported view, in file order. A call and the next result of the same tool name share
 * a call id, so the timeline pairs them into one block. A result with no call stands alone. The file has no tool
 * output text, so a result shows its character count. The cut note is the last entry of a cut file.
 */
export function importEntries(view: ImportView): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const waiting = new Map<string, string>();
  view.items.forEach((item, index) => {
    const base = { key: `import:${index}`, turn: 0, seq: index };
    switch (item.kind) {
      case "user":
        entries.push({ ...base, kind: "user", text: item.text });
        break;
      case "assistant":
        entries.push({ ...base, kind: "answer", text: item.text });
        break;
      case "tool_call": {
        const callId = `call-${index}`;
        waiting.set(item.name, callId);
        entries.push({ ...base, kind: "tool_call", text: "", name: item.name, callId });
        break;
      }
      case "tool_result": {
        const callId = waiting.get(item.name) ?? `result-${index}`;
        waiting.delete(item.name);
        entries.push({ ...base, kind: "tool_result", text: `${item.chars} chars`, name: item.name, callId, ok: item.status === "ok" });
        break;
      }
      case "failed":
        entries.push({ ...base, kind: "failed", text: `turn ${item.turn} failed: ${item.reason}` });
        break;
    }
  });
  if (view.cut !== null) {
    entries.push({ key: "import:cut", turn: 0, seq: view.items.length, kind: "context", text: importCutText(view.cut) });
  }
  return entries;
}

/**
 * The state the shared Timeline renders for an imported view: the empty client state with the file's entries as its
 * timeline. The session status stays idle, so no live turn text is announced for a file.
 */
export function importState(view: ImportView): ConsoleState {
  return { ...initialState(), timeline: importEntries(view) };
}
