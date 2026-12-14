// The composer: one draft line with a left accent bar. The draft is shown through SafeText, and
// the caret is a plain "|" character. The draft is cleaned before it is kept (see app.tsx).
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
const DRAFT_ROWS = 6;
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
 * The part of a shown draft that fits in DRAFT_ROWS rows. The caret stays in it. A cut side has a "..."
 * row. The window is a character slice, so a long word can wrap onto more rows than its share.
 */
export function windowAroundCaret(shown: string, caret: number, columns: number): string {
  const width = Math.max(1, columns - FRAME_COLUMNS);
  if (shown.length <= DRAFT_ROWS * width) return shown;
  // Two rows are kept for the markers, one above and one below.
  const size = (DRAFT_ROWS - 2) * width;
  const end = Math.min(shown.length, caret + 1 + Math.floor(size / 2));
  const start = Math.max(0, end - size);
  const lines = [shown.slice(start, end)];
  if (start > 0) lines.unshift(MARKER);
  if (end < shown.length) lines.push(MARKER);
  return lines.join("\n");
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
