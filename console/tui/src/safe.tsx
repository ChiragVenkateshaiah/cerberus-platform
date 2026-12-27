// The only file in src/ that draws text (ADR 0040). Every other screen shows text through SafeText.
import { createMemo } from "solid-js";
import { clean } from "console-client-core";

export const DEFAULT_MAX_LINES = 8;
export const DEFAULT_MAX_CHARS = 512;

export type SafeTextProps = {
  value: string;
  fg: string;
  maxLines?: number;
  maxChars?: number;
};

/** Extra units kept past 2 * maxChars before clean, so a cut never splits a masked ARN. */
export const PRECUT_SLACK = 32;

/** Clean, then cut to the line and character limits. A cut adds "..." at the end. */
export function boundText(
  value: string,
  maxLines: number = DEFAULT_MAX_LINES,
  maxChars: number = DEFAULT_MAX_CHARS,
): string {
  // P11: a huge value costs the same as a bounded one. Clean maps each code point to one character, so a value of more than
  // 2 * maxChars + PRECUT_SLACK UTF-16 units has more than maxChars + PRECUT_SLACK/2 cleaned characters, and the cut below
  // would drop the rest anyway. Only the head is cleaned. The slack keeps an ARN or a digit run at the cut as it was.
  const headLimit = 2 * maxChars + PRECUT_SLACK;
  const precut = value.length > headLimit;
  let text = clean(precut ? value.slice(0, headLimit) : value);
  let cut = precut;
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
  // A memo: the text is cleaned again only when the value or a limit changes, not on each parent update.
  const shown = createMemo(() => boundText(props.value, props.maxLines, props.maxChars));
  return (
    <text fg={props.fg} wrapMode="word">
      {shown()}
    </text>
  );
}
