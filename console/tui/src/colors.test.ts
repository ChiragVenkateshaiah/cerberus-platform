// The theme of the terminal screen (card 21.20e). Only the built-in names change the colours.
import { afterEach, expect, test } from "bun:test";
import { ACCENT, applyTheme, DIM, ERROR, TEXT, WARN } from "./colors";

afterEach(() => applyTheme("dark"));

test("the dark theme is the start-up look", () => {
  // Slice 21.22f (T5, 2026-12-30): DIM changed from #6b7280 (below AA) to #7e8491 (AA 4.5 to 1 on bg and surface).
  // The change is deliberate. The other colours did not change.
  expect([TEXT, DIM, ACCENT, ERROR, WARN]).toEqual(["#e5e7eb", "#7e8491", "#60a5fa", "#f87171", "#fbbf24"]);
});

test("the light theme changes the colours that the screen files read", () => {
  applyTheme("light");
  expect([TEXT, DIM, ACCENT, ERROR, WARN]).toEqual(["#111827", "#4b5563", "#1d4ed8", "#b91c1c", "#b45309"]);
  applyTheme("dark");
  expect(TEXT).toBe("#e5e7eb");
});
