// The web theme choice (card 21.20e): built-in names only, with the system scheme when there is no choice.
import { expect, test } from "bun:test";
import { resolveTheme, themeArgument } from "./theme";

test("with no choice the page follows the system colour scheme", () => {
  expect(resolveTheme(null, true)).toBe("dark");
  expect(resolveTheme(null, false)).toBe("light");
});

test("a choice wins over the system colour scheme", () => {
  expect(resolveTheme("light", true)).toBe("light");
  expect(resolveTheme("dark", false)).toBe("dark");
});

test("only the built-in names are accepted from /theme", () => {
  expect(themeArgument("dark")).toBe("dark");
  expect(themeArgument("light")).toBe("light");
  expect(themeArgument("")).toBeNull();
  expect(themeArgument("Dark")).toBeNull();
  expect(themeArgument("body{background:red}")).toBeNull();
  expect(themeArgument("#ffffff")).toBeNull();
  expect(themeArgument("dark light")).toBeNull();
});
