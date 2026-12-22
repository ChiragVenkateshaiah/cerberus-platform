// The saved prompt templates (card 21.20p, slice S1): the name rule, the body lint, the golden fills, the argument
// edge cases, the 4096-byte edge, a seeded fuzz, hostile names, the parity with a typed ref, and the menu order.
import { expect, test } from "bun:test";
import { MAX_MESSAGE_BYTES } from "./api";
import { COMMAND_SPECS, filterCommands } from "./commands";
import {
  BAD_REF_ARG_TEXT,
  EMPTY_TEMPLATE_TEXT,
  expandSpec,
  expandTemplate,
  findTemplate,
  isReservedName,
  MAX_BODY_BYTES,
  MAX_TEMPLATES,
  menuEntries,
  NAME_PATTERN,
  NO_SUCH_TEMPLATE_TEXT,
  TEMPLATE_SPECS,
  TOO_LONG_TEMPLATE_TEXT,
  TOO_MANY_REFS_TEMPLATE_TEXT,
  templateRows,
  type ExpandResult,
  type TemplateSpec,
} from "./templates";
import { parseRefs } from "./refs";
import { clean } from "./sanitize";

const ID = "0123456789abcdef0123456789abcdef";
const ID2 = "fedcba9876543210fedcba9876543210";
const REF = `@run:${ID}`;
const REF2 = `@run:${ID2}`;

/** The notices of the templates. A usage notice is built from the template name and its hints. */
const FIXED_NOTICES = [
  NO_SUCH_TEMPLATE_TEXT,
  BAD_REF_ARG_TEXT,
  TOO_LONG_TEMPLATE_TEXT,
  TOO_MANY_REFS_TEMPLATE_TEXT,
  EMPTY_TEMPLATE_TEXT,
];

const text = (result: ExpandResult): string => {
  if (!result.ok) throw new Error(`expected a filled template, got: ${result.notice}`);
  return result.text;
};

const notice = (result: ExpandResult): string => {
  if (result.ok) throw new Error(`expected a notice, got: ${result.text}`);
  return result.notice;
};

/** A test spec with text arguments. Only for the edge cases: it is never a built-in. */
const custom = (body: string, args: { hint: string; kind: "text" | "ref" }[] = []): TemplateSpec => ({
  name: "custom",
  summary: "test",
  args,
  body,
});

/** The placeholders of a body, as the lint reads them. */
const placeholders = (body: string) => [...body.matchAll(/\$(\$|ARGUMENTS|[1-3])/g)];

test("every template name follows the name rule and no built-in command name", () => {
  for (const spec of TEMPLATE_SPECS) {
    expect(NAME_PATTERN.test(spec.name)).toBe(true);
    expect(isReservedName(spec.name)).toBe(false);
  }
  for (const name of ["ab", "a-b", "a" + "b".repeat(23), "last-run"]) expect(NAME_PATTERN.test(name)).toBe(true);
  for (const name of ["a", "1ab", "Ab", "a_b", "a" + "b".repeat(24), "ｌａｓｔ", "", "ab ", "/ab", "a\u0000b"]) {
    expect({ name, ok: NAME_PATTERN.test(name) }).toEqual({ name, ok: false });
  }
});

test("a clash loop: no built-in command name is a template name, and template and templates are reserved", () => {
  for (const command of COMMAND_SPECS) {
    expect(findTemplate(command.name)).toBeUndefined();
    expect(TEMPLATE_SPECS.some((spec) => spec.name === command.name)).toBe(false);
    expect(isReservedName(command.name)).toBe(true);
  }
  expect(isReservedName("template")).toBe(true);
  expect(isReservedName("templates")).toBe(true);
  expect(isReservedName("last-run")).toBe(false);
});

test("the list holds seven templates, at most the cap, with unique names", () => {
  expect(TEMPLATE_SPECS.map((spec) => spec.name)).toEqual([
    "last-run",
    "why-failed",
    "explain-step",
    "compare-runs",
    "summarise",
    "slo-dq",
    "cost-recent",
  ]);
  expect(TEMPLATE_SPECS.length).toBeLessThanOrEqual(MAX_TEMPLATES);
  expect(new Set(TEMPLATE_SPECS.map((spec) => spec.name)).size).toBe(TEMPLATE_SPECS.length);
});

