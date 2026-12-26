// The composer: a draft with a left accent bar. A draft may hold line breaks (ADR 0047 D2). The draft is shown
// through SafeText, and the caret is a plain "|" character. The draft is cleaned before it is kept (see app.tsx).
import { MAX_MESSAGE_BYTES } from "console-client-core";
import { SafeText } from "./safe";
import { ACCENT, DIM, TEXT } from "./colors";

const encoder = new TextEncoder();
const CARET = "|";
const PROMPT = "> ";
// A draft holds at most MAX_MESSAGE_BYTES characters, since clean makes each byte one character.
// A text of n characters has at most n + 1 lines, so these limits never cut the draft or its caret.
const DRAFT_CHARS = MAX_MESSAGE_BYTES + PROMPT.length + CARET.length;
const DRAFT_LINES = DRAFT_CHARS + 1;
// The draft shows at most this many rows, so the timeline and the footer stay on screen at 80x24.
const DRAFT_ROWS = 10;
const MARKER = "...";
// The left border and the left padding take two columns of the composer.
const FRAME_COLUMNS = 2;
const DEFAULT_COLUMNS = 80;

/** The UTF-8 size of a text in bytes. */
export function byteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

/** Cut a text to at most maxBytes of UTF-8. A character is never split. */
export function clampBytes(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  let out = "";
  let used = 0;
  for (const ch of text) {
    const size = byteLength(ch);
    if (used + size > maxBytes) break;
    out += ch;
    used += size;
  }
  return out;
}

/**
 * The part of a shown draft that fits in DRAFT_ROWS rows. A line break starts a row, and a line takes one row per
 * width characters. Whole lines are kept while they fit, so the caret line and the lines around it stay in the window.
 * A cut side has a "..." row. A line too long for the window alone is cut by characters around the caret, as before.
 */
export function windowAroundCaret(shown: string, caret: number, columns: number): string {
  const width = Math.max(1, columns - FRAME_COLUMNS);
  const lines = shown.split("\n");
  const weights = lines.map((line) => Math.max(1, Math.ceil(line.length / width)));
  if (weights.reduce((sum, rows) => sum + rows, 0) <= DRAFT_ROWS) return shown;
  // Two rows are kept for the markers, one above and one below.
  const size = DRAFT_ROWS - 2;
  // The caret line: the line that holds the caret character.
  let k = 0;
  let lineStart = 0;
  while (k < lines.length - 1 && caret > lineStart + (lines[k] ?? "").length) {
    lineStart += (lines[k] ?? "").length + 1;
    k += 1;
  }
  const weight = weights[k] ?? 1;
  if (weight > size) {
    const line = lines[k] ?? "";
    const span = size * width;
    const cutEnd = Math.min(line.length, caret - lineStart + 1 + Math.floor(span / 2));
    const cutStart = Math.max(0, cutEnd - span);
    const part = [line.slice(cutStart, cutEnd)];
    if (cutStart > 0 || k > 0) part.unshift(MARKER);
    if (cutEnd < line.length || k < lines.length - 1) part.push(MARKER);
    return part.join("\n");
  }
  let first = k;
  let last = k;
  let used = weight;
  let grew = true;
  while (grew) {
    grew = false;
    if (last + 1 < lines.length && used + (weights[last + 1] ?? 1) <= size) {
      last += 1;
      used += weights[last] ?? 1;
      grew = true;
    }
    if (first > 0 && used + (weights[first - 1] ?? 1) <= size) {
      first -= 1;
      used += weights[first] ?? 1;
      grew = true;
    }
  }
  const part = lines.slice(first, last + 1);
  if (first > 0) part.unshift(MARKER);
  if (last < lines.length - 1) part.push(MARKER);
  return part.join("\n");
}

export interface ComposerProps {
  draft: string;
  cursor: number;
  /** The terminal width in columns. Default 80. */
  columns?: number;
}

export function Composer(props: ComposerProps) {
  const shown = () => PROMPT + props.draft.slice(0, props.cursor) + CARET + props.draft.slice(props.cursor);
  const view = () => windowAroundCaret(shown(), PROMPT.length + props.cursor, props.columns ?? DEFAULT_COLUMNS);
  return (
    <box flexDirection="column" flexShrink={0} border={["left"]} borderColor={ACCENT} paddingLeft={1}>
      <SafeText value={view()} fg={TEXT} maxChars={DRAFT_CHARS} maxLines={DRAFT_LINES} />
      <SafeText value="Enter sends. Escape cancels a running turn. Ctrl+C clears or quits." fg={DIM} />
    </box>
  );
}
