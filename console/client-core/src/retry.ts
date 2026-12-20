// The retry of the last turn (card 21.20c). The text comes from the timeline the client holds: the full text
// of the last message sent in this session. An opened stored session has an empty timeline, so its text comes
// from the history tail (lastUserFromHistory in export.ts). The history text is masked by the server.
import type { TimelineEntry } from "./reducer";

/** The notice of /retry when the open session has no message to send again. */
export const NO_RETRY_TEXT = "No message to send again. Send a message first.";
/** The notice of /retry when the text was cut by the server, so it is never sent cut. */
export const TOO_LONG_TO_RETRY = "Message too long to retry.";
/** The notice of /retry when the text is the stored, masked copy from the server history. */
export const SENT_STORED_TEXT = "Sent the stored (masked) text of the last message.";
/** The marker the server adds to a text it cut (sanitize.py TRUNCATED). */
const CUT_MARKER = "(truncated)";

/** The text of the newest user message in the timeline, or null when the timeline has none. */
export function lastUserText(timeline: readonly TimelineEntry[]): string | null {
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const entry = timeline[i];
    if (entry?.kind === "user") return entry.text;
  }
  return null;
}

/** True when a text from the history was cut by the server: it ends with the cut marker. */
export function isServerCut(text: string): boolean {
  return text.endsWith(CUT_MARKER) || text.includes(`\n${CUT_MARKER}`);
}
