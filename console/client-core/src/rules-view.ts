// The text of the read-only house rules view (ADR 0046 D7, card 21.20m, slice S4). The server sends the state, the hash,
// the masked text and the session's recorded label and hash; this file turns them into lines and rows for display.
// Every text is fixed here or comes from the server as data. No text here offers an action or a change: there is no editor.
// No UI code lives here.
import type { RulesView } from "./api-schema.gen";

export const RULES_TITLE = "House rules";
export const RULES_HEADER = "Read only. Edit the file in your own editor. Only a new session reads an edit.";
export const RULES_LOADING_TEXT = "Reading the house rules. Escape closes.";
export const RULES_FAILED_TEXT = "The house rules could not be read.";
/** The fixed text when the server has no house rules route (the start flag is off). */
export const RULES_OFF_TEXT = "house rules are off (start the server with --house-rules)";
export const RULES_NO_SESSION_TEXT = "No session open. A session records its own label and hash.";

/** The lines above the text: the state, the hash, the reason when there is one, and the session's record. */
export function rulesLines(view: RulesView, session: boolean): string[] {
  const lines = [`State: ${view.state}`, `Hash: ${view.sha256}`];
  if (view.reason !== undefined) lines.push(`Reason: ${view.reason}`);
  if (!session) {
    lines.push(RULES_NO_SESSION_TEXT);
  } else {
    lines.push(`Session label: ${view.session.label ?? "none recorded"}`);
    lines.push(`Session hash: ${view.session.sha256 ?? "none recorded"}`);
  }
  return lines;
}

/** The rows of the view: one row per line of the masked text. An empty text has no row. */
export function rulesRows(view: RulesView): string[] {
  return view.text === "" ? [] : view.text.split("\n");
}
