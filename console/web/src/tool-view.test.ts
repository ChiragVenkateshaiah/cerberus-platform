// The open or folded state of the tool blocks (card 21.20d). Browser cases: e2e/tools.spec.ts.
import { expect, test } from "bun:test";
import { createToolView } from "./tool-view";

test("a failed block opens by default and an ok block folds by default", () => {
  const view = createToolView();
  expect(view.isOpen("1:2", true)).toBe(true);
  expect(view.isOpen("1:3", false)).toBe(false);
});

test("a toggle changes one block and keeps the others", () => {
  const view = createToolView();
  view.toggle("1:3", false);
  expect(view.isOpen("1:3", false)).toBe(true);
  expect(view.isOpen("1:5", false)).toBe(false);
  view.toggle("1:2", true);
  expect(view.isOpen("1:2", true)).toBe(false);
});

test("/tools opens every block, then folds every block, and clears the single choices", () => {
  const view = createToolView();
  view.toggle("1:3", false);
  view.toggleAll();
  expect(view.isOpen("1:3", false)).toBe(true);
  expect(view.isOpen("1:2", true)).toBe(true);
  view.toggleAll();
  expect(view.isOpen("1:3", false)).toBe(false);
  expect(view.isOpen("1:2", true)).toBe(false);
});
