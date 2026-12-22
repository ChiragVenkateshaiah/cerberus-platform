// The session list filter and the row title (card 21.20a, step 2). Client side only: nothing here
// calls the API, so a query cannot reach the server. Titles and previews are cleaned like output.
import type { SessionSummary } from "./api-schema.gen";
import { clean } from "./sanitize";

/** The longest filter query, in characters. */
export const MAX_QUERY = 40;
/** The most rows a filter returns. The server order is kept. */
export const MAX_RESULTS = 100;
/** The longest title a row shows. The server cuts to the same bound. */
export const TITLE_CHARS = 60;
/** The characters of the id that a row shows. */
const ID_PREFIX = 8;
/** The title of a session with no message. */
export const NO_MESSAGE = "(no message yet)";

/** Printable ASCII with one line: control characters, bidi marks and zero-width characters cannot pass. */
function oneLine(text: string): string {
  return clean(text).replace(/\s+/g, " ").trim();
}

/** The row title: cleaned, one line, cut to 60 characters. An empty title shows NO_MESSAGE. */
export function sessionTitle(session: Pick<SessionSummary, "title">): string {
  const title = [...oneLine(session.title)].slice(0, TITLE_CHARS).join("");
  return title === "" ? NO_MESSAGE : title;
}

/** The turns count with its noun: "1 turn", "0 turns", "2 turns". */
export function turnsText(turns: number): string {
  return turns === 1 ? "1 turn" : `${turns} turns`;
}

/** One session row as text: title, model, turns, busy, and the first 8 characters of the id. */
export function sessionLine(s: SessionSummary): string {
  return `${sessionTitle(s)}  ${s.model}  ${turnsText(s.turns)}${s.busy ? "  busy" : ""}  ${s.session_id.slice(0, ID_PREFIX)}`;
}

/** The query as the filter uses it: cleaned, trimmed, cut to 40 characters. */
export function normaliseQuery(query: string): string {
  return [...oneLine(query)].slice(0, MAX_QUERY).join("").toLowerCase();
}

/**
 * The sessions whose title or preview holds the query, case-insensitive. An empty query returns
 * all rows. The result has at most 100 rows, in the order of the input (newest first).
 */
export function filterSessions<T extends Pick<SessionSummary, "title" | "preview">>(list: readonly T[], query: string): T[] {
  const needle = normaliseQuery(query);
  const out: T[] = [];
  for (const session of list) {
    if (out.length >= MAX_RESULTS) break;
    if (needle === "") {
      out.push(session);
      continue;
    }
    const haystack = `${oneLine(session.title)}\n${oneLine(session.preview)}`.toLowerCase();
    if (haystack.includes(needle)) out.push(session);
  }
  return out;
}
