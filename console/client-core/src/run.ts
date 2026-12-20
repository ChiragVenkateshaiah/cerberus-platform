// The run timeline filter (card 21.20n, slice 1). Pure functions over the steps of one session from
// GET /api/inv/sessions/{id}/run. Nothing here calls the API. Step names are server text: a UI shows
// them through its safe text component only.
import type { RunStep } from "./api-schema.gen";
import { clean } from "./sanitize";

/** The longest tool name a step shows, in characters. The server cuts to the same bound. */
export const RUN_NAME_CHARS = 40;
/** The most steps one timeline holds. The server shows the same bound. */
export const MAX_RUN_STEPS = 100;

export type RunStatus = RunStep["status"];
export type RunStopReason = RunStep["stop_reason"];

/** A filter. An unset field matches every step. */
export interface RunFilter {
  status?: RunStatus;
  stopReason?: RunStopReason;
}

const STATUSES: ReadonlySet<string> = new Set<RunStatus>(["ok", "failed", "not_run"]);
const STOP_REASONS: ReadonlySet<string> = new Set<RunStopReason>([
  "tool_use",
  "end_turn",
  "model_unavailable",
  "tool_limit",
  "call_limit",
  "context_limit",
  "cancelled",
  "internal",
  "none",
]);

/** A name as a step shows it: printable ASCII, one line, cut. A name that is not text shows empty. */
function stepName(name: unknown): string {
  if (typeof name !== "string") return "";
  return [...clean(name).replace(/\s+/g, " ").trim()].slice(0, RUN_NAME_CHARS).join("");
}

/**
 * The steps that match the filter, in server order, at most MAX_RUN_STEPS. A value the server does
 * not list (a status or stop reason from another build) matches no step. Each returned step is a
 * copy with a cleaned name; the input is not changed.
 */
export function runTimeline(steps: readonly RunStep[], filter: RunFilter = {}): RunStep[] {
  if (filter.status !== undefined && !STATUSES.has(filter.status)) return [];
  if (filter.stopReason !== undefined && !STOP_REASONS.has(filter.stopReason)) return [];
  const out: RunStep[] = [];
  for (const step of steps) {
    if (out.length >= MAX_RUN_STEPS) break;
    if (filter.status !== undefined && step.status !== filter.status) continue;
    if (filter.stopReason !== undefined && step.stop_reason !== filter.stopReason) continue;
    out.push({ ...step, name: stepName(step.name) });
  }
  return out;
}
