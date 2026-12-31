import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { clean, pasteText } from "./sanitize";

// The same cases run in console/tests/test_sanitize.py against the Python sanitiser.
const HERE = dirname(fileURLToPath(import.meta.url));
const CASES: { name: string; input: string; expected: string }[] = JSON.parse(
  readFileSync(join(HERE, "..", "..", "tests", "fixtures", "sanitize_parity.json"), "utf8"),
);

test("the parity fixture has cases", () => {
  expect(CASES.length).toBeGreaterThan(10);
});

for (const c of CASES) {
  test(`clean matches the Python sanitiser: ${c.name}`, () => {
    expect(clean(c.input)).toBe(c.expected);
  });
}

test("clean keeps printable ASCII and newline unchanged", () => {
  const printable = Array.from({ length: 0x7e - 0x20 + 1 }, (_, i) => String.fromCharCode(0x20 + i)).join("");
  expect(clean(printable + "\n")).toBe(printable + "\n");
});

test("clean masks a bare 12-digit run and leaves 11, 13 and 14 digits (ADR 0024 Amendment 1)", () => {
  expect(clean("id 123456789012 here")).toBe("id <ACCOUNT_ID> here");
  expect(clean("id 12345678901 here")).toBe("id 12345678901 here");
  expect(clean("ms 1234567890123 here")).toBe("ms 1234567890123 here");
  expect(clean("12345678901234")).toBe("12345678901234");
  expect(clean("\u001b[31m123456789012\u001b[0m")).toBe("?[31m<ACCOUNT_ID>?[0m");
});

test("pasteText keeps each line break as one LF: CRLF and a lone CR become LF", () => {
  expect(pasteText("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
  expect(pasteText("\r\n\r\n")).toBe("\n\n");
});

test("pasteText cleans every other character as clean does", () => {
  expect(pasteText("a\u001bb\tc\u0000d‮e\ne")).toBe(clean("a\u001bb\tc\u0000d‮e\ne"));
  expect(pasteText("x\u001b]52;c;SGVsbG8=\u0007\n12345678901234")).toBe("x?]52;c;SGVsbG8=?\n12345678901234");
});
