// The logic of the owner marks (ADR 0045 D5). It holds no user-facing string: every string comes from mark-text.ts.
// A mark is a record. No code here reads a mark to choose an action. No UI code lives here.
import type { DecisionRequest, FindingItem, FindingsList } from "./api-schema.gen";
import { ApiError } from "./errors";
import {
  MARK_CHANGED_TEXT,
  MARK_ERROR_TEXT,
  MARK_FALLBACK_TEXT,
  MARK_NO_HASH_TEXT,
  MARK_NOTE_MAX,
  type MarkErrorCode,
  markDisplay,
} from "./mark-text";
import { clean } from "./sanitize";

export type MarkChoice = "approved" | "rejected" | "withdrawn";
export type MarkState = "none" | "current" | "changed";

/** The marks are on: the decision log is in use and it is usable. */
export function marksEnabled(list: FindingsList): boolean {
  return list.decisions === true && !list.marks_ignored;
}

/** The decision log is in use but not usable: every mark is ignored. */
export function marksIgnored(list: FindingsList): boolean {
  return list.decisions === true && list.marks_ignored;
}

/** The state of one item's mark. A missing or withdrawn mark gives none. */
export function markState(item: FindingItem): MarkState {
  const mark = item.owner_mark;
  if (mark === undefined || mark.mark === "withdrawn" || mark.mark === "none") return "none";
  if (mark.state === "changed") return "changed";
  if (mark.state === "current") return "current";
  return "none";
}

/** The one-line text of the mark, or null when the item has none. A changed mark always says so. */
export function markLine(item: FindingItem): string | null {
  const state = markState(item);
  const shown = item.owner_mark?.mark;
  if (state === "none" || (shown !== "approved" && shown !== "rejected")) return null;
  const text = state === "changed" ? `${markDisplay(shown)} (${MARK_CHANGED_TEXT})` : markDisplay(shown);
  return clean(text).replace(/\n/g, " ");
}

/** The marks the owner may set on this item. Withdraw is offered only when a mark stands. */
export function markChoices(item: FindingItem): MarkChoice[] {
  return markState(item) === "none" ? ["approved", "rejected"] : ["approved", "rejected", "withdrawn"];
}

/** The note check, before any request. Returns the fixed refusal text, or null when the note is allowed. */
export function checkNote(note: string): string | null {
  // \p{C} is the same rule as the server (decisions.clean_note): any control or format character is refused.
  if ([...note].length > MARK_NOTE_MAX || /\p{C}/u.test(note)) return MARK_ERROR_TEXT.note_refused;
  return null;
}

/** The request for one mark. The item hash is required: an item without one has marks off. */
export function markRequest(item: FindingItem, mark: MarkChoice, note?: string): DecisionRequest {
  if (item.item_sha256 === undefined) throw new Error(MARK_NO_HASH_TEXT);
  const request: DecisionRequest = { item_id: item.id, item_sha256: item.item_sha256, mark };
  if (note !== undefined && note !== "") request.note = note;
  return request;
}

function isMarkCode(code: string): code is MarkErrorCode {
  return Object.hasOwn(MARK_ERROR_TEXT, code);
}

/** The fixed text of a failed mark request. The server's own text is never shown. */
export function markFailureText(error: unknown): string {
  if (error instanceof ApiError && isMarkCode(error.code)) return MARK_ERROR_TEXT[error.code];
  return MARK_FALLBACK_TEXT;
}
