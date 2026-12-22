// Saved prompt templates (card 21.20p, slice S1): a fixed built-in list of prompts with `$` placeholders. A template
// is data. No file is read and no file is written (a save command is a gated file write, ADR 0043 D3). Expansion is
// plain text. The result fills the draft, and the user sends it with Enter like any message. The server applies its
// usual rules to the text: masking, delimiters, refs and the 4096-byte cap. The wording of a template is not a control:
// a model can ignore it. No UI code lives here.
import { MAX_MESSAGE_BYTES } from "./api";
import { COMMAND_SPECS, filterCommands, normaliseCommandQuery, type CommandSpec } from "./commands";
import { MAX_REFS, parseRefs } from "./refs";
import { clean } from "./sanitize";

/** The name of a template: a letter, then 1 to 23 letters, digits or hyphens (2 to 24 characters). */
export const NAME_PATTERN = /^[a-z][a-z0-9-]{1,23}$/;
/** The most templates the built-in list holds. */
export const MAX_TEMPLATES = 16;
/** The longest template body, in bytes. */
export const MAX_BODY_BYTES = 1024;

/** One argument: its hint, shown in a menu, and its kind. A `ref` argument must be one complete run reference. */
export interface TemplateArg {
  hint: string;
  kind: "text" | "ref";
}

/** One built-in template. The body holds `$1` to `$3` (the arguments), `$ARGUMENTS` (the rest) and `$$` (a literal $). */
export interface TemplateSpec {
  name: string;
  summary: string;
  args: readonly TemplateArg[];
  body: string;
}

/** A template row for a menu or the palette. The fields are cleaned text. */
export interface TemplateRow {
  kind: "template";
  name: string;
  hint: string;
  summary: string;
}

/** One menu entry: a built-in command, then a template. */
export type MenuEntry = (CommandSpec & { kind: "command" }) | TemplateRow;

/** The result of an expansion: the filled text, or a fixed notice that says why nothing was filled. */
export type ExpandResult = { ok: true; text: string } | { ok: false; notice: string };

