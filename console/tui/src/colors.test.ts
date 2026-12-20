// The theme of the terminal screen (card 21.20e). Only the built-in names change the colours.
import { afterEach, expect, test } from "bun:test";
import { ACCENT, applyTheme, DIM, ERROR, TEXT } from "./colors";

afterEach(() => applyTheme("dark"));

test("the dark theme is the start-up look", () => {
  expect([TEXT, DIM, ACCENT, ERROR]).toEqual(["#e5e7eb", "#6b7280", "#60a5fa", "#f87171"]);
});

test("the light theme changes the colours that the screen files read", () => {
  applyTheme("light");
  expect([TEXT, DIM, ACCENT, ERROR]).toEqual(["#111827", "#4b5563", "#1d4ed8", "#b91c1c"]);
  applyTheme("dark");
  expect(TEXT).toBe("#e5e7eb");
});
