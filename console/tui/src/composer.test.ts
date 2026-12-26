// The composer window (ADR 0047 D2): a draft of up to 10 rows, with the caret row in it and "..." on a cut side.
import { expect, test } from "bun:test";
import { windowAroundCaret } from "./composer";

// The shown text of a draft: the prompt, the draft, and the caret character at `caret`.
function shownOf(lines: string[], caretLine: number, caretAt: number): { shown: string; caret: number } {
  const body = lines.map((line, i) => (i === caretLine ? line.slice(0, caretAt) + "|" + line.slice(caretAt) : line));
  const shown = body.join("\n");
  const caret = lines.slice(0, caretLine).reduce((sum, line) => sum + line.length + 1, 0) + caretAt;
  return { shown, caret };
}

test("a draft of 10 rows or fewer is shown as it is", () => {
  const { shown, caret } = shownOf(["a", "b", "c|d"], 2, 1);
  expect(windowAroundCaret(shown, caret, 80)).toBe(shown);
});

test("a draft of 12 lines keeps the caret line and marks the cut above", () => {
  const lines = Array.from({ length: 12 }, (_, i) => `row${i}`);
  const { shown, caret } = shownOf(lines, 11, 5);
  const view = windowAroundCaret(shown, caret, 80).split("\n");
  expect(view[0]).toBe("...");
  expect(view[view.length - 1]).toBe("row11|");
  expect(view.length).toBeLessThanOrEqual(10);
});

test("a caret in the middle of 40 lines is shown, with a marker on each cut side", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `row${i}`);
  const { shown, caret } = shownOf(lines, 20, 2);
  const view = windowAroundCaret(shown, caret, 80).split("\n");
  expect(view[0]).toBe("...");
  expect(view[view.length - 1]).toBe("...");
  expect(view).toContain("ro|w20");
  expect(view.length).toBe(10);
});

test("one long line is cut by characters around the caret, with markers", () => {
  const line = "word ".repeat(400) + "END";
  const { shown, caret } = shownOf([line], 0, line.length);
  const view = windowAroundCaret(shown, caret, 80).split("\n");
  expect(view[0]).toBe("...");
  expect(view[view.length - 1]?.endsWith("END|")).toBe(true);
  expect(view.length).toBeLessThanOrEqual(10);
});
