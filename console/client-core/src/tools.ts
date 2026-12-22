// The tool blocks (card 21.20d): one block per tool call, pairing the call with its result by call id.
// Pure functions over the timeline, so the web console and the terminal client show the same header.
// Every text here is server text as data: a UI shows it through its safe text component only.
import type { TimelineEntry } from "./reducer";

/** The longest tool name a header shows, in characters. A longer name is cut. */
export const TOOL_NAME_CHARS = 40;

export interface ToolPairs {
  /** The result that belongs to a call: it has the same call id and comes after the call. */
  resultFor(call: TimelineEntry): TimelineEntry | undefined;
  /** True when a result has no call before it, so it shows as a block of its own. */
  isStandalone(result: TimelineEntry): boolean;
}

/** Pair the tool entries of a timeline by call id. The timeline is in seq order, so the newest entry of an id wins. */
export function toolPairs(timeline: readonly TimelineEntry[]): ToolPairs {
  const calls = new Map<string, TimelineEntry>();
  const results = new Map<string, TimelineEntry>();
  for (const entry of timeline) {
    if (entry.callId === undefined) continue;
    if (entry.kind === "tool_call") calls.set(entry.callId, entry);
    else if (entry.kind === "tool_result") results.set(entry.callId, entry);
  }
  return {
    resultFor(call) {
      const result = call.callId === undefined ? undefined : results.get(call.callId);
      return result !== undefined && call.callId !== undefined && result.seq > call.seq ? result : undefined;
    },
    isStandalone(result) {
      const call = result.callId === undefined ? undefined : calls.get(result.callId);
      return call === undefined || call.seq > result.seq;
    },
  };
}

export interface ToolHeader {
  /** The tool name, cut to TOOL_NAME_CHARS characters. Server text. */
  name: string;
  status: "running" | "ok" | "failed";
  /** A failed block is open by default. */
  failed: boolean;
  /** "seen in 12 ms", "time n/a", or undefined while the call has no result yet. Fixed texts and numbers only. */
  time: string | undefined;
}

/** The header of a block from its call and its result. Either may be missing. */
export function toolHeader(call: TimelineEntry | undefined, result: TimelineEntry | undefined): ToolHeader {
  const name = [...(result?.name ?? call?.name ?? "")].slice(0, TOOL_NAME_CHARS).join("");
  if (result === undefined) return { name, status: "running", failed: false, time: undefined };
  const failed = result.ok !== true;
  const time = result.ms === undefined ? "time n/a" : `seen in ${result.ms} ms`;
  return { name, status: failed ? "failed" : "ok", failed, time };
}
