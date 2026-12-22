// The draft clamp (ADR 0039 D2, ADR 0040 D2). No DOM: the textarea itself is checked in e2e.
// The cases use \u escapes, so each character is clear in the source. The limit is 4096 UTF-8 bytes.
import { expect, test } from "bun:test";
import { MAX_MESSAGE_BYTES } from "console-client-core";
import { byteLength, clampBytes } from "./draft";

const LIMIT = 4096;
const EMOJI = "\u{1F600}"; // 4 bytes in UTF-8
const E_ACUTE = "é"; // 2 bytes
const CJK = "中"; // 3 bytes

test("the client limit is the server limit of 4096 bytes", () => {
  expect(MAX_MESSAGE_BYTES).toBe(LIMIT);
});

test("ASCII of exactly 4096 bytes is kept whole", () => {
  const text = "a".repeat(LIMIT);
  expect(byteLength(text)).toBe(LIMIT);
  expect(clampBytes(text, LIMIT)).toBe(text);
});

test("ASCII one byte over the limit is cut to 4096 bytes", () => {
  const text = "a".repeat(LIMIT + 1);
  expect(clampBytes(text, LIMIT)).toBe("a".repeat(LIMIT));
});

test("a 4-byte emoji that straddles the limit is dropped whole, never half", () => {
  const text = "a".repeat(LIMIT - 1) + EMOJI;
  expect(byteLength(text)).toBe(LIMIT + 3);
  const clamped = clampBytes(text, LIMIT);
  expect(clamped).toBe("a".repeat(LIMIT - 1));
  expect(clamped.includes("\ud83d")).toBe(false);
  expect(clamped.includes("\ude00")).toBe(false);
});

test("an emoji that fits exactly at the limit is kept", () => {
  const text = "a".repeat(LIMIT - 4) + EMOJI;
  expect(byteLength(text)).toBe(LIMIT);
  expect(clampBytes(text, LIMIT)).toBe(text);
});

test("e-acute (2 bytes) straddling the limit is dropped whole", () => {
  const text = "a".repeat(LIMIT - 1) + E_ACUTE;
  expect(clampBytes(text, LIMIT)).toBe("a".repeat(LIMIT - 1));
  expect(clampBytes(E_ACUTE.repeat(LIMIT / 2), LIMIT)).toBe(E_ACUTE.repeat(LIMIT / 2));
  expect(clampBytes(E_ACUTE.repeat(LIMIT / 2 + 1), LIMIT)).toBe(E_ACUTE.repeat(LIMIT / 2));
});

test("CJK (3 bytes) is cut to whole characters", () => {
  const text = CJK.repeat(1366); // 4098 bytes
  const clamped = clampBytes(text, LIMIT);
  expect(clamped).toBe(CJK.repeat(1365)); // 4095 bytes: the next character would be 4098
  expect(byteLength(clamped)).toBe(4095);
});

test("a lone surrogate is counted as the 3-byte replacement character and dropped when it does not fit", () => {
  expect(byteLength("\ud800")).toBe(3);
  const text = "a".repeat(LIMIT - 1) + "\ud800";
  expect(clampBytes(text, LIMIT)).toBe("a".repeat(LIMIT - 1));
  expect(clampBytes("\ud800", LIMIT)).toBe("\ud800");
});

test("a 5000-character paste is cut to 4096 bytes", () => {
  const paste = "p".repeat(5000);
  const clamped = clampBytes(paste, LIMIT);
  expect(clamped.length).toBe(LIMIT);
  expect(clamped).toBe("p".repeat(LIMIT));
});

test("every case stays within 4096 bytes", () => {
  const cases = [
    "a".repeat(LIMIT),
    "a".repeat(LIMIT + 1),
    "a".repeat(LIMIT - 1) + EMOJI,
    "a".repeat(LIMIT - 1) + E_ACUTE,
    E_ACUTE.repeat(LIMIT),
    CJK.repeat(1366),
    EMOJI.repeat(1100),
    "a".repeat(LIMIT - 1) + "\ud800",
    "\ud800".repeat(5000),
    "p".repeat(5000),
    "",
  ];
  for (const text of cases) {
    expect(byteLength(clampBytes(text, LIMIT))).toBeLessThanOrEqual(LIMIT);
  }
});
