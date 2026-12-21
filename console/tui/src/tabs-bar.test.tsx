// The tab bar line (card 21.20k): the shown tab is marked by text, a background status is a text mark, and a
// wide bar keeps the shown tab on screen. The bar is read only; its keys are tested in tabs.test.tsx.
import { expect, test } from "bun:test";
import { createConsoleStore, type TabHandle } from "console-client-core";
import { barLine, tabCell, tabRow } from "./tabs-bar";

const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };

/** A tab with one user message, so its label is the message. */
function tabWith(id: number, text: string): TabHandle {
  const store = createConsoleStore();
  store.dispatch({ type: "turn/submitted", turn: 1, text });
  return { id, store, session };
}

test("the shown tab has a text marker, and a background tab shows its title without one", () => {
  const first = tabWith(0, "first");
  const second = tabWith(1, "second");
  expect(tabCell(first, 0, 0)).toBe("> 1 first");
  expect(tabCell(second, 1, 0)).toBe("  2 second");
  expect(tabRow(first, 0, 1)).toBe("1 first");
  expect(tabRow(second, 1, 1)).toBe("2 second");
});

test("a tab with no message shows New", () => {
  const empty: TabHandle = { id: 0, store: createConsoleStore(), session };
  expect(tabCell(empty, 0, 0)).toBe("> 1 New");
});

test("the bar joins the cells on one line", () => {
  expect(barLine(["> 1 first", "  2 second"], 0, 80)).toBe("> 1 first |   2 second");
});

test("a bar wider than the screen drops the first cells, so the shown tab stays in view", () => {
  const cells = Array.from({ length: 8 }, (_, i) => `  ${i + 1} ${"x".repeat(16)}`);
  const line = barLine(cells, 7, 40);
  expect(line.length).toBeLessThanOrEqual(40);
  expect(line).toContain("8 ");
  expect(line.endsWith("...")).toBe(false);
});

test("the bar of the shown first tab keeps its start, and a cut bar ends with dots", () => {
  const cells = Array.from({ length: 8 }, (_, i) => `  ${i + 1} ${"x".repeat(16)}`);
  const line = barLine(cells, 0, 40);
  expect(line.startsWith("  1 ")).toBe(true);
  expect(line.endsWith("...")).toBe(true);
});
