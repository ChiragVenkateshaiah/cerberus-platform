// The only file in src/ that shows server text (ADR 0040 D6). Every other screen shows text through SafeText.
// The text is a text node: no markup is parsed, so a tag or an escape code in the server text stays text.
import { boundText } from "./bound";

export type SafeTextProps = {
  value: string;
  maxLines?: number;
  maxChars?: number;
};

export function SafeText(props: SafeTextProps) {
  return <span class="whitespace-pre-wrap break-words">{boundText(props.value, props.maxLines, props.maxChars)}</span>;
}