/** A complete run reference: the FINISHED form of refs.ts (`@run:` and 32 lowercase hex digits, with an optional `#n`). */
const COMPLETE_REF = /^@run:[0-9a-f]{32}(?:#[1-9][0-9]{0,2})?$/;
/** A placeholder: `$$`, `$ARGUMENTS`, or `$1` to `$3`. Any other `$` is literal text. */
const PLACEHOLDER = /\$(\$|ARGUMENTS|[1-3])/g;

/** The built-in templates, in the order of the menu. Each body is wording only. */
export const TEMPLATE_SPECS: readonly TemplateSpec[] = [
  {
    name: "last-run",
    summary: "what changed in the latest recorded run",
    args: [],
    body: "Use the runs tool to find the latest recorded run. Then use the run tool on it. Say what changed: the step names, their statuses and the counts. Give names, statuses and counts only.",
  },
  {
    name: "why-failed",
    summary: "which step failed in a run, and why",
    args: [{ hint: "@run:<id>[#n]", kind: "ref" }],
    body: "Use the run tool on $1. Say which step failed and why. Cite the step number and the recorded reason. If no step failed, say so.",
  },
  {
    name: "explain-step",
    summary: "explain one step of a run in plain words",
    args: [{ hint: "@run:<id>[#n]", kind: "ref" }],
    body: "Use the run tool on $1. Explain the step it names in plain words. Say what its recorded status means. Add no fact that the tool did not return.",
  },
  {
    name: "compare-runs",
    summary: "compare the steps of two runs",
    args: [
      { hint: "@run:<id>[#n]", kind: "ref" },
      { hint: "@run:<id>[#n]", kind: "ref" },
    ],
    body: "Use the run tool on $1 and on $2. Compare the steps one by one. Name each step whose status, count or duration differs. Do not list steps that match.",
  },
  {
    name: "summarise",
    summary: "summarise this session in five lines",
    args: [],
    body: "Summarise this session in five lines: what was asked, which tools ran, what was found, and what is still open. Use only what this session holds. Mark any point you are not sure of.",
  },
  {
    name: "slo-dq",
    summary: "check the SLO and data-quality status",
    args: [],
    body: "Use the slo tool and the dq tool. Say which SLO targets are met and which are not. Say which data-quality checks pass and which fail. Quote the numbers the tools return.",
  },
  {
    name: "cost-recent",
    summary: "recorded cost by day, totals only",
    args: [],
    body: "Use the cost tool. Give the total recorded cost for each day, then one overall total. Give totals only, with no per-call detail.",
  },
];

const BY_NAME = new Map<string, TemplateSpec>(TEMPLATE_SPECS.map((spec) => [spec.name, spec]));

/** The notice of a name with no template. The text is fixed: it never shows the typed name. */
export const NO_SUCH_TEMPLATE_TEXT = "No such template.";
/** The notice of an argument that is not one complete run reference. The typed text is not shown. */
export const BAD_REF_ARG_TEXT = "A run argument must be one complete reference: @run:, 32 lower-case hex digits, then an optional #n.";
/** The notice of a filled template over the message limit. The text is never cut. */
export const TOO_LONG_TEMPLATE_TEXT = `The filled template is over ${MAX_MESSAGE_BYTES} bytes. Use shorter arguments.`;
/** The notice of a filled template with a fourth distinct run reference. */
export const TOO_MANY_REFS_TEMPLATE_TEXT = `A message holds at most ${MAX_REFS} run references. Use fewer.`;
/** The notice of a filled template with no text. */
export const EMPTY_TEMPLATE_TEXT = "The filled template is empty.";

/** True for a name that a built-in command or the template command already uses. */
export function isReservedName(name: string): boolean {
  return name === "template" || name === "templates" || COMMAND_SPECS.some((spec) => spec.name === name);
}

/** The template with this name, or undefined. A `Map` lookup, so a name such as `__proto__` is an unknown name. */
export function findTemplate(name: string): TemplateSpec | undefined {
  return typeof name === "string" ? BY_NAME.get(name) : undefined;
}

/** True when the body uses `$ARGUMENTS`: the template then takes one or more words, and the rest is the text. */
function usesRest(spec: TemplateSpec): boolean {
  return spec.body.includes("$ARGUMENTS");
}

/** The argument text as words: cleaned, trimmed, split on white space. No quoting in v1. */
function splitWords(argText: string): string[] {
  const cleaned = clean(argText).trim();
  return cleaned === "" ? [] : cleaned.split(/\s+/);
}

/** The fixed usage notice of a template: its name and its argument hints. The typed text is not shown. */
function usageText(spec: TemplateSpec): string {
  if (usesRest(spec)) return `/${spec.name} needs at least one word: ${spec.args.map((arg) => arg.hint).join(" ")}.`;
  if (spec.args.length === 0) return `/${spec.name} takes no argument.`;
  const count = spec.args.length === 1 ? "1 argument" : `${spec.args.length} arguments`;
  return `/${spec.name} takes ${count}: ${spec.args.map((arg) => arg.hint).join(" ")}.`;
}

function refuse(notice: string): ExpandResult {
  return { ok: false, notice };
}

/**
 * Fill one template spec with the argument text. A wrong word count, a bad ref argument, a result over 4096 bytes
 * and a fourth distinct ref are refused with a fixed notice, and nothing is filled. The result is cleaned after the
 * fill. Placeholders are expanded in one pass, so an argument that holds `$2` stays literal.
 */
export function expandSpec(spec: TemplateSpec, argText: string): ExpandResult {
  const words = splitWords(argText);
  const rest = usesRest(spec);
  if (rest ? words.length === 0 : words.length !== spec.args.length) return refuse(usageText(spec));
  for (const [index, arg] of spec.args.entries()) {
    if (arg.kind === "ref" && !COMPLETE_REF.test(words[index] ?? "")) return refuse(BAD_REF_ARG_TEXT);
  }
  const restText = words.join(" ");
  const filled = spec.body.replace(PLACEHOLDER, (_all: string, token: string) => {
    if (token === "$") return "$";
    if (token === "ARGUMENTS") return restText;
    return words[Number(token) - 1] ?? "";
  });
  const text = clean(filled);
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes === 0) return refuse(EMPTY_TEMPLATE_TEXT);
  if (bytes > MAX_MESSAGE_BYTES) return refuse(TOO_LONG_TEMPLATE_TEXT);
  if (parseRefs(text).tooMany) return refuse(TOO_MANY_REFS_TEMPLATE_TEXT);
  return { ok: true, text };
}

/** Fill the template with this name. An unknown name gives the fixed notice. */
export function expandTemplate(name: string, argText: string): ExpandResult {
  const spec = findTemplate(name);
  if (spec === undefined) return refuse(NO_SUCH_TEMPLATE_TEXT);
  return expandSpec(spec, typeof argText === "string" ? argText : "");
}

/**
 * The template rows whose name matches the query, for a menu or the palette. The filter is the one of the commands: an
 * empty query gives all of them, a name that starts with the query comes first, then the names that contain it.
 */
export function templateRows(query: string): TemplateRow[] {
  const needle = normaliseCommandQuery(typeof query === "string" ? query : "");
  const specs =
    needle === ""
      ? [...TEMPLATE_SPECS]
      : [
          ...TEMPLATE_SPECS.filter((spec) => spec.name.startsWith(needle)),
          ...TEMPLATE_SPECS.filter((spec) => !spec.name.startsWith(needle) && spec.name.includes(needle)),
        ];
  return specs.map((spec) => ({
    kind: "template" as const,
    name: clean(spec.name),
    hint: clean(spec.args.map((arg) => arg.hint).join(" ")),
    summary: clean(spec.summary),
  }));
}

/** The menu for a query: the built-in commands that match (filterCommands), then the templates that match. */
export function menuEntries(query: string): MenuEntry[] {
  const commands: MenuEntry[] = filterCommands(query).map((spec) => ({ ...spec, kind: "command" as const }));
  return [...commands, ...templateRows(query)];
}
