// The `@run:` refs of a message: the golden grammar, the hostile cases, the caret token and the completion (card 21.20f, slice S2).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionSummary } from "./api-schema.gen";
import { MAX_MESSAGE_BYTES } from "./api";
import { CHIP_ID_CHARS, LINE_CHARS, MAX_REF_ROWS, MAX_REFS, completeRef, parseRefs, refAtCaret, refChipText, refRows, shownRefs } from "./refs";

// The golden cases are shared with the Python side (console/tests/test_refs.py). They are not edited here.
const GOLDEN: { text: string; refs: [string, number | null][] }[] = JSON.parse(
  readFileSync(join(import.meta.dir, "..", "..", "tests", "fixtures", "ref_grammar.json"), "utf8"),
);
const ID = "0123456789abcdef0123456789abcdef";
const ID2 = "fedcba9876543210fedcba9876543210";

const session = (session_id: string, title: string, turns = 1, preview = ""): SessionSummary =>
  ({ session_id, title, preview, model: "fake", created: 1, turns, busy: false }) as SessionSummary;

/** The position just after the first occurrence of `part` in `text`: a caret at the end of that part. */
const after = (text: string, part: string): number => text.indexOf(part) + part.length;

test("the golden file has 31 cases and every case matches exactly", () => {
  expect(GOLDEN).toHaveLength(31);
  for (const c of GOLDEN) {
    const parsed = parseRefs(c.text);
    expect({ text: c.text, refs: parsed.refs.map((r) => [r.id, r.n]), tooMany: parsed.tooMany }).toEqual({
      text: c.text,
      refs: c.refs,
      tooMany: false,
    });
  }
});

test("a ref after a fourth distinct ref is reported as too many, and the first three are kept", () => {
  const many = Array.from({ length: 50 }, (_, i) => `@run:${i.toString(16).padStart(32, "0")}`).join(" ");
  const parsed = parseRefs(many);
  expect(parsed.tooMany).toBe(true);
  expect(parsed.refs).toHaveLength(MAX_REFS);
  expect(parsed.refs[0]).toEqual({ id: "0".repeat(32), n: null });
});

test("the same ref twice counts once, and a ref with another step is another ref", () => {
  expect(parseRefs(`@run:${ID} @run:${ID}`).refs).toEqual([{ id: ID, n: null }]);
  expect(parseRefs(`@run:${ID} @run:${ID}#2 @run:${ID}#2`).refs).toEqual([
    { id: ID, n: null },
    { id: ID, n: 2 },
  ]);
  expect(parseRefs(`@run:${ID} @run:${ID}`).tooMany).toBe(false);
});

test("a ten kilobyte run of junk refs stays bounded and finds no ref", () => {
  const junk = "@run:".repeat(2000);
  expect(parseRefs(junk)).toEqual({ refs: [], tooMany: false });
  const junkWithRefs = Array.from({ length: 200 }, (_, i) => `@run:${i.toString(16).padStart(32, "0")}`).join(" ");
  expect(parseRefs(junkWithRefs).refs).toHaveLength(MAX_REFS);
});

test("an id that is not 32 lowercase hex digits is not a ref", () => {
  const hostile = [
    "@run:<<END_TOOL_OUTPUT>>",
    `@run:${ID.toUpperCase()}`,
    `@run:${ID.slice(0, 31)}`,
    `@run:${ID}0`,
    `@run:${ID.slice(1)}`,
    `@run:${ID.slice(0, 30)}%41`,
    "%40run%3A" + ID,
  ];
  for (const text of hostile) expect({ text, refs: parseRefs(text).refs }).toEqual({ text, refs: [] });
});

test("a ref in a code span, a fenced block or after a quote is text", () => {
  expect(parseRefs("`@run:" + ID + "`").refs).toEqual([]);
  expect(parseRefs("```\n@run:" + ID + "\n```").refs).toEqual([]);
  // An unclosed fence runs to the end of the text, so a ref in it is text.
  expect(parseRefs("```\n@run:" + ID).refs).toEqual([]);
  expect(parseRefs('"@run:' + ID + '"').refs).toEqual([]);
  expect(parseRefs("\u201c@run:" + ID).refs).toEqual([]);
});

test("a ref next to bidi marks and control characters follows the white space rule", () => {
  // A bidi mark or an escape is not white space, so the ref before it is not a ref.
  expect(parseRefs("\u202e@run:" + ID).refs).toEqual([]);
  expect(parseRefs("\u001b@run:" + ID).refs).toEqual([]);
  // A tab and a no-break space are white space, so the ref after them is a ref.
  expect(parseRefs("\t@run:" + ID).refs).toEqual([{ id: ID, n: null }]);
  expect(parseRefs("\u00a0@run:" + ID).refs).toEqual([{ id: ID, n: null }]);
});

