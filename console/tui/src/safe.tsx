// The only file in src/ that draws text (ADR 0040). Every other screen shows text through SafeText.
import { clean } from "console-client-core";

export const DEFAULT_MAX_LINES = 8;
export const DEFAULT_MAX_CHARS = 512;

export type SafeTextProps = {
  value: string;
  fg: string;
  maxLines?: number;
  maxChars?: number;
};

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

export function SafeText(props: SafeTextProps) {
  return (
    <text fg={props.fg} wrapMode="word">
      {boundText(props.value, props.maxLines, props.maxChars)}
    </text>
  );
}
