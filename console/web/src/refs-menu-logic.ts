// The keys and the fixed texts of the `@` completion list of the composer (card 21.20f, slice S4). Pure functions and
// constants only, so the rules are tested without a browser. The list itself is in refs-menu.tsx.

/** The DOM id prefix of a row. The index is added, so each row has its own id. */
export const ROW_PREFIX = "refs-row-";
/** The DOM id of the listbox. The textarea names it in aria-controls while the list shows rows. */
export const LIST_ID = "refs-list";
/** The fixed text while the sessions load. */
export const LOADING_TEXT = "Loading sessions.";
/** The fixed text when the filter keeps no session. */
export const EMPTY_TEXT = "No session matches.";
/** The fixed text when the sessions do not load. The failure notice of the load says more. */
export const LOAD_FAILED_TEXT = "The sessions could not be loaded.";

/** The DOM id of the row at an index. The index is a whole number, so the id has letters, digits and dashes only. */
export function rowId(index: number): string {
  return `${ROW_PREFIX}${index}`;
}

/** The keys that move the mark in the list. */
export function isMoveKey(key: string): boolean {
  return key === "ArrowUp" || key === "ArrowDown" || key === "Home" || key === "End";
}

/**
 * The mark after one key. Up and Down move one row and stop at the ends (no wrap). Home and End go to the first and
 * the last row. A key that is not a move key keeps the mark. A list with no rows has the mark at 0.
 */
export function markAfter(key: string, marked: number, count: number): number {
  if (count <= 0) return 0;
  const last = count - 1;
  const at = Math.min(Math.max(marked, 0), last);
  if (key === "ArrowUp") return Math.max(at - 1, 0);
  if (key === "ArrowDown") return Math.min(at + 1, last);
  if (key === "Home") return 0;
  if (key === "End") return last;
  return at;
}