test("body lint over the built-ins: size, first character, no control or bidi text, placeholder positions", () => {
  for (const spec of TEMPLATE_SPECS) {
    const bytes = new TextEncoder().encode(spec.body).byteLength;
    expect(bytes).toBeLessThanOrEqual(250);
    expect(bytes).toBeLessThanOrEqual(MAX_BODY_BYTES);
    expect(spec.body.startsWith("/") || spec.body.startsWith("$")).toBe(false);
    // clean() keeps printable ASCII and newline only, so a body equal to clean(body) has no control or bidi text.
    expect(clean(spec.body)).toBe(spec.body);
    for (const match of placeholders(spec.body)) {
      const at = match.index ?? 0;
      expect(at === 0 || /\s/.test(spec.body[at - 1] ?? "")).toBe(true);
    }
    const used = placeholders(spec.body).map((match) => match[1]);
    if (used.includes("ARGUMENTS")) {
      expect(spec.args.length).toBe(1);
      expect(spec.args[0]?.kind).toBe("text");
    } else {
      for (const token of used) expect(Number(token)).toBeLessThanOrEqual(spec.args.length);
      for (let index = 1; index <= spec.args.length; index += 1) expect(used).toContain(String(index));
    }
  }
});

test("golden fills of the seven built-ins", () => {
  expect(expandTemplate("last-run", "")).toEqual({
    ok: true,
    text: "Use the runs tool to find the latest recorded run. Then use the run tool on it. Say what changed: the step names, their statuses and the counts. Give names, statuses and counts only.",
  });
  expect(expandTemplate("why-failed", REF)).toEqual({
    ok: true,
    text: `Use the run tool on ${REF}. Say which step failed and why. Cite the step number and the recorded reason. If no step failed, say so.`,
  });
  expect(expandTemplate("explain-step", `${REF}#2`)).toEqual({
    ok: true,
    text: `Use the run tool on ${REF}#2. Explain the step it names in plain words. Say what its recorded status means. Add no fact that the tool did not return.`,
  });
  expect(expandTemplate("compare-runs", `${REF} ${REF2}#1`)).toEqual({
    ok: true,
    text: `Use the run tool on ${REF} and on ${REF2}#1. Compare the steps one by one. Name each step whose status, count or duration differs. Do not list steps that match.`,
  });
  expect(expandTemplate("summarise", "")).toEqual({
    ok: true,
    text: "Summarise this session in five lines: what was asked, which tools ran, what was found, and what is still open. Use only what this session holds. Mark any point you are not sure of.",
  });
  expect(expandTemplate("slo-dq", "")).toEqual({
    ok: true,
    text: "Use the slo tool and the dq tool. Say which SLO targets are met and which are not. Say which data-quality checks pass and which fail. Quote the numbers the tools return.",
  });
  expect(expandTemplate("cost-recent", "")).toEqual({
    ok: true,
    text: "Use the cost tool. Give the total recorded cost for each day, then one overall total. Give totals only, with no per-call detail.",
  });
});

test("zero arguments: a no-argument template takes none, and a stray word is refused", () => {
  expect(text(expandTemplate("summarise", "   "))).toMatch(/^Summarise this session/);
  expect(notice(expandTemplate("last-run", "x"))).toBe("/last-run takes no argument.");
});

test("too few and too many arguments give the usage notice, and nothing is filled", () => {
  const usage = "/why-failed takes 1 argument: @run:<id>[#n].";
  expect(notice(expandTemplate("why-failed", ""))).toBe(usage);
  expect(notice(expandTemplate("why-failed", "   "))).toBe(usage);
  expect(notice(expandTemplate("why-failed", `${REF} ${REF2}`))).toBe(usage);
  expect(notice(expandTemplate("compare-runs", REF))).toBe("/compare-runs takes 2 arguments: @run:<id>[#n] @run:<id>[#n].");
});

test("a placeholder that holds another placeholder stays literal: one pass only", () => {
  const spec = custom("[$1] [$2]", [
    { hint: "a", kind: "text" },
    { hint: "b", kind: "text" },
  ]);
  expect(text(expandSpec(spec, "$2 b"))).toBe("[$2] [b]");
  expect(text(expandSpec(spec, "$1 $3"))).toBe("[$1] [$3]");
});

