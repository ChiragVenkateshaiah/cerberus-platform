// The run compare (card 21.20j, slice A). Pure functions over two RunView replies from
// GET /api/inv/sessions/{id}/run. Nothing here calls the API, and no UI code lives here. The compare is
// client only: rows pair by index (row 0 with row 0), and there is no server route for it (owner decision).
// Text from the server is cleaned as in run.ts, and a value the server does not list shows "?".
import type { RunView } from "./api-schema.gen";
import { RUN_NAME_CHARS } from "./run";
import { clean } from "./sanitize";
import { rawSlashArgument, slashName } from "./commands";

/** The text for a value that is not a listed enum value, or not a whole number. */
export const UNKNOWN_TEXT = "?";
/** The text for tokens_out and duration_ms, which are constants today and are never compared. */
export const TIMING_TEXT = "no timing";
/** The text for cost, which is a constant today and is never compared. */
export const COST_TEXT = "no cost";
export const NO_DIFFERENCES_TEXT = "No differences.";
export const DIFFERENCES_TEXT = "Differences found.";
export const USAGE_TEXT = "Use /compare <id> [id].";
export const BAD_ID_TEXT = "The session id is not valid.";
export const NO_OPEN_SESSION_TEXT = "Open a session first, or give two session ids.";
export const SAME_SESSION_TEXT = "Choose two different sessions. This is the same session twice.";
export const REPLY_MISMATCH_TEXT = "The reply is for another session. Nothing is compared.";

/** The fields that can differ between two steps. */
export type CompareField = "kind" | "name" | "status" | "stop_reason" | "tokens_in";
export const COMPARE_FIELDS: readonly CompareField[] = ["kind", "name", "status", "stop_reason", "tokens_in"];

/** One field that differs. Both values are the shown text, not the raw server value. */
export interface FieldChange {
  field: CompareField;
  left: string;
  right: string;
}

/** "both" pairs two steps. "left_only" and "right_only" are tail rows that the other side does not have. */
export type RowSide = "both" | "left_only" | "right_only";

export interface CompareRow {
  index: number;
  side: RowSide;
  changes: FieldChange[];
}

export interface CompareResult {
  /** True when every row pairs and no field differs. */
  identical: boolean;
  /** NO_DIFFERENCES_TEXT or DIFFERENCES_TEXT. */
  summary: string;
  /** True when either side is truncated. */
  truncated: boolean;
  timing: string;
  cost: string;
  rows: CompareRow[];
}

/** The result of parsing a /compare line: two ids to fetch, or a fixed notice and no fetch. */
export type CompareArgs = { kind: "compare"; left: string; right: string } | { kind: "notice"; text: string };

