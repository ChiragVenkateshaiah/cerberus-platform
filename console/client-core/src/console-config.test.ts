// The settings text of the console clients (card 21.20e). Hostile and bad input gives the defaults.
import { expect, test } from "bun:test";
import { DEFAULT_THEME, defaultConfig, isThemeName, MAX_CONFIG_BYTES, parseConsoleConfig, THEMES } from "./console-config";
import { DEFAULT_KEYMAP } from "./keymap";

test("the two built-in themes are dark and light, and dark is the default", () => {
  expect([...THEMES]).toEqual(["dark", "light"]);
  expect(DEFAULT_THEME).toBe("dark");
  expect(defaultConfig()).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
});

test("a valid theme name is read", () => {
  expect(parseConsoleConfig('{"theme":"light"}')).toEqual({ theme: "light", keys: DEFAULT_KEYMAP });
  expect(parseConsoleConfig('{"theme":"dark"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
});

test("an unknown theme name gives the default", () => {
  expect(parseConsoleConfig('{"theme":"solarized"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
  expect(parseConsoleConfig('{"theme":"Light"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
  expect(parseConsoleConfig('{"theme":""}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
});

test("CSS or a colour in the theme value is never used", () => {
  const css = '{"theme":"body{background:url(https://example.invalid/x)}"}';
  expect(parseConsoleConfig(css)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
  expect(parseConsoleConfig('{"theme":"#ffffff"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
});

test("wrong types for the theme give the default", () => {
  for (const value of ["7", "true", "null", "[]", "{}", "[\"light\"]"]) {
    expect(parseConsoleConfig(`{"theme":${value}}`)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
  }
  expect(isThemeName(7)).toBe(false);
  expect(isThemeName(undefined)).toBe(false);
});

test("unknown keys are ignored", () => {
  expect(parseConsoleConfig('{"token":"x","theme":"light","model":"m-a","extra":{"a":1}}')).toEqual({ theme: "light", keys: DEFAULT_KEYMAP });
});

test("bad JSON gives the defaults", () => {
  expect(parseConsoleConfig("{")).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
  expect(parseConsoleConfig("")).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
  expect(parseConsoleConfig('{"theme":"light",}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
});

test("a JSON value that is not an object gives the defaults", () => {
  for (const text of ["null", "[]", '"light"', "12", "true"]) {
    expect(parseConsoleConfig(text)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
  }
});

test("a file over the size cap gives the defaults, even when its theme is valid", () => {
  const padding = " ".repeat(MAX_CONFIG_BYTES);
  expect(parseConsoleConfig(`{"theme":"light"}${padding}`)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
  // Bytes, not characters: a 4000 byte file of two-byte characters is over the cap as well.
  const wide = "é".repeat(MAX_CONFIG_BYTES / 2 + 1);
  expect(parseConsoleConfig(`{"theme":"light","x":"${wide}"}`)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
});

test("a huge file of junk gives the defaults and does not throw", () => {
  expect(parseConsoleConfig("[".repeat(10 * MAX_CONFIG_BYTES))).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP });
});