test("$$ is a literal dollar, $9 and an unknown $x are literal text", () => {
  const spec = custom("a $$ b $1 $9 $x", [{ hint: "a", kind: "text" }]);
  expect(text(expandSpec(spec, "x"))).toBe("a $ b x $9 $x");
  expect(text(expandSpec(custom("$$1 $1"), ""))).toBe("$1 ");
});

test("a rest placeholder needs at least one word, and joins the words with one space", () => {
  const spec = custom("ask: $ARGUMENTS", [{ hint: "<text>", kind: "text" }]);
  expect(notice(expandSpec(spec, "   "))).toBe("/custom needs at least one word: <text>.");
  expect(text(expandSpec(spec, "  one   two\tthree  "))).toBe("ask: one two three");
});

test("a bad ref argument is refused: uppercase, cut, a step of zero, a step of four digits, a bidi mark", () => {
  const bad = [
    `@run:${ID.toUpperCase()}`,
    `@run:${ID.slice(0, 20)}`,
    `${REF}#0`,
    `${REF}#1000`,
    `${REF}x`,
    `run:${ID}`,
    `@run:${ID}‮`,
    "notaref",
  ];
  for (const arg of bad) expect(notice(expandTemplate("why-failed", arg))).toBe(BAD_REF_ARG_TEXT);
  expect(text(expandTemplate("why-failed", `${REF}#999`))).toContain(`${REF}#999.`);
});

test("a fourth distinct ref is refused, and three distinct refs are sent; a repeated ref counts once", () => {
  const spec = custom("refs: $ARGUMENTS");
  const ref3 = `@run:${"1".repeat(32)}`;
  const ref4 = `@run:${"2".repeat(32)}`;
  expect(text(expandSpec(spec, `${REF} ${REF2} ${ref3}`))).toBe(`refs: ${REF} ${REF2} ${ref3}`);
  expect(notice(expandSpec(spec, `${REF} ${REF2} ${ref3} ${ref4}`))).toBe(TOO_MANY_REFS_TEMPLATE_TEXT);
  expect(text(expandSpec(spec, `${REF} ${REF} ${REF} ${REF2} ${REF2}`))).toContain(REF2);
});

test("the 4096-byte edge: an exact fit passes, one byte over is refused, and nothing is cut", () => {
  const spec = custom("$1", [{ hint: "x", kind: "text" }]);
  const exact = "a".repeat(MAX_MESSAGE_BYTES);
  expect(text(expandSpec(spec, exact))).toHaveLength(MAX_MESSAGE_BYTES);
  expect(notice(expandSpec(spec, `${exact}a`))).toBe(TOO_LONG_TEMPLATE_TEXT);
});

test("clean runs after the fill, so the account mask shows in the result", () => {
  const spec = custom("$1", [{ hint: "x", kind: "text" }]);
  const fill = text(expandSpec(spec, "arn:aws:s3:::123456789012x"));
  expect(fill).toBe("arn:aws:s3:::<ACCOUNT_ID>x");
  expect(new TextEncoder().encode(fill).byteLength).toBe(fill.length);
});

test("control, bidi and multibyte characters in an argument become one printable character each", () => {
  const spec = custom("[$1]", [{ hint: "x", kind: "text" }]);
  expect(text(expandSpec(spec, "a‮b\u0007c"))).toBe("[a?b?c]");
  const multi = text(expandSpec(spec, "café名"));
  expect(multi).toBe("[caf??]");
  expect(new TextEncoder().encode(multi).byteLength).toBe(multi.length);
  expect(notice(expandTemplate("why-failed", `${REF}\u0007`))).toBe(BAD_REF_ARG_TEXT);
});

test("an empty result is refused", () => {
  expect(notice(expandSpec(custom(""), ""))).toBe(EMPTY_TEMPLATE_TEXT);
});

