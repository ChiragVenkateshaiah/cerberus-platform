// The keys and the texts of the `@` completion list (card 21.20f, slice S4). The rules are checked here without a DOM.
import { expect, test } from "bun:test";
import { EMPTY_TEXT, LIST_ID, LOADING_TEXT, LOAD_FAILED_TEXT, isMoveKey, markAfter, rowId } from "./refs-menu-logic";

test("the row ids are plain: one per index, with no text from the rows", () => {
  expect(rowId(0)).toBe("refs-row-0");
  expect(rowId(7)).toBe("refs-row-7");
  expect(LIST_ID).toBe("refs-list");
});

test("Up and Down move one row and stop at both ends, with no wrap", () => {
  expect(markAfter("ArrowDown", 0, 3)).toBe(1);
  expect(markAfter("ArrowDown", 1, 3)).toBe(2);
  expect(markAfter("ArrowDown", 2, 3)).toBe(2);
  expect(markAfter("ArrowUp", 2, 3)).toBe(1);
  expect(markAfter("ArrowUp", 0, 3)).toBe(0);
});

test("Home and End go to the first and the last row", () => {
  expect(markAfter("End", 0, 5)).toBe(4);
  expect(markAfter("Home", 4, 5)).toBe(0);
  expect(markAfter("Home", 0, 5)).toBe(0);
  expect(markAfter("End", 4, 5)).toBe(4);
});

test("a mark past the last row is read as the last row, and an empty list has the mark at 0", () => {
  expect(markAfter("ArrowDown", 9, 2)).toBe(1);
  expect(markAfter("ArrowUp", 9, 2)).toBe(0);
  expect(markAfter("End", 0, 0)).toBe(0);
  expect(markAfter("ArrowDown", 3, 0)).toBe(0);
});

test("a key that is not a move key keeps the mark", () => {
  expect(markAfter("a", 2, 5)).toBe(2);
  expect(isMoveKey("ArrowUp")).toBe(true);
  expect(isMoveKey("Enter")).toBe(false);
  expect(isMoveKey("Escape")).toBe(false);
});

test("the fixed texts of the loading, empty and failed states are plain", () => {
  expect(LOADING_TEXT).toBe("Loading sessions.");
  expect(EMPTY_TEXT).toBe("No session matches.");
  expect(LOAD_FAILED_TEXT).toBe("The sessions could not be loaded.");
});
