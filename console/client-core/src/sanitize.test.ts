import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { clean } from "./sanitize";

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
