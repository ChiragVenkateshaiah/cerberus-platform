// The status-line meters: the text of the token, model call, model cost and compaction meters. The TUI and
// the web client both show these strings, so the wording lives here once. A meter shows a number the server
// sent (ADR 0039 D4). The client computes no cost and no price (ADR 0039 D6). Plain text only: no colour.
import { clean } from "./sanitize";

/** The cells of the text bar of the token meter. */
export const METER_CELLS = 10;

/** A count the server sent as a whole number, clamped to 0..MAX_SAFE_INTEGER. Anything else is null (no value). */
export function countOf(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value)));
}

/**
 * "N of L tokens (estimate)", with a text bar and a percent when both numbers exist. A missing number shows "-",
 * so no value is never shown as 0.
 */
export function tokenMeterText(used: unknown, limit: unknown): string {
  const u = countOf(used);
  const l = countOf(limit);
  const head = `${u ?? "-"} of ${l ?? "-"} tokens (estimate)`;
  if (u === null || l === null || l === 0) return head;
  const percent = Math.min(100, Math.round((u / l) * 100));
  const filled = Math.round((percent / 100) * METER_CELLS);
  return `${head} [${"#".repeat(filled)}${"-".repeat(METER_CELLS - filled)}] ${percent}%`;
}

/** "model calls N of L". The limit is the server's per-session limit, passed in by the caller. */
export function callMeterText(calls: unknown, limit: number): string {
  return `model calls ${countOf(calls) ?? "-"} of ${limit}`;
}

/** The cost text the server sent for the selected model. "-" when the server sent none. */
export function costMeterText(cost: string | undefined): string {
  const text = cost === undefined ? "" : clean(cost);
  return `model cost: ${text === "" ? "-" : text}`;
}

/** The timeline line of a compaction: the number of older outputs the server dropped for one model call. */
export function compactionText(dropped: unknown): string {
  return `context compacted: ${countOf(dropped) ?? "-"} older outputs dropped`;
}
