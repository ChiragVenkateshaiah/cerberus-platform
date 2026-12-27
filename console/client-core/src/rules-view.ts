// The text of the read-only house rules view (ADR 0046 D7, slice S3). The server sends the file state, the reason, the
// hash, the masked text and the session label; this file turns them into lines for display. Every text is fixed here
// or comes from the server as data, and the data is cleaned. No text here offers a change. No UI code lives here.
import type { RulesView } from "./api-schema.gen";
import { clean } from "./sanitize";

export const RULES_TITLE = "House rules";
export const RULES_HEADER = "Read only. Edit the file in your own editor.";
export const RULES_LOADING_TEXT = "Reading the house rules. Escape closes.";
export const RULES_FAILED_TEXT = "The house rules could not be read.";
/** The text when the server has no rules route (the start flag is off). The server text is never shown. */
export const RULES_OFF_TEXT = "house rules are off (start the server with --house-rules)";
export const RULES_ABSENT_TEXT = "No house rules are in use.";
/** The labels of a session, as the server words them (ADR 0046 D5, D6). Any other label is shown as "unknown". */
const SESSION_LABELS: readonly string[] = ["absent", "present, sent", "present, not sent (no eval row)"];

/** The session label as a fixed word, or null when the server sent none (no turn yet, or no session). */
export function rulesSessionLabel(label: unknown): string | null {
  if (label === undefined) return null;
  return typeof label === "string" && SESSION_LABELS.includes(label) ? label : "unknown";
}

/** The lines above the text: the state, the reason when there is one, the hash and the session label when there is one. */
export function rulesHead(view: RulesView): string[] {
  const lines = [`state: ${view.state === "present" ? "present" : "absent"}`];
  if (view.reason !== undefined) lines.push(`reason: ${clean(String(view.reason))}`);
  lines.push(`sha256: ${clean(String(view.sha256))}`);
  const label = rulesSessionLabel(view.session?.label);
  if (label !== null) lines.push(`session: ${label}`);
  return lines;
}

/** The rows of the rules text, each cleaned to printable text. A file that is absent, or empty, has no row. */
export function rulesRows(view: RulesView): string[] {
  if (view.state !== "present" || view.text === "") return [];
  return clean(view.text).split("\n");
}

/**
 * The lines of the view, in this order: the state, the reason when there is one, the hash, the session label when
 * there is one, then the text. Each line is cleaned to printable text; a line break in the text starts a new line.
 */
export function rulesLines(view: RulesView): string[] {
  const lines = rulesHead(view);
  const rows = rulesRows(view);
  if (rows.length === 0) {
    lines.push(RULES_ABSENT_TEXT);
    return lines;
  }
  lines.push("text:");
  for (const line of rows) lines.push(`  ${line}`);
  return lines;
}