const SESSION_ID = /^[0-9a-f]{32}$/;
const KINDS: ReadonlySet<string> = new Set(["model_call", "tool_call"]);
const STATUSES: ReadonlySet<string> = new Set(["ok", "failed", "not_run"]);
const STOP_REASONS: ReadonlySet<string> = new Set([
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

/** The shown form of one step. Every field is text. */
interface StepView {
  kind: string;
  name: string;
  status: string;
  stop_reason: string;
  tokens_in: string;
}

/** A name as a step shows it: cleaned, one line, cut to RUN_NAME_CHARS. A name that is not text shows empty. */
function nameText(value: unknown): string {
  if (typeof value !== "string") return "";
  return [...clean(value).replace(/\s+/g, " ").trim()].slice(0, RUN_NAME_CHARS).join("");
}

/** An enum value as text, or "?" when the server does not list it. */
function enumText(value: unknown, allowed: ReadonlySet<string>): string {
  return typeof value === "string" && allowed.has(value) ? value : UNKNOWN_TEXT;
}

/** A count as text. A value that is not a number shows "?". A number is cut to a whole number in the safe range. */
function countText(value: unknown): string {
  if (typeof value !== "number" || Number.isNaN(value)) return UNKNOWN_TEXT;
  const whole = Math.trunc(value);
  return String(Math.min(Math.max(whole, 0), Number.MAX_SAFE_INTEGER));
}

function stepView(step: unknown): StepView {
  const s: Record<string, unknown> = typeof step === "object" && step !== null ? (step as Record<string, unknown>) : {};
  return {
    kind: enumText(s.kind, KINDS),
    name: nameText(s.name),
    status: enumText(s.status, STATUSES),
    stop_reason: enumText(s.stop_reason, STOP_REASONS),
    tokens_in: countText(s.tokens_in),
  };
}

/** The steps of a view as shown. A view whose steps are not a list has no steps. */
function stepsOf(view: RunView): StepView[] {
  const steps: unknown = view.steps;
  return Array.isArray(steps) ? steps.map(stepView) : [];
}

function changesOf(left: StepView, right: StepView): FieldChange[] {
  const out: FieldChange[] = [];
  for (const field of COMPARE_FIELDS) {
    if (left[field] !== right[field]) out.push({ field, left: left[field], right: right[field] });
  }
  return out;
}

/**
 * Compare two runs row by row. Row i pairs left step i with right step i. A longer side gives tail rows
 * that are flagged one-sided. The result does not change either input.
 */
export function compareRuns(left: RunView, right: RunView): CompareResult {
  const a = stepsOf(left);
  const b = stepsOf(right);
  const rows: CompareRow[] = [];
  const count = Math.max(a.length, b.length);
  for (let index = 0; index < count; index += 1) {
    const l = a[index];
    const r = b[index];
    if (l === undefined) rows.push({ index, side: "right_only", changes: [] });
    else if (r === undefined) rows.push({ index, side: "left_only", changes: [] });
    else rows.push({ index, side: "both", changes: changesOf(l, r) });
  }
  const identical = rows.every((row) => row.side === "both" && row.changes.length === 0);
  return {
    identical,
    summary: identical ? NO_DIFFERENCES_TEXT : DIFFERENCES_TEXT,
    truncated: left.truncated === true || right.truncated === true,
    timing: TIMING_TEXT,
    cost: COST_TEXT,
    rows,
  };
}

/**
 * The notice for a reply that is not for the session that was asked for, or null when the reply can be
 * compared. A reply with no session id, or with another one, is refused.
 */
export function replyMismatch(requestedId: string, reply: unknown): string | null {
  if (typeof reply !== "object" || reply === null) return REPLY_MISMATCH_TEXT;
  return (reply as { session_id?: unknown }).session_id === requestedId ? null : REPLY_MISMATCH_TEXT;
}

/**
 * Parse a "/compare <id> [id]" line. One id compares the open session (left) with that id. Two ids compare
 * the first with the second. Bad ids, the same id twice and a missing open session give a fixed notice.
 * Callers pass the uncleaned line. Each id is checked by its exact shape, and no notice shows the line.
 * Nothing is fetched here.
 */
export function parseCompareArgs(text: string, openSessionId: string | null | undefined): CompareArgs {
  const notice = (message: string): CompareArgs => ({ kind: "notice", text: message });
  if (slashName(text) !== "compare") return notice(USAGE_TEXT);
  const ids = rawSlashArgument(text)
    .split(/\s+/)
    .filter((part) => part !== "");
  if (ids.length === 0 || ids.length > 2) return notice(USAGE_TEXT);
  if (ids.length === 2) {
    const [left, right] = ids;
    if (left === undefined || right === undefined || !SESSION_ID.test(left)) return notice(BAD_ID_TEXT);
    if (!SESSION_ID.test(right)) return notice(BAD_ID_TEXT);
    if (left === right) return notice(SAME_SESSION_TEXT);
    return { kind: "compare", left, right };
  }
  const right = ids[0];
  if (right === undefined || !SESSION_ID.test(right)) return notice(BAD_ID_TEXT);
  if (typeof openSessionId !== "string" || !SESSION_ID.test(openSessionId)) return notice(NO_OPEN_SESSION_TEXT);
  if (openSessionId === right) return notice(SAME_SESSION_TEXT);
  return { kind: "compare", left: openSessionId, right };
}