test("a seeded fuzz of placeholder soup never throws, stays within the cap, and fills in one pass", () => {
  let seed = 20261222;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pieces = ["$", "$$", "$1", "$2", "$3", "$9", "$x", "$ARGUMENTS", " ", "\t", "\n", "@run:", ID, "#1", "#0", "é", "‮", "\u0000", "a", "-", "/", `${REF}#2`];
  const wordPieces = pieces.filter((piece) => !/\s/.test(piece));
  const soup = (alphabet: string[], max: number, min = 0) => {
    let out = "";
    const count = min + Math.floor(random() * max);
    for (let i = 0; i < count; i += 1) out += alphabet[Math.floor(random() * alphabet.length)] ?? "";
    return out;
  };
  const pair = custom("[$1|$2]", [
    { hint: "a", kind: "text" },
    { hint: "b", kind: "text" },
  ]);
  for (let round = 0; round < 400; round += 1) {
    const argText = soup(pieces, 12);
    for (const spec of TEMPLATE_SPECS) {
      const result = expandSpec(spec, argText);
      if (result.ok) {
        const bytes = new TextEncoder().encode(result.text).byteLength;
        expect(bytes).toBeGreaterThanOrEqual(1);
        expect(bytes).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
      } else {
        expect(FIXED_NOTICES.includes(result.notice) || /^\/[a-z-]+ (takes|needs) /.test(result.notice)).toBe(true);
      }
    }
    const first = soup(wordPieces, 6, 1);
    const second = soup(wordPieces, 6, 1);
    const filled = expandSpec(pair, `${first} ${second}`);
    expect(text(filled)).toBe(clean(`[${clean(first)}|${clean(second)}]`));
  }
});

test("hostile names are unknown names: a prototype key, a 10k name, fullwidth letters, and a capital", () => {
  const hostile = ["__proto__", "constructor", "toString", "hasOwnProperty", "a".repeat(10_000), "ｌａｓｔ-ｒｕｎ", "Last-run", "last run", ""];
  for (const name of hostile) {
    expect(findTemplate(name)).toBeUndefined();
    expect(expandTemplate(name, "")).toEqual({ ok: false, notice: NO_SUCH_TEMPLATE_TEXT });
    expect(() => templateRows(name)).not.toThrow();
    expect(() => menuEntries(name)).not.toThrow();
  }
  expect(templateRows("__proto__")).toEqual([]);
  expect(templateRows("constructor")).toEqual([]);
  expect(findTemplate("Last-run")).toBeUndefined();
});

test("a parity test: the filled text parses to the same refs as the same text typed by hand", () => {
  const filled = text(expandTemplate("compare-runs", `${REF} ${REF2}#1`));
  const typed = `Use the run tool on ${REF} and on ${REF2}#1. Compare the steps one by one. Name each step whose status, count or duration differs. Do not list steps that match.`;
  expect(filled).toBe(typed);
  expect(parseRefs(filled)).toEqual(parseRefs(typed));
  expect(parseRefs(filled).refs).toEqual([
    { id: ID, n: null },
    { id: ID2, n: 1 },
  ]);
  const why = text(expandTemplate("why-failed", `${REF}#3`));
  expect(parseRefs(why).refs).toEqual([{ id: ID, n: 3 }]);
});

test("the menu: theme is still last, templates is right before it, and the rows keep the name rule", () => {
  expect(COMMAND_SPECS.at(-1)?.name).toBe("theme");
  expect(COMMAND_SPECS.at(-2)?.name).toBe("templates");
  expect(COMMAND_SPECS.at(-2)?.arg).toBeUndefined();
  const entries = menuEntries("");
  expect(entries.slice(0, COMMAND_SPECS.length).every((entry) => entry.kind === "command")).toBe(true);
  expect(entries.slice(COMMAND_SPECS.length).every((entry) => entry.kind === "template")).toBe(true);
  expect(entries).toHaveLength(COMMAND_SPECS.length + TEMPLATE_SPECS.length);
  expect(menuEntries("last").map((entry) => entry.name)).toEqual(["last-run"]);
  expect(templateRows("run").map((row) => row.name)).toEqual(["last-run", "compare-runs"]);
  expect(templateRows("RUN").map((row) => row.name)).toEqual(["last-run", "compare-runs"]);
  expect(menuEntries("templates").map((entry) => entry.name)).toEqual(["templates"]);
  expect(filterCommands("templates").map((spec) => spec.name)).toEqual(["templates"]);
  for (const row of templateRows("")) {
    expect(NAME_PATTERN.test(row.name)).toBe(true);
    expect(row.summary).toBe(clean(row.summary));
    expect(row.hint).toBe(clean(row.hint));
  }
});

test("the hint of a template row is the argument hints, and a no-argument template has an empty hint", () => {
  expect(templateRows("last-run")[0]?.hint).toBe("");
  expect(templateRows("compare-runs")[0]?.hint).toBe("@run:<id>[#n] @run:<id>[#n]");
});
