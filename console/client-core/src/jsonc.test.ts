// The JSONC parser (card 21.23c). The shared cases are in console/jsonc-fixtures/cases.json; the server runs the same file.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JsoncError, MAX_DEPTH, parseJsonc } from "./jsonc";

type FixtureCase = { name: string; text: string; ok: boolean; value?: unknown };
const CASES = (JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "jsonc-fixtures", "cases.json"), "utf8")) as { cases: FixtureCase[] }).cases;

test("the shared fixture has its cases", () => {
  expect(CASES.length).toBeGreaterThan(30);
});

for (const fixture of CASES) {
  test(`fixture: ${fixture.name}`, () => {
    if (fixture.ok) {
      expect(parseJsonc(fixture.text)).toEqual(fixture.value);
    } else {
      expect(() => parseJsonc(fixture.text)).toThrow(JsoncError);
    }
  });
}

test("a refusal holds one fixed message and no input text", () => {
  const canary = "canary-123-value";
  for (const text of [`{"${canary}":1,"${canary}":2}`, `{'${canary}':1}`, `{"a":"${canary}`]) {
    try {
      parseJsonc(text);
      throw new Error("the text was accepted");
    } catch (error) {
      expect(error).toBeInstanceOf(JsoncError);
      expect((error as Error).message).toBe("The settings text is not valid.");
      expect((error as Error).message).not.toContain(canary);
    }
  }
});

test("nesting of 32 objects is allowed and 33 is refused", () => {
  const ok = '{"a":'.repeat(MAX_DEPTH) + "1" + "}".repeat(MAX_DEPTH);
  expect(parseJsonc(ok)).toBeDefined();
  const deep = '{"a":'.repeat(MAX_DEPTH + 1) + "1" + "}".repeat(MAX_DEPTH + 1);
  expect(() => parseJsonc(deep)).toThrow(JsoncError);
});

test("nesting of 32 arrays is allowed and 33 is refused, with objects and arrays mixed", () => {
  expect(parseJsonc("[".repeat(MAX_DEPTH) + "]".repeat(MAX_DEPTH))).toBeDefined();
  expect(() => parseJsonc("[".repeat(MAX_DEPTH + 1) + "]".repeat(MAX_DEPTH + 1))).toThrow(JsoncError);
  const mixed = '{"a":['.repeat(16) + "1" + "]}".repeat(16);
  expect(parseJsonc(mixed)).toBeDefined();
  const over = '{"a":['.repeat(17) + "1" + "]}".repeat(17);
  expect(() => parseJsonc(over)).toThrow(JsoncError);
});

test("a huge input of junk is refused without a crash", () => {
  expect(() => parseJsonc("[".repeat(100000))).toThrow(JsoncError);
  expect(() => parseJsonc("x".repeat(1000000))).toThrow(JsoncError);
});

test("a raw control byte or a raw lone surrogate in a string is refused", () => {
  expect(() => parseJsonc('{"a":"\u0007"}')).toThrow(JsoncError);
  expect(() => parseJsonc('{"a":"\ud800"}')).toThrow(JsoncError);
  expect(() => parseJsonc('{"a":"\udc00"}')).toThrow(JsoncError);
  // A high surrogate followed by a low one is a whole character, so it is allowed.
  expect(parseJsonc('{"a":"\ud83d\ude00"}')).toEqual({ a: "\ud83d\ude00" });
});

test("an escaped surrogate pair is allowed and a lone escape is refused", () => {
  expect(parseJsonc('{"a":"\\ud83d\\ude00"}')).toEqual({ a: "\ud83d\ude00" });
  expect(() => parseJsonc('{"a":"\\ud83d"}')).toThrow(JsoncError);
  expect(() => parseJsonc('{"a":"\\ude00"}')).toThrow(JsoncError);
  expect(() => parseJsonc('{"a":"\\ud83dx"}')).toThrow(JsoncError);
});

test("the result holds own data properties only", () => {
  const value = parseJsonc('{"constructor":1,"toString":"x"}') as Record<string, unknown>;
  expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
  expect(Object.keys(value)).toEqual(["constructor", "toString"]);
  expect(Object.getOwnPropertyDescriptor(value, "constructor")?.value).toBe(1);
});

test("a key that differs only by a lookalike is a different key", () => {
  // The Kelvin sign is not the letter K, so the two keys are not duplicates.
  expect(parseJsonc('{"k":1,"\u212a":2}')).toEqual({ k: 1, "\u212a": 2 });
});

test("a comment marker inside a key is text, and a block comment may hold a slash", () => {
  expect(parseJsonc('{"a//b":1}')).toEqual({ "a//b": 1 });
  expect(parseJsonc('{/* a / b */"a":1}')).toEqual({ a: 1 });
});
