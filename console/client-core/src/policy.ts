// The text of the read-only tool policy (card 21.20s, PR 1). The server sends the tools, the gated functions and the
// limits; this file turns them into rows for display. The AWS rows come from the live-read table, not from the server.
// Every text is fixed here or comes from the server as a fixed line. No text here offers an action or a change.
// No UI code lives here.
import type { PolicyLimits, PolicyView } from "./api-schema.gen";
import { AWS_COMMANDS } from "./api";
import { LIVE_READ_POLICY } from "./live-policy";
import { clean } from "./sanitize";

export const POLICY_TITLE = "Tool policy";
export const POLICY_HEADER = "Read only. Set in code, not here.";
export const POLICY_LOADING_TEXT = "Reading the tool policy. Escape closes.";
export const POLICY_FAILED_TEXT = "The tool policy could not be read.";
const ALLOWED = "allowed";
const NOT_ALLOWED = "not allowed";
const LIVE_REASON = "live, asks first, default No";
const RECORDED_REASON = "recorded";

/** One row of the policy as the screens show it. `limit` is set on tool rows only; other rows have "". */
export interface PolicyRowText {
  kind: "tool" | "aws" | "gated" | "mark";
  name: string;
  allowed: boolean;
  reason: string;
  limit: string;
}

/** A byte count as KiB when it is a whole number of KiB, else as bytes. */
export function sizeText(bytes: number): string {
  return Number.isInteger(bytes / 1024) ? `${bytes / 1024} KiB` : `${bytes} bytes`;
}

/** The one header line of the limits: the calls a turn, the result size, the tokens of a turn, and the session cap. */
export function policyLimitsText(limits: PolicyLimits): string {
  return [
    `${limits.calls_per_turn} calls a turn`,
    `${sizeText(limits.result_bytes)} a result`,
    `${limits.turn_result_tokens} tokens of tool output a turn`,
    `${limits.calls_per_session} model calls a session`,
    `${limits.arguments} arguments a call`,
    `${sizeText(limits.message_bytes)} a message`,
  ].join(", ");
}

/** The limit of a tool row: the calls a turn, then the result size, as "3 / 16 KiB". */
export function toolLimitText(limits: PolicyLimits): string {
  return `${limits.calls_per_turn} / ${sizeText(limits.result_bytes)}`;
}

/** One line for a row: kind, name, allowed or not, the limit when there is one, then the reason. */
export function policyLine(row: PolicyRowText): string {
  const allowed = row.allowed ? ALLOWED : NOT_ALLOWED;
  const limit = row.limit === "" ? "" : `  limit: ${row.limit}`;
  return clean(`${row.kind}  ${row.name}  ${allowed}${limit}  ${row.reason}`).replace(/\n/g, " ");
}

/**
 * The rows for display, in this order: the model tools, the AWS views (from the live-read table, one row per
 * command), the gated functions, then the owner mark. A row is never built from a file or a run; the server sends
 * only fixed text.
 */
export function policyRows(view: PolicyView): PolicyRowText[] {
  const tools: PolicyRowText[] = view.rows
    .filter((row) => row.kind === "tool")
    .map((row) => ({
      kind: "tool",
      name: clean(row.name),
      allowed: row.allowed,
      reason: clean(row.reason),
      limit: toolLimitText(view.limits),
    }));
  const aws: PolicyRowText[] = AWS_COMMANDS.map((command) => {
    const live = LIVE_READ_POLICY[command].live;
    return { kind: "aws", name: command, allowed: true, reason: live ? LIVE_REASON : RECORDED_REASON, limit: "" };
  });
  const gated: PolicyRowText[] = view.rows
    .filter((row) => row.kind === "gated")
    .map((row) => ({ kind: "gated", name: clean(row.name), allowed: row.allowed, reason: clean(row.reason), limit: "" }));
  const marks: PolicyRowText[] = view.rows
    .filter((row) => row.kind === "mark")
    .map((row) => ({ kind: "mark", name: clean(row.name), allowed: row.allowed, reason: clean(row.reason), limit: "" }));
  return [...tools, ...aws, ...gated, ...marks];
}
