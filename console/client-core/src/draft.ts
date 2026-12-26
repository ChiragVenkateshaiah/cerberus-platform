// The draft file name of the terminal client (ADR 0047 D3). The owner types a name without the extension. The file
// is `<name>.txt` in ~/.cerberus/drafts, which the owner makes. The name is a bare ASCII name: no path, no dot, no
// upper case, no space and no control character. The check is one pattern, so every other text is refused.
import { MAX_MESSAGE_BYTES } from "./api";

/** The name pattern: a lower-case letter or digit first, then lower-case letters, digits or dashes, 40 characters at most. */
export const DRAFT_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The extension of a draft file. It is added to the name by the reader and is not typed. */
export const DRAFT_EXTENSION = ".txt";
/** The longest draft text, in bytes: the message limit. A longer file is refused, never cut (ADR 0047 D3). */
export const DRAFT_MAX_BYTES = MAX_MESSAGE_BYTES;

/** The name as typed, or null when it is not a draft name. Nothing is trimmed or changed. */
export function parseDraftName(text: string): string | null {
  return DRAFT_NAME.test(text) ? text : null;
}
