// The command registry (card 21.20b): the name table, the lines, the filter and the hostile query.
import { expect, test } from "bun:test";
import {
  COMMAND_SPECS,
  commandLine,
  commandSpec,
  filterCommands,
  isBlockedWhileRunning,
  isKnownCommand,
  MAX_COMMAND_QUERY,
  normaliseCommandQuery,
  QUIT_WEB_TEXT,
  rawSlashArgument,
  slashArgument,
  slashName,
} from "./commands";

const names = (query: string) => filterCommands(query).map((spec) => spec.name);

test("the registry lists the terminal commands in order, then tools, export, retry, run, compare, tab, tabs, findings, policy, rules, import, templates and theme", () => {
  expect(COMMAND_SPECS.map((spec) => spec.name)).toEqual([
    "model",
    "sessions",
    "new",
    "delete",
    "cancel",
    "help",
    "quit",
    "status",
    "runs",
    "cost",
    "tools",
    "export",
    "retry",
    "run",
    "compare",
    "tab",
    "tabs",
    "findings",
    "policy",
    "rules",
    "import",
    "templates",
    "theme",
  ]);
});

test("model, compare, tab and theme take an argument, and only delete, export and retry need a session", () => {
  expect(COMMAND_SPECS.filter((spec) => spec.arg !== undefined).map((spec) => spec.name)).toEqual(["model", "compare", "tab", "theme"]);
  expect(COMMAND_SPECS.filter((spec) => spec.needsSession === true).map((spec) => spec.name)).toEqual(["delete", "export", "retry"]);
});

test("sessions, new and delete are refused while a turn runs, and no other command is", () => {
  expect(COMMAND_SPECS.filter((spec) => spec.blockedWhileRunning === true).map((spec) => spec.name)).toEqual([
    "sessions",
    "new",
    "delete",
    "export",
    "retry",
  ]);
  expect(isBlockedWhileRunning("delete")).toBe(true);
  expect(isBlockedWhileRunning("cancel")).toBe(false);
  expect(isBlockedWhileRunning("nope")).toBe(false);
});

test("the lines show the argument hint and the summary", () => {
  expect(commandLine(commandSpec("model")!)).toBe("/model <name>  choose the model for the next turn");
  expect(commandLine(commandSpec("help")!)).toBe("/help  show the keys and the commands");
  expect(commandLine(commandSpec("export")!)).toBe("/export  save this session as text");
  expect(commandLine(commandSpec("retry")!)).toBe("/retry  send the last turn again");
});

test("the names are known, the others are not", () => {
  expect(isKnownCommand("export")).toBe(true);
  expect(isKnownCommand("Export")).toBe(false);
  expect(isKnownCommand("")).toBe(false);
  expect(commandSpec("zzz")).toBeUndefined();
});

test("the fixed texts of the commands that show a notice", () => {
  expect(QUIT_WEB_TEXT).toBe("Quit is for the terminal client.");
});

test("slashName reads the name and drops the words after it", () => {
  expect(slashName("/model m-a")).toBe("model");
  expect(slashName("   /new")).toBe("new");
  expect(slashName("/")).toBe("");
  expect(slashName("hello /model")).toBeNull();
});

test("rawSlashArgument keeps a 12-digit run and a control character, and slashArgument cleans them", () => {
  expect(rawSlashArgument("/compare  abc123456789012def  ")).toBe("abc123456789012def");
  expect(slashArgument("/compare  abc123456789012def  ")).toBe("abc<ACCOUNT_ID>def");
  expect(rawSlashArgument("/compare a\u001bb")).toBe("a\u001bb");
  expect(rawSlashArgument("plain text")).toBe("");
});

test("slashArgument reads the text after the name, trimmed", () => {
  expect(slashArgument("/model  m-a  ")).toBe("m-a");
  expect(slashArgument("/model")).toBe("");
  expect(slashArgument("/new extra words")).toBe("extra words");
  expect(slashArgument("plain text")).toBe("");
});

test("an empty query lists every command", () => {
  expect(names("")).toEqual(COMMAND_SPECS.map((spec) => spec.name));
  expect(names("   ")).toHaveLength(COMMAND_SPECS.length);
});

test("the filter is case-insensitive and matches the name by prefix first, then inside it", () => {
  expect(names("RU")).toEqual(["runs", "run", "rules"]);
  expect(names("s")).toEqual(["sessions", "status", "runs", "cost", "tools", "tabs", "findings", "rules", "templates"]);
  expect(names("ca")).toEqual(["cancel"]);
  expect(names("ex")).toEqual(["export"]);
  expect(names("ew")).toEqual(["new"]);
  expect(names("fi")).toEqual(["findings"]);
  expect(names("po")).toEqual(["policy", "export", "import"]);
});

test("the summaries are not searched", () => {
  expect(names("aws")).toEqual([]);
  expect(names("turn")).toEqual([]);
});

test("a query with no match returns no command", () => {
  expect(names("zebra")).toEqual([]);
});

test("the query is trimmed, cut to 32 characters and lower-cased", () => {
  expect(normaliseCommandQuery("  Model ")).toBe("model");
  expect(normaliseCommandQuery("a".repeat(100))).toHaveLength(MAX_COMMAND_QUERY);
});

test("a hostile query stays text: escape codes, bidi marks, markup and a long text match nothing", () => {
  const hostile = [
    "\u001b[31mmodel",
    "‮ledom",
    "<img src=x onerror=alert(1)>",
    "model\u0000",
    "x".repeat(10_000),
  ];
  for (const query of hostile) {
    expect(normaliseCommandQuery(query)).not.toContain("\u001b");
    expect(normaliseCommandQuery(query)).not.toContain("‮");
    expect(normaliseCommandQuery(query).length).toBeLessThanOrEqual(MAX_COMMAND_QUERY);
  }
  expect(names("\u001b[31mmodel")).toEqual([]);
  expect(names("‮ledom")).toEqual([]);
  expect(names("<img src=x onerror=alert(1)>")).toEqual([]);
  expect(names("x".repeat(10_000))).toEqual([]);
});

test("the terminal-only /draft command is not in the shared registry, so the web has no /draft (ADR 0047 D3)", () => {
  expect(isKnownCommand("draft")).toBe(false);
  expect(COMMAND_SPECS.map((spec) => spec.name)).not.toContain("draft");
  expect(filterCommands("draft")).toEqual([]);
});