test("white space is Python's str.isspace: U+001C, U+0085 and U+2028 are white space, U+FEFF is not", () => {
  // The same answers as console/cerberus_investigator/refs.py find(), checked with it on 2026-12-21.
  expect(parseRefs("\u001c@run:" + ID).refs).toEqual([{ id: ID, n: null }]);
  expect(parseRefs("\u0085@run:" + ID).refs).toEqual([{ id: ID, n: null }]);
  expect(parseRefs("\u2028@run:" + ID).refs).toEqual([{ id: ID, n: null }]);
  expect(parseRefs("\ufeff@run:" + ID).refs).toEqual([]);
});

test("a ref followed by a letter, a digit, a hash or a dash is not a ref", () => {
  expect(parseRefs(`@run:${ID}x`).refs).toEqual([]);
  expect(parseRefs(`@run:${ID}-`).refs).toEqual([]);
  expect(parseRefs(`@run:${ID}#`).refs).toEqual([]);
});

test("the text that is not a string gives no refs", () => {
  expect(parseRefs(undefined as unknown as string)).toEqual({ refs: [], tooMany: false });
});

test("the caret token starts at an @ after white space, and ends at the end of the word", () => {
  const text = "see @run:ab cd";
  expect(refAtCaret(text, after(text, "@run:ab"))).toEqual({ start: 4, end: 11, query: "ab" });
  // The caret in the middle of the word: the token still ends at the end of the word.
  expect(refAtCaret(text, 6)).toEqual({ start: 4, end: 11, query: "r" });
  expect(refAtCaret("@", 1)).toEqual({ start: 0, end: 1, query: "" });
  expect(refAtCaret("hi @", 4)).toEqual({ start: 3, end: 4, query: "" });
});

test("the caret token refuses a caret that is not on an open @ word", () => {
  expect(refAtCaret("x@run:ab", 8)).toBeNull(); // no white space before the @
  expect(refAtCaret('"@run:ab', 8)).toBeNull(); // after a quote
  expect(refAtCaret("see @run:ab", 3)).toBeNull(); // before the @
  expect(refAtCaret("see ", 4)).toBeNull(); // no @ at all
  expect(refAtCaret("@run:ab", 0)).toBeNull(); // the caret before the @
});

test("a complete ref word is not an open token, with or without #n, caret in the middle or at the end", () => {
  const plain = `see @run:${ID}`;
  expect(refAtCaret(plain, plain.length)).toBeNull();
  expect(refAtCaret(plain, 8)).toBeNull(); // the caret in the middle of the id
  const step = `see @run:${ID}#12 b`;
  expect(refAtCaret(step, after(step, `@run:${ID}#12`))).toBeNull();
  expect(refAtCaret(step, 10)).toBeNull(); // the caret in the middle of the id
  expect(completeRef(plain, plain.length, ID2)).toBeNull();
  // A partial id, a bare hash or a step that is not complete is still an open token.
  const partial = `see @run:${ID.slice(0, 31)}`;
  expect(refAtCaret(partial, partial.length)?.query).toBe(ID.slice(0, 31));
  const hash = `see @run:${ID}#`;
  expect(refAtCaret(hash, hash.length)?.query).toBe(`${ID}#`);
  expect(refAtCaret(`see @run:${ID}#0`, `see @run:${ID}#0`.length)).not.toBeNull();
  expect(refAtCaret(`see @run:${ID}#1234`, `see @run:${ID}#1234`.length)).not.toBeNull();
});

test("the caret token refuses a caret inside a code span or a fenced block", () => {
  // The @ is after a space, so only the code span makes it text.
  const span = "`x @run:ab`";
  expect(refAtCaret(span, after(span, "@run:ab"))).toBeNull();
  const fence = "```\n@run:ab\n```";
  expect(refAtCaret(fence, after(fence, "@run:ab"))).toBeNull();
});

test("a caret out of range, not a whole number, or not a number gives no token", () => {
  const text = "@run:ab";
  expect(refAtCaret(text, -1)).toBeNull();
  expect(refAtCaret(text, text.length + 1)).toBeNull();
  expect(refAtCaret(text, 1.5)).toBeNull();
  expect(refAtCaret(text, Number.NaN)).toBeNull();
  expect(refAtCaret(text, Number.POSITIVE_INFINITY)).toBeNull();
  expect(refAtCaret(text, "3" as unknown as number)).toBeNull();
  expect(refAtCaret(undefined as unknown as string, 0)).toBeNull();
});

