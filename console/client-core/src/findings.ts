// The text of the findings and reviews list (the read-only route of the console server). Each item shows its
// status AS RECORDED. No text here says "approved", and no text offers an action: the owner decided on
// 2026-12-22 that no approve or reject action exists yet. The text is cleaned, and a line holds no newline.
// No UI code lives here.
import type { FindingItem } from "./api-schema.gen";
import { markLine } from "./marks";
import { clean } from "./sanitize";

export const FINDINGS_HEADER = "Findings and reviews: recorded status, read only.";
export const FINDINGS_LOADING_TEXT = "Reading the findings. Escape closes.";
export const FINDINGS_FAILED_TEXT = "The findings could not be read.";
export const FINDINGS_EMPTY_TEXT = "No findings recorded.";
const NOT_RECORDED = "not recorded";

/** One cleaned line: no newline, so one item is one row. */
function oneLine(text: string): string {
  return clean(text).replace(/\n/g, " ");
}

/** The `finding` field as text: yes, no, or not recorded when the item has none. */
export function findingText(item: FindingItem): string {
  if (item.finding === true) return "yes";
  if (item.finding === false) return "no";
  return NOT_RECORDED;
}

/** One row of the list: kind, recorded status, finding, cited, subject, then the title. */
export function findingLine(item: FindingItem): string {
  const cited = item.cited === "" ? NOT_RECORDED : oneLine(item.cited);
  return oneLine(
    `${item.kind}  status: ${item.status}  finding: ${findingText(item)}  cited: ${cited}  subject: ${item.subject}  ${item.title}`,
  );
}

/** The detail of one item: the row, the id, one line per number, then the note, then the owner mark when one stands. Each entry is one cleaned line. */
export function findingDetail(item: FindingItem): string[] {
  const lines = [findingLine(item), `id: ${oneLine(item.id)}`];
  if (item.numbers.length === 0) lines.push(`numbers: ${NOT_RECORDED}`);
  for (const number of item.numbers) lines.push(`${oneLine(number.label)}: ${oneLine(number.value)}`);
  const note = clean(item.note);
  if (note === "") lines.push(`note: ${NOT_RECORDED}`);
  else for (const [index, part] of note.split("\n").entries()) lines.push(index === 0 ? `note: ${part}` : part);
  const mark = markLine(item);
  if (mark !== null) lines.push(`mark: ${mark}`);
  return lines;
}

/** The notice of the skipped files, shown only when some were skipped. */
export function skippedText(skipped: number): string {
  return `${skipped} files skipped`;
}

/** The notice of a list cut by the server: the rows shown and the total. */
export function truncatedText(shown: number, total: number): string {
  return `Showing ${shown} of ${total} findings.`;
}
