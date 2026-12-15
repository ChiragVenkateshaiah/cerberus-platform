// Bounds server text for the screen (ADR 0040 D6). No JSX here, so bun test can import it.
// safe.tsx renders the result as a text node; this file never builds markup.
import { clean } from "console-client-core";

export const DEFAULT_MAX_LINES = 8;
export const DEFAULT_MAX_CHARS = 512;

/** Clean, then cut to the line and character limits. A cut adds "..." at the end. */
export function boundText(
  value: string,
  maxLines: number = DEFAULT_MAX_LINES,
  maxChars: number = DEFAULT_MAX_CHARS,
): string {
  let text = clean(value);
  let cut = false;
  if (text.length > maxChars) {
    text = text.slice(0, maxChars);
    cut = true;
  }
  let lines = text.split("\n");
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    cut = true;
  }
  return lines.join("\n") + (cut ? "..." : "");
}
