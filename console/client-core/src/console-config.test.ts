// The settings text of the console clients (card 21.20e). Hostile and bad input gives the defaults.
import { expect, test } from "bun:test";
import { DEFAULT_THEME, defaultConfig, isThemeName, MAX_CONFIG_BYTES, parseConsoleConfig, THEMES } from "./console-config";
import { DEFAULT_KEYMAP, DEFAULT_LEADER } from "./keymap";

test("the two built-in themes are dark and light, and dark is the default", () => {
  expect([...THEMES]).toEqual(["dark", "light"]);
  expect(DEFAULT_THEME).toBe("dark");
  expect(defaultConfig()).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
});

test("a valid theme name is read", () => {
  expect(parseConsoleConfig('{"theme":"light"}')).toEqual({ theme: "light", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
  expect(parseConsoleConfig('{"theme":"dark"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
});

test("an unknown theme name gives the default", () => {
  expect(parseConsoleConfig('{"theme":"solarized"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
  expect(parseConsoleConfig('{"theme":"Light"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
  expect(parseConsoleConfig('{"theme":""}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
});

test("CSS or a colour in the theme value is never used", () => {
  const css = '{"theme":"body{background:url(https://example.invalid/x)}"}';
  expect(parseConsoleConfig(css)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
  expect(parseConsoleConfig('{"theme":"#ffffff"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
});

test("wrong types for the theme give the default", () => {
  for (const value of ["7", "true", "null", "[]", "{}", "[\"light\"]"]) {
    expect(parseConsoleConfig(`{"theme":${value}}`)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
  }
  expect(isThemeName(7)).toBe(false);
  expect(isThemeName(undefined)).toBe(false);
});

test("unknown keys are ignored", () => {
  expect(parseConsoleConfig('{"token":"x","theme":"light","model":"m-a","extra":{"a":1}}')).toEqual({ theme: "light", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
});

test("bad JSON gives the defaults", () => {
  expect(parseConsoleConfig("{")).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
  expect(parseConsoleConfig("")).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
  expect(parseConsoleConfig('{"theme":"light",}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
});

test("a JSON value that is not an object gives the defaults", () => {
  for (const text of ["null", "[]", '"light"', "12", "true"]) {
    expect(parseConsoleConfig(text)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
  }
});

test("a file over the size cap gives the defaults, even when its theme is valid", () => {
  const padding = " ".repeat(MAX_CONFIG_BYTES);
  expect(parseConsoleConfig(`{"theme":"light"}${padding}`)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
  // Bytes, not characters: a 4000 byte file of two-byte characters is over the cap as well.
  const wide = "é".repeat(MAX_CONFIG_BYTES / 2 + 1);
  expect(parseConsoleConfig(`{"theme":"light","x":"${wide}"}`)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
});

test("a huge file of junk gives the defaults and does not throw", () => {
  expect(parseConsoleConfig("[".repeat(10 * MAX_CONFIG_BYTES))).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER });
});

test("keys.leader is read; a bad one gives the default; the other keys still parse", () => {
  const good = parseConsoleConfig('{"theme":"light","keys":{"leader":"Alt+G","new":"Alt+Q"}}');
  expect(good.leader).toEqual({ key: "g", ctrl: false, alt: true });
  expect(good.keys.new).toEqual({ key: "q", ctrl: false, alt: true });
  expect(good.theme).toBe("light");
  // A leader that is a reserved key, an action chord or a non-string gives Ctrl+L, and the other keys still parse.
  for (const text of ['{"keys":{"leader":"Ctrl+C","new":"Alt+Q"}}', '{"keys":{"leader":"Ctrl+K","new":"Alt+Q"}}', '{"keys":{"leader":7,"new":"Alt+Q"}}', '{"keys":{"leader":{"key":"g"},"new":"Alt+Q"}}']) {
    const parsed = parseConsoleConfig(text);
    expect(parsed.leader).toEqual(DEFAULT_LEADER);
    expect(parsed.keys.new).toEqual({ key: "q", ctrl: false, alt: true });
  }
  // A leader in a keys string or an array is not read.
  expect(parseConsoleConfig('{"keys":"Alt+G"}').leader).toEqual(DEFAULT_LEADER);
  expect(parseConsoleConfig('{"keys":[]}').leader).toEqual(DEFAULT_LEADER);
  // A prototype key is not read as the leader.
  expect(parseConsoleConfig('{"keys":{"__proto__":{"leader":"Alt+G"}}}').leader).toEqual(DEFAULT_LEADER);
});
