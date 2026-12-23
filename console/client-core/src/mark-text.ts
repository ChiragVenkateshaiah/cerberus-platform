// Every mark string of the console (ADR 0045 D2). No UI code lives here. The terminal and the web client take
// their mark text from this file, and no other client file holds a mark string. The forbidden words of D2 stay
// out of this file, except in the one fixed line.
import type { FindingsList } from "./api-schema.gen";

/** The one fixed line about what a mark is (ADR 0045 D2). It is the only allowed exception to the forbidden words. */
export const MARK_FIXED_LINE = "A mark is a note on this laptop. It runs nothing and sends nothing.";
export const MARK_APPROVE_LABEL = "Mark approved";
export const MARK_REJECT_LABEL = "Mark rejected";
export const MARK_WITHDRAW_LABEL = "Withdraw mark";
/** The button of the detail that opens the mark dialog (web) and the key hint. */
export const MARK_OPEN_LABEL = "Mark...";
export const MARK_DIALOG_TITLE = "Owner mark";
export const MARK_NO_LABEL = "No";
export const MARK_NOTE_LABEL = "Note (optional, 200 characters at most)";
/** The note limit, in characters (ADR 0045 D4). */
export const MARK_NOTE_MAX = 200;
export const MARK_IGNORED_TEXT = "Marks ignored: the decision log is not usable. Move the file and restart.";
export const MARK_CHANGED_TEXT = "changed since the mark";
export const MARK_SAVED_TEXT = "Mark saved.";
/** The text when the server sends an error code that has no text of its own. */
export const MARK_FALLBACK_TEXT = "The mark was not saved.";
/** The text when the client refuses a mark request before it leaves. */
export const MARK_INVALID_TEXT = "The mark is not valid.";
/** The text when a finding has no item hash, so marks are off for it. */
export const MARK_NO_HASH_TEXT = "The item has no hash, so marks are off.";

/** The error codes a mark request can get from the server (ADR 0045 D4). */
export type MarkErrorCode =
  | "item_unknown"
  | "item_changed"
  | "note_refused"
  | "marks_busy"
  | "log_unusable"
  | "log_full"
  | "rate_limited";

/** One fixed text per error code. They equal the server's own texts (cerberus_investigator/app.py). The server text is never shown. */
export const MARK_ERROR_TEXT: Record<MarkErrorCode, string> = {
  item_unknown: "That item is not in the list.",
  item_changed: "The item changed. Reload the list.",
  note_refused: "The note is over 200 characters or has control characters.",
  marks_busy: "A mark is being written.",
  log_unusable: "The decision log is not usable. Move the file and restart.",
  log_full: "The decision log is full. Move the file and restart.",
  rate_limited: "Too many marks. Wait a minute.",
};

/** The display of a current mark. It states that the mark is a record only (ADR 0045 D2). */
export function markDisplay(mark: "approved" | "rejected"): string {
  return `Owner mark: ${mark} (record only)`;
}

/** The scope of the list: the default scope, or the local-only scope (ADR 0043 D3). */
export function markScopeLabel(scope: FindingsList["scope"]): string {
  return scope === "generic" ? "scope: generic (local only)" : "scope: cerberus";
}
