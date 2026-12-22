// The run timeline filter (card 21.20n, slice 1). Pure functions over the steps of one session from
// GET /api/inv/sessions/{id}/run. Nothing here calls the API. Step names are server text: a UI shows
// them through its safe text component only.
import type { RunStep, RunView } from "./api-schema.gen";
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

/** The statuses the filter cycles through, in the order the server lists them. */
export const RUN_STATUSES: readonly RunStatus[] = ["ok", "failed", "not_run"];
/** The stop reasons the filter cycles through, in the order the server lists them. */
export const RUN_STOP_REASONS: readonly RunStopReason[] = [
  "tool_use",
  "end_turn",
  "model_unavailable",
  "tool_limit",
  "call_limit",
  "context_limit",
  "cancelled",
  "internal",
  "none",
];
const STATUSES: ReadonlySet<string> = new Set<string>(RUN_STATUSES);
const STOP_REASONS: ReadonlySet<string> = new Set<string>(RUN_STOP_REASONS);

/** The text of a filter that is not set. It matches every step. */
export const RUN_ANY_TEXT = "any";
/** The text of a step the server did not time (latency is not recorded for sessions yet). */
export const NO_TIMING_TEXT = "no timing";
/** The text of a session with no step yet. */
export const RUN_EMPTY_TEXT = "This session has no steps yet.";
/** The text of a filter that matches no step. */
export const RUN_NO_MATCH_TEXT = "No step matches the filter.";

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

/**
 * The next value of a filter field: unset, then each value in order, then unset again. A value the list
 * does not hold goes back to unset. The field cycles; it never sends a value of its own.
 */
export function nextFilterValue<T extends string>(values: readonly T[], current: T | undefined): T | undefined {
  if (current === undefined) return values[0];
  const at = values.indexOf(current);
  if (at < 0 || at === values.length - 1) return undefined;
  return values[at + 1];
}

/** The duration of a step: "120 ms" when the server timed it, else NO_TIMING_TEXT. */
export function runDuration(step: Pick<RunStep, "timed" | "duration_ms">): string {
  return step.timed ? `${step.duration_ms} ms` : NO_TIMING_TEXT;
}

/** The output tokens of a step: the count, or "-" when none was measured (0 and not timed). */
function outputText(step: Pick<RunStep, "timed" | "tokens_out">): string {
  return step.tokens_out === 0 && !step.timed ? "-" : String(step.tokens_out);
}

/** One step as one line of text: turn, kind, name, status, stop reason, tokens and time. The name is cleaned. */
export function runLine(step: RunStep): string {
  const tokens = `in ${step.tokens_in} out ${outputText(step)}`;
  return `${step.turn} ${step.kind} ${stepName(step.name)}  ${step.status}  ${step.stop_reason}  ${tokens}  ${runDuration(step)}`;
}

/** The header of a run: the step count, the turn count, and a note when the list is cut at the bound. */
export function runHeader(view: Pick<RunView, "total" | "turns" | "truncated">): string {
  const head = `${view.total} steps in ${view.turns} turns`;
  return view.truncated ? `${head}. Only the first ${MAX_RUN_STEPS} are listed.` : head;
}