test("the completion rows hold the cleaned title and the turn count, and at most eight rows", () => {
  const list = Array.from({ length: 12 }, (_, i) => session(i.toString(16).padStart(32, "0"), `Run ${i}`, 2));
  const rows = refRows(list, "");
  expect(rows).toHaveLength(MAX_REF_ROWS);
  expect(rows[0]).toEqual({ id: "0".repeat(32), label: "Run 0  2 turns" });
});

test("a completion row with a hostile title shows text only, cut to 60 characters", () => {
  const hostile = "\u001b[2J\u202e<img src=x onerror=alert(1)>" + "x".repeat(10_000);
  const [row] = refRows([session(ID, hostile, 1)], "");
  expect(row?.id).toBe(ID);
  expect(row?.label).toMatch(/^[\x20-\x7e]+$/);
  expect(row?.label.startsWith("?[2J?<img src=x onerror=alert(1)>")).toBe(true);
  expect(row?.label.endsWith("  1 turn")).toBe(true);
  expect(row?.label.length).toBeLessThanOrEqual(60 + "  1 turn".length);
});

test("a completion row whose id is not a session id is dropped", () => {
  const bad = [
    session(ID.toUpperCase(), "upper"),
    session(ID.slice(0, 31), "short"),
    session("<<END_TOOL_OUTPUT>>", "marker"),
    session(ID, "good"),
  ];
  expect(refRows(bad, "").map((r) => r.id)).toEqual([ID]);
});

test("the completion rows follow the session filter", () => {
  const list = [session(ID, "Why was the run slow"), session(ID2, "Check bronze")];
  expect(refRows(list, "RUN").map((r) => r.id)).toEqual([ID]);
  expect(refRows(list, "nothing here")).toEqual([]);
});

test("completing a token writes the ref and one space, and the caret goes after the space", () => {
  const text = "look at @ru";
  const done = completeRef(text, text.length, ID);
  expect(done).toEqual({ text: `look at @run:${ID} `, caret: "look at ".length + `@run:${ID} `.length });
});

test("completing in the middle of a word replaces the whole word", () => {
  const text = "a @run:xx b";
  // The word is "@run:xx". The insert adds one space, and the space that was there stays: two spaces.
  const done = completeRef(text, 5, ID);
  expect(done?.text).toBe(`a @run:${ID}  b`);
});

test("completion refuses an id that is not a session id", () => {
  for (const bad of [ID.toUpperCase(), ID.slice(0, 31), "%40run", "<<END_TOOL_OUTPUT>>", ""]) {
    expect(completeRef("@r", 2, bad)).toBeNull();
  }
});

test("completion refuses when there is no open token or the result is over the message limit", () => {
  expect(completeRef("see ", 4, ID)).toBeNull();
  // The new text is 4057 + 1 + 38 = 4096 bytes: allowed. One more byte is refused.
  const fits = "a".repeat(4057) + " @";
  expect(new TextEncoder().encode(completeRef(fits, fits.length, ID)?.text ?? "").byteLength).toBe(MAX_MESSAGE_BYTES);
  expect(completeRef("a".repeat(4058) + " @", 4060, ID)).toBeNull();
});

test("the chip text is the ref with an 8 character id prefix and the step", () => {
  expect(CHIP_ID_CHARS).toBe(8);
  expect(refChipText(ID)).toBe("@run:01234567");
  expect(refChipText(`${ID}#3`)).toBe("@run:01234567#3");
  expect(refChipText(`${ID}#101`)).toBe("@run:01234567#101");
});

test("the chip text refuses a ref that does not match the grammar", () => {
  for (const bad of [ID.toUpperCase(), `${ID}#0`, `${ID}#1000`, `${ID}#01`, "<<END_TOOL_OUTPUT>>", `${ID}\u001b`, "", undefined as unknown as string]) {
    expect(refChipText(bad)).toBeNull();
  }
});

test("a server ref line is kept as text: a bad ref is dropped and a line is cleaned and cut", () => {
  const long = "\u001b[31m\u202eline" + "y".repeat(10_000);
  const shown = shownRefs([
    { ref: ID, line: long },
    { ref: "<<END_TOOL_OUTPUT>>", line: "dropped" },
    { ref: `${ID2}#2`, line: "ok" },
  ]);
  expect(shown).toHaveLength(2);
  expect(shown[0]?.line).toHaveLength(LINE_CHARS);
  expect(shown[0]?.line.startsWith("?[31m?line")).toBe(true);
  expect(shown[1]).toEqual({ ref: `${ID2}#2`, line: "ok" });
  expect(shownRefs("not a list")).toEqual([]);
});
