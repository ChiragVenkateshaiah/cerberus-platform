// The settings text of the console clients (card 21.20e). Hostile and bad input gives the defaults.
import { expect, test } from "bun:test";
import { DEFAULT_THEME, defaultConfig, isThemeName, MAX_CONFIG_BYTES, parseConsoleConfig, THEMES } from "./console-config";
import { DEFAULT_KEYMAP, DEFAULT_LEADER, KEY_ACTIONS } from "./keymap";
import { SETTINGS_CATALOGUE } from "./settings-catalogue";
import { chordText } from "./keymap";

test("the two built-in themes are dark and light, and dark is the default", () => {
  expect([...THEMES]).toEqual(["dark", "light"]);
  expect(DEFAULT_THEME).toBe("dark");
  expect(defaultConfig()).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("a valid theme name is read", () => {
  expect(parseConsoleConfig('{"theme":"light"}')).toEqual({ theme: "light", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  expect(parseConsoleConfig('{"theme":"dark"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("an unknown theme name gives the default", () => {
  expect(parseConsoleConfig('{"theme":"solarized"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  expect(parseConsoleConfig('{"theme":"Light"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  expect(parseConsoleConfig('{"theme":""}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("CSS or a colour in the theme value is never used", () => {
  const css = '{"theme":"body{background:url(https://example.invalid/x)}"}';
  expect(parseConsoleConfig(css)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  expect(parseConsoleConfig('{"theme":"#ffffff"}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("wrong types for the theme give the default", () => {
  for (const value of ["7", "true", "null", "[]", "{}", "[\"light\"]"]) {
    expect(parseConsoleConfig(`{"theme":${value}}`)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  }
  expect(isThemeName(7)).toBe(false);
  expect(isThemeName(undefined)).toBe(false);
});

test("unknown keys are ignored", () => {
  expect(parseConsoleConfig('{"token":"x","theme":"light","model":"m-a","extra":{"a":1}}')).toEqual({ theme: "light", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("bad JSON gives the defaults", () => {
  expect(parseConsoleConfig("{")).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  expect(parseConsoleConfig("")).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  expect(parseConsoleConfig('{"theme":"light",}')).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("a JSON value that is not an object gives the defaults", () => {
  for (const text of ["null", "[]", '"light"', "12", "true"]) {
    expect(parseConsoleConfig(text)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  }
});

test("a file over the size cap gives the defaults, even when its theme is valid", () => {
  const padding = " ".repeat(MAX_CONFIG_BYTES);
  expect(parseConsoleConfig(`{"theme":"light"}${padding}`)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  // Bytes, not characters: a 4000 byte file of two-byte characters is over the cap as well.
  const wide = "é".repeat(MAX_CONFIG_BYTES / 2 + 1);
  expect(parseConsoleConfig(`{"theme":"light","x":"${wide}"}`)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("a huge file of junk gives the defaults and does not throw", () => {
  expect(parseConsoleConfig("[".repeat(10 * MAX_CONFIG_BYTES))).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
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

test("the catalogue lists the look and layout keys, then the chord keys, with their defaults (ADR 0052 D1)", () => {
  const keys = SETTINGS_CATALOGUE.map((row) => row.key);
  expect(keys.slice(0, 3)).toEqual(["theme", "startSidebar", "startToolBlocks"]);
  expect(keys.slice(3)).toEqual([...KEY_ACTIONS.map((action) => `keys.${action}`), "keys.leader"]);
  expect(keys.length).toBe(15);
  expect(SETTINGS_CATALOGUE[0]).toEqual({ key: "theme", section: "Look", choices: ["dark", "light"], defaultText: "dark" });
  expect(SETTINGS_CATALOGUE[1]).toEqual({ key: "startSidebar", section: "Layout", choices: ["shown", "hidden"], defaultText: "shown" });
  expect(SETTINGS_CATALOGUE[2]).toEqual({ key: "startToolBlocks", section: "Layout", choices: ["auto", "open", "folded"], defaultText: "auto" });
  expect(SETTINGS_CATALOGUE.find((row) => row.key === "keys.leader")?.defaultText).toBe("Ctrl+L");
  expect(SETTINGS_CATALOGUE.find((row) => row.key === "keys.help")?.defaultText).toBe("F1");
  expect(defaultConfig()).toMatchObject({ startSidebar: true, startToolBlocks: "auto" });
});

test("startSidebar reads shown and hidden only; hidden hides the sidebar at start", () => {
  expect(parseConsoleConfig('{"startSidebar":"hidden"}').startSidebar).toBe(false);
  expect(parseConsoleConfig('{"startSidebar":"shown"}').startSidebar).toBe(true);
  expect(parseConsoleConfig('{"startSidebar":"Hidden"}').startSidebar).toBe(true);
  expect(parseConsoleConfig('{"startSidebar":"off"}').startSidebar).toBe(true);
  expect(parseConsoleConfig("{}").startSidebar).toBe(true);
});

test("startToolBlocks reads auto, open and folded only", () => {
  for (const value of ["auto", "open", "folded"]) {
    expect<string>(parseConsoleConfig(`{"startToolBlocks":"${value}"}`).startToolBlocks).toBe(value);
  }
  for (const value of ["Open", "all", "closed", "", "open "]) {
    expect(parseConsoleConfig(`{"startToolBlocks":"${value}"}`).startToolBlocks).toBe("auto");
  }
  expect(parseConsoleConfig("{}").startToolBlocks).toBe("auto");
});

test("a layout value of the wrong type gives its default", () => {
  for (const value of ["true", "false", "0", "1", "null", "[]", "{}", '["hidden"]', '{"v":"hidden"}']) {
    expect(parseConsoleConfig(`{"startSidebar":${value}}`).startSidebar).toBe(true);
    expect(parseConsoleConfig(`{"startToolBlocks":${value}}`).startToolBlocks).toBe("auto");
  }
});

test("the layout keys are read with the look and the keys, and unknown or differently cased names are ignored", () => {
  expect(parseConsoleConfig('{"startToolBlocks":"open","startSidebar":"hidden","theme":"light"}')).toEqual({
    theme: "light",
    keys: DEFAULT_KEYMAP,
    leader: DEFAULT_LEADER,
    startSidebar: false,
    startToolBlocks: "open",
  });
  expect(parseConsoleConfig('{"sidebar":"hidden","toolBlocks":"open","startsidebar":"hidden","StartSidebar":"hidden"}')).toEqual({
    theme: "dark",
    keys: DEFAULT_KEYMAP,
    leader: DEFAULT_LEADER,
    startSidebar: true,
    startToolBlocks: "auto",
  });
});

test("each chord default in the catalogue is the text of the default chord", () => {
  for (const action of KEY_ACTIONS) {
    expect(SETTINGS_CATALOGUE.find((row) => row.key === `keys.${action}`)?.defaultText).toBe(chordText(DEFAULT_KEYMAP[action]));
  }
  expect(SETTINGS_CATALOGUE.find((row) => row.key === "keys.leader")?.defaultText).toBe(chordText(DEFAULT_LEADER));
});
