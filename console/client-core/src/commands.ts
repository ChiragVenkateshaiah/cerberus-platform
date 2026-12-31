// The command registry (card 21.20b): one list of the slash commands, shared by the terminal client and the
// web console. Input that starts with "/" is a command and is never sent as a message. This file has the
// names, the summaries, the argument hints and the filter. No UI code lives here.
import { clean } from "./sanitize";

export interface CommandSpec {
  name: string;
  summary: string;
  /** The argument hint shown after the name, for example "<name>". Absent when the command takes no argument. */
  arg?: string;
  /** The command needs an open session. */
  needsSession?: boolean;
  /** A running turn refuses the command. */
  blockedWhileRunning?: boolean;
}

/** The commands in menu order (card 21.20b; export and retry in card 21.20c; compare in card 21.20j; tab and tabs in card 21.20k; findings (read only) before policy (card 21.20s), rules (read only, ADR 0046 D7) and import (card 21.20r), then templates; templates in card 21.20p; theme in card 21.20e, last). */
export const COMMAND_SPECS: readonly CommandSpec[] = [
  { name: "model", summary: "choose the model for the next turn", arg: "<name>" },
  { name: "sessions", summary: "open a stored session", blockedWhileRunning: true },
  { name: "new", summary: "start a new session", blockedWhileRunning: true },
  { name: "delete", summary: "delete this session", needsSession: true, blockedWhileRunning: true },
  { name: "cancel", summary: "cancel the running turn" },
  { name: "help", summary: "show the keys and the commands" },
  { name: "quit", summary: "quit the terminal client" },
  { name: "status", summary: "live AWS status, asks first" },
  { name: "runs", summary: "recorded AWS runs" },
  { name: "cost", summary: "recorded AWS cost" },
  { name: "tools", summary: "open or fold every tool block" },
  { name: "export", summary: "save this session as text", needsSession: true, blockedWhileRunning: true },
  { name: "retry", summary: "send the last turn again", needsSession: true, blockedWhileRunning: true },
  { name: "run", summary: "steps of this session, read only" },
  { name: "compare", summary: "compare the steps of two runs, read only", arg: "<id> [id]" },
  { name: "tab", summary: "open a new tab, close this tab, or show tab n", arg: "new|close|<n>" },
  { name: "tabs", summary: "list the open tabs and choose one" },
  { name: "findings", summary: "findings and reviews, recorded status, read only" },
  { name: "policy", summary: "tool limits and what is allowed, read only" },
  { name: "rules", summary: "house rules file and its session label, read only" },
  { name: "import", summary: "read an export file, read only", needsSession: false, blockedWhileRunning: false },
  { name: "templates", summary: "list the prompt templates; a template fills the draft" },
  { name: "theme", summary: "choose the colour theme, dark or light", arg: "<name>" },
];

/** The notice of /quit on the web console, which has no process to quit. */
export const QUIT_WEB_TEXT = "Quit is for the terminal client.";
/** The longest command filter query, in characters. */
export const MAX_COMMAND_QUERY = 32;

/** The spec of a command name, or undefined for an unknown name. */
export function commandSpec(name: string): CommandSpec | undefined {
  return COMMAND_SPECS.find((spec) => spec.name === name);
}

export function isKnownCommand(name: string): boolean {
  return commandSpec(name) !== undefined;
}

/** True when a running turn refuses the command. An unknown name is not refused here. */
export function isBlockedWhileRunning(name: string): boolean {
  return commandSpec(name)?.blockedWhileRunning === true;
}

/** One line for a menu or the help text: "/name  summary", with the argument hint after the name when there is one. */
export function commandLine(spec: CommandSpec): string {
  const hint = spec.arg === undefined ? "" : ` ${spec.arg}`;
  return `/${spec.name}${hint}  ${spec.summary}`;
}

/**
 * The command name of input that starts with "/" (after leading spaces), or null for other input.
 * A lone "/" gives "". Words after the name are not part of the name (see slashArgument).
 */
export function slashName(text: string): string | null {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("/")) return null;
  return trimmed.slice(1).split(/\s+/)[0] ?? "";
}

/**
 * The argument of a command line: the text after the name, trimmed and cleaned. Empty when there is none.
 * Callers cap the length in bytes (MAX_MESSAGE_BYTES) themselves.
 */
export function slashArgument(text: string): string {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("/")) return "";
  return clean(trimmed.slice(1).replace(/^\S*/, "")).trim();
}

/**
 * The same argument, not cleaned. Only /compare uses it: parseCompareArgs checks each id by its exact shape and no
 * notice shows the text. Every other command takes slashArgument, so a 12-digit run is masked in its argument.
 * Never show or store this text without that check.
 */
export function rawSlashArgument(text: string): string {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("/")) return "";
  return trimmed.slice(1).replace(/^\S*/, "").trim();
}

/** The filter query as the palette uses it: cleaned, trimmed, cut to 32 characters, lower case. */
export function normaliseCommandQuery(query: string): string {
  return [...clean(query).trim()].slice(0, MAX_COMMAND_QUERY).join("").toLowerCase();
}

/**
 * The commands whose name matches the query. An empty query returns all commands. A name that starts with
 * the query comes first, then the names that contain it. Only the names are searched, not the summaries.
 */
export function filterCommands(query: string): CommandSpec[] {
  const needle = normaliseCommandQuery(query);
  if (needle === "") return [...COMMAND_SPECS];
  const prefix = COMMAND_SPECS.filter((spec) => spec.name.startsWith(needle));
  const inside = COMMAND_SPECS.filter((spec) => !spec.name.startsWith(needle) && spec.name.includes(needle));
  return [...prefix, ...inside];
}
