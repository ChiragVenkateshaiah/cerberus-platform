// The `@run:` evidence refs in a user message (card 21.20f, slice S2). A port of console/cerberus_investigator/refs.py:
// the same grammar, tested with the same golden cases (console/tests/fixtures/ref_grammar.json). The server resolves a
// ref; the client only parses the text, completes the token at the caret and shows the text. No API call lives here.
import type { SessionSummary } from "./api-schema.gen";
import { MAX_MESSAGE_BYTES } from "./api";
import { filterSessions, sessionTitle, turnsText } from "./sessions";
import { clean } from "./sanitize";

/** Distinct refs in one message. A fourth one is reported as too many (the server refuses the turn). */
export const MAX_REFS = 3;
/** The longest ref line a client shows, in characters. The server cuts to the same bound. */
export const LINE_CHARS = 200;
/** The most rows the completion menu shows. */
export const MAX_REF_ROWS = 8;
/** The characters of the session id that a chip shows. Same prefix length as the session rows. */
export const CHIP_ID_CHARS = 8;

/** The id of a session: 32 lowercase hex digits. */
const SESSION_ID = /^[0-9a-f]{32}$/;
/** The `ref` field of a server ref: the id, with an optional `#n`. Same as the schema pattern. */
const LABEL = /^([0-9a-f]{32})(?:#([1-9][0-9]{0,2}))?$/;
/**
 * White space as Python's str.isspace sees it, as a regex class body. It is not the JavaScript \s, which differs
 * for some code points (U+0085, U+001C to U+001F, U+FEFF). Written as escapes, so the source stays plain ASCII.
 */
const SPACE = "\\t-\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
/** A finished ref word: the whole word is a complete ref. The completion menu leaves it alone (card 21.20f, F1). */
const FINISHED = /^@run:[0-9a-f]{32}(?:#[1-9][0-9]{0,2})?$/;
/** A ref. The lookbehind allows white space or the start only. */
const REF = new RegExp(`(?<![^${SPACE}])@run:([0-9a-f]{32})(?:#([1-9][0-9]{0,2}))?(?![0-9A-Za-z_#-])`, "g");
/** A fenced block: an opener at a line start, up to the same fence at a line start or the end of the text. */
const FENCE = /(?<![^\n])[ \t]*(```|~~~)[\s\S]*?(?:(?<![^\n])[ \t]*\1|$)/g;
/** A code span: a backtick, no backtick, a backtick. */
const SPAN = /`[^`]*`/g;
/** One white-space character, for the scan that finds the word around the caret. */
const WHITE = new RegExp(`^[${SPACE}]$`);

/** One distinct ref of a message. `n` is the 1-based step index, or null for the whole run. */
export interface RunRef {
  id: string;
  n: number | null;
}

/** The refs of a message. `tooMany` is true when a fourth distinct ref exists. `refs` then holds the first three. */
export interface ParsedRefs {
  refs: RunRef[];
  tooMany: boolean;
}

/** The open token at the caret: `start` is the `@`, `end` is the end of the white-space-free word. */
export interface RefToken {
  start: number;
  end: number;
  /** The text typed after `@` or `@run:`, up to the caret. */
  query: string;
}

/** One completion row: the session id and the text the menu shows. */
export interface RefRow {
  id: string;
  label: string;
}

/** A completed text and the new caret position. */
export interface CompletedRef {
  text: string;
  caret: number;
}

/** A ref line as the timeline shows it. Both fields are text. */
export interface ShownRef {
  ref: string;
  line: string;
}

/** Each character of a code span or a fenced block becomes `_`, which is not white space. The length is kept. */
function blank(match: string): string {
  return "_".repeat(match.length);
}

/** The text with fenced blocks and code spans blanked, the same length as the input. A ref is not found in a blank. */
function codeBlanked(text: string): string {
  return text.replace(FENCE, blank).replace(SPAN, blank);
}

/**
 * The distinct refs of `text`, in order, as the server finds them. It stops at the fourth distinct ref, so a long
 * message with many refs costs little. A non-string gives no refs.
 */
export function parseRefs(text: string): ParsedRefs {
  const refs: RunRef[] = [];
  if (typeof text !== "string") return { refs, tooMany: false };
  for (const match of codeBlanked(text).matchAll(REF)) {
    const id = match[1] ?? "";
    const n = match[2] === undefined ? null : Number(match[2]);
    if (refs.some((ref) => ref.id === id && ref.n === n)) continue;
    if (refs.length === MAX_REFS) return { refs, tooMany: true };
    refs.push({ id, n });
  }
  return { refs, tooMany: false };
}

/**
 * The open `@` token at the caret, or null. The `@` must start the text or follow white space, and must not be in a
 * code span or a fenced block. The caret must be a whole number from 0 to the length of the text, and after the `@`.
 * The token ends at the end of the white-space-free word, so a completion replaces the whole word. A word that is
 * already a complete ref is not a token: the completion leaves a finished ref alone.
 */
export function refAtCaret(text: string, caret: number): RefToken | null {
  if (typeof text !== "string" || !Number.isInteger(caret) || caret < 0 || caret > text.length) return null;
  let start = caret;
  while (start > 0 && !WHITE.test(text[start - 1] ?? "")) start -= 1;
  if (start === caret || text[start] !== "@") return null;
  if (codeBlanked(text)[start] !== "@") return null;
  let end = caret;
  while (end < text.length && !WHITE.test(text[end] ?? "")) end += 1;
  if (FINISHED.test(text.slice(start, end))) return null;
  let query = text.slice(start + 1, caret);
  if (query.startsWith("run:")) query = query.slice(4);
  return { start, end, query };
}

/**
 * The completion rows for a query: the sessions that the filter keeps, with the cleaned title and the turn count. At
 * most MAX_REF_ROWS rows. A row whose id does not match the session id pattern is dropped.
 */
export function refRows(sessions: readonly SessionSummary[], query: string): RefRow[] {
  const rows: RefRow[] = [];
  if (!Array.isArray(sessions)) return rows;
  for (const session of filterSessions(sessions, query)) {
    if (rows.length >= MAX_REF_ROWS) break;
    if (typeof session.session_id !== "string" || !SESSION_ID.test(session.session_id)) continue;
    rows.push({ id: session.session_id, label: `${sessionTitle(session)}  ${turnsText(session.turns)}` });
  }
  return rows;
}

/**
 * Replace the open token at the caret with `@run:<id> ` and return the text and the caret after the space. Null when the
 * id does not match the session id pattern, when there is no open token, or when the new text is over the message limit.
 */
export function completeRef(text: string, caret: number, sessionId: string): CompletedRef | null {
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) return null;
  const token = refAtCaret(text, caret);
  if (token === null) return null;
  const insert = `@run:${sessionId} `;
  const next = text.slice(0, token.start) + insert + text.slice(token.end);
  if (new TextEncoder().encode(next).byteLength > MAX_MESSAGE_BYTES) return null;
  return { text: next, caret: token.start + insert.length };
}

/**
 * The chip text for a ref label: `@run:<id8>` or `@run:<id8>#n`. Null when the label does not match. The text is built
 * from the checked parts only, so it holds no server text.
 */
export function refChipText(ref: string): string | null {
  const match = typeof ref === "string" ? LABEL.exec(ref) : null;
  if (match === null) return null;
  const id = (match[1] ?? "").slice(0, CHIP_ID_CHARS);
  return match[2] === undefined ? `@run:${id}` : `@run:${id}#${match[2]}`;
}

/**
 * The ref lines of a server reply or a history item, as the timeline shows them. An entry whose ref does not match
 * the grammar is dropped. The line is cleaned like other server text and cut to LINE_CHARS. At most MAX_REFS entries.
 */
export function shownRefs(list: unknown): ShownRef[] {
  const out: ShownRef[] = [];
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (out.length >= MAX_REFS) break;
    if (typeof item !== "object" || item === null) continue;
    const { ref, line } = item as { ref?: unknown; line?: unknown };
    if (typeof ref !== "string" || !LABEL.test(ref) || typeof line !== "string") continue;
    out.push({ ref, line: clean(line).slice(0, LINE_CHARS) });
  }
  return out;
}
