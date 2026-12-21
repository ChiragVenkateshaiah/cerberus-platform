// The keymap of the console clients (card 21.20i). Bad, hostile and oversized settings give the defaults per action.
import { expect, test } from "bun:test";
import { DEFAULT_KEYMAP, KEY_ACTIONS, MAX_CHORD_CHARS, chordId, chordText, keymapLines, keymapSummary, matchAction, parseChord, parseKeymap, type Keymap } from "./keymap";
import { MAX_CONFIG_BYTES, parseConsoleConfig } from "./console-config";

const ctrlK = { key: "k", ctrl: true, alt: false };

test("the defaults are the eleven actions, each with its own chord, and no default is a reserved key", () => {
  expect([...KEY_ACTIONS]).toEqual(["palette", "sessions", "new", "cancel", "export", "retry", "help", "tabNew", "tabClose", "tabNext", "tabPrev"]);
  expect(DEFAULT_KEYMAP.tabNew).toEqual({ key: "t", ctrl: false, alt: true });
  expect(DEFAULT_KEYMAP.tabClose).toEqual({ key: "w", ctrl: false, alt: true });
  expect(DEFAULT_KEYMAP.tabNext).toEqual({ key: "n", ctrl: false, alt: true });
  expect(DEFAULT_KEYMAP.tabPrev).toEqual({ key: "p", ctrl: false, alt: true });
  expect(DEFAULT_KEYMAP.palette).toEqual(ctrlK);
  const ids = KEY_ACTIONS.map((action) => chordId(DEFAULT_KEYMAP[action]));
  expect(new Set(ids).size).toBe(KEY_ACTIONS.length);
  expect(ids).not.toContain("ctrl+c");
  expect(ids).not.toContain("ctrl+m");
});

test("a chord is a Ctrl or Alt letter or digit, or a function key, in any case", () => {
  expect(parseChord("Ctrl+K")).toEqual(ctrlK);
  expect(parseChord("ctrl+k")).toEqual(ctrlK);
  expect(parseChord("alt+9")).toEqual({ key: "9", ctrl: false, alt: true });
  expect(parseChord("Ctrl+Alt+F5")).toEqual({ key: "f5", ctrl: true, alt: true });
  expect(parseChord("alt+ctrl+k")).toEqual({ key: "k", ctrl: true, alt: true });
  expect(parseChord("F1")).toEqual({ key: "f1", ctrl: false, alt: false });
  expect(parseChord("f12")).toEqual({ key: "f12", ctrl: false, alt: false });
});

test("Alt+1 to Alt+8 are fixed tab jump keys, so no chord may use them", () => {
  for (const digit of ["1", "2", "3", "4", "5", "6", "7", "8"]) {
    expect(parseChord(`Alt+${digit}`)).toBeNull();
    expect(parseChord(`Ctrl+Alt+${digit}`)).toBeNull();
  }
  expect(parseChord("alt+0")).toEqual({ key: "0", ctrl: false, alt: true });
  expect(parseKeymap({ tabNew: "Alt+3" }).tabNew).toEqual(DEFAULT_KEYMAP.tabNew);
});

test("a letter or a digit with no modifier is a bad chord, because it would type text", () => {
  expect(parseChord("k")).toBeNull();
  expect(parseChord("7")).toBeNull();
});

test("bad chord text gives null", () => {
  const bad = [
    "",
    "+",
    "Ctrl+",
    "+K",
    "Ctrl+Ctrl+K",
    "Ctrl+Alt+Alt+K",
    "Shift+K",
    "Meta+K",
    "Ctrl+Enter",
    "Ctrl+Escape",
    "Ctrl+Up",
    "Ctrl+KK",
    "Ctrl+!",
    "Ctrl+ K",
    " Ctrl+K",
    "Ctrl+K ",
    "F13",
    "F0",
    "F01",
    "Ctrl+F13",
    "Ctrl+Space",
    "Ctrl+k+k",
  ];
  for (const text of bad) expect(parseChord(text)).toBeNull();
});

test("a reserved chord gives null, including the control keys that other keys already send", () => {
  for (const text of ["Ctrl+C", "Ctrl+H", "Ctrl+I", "Ctrl+J", "Ctrl+M", "Ctrl+Q", "Ctrl+S", "Ctrl+Z", "ctrl+c"]) {
    expect(parseChord(text)).toBeNull();
  }
  // Alt is not the same key as Ctrl: Alt+C is not reserved.
  expect(parseChord("Alt+C")).toEqual({ key: "c", ctrl: false, alt: true });
});

test("a Ctrl chord with a reserved letter is reserved whatever Alt is", () => {
  for (const text of ["Ctrl+Alt+C", "alt+ctrl+c", "Ctrl+Alt+H", "Ctrl+Alt+I", "Ctrl+Alt+J", "Ctrl+Alt+M", "Ctrl+Alt+Q", "Ctrl+Alt+S", "Ctrl+Alt+Z"]) {
    expect(parseChord(text)).toBeNull();
  }
  // Ctrl+Alt with a letter that is not reserved still parses.
  expect(parseChord("Ctrl+Alt+K")).toEqual({ key: "k", ctrl: true, alt: true });
});

test("a reserved Ctrl+Alt chord gives that action its default", () => {
  expect(parseKeymap({ palette: "Ctrl+Alt+C" }).palette).toEqual(DEFAULT_KEYMAP.palette);
  expect(parseKeymap({ new: "alt+ctrl+m" }).new).toEqual(DEFAULT_KEYMAP.new);
  expect(parseConsoleConfig('{"theme":"light","keys":{"new":"Ctrl+Alt+Q"}}').keys).toEqual(DEFAULT_KEYMAP);
});

test("wrong types for a chord give null", () => {
  for (const value of [7, true, null, undefined, [], ["Ctrl+K"], { key: "k" }, () => "Ctrl+K"]) {
    expect(parseChord(value)).toBeNull();
  }
});

test("a huge chord text gives null, without reading it further", () => {
  expect(parseChord("Ctrl+".repeat(10_000) + "K")).toBeNull();
  expect(parseChord("Ctrl+" + "k".repeat(MAX_CHORD_CHARS))).toBeNull();
});

test("a valid file chord replaces the default for that action only", () => {
  const keys = parseKeymap({ sessions: "Alt+9" });
  expect(keys.sessions).toEqual({ key: "9", ctrl: false, alt: true });
  expect(keys.palette).toEqual(DEFAULT_KEYMAP.palette);
  expect(keys.help).toEqual(DEFAULT_KEYMAP.help);
});

test("a value that is not an object gives the default keymap", () => {
  for (const value of [null, [], "Ctrl+K", 7, true, undefined]) {
    expect(parseKeymap(value)).toEqual(DEFAULT_KEYMAP);
  }
});

test("an unknown action name is ignored", () => {
  expect(parseKeymap({ quit: "Ctrl+Q", "open-all": "Alt+1" })).toEqual(DEFAULT_KEYMAP);
});

test("hostile action names are ignored, with bidi, escape and control characters in them", () => {
  const hostile = {
    "palette‮": "Alt+1",
    "sessions\u001b[2J": "Alt+2",
    "new\u0007": "Alt+3",
    "​cancel": "Alt+4",
  };
  expect(parseKeymap(hostile)).toEqual(DEFAULT_KEYMAP);
});

test("prototype keys are never read as actions, and never change the keymap", () => {
  const value = JSON.parse('{"__proto__":{"palette":"Alt+9"},"constructor":"Alt+8","toString":"Alt+7"}');
  expect(parseKeymap(value)).toEqual(DEFAULT_KEYMAP);
  expect(parseKeymap(JSON.parse('{"palette":"Alt+9","__proto__":"Alt+1"}')).palette).toEqual({ key: "9", ctrl: false, alt: true });
  expect(({} as Record<string, unknown>).palette).toBeUndefined();
});

test("an inherited property of the object is not read", () => {
  const inherited = Object.create({ sessions: "Alt+5" }) as Record<string, unknown>;
  expect(parseKeymap(inherited)).toEqual(DEFAULT_KEYMAP);
});

test("a chord that is a reserved key gives that action its default", () => {
  expect(parseKeymap({ palette: "Ctrl+C" }).palette).toEqual(DEFAULT_KEYMAP.palette);
  expect(parseKeymap({ new: "Ctrl+M" }).new).toEqual(DEFAULT_KEYMAP.new);
});

test("a wrong type for an action value gives that action its default", () => {
  expect(parseKeymap({ sessions: 7, new: null, retry: ["Alt+1"], cancel: { key: "x" } })).toEqual(DEFAULT_KEYMAP);
});

test("two actions cannot share a chord: the second one keeps its default", () => {
  const keys = parseKeymap({ sessions: "Alt+9", new: "Alt+9" });
  expect(keys.sessions).toEqual({ key: "9", ctrl: false, alt: true });
  expect(keys.new).toEqual(DEFAULT_KEYMAP.new);
});

test("a chord that is the default of another action is ignored, even when that action has its own chord", () => {
  // Ctrl+K is the palette default. Giving it to sessions is a clash, so sessions keeps Ctrl+O.
  expect(parseKeymap({ sessions: "Ctrl+K" }).sessions).toEqual(DEFAULT_KEYMAP.sessions);
  // Ctrl+O is the sessions default. Giving it to palette is a clash, so palette keeps Ctrl+K.
  expect(parseKeymap({ palette: "Ctrl+O" }).palette).toEqual(DEFAULT_KEYMAP.palette);
});

test("the result never has two actions on one chord, whatever the file says", () => {
  const every = Object.fromEntries(KEY_ACTIONS.map((action, index) => [action, index % 2 === 0 ? "Ctrl+K" : "Alt+3"]));
  const keys = parseKeymap(every);
  const ids = KEY_ACTIONS.map((action) => chordId(keys[action]));
  expect(new Set(ids).size).toBe(KEY_ACTIONS.length);
});

test("a keys object in the settings file is read, and a bad one gives the defaults", () => {
  expect(parseConsoleConfig('{"theme":"light","keys":{"new":"Alt+G"}}').keys.new).toEqual({ key: "g", ctrl: false, alt: true });
  expect(parseConsoleConfig('{"theme":"light","keys":"Ctrl+K"}').keys).toEqual(DEFAULT_KEYMAP);
  expect(parseConsoleConfig('{"theme":"light","keys":{"new":"Ctrl+C"}}').keys).toEqual(DEFAULT_KEYMAP);
});

test("a huge keys object gives the defaults with the whole file", () => {
  const padding = "x".repeat(MAX_CONFIG_BYTES);
  expect(parseConsoleConfig(`{"keys":{"new":"Alt+N"},"pad":"${padding}"}`).keys).toEqual(DEFAULT_KEYMAP);
});

test("a deep or wide keys object does not throw", () => {
  const deep = "[".repeat(5000) + "]".repeat(5000);
  expect(parseKeymap(JSON.parse(`{"new":${deep}}`))).toEqual(DEFAULT_KEYMAP);
  const wide: Record<string, string> = {};
  for (let index = 0; index < 2000; index += 1) wide[`a${index}`] = "Alt+1";
  expect(parseKeymap(wide)).toEqual(DEFAULT_KEYMAP);
});

test("matchAction finds the action of a key press, and only that one", () => {
  expect(matchAction(DEFAULT_KEYMAP, { key: "k", ctrl: true, alt: false, shift: false })).toBe("palette");
  expect(matchAction(DEFAULT_KEYMAP, { key: "K", ctrl: true, alt: false, shift: false })).toBe("palette");
  expect(matchAction(DEFAULT_KEYMAP, { key: "f1", ctrl: false, alt: false, shift: false })).toBe("help");
  expect(matchAction(DEFAULT_KEYMAP, { key: "k", ctrl: false, alt: false, shift: false })).toBeNull();
  expect(matchAction(DEFAULT_KEYMAP, { key: "k", ctrl: true, alt: true, shift: false })).toBeNull();
  expect(matchAction(DEFAULT_KEYMAP, { key: "k", ctrl: true, alt: false, shift: true })).toBeNull();
  expect(matchAction(DEFAULT_KEYMAP, { key: "return", ctrl: false, alt: false, shift: false })).toBeNull();
});

test("matchAction uses the keymap it is given", () => {
  const keys: Keymap = parseKeymap({ new: "Alt+G" });
  expect(matchAction(keys, { key: "g", ctrl: false, alt: true, shift: false })).toBe("new");
  expect(matchAction(keys, { key: "g", ctrl: true, alt: false, shift: false })).toBeNull();
});

test("matchAction finds the tab actions on their Alt chords", () => {
  expect(matchAction(DEFAULT_KEYMAP, { key: "t", ctrl: false, alt: true, shift: false })).toBe("tabNew");
  expect(matchAction(DEFAULT_KEYMAP, { key: "w", ctrl: false, alt: true, shift: false })).toBe("tabClose");
  expect(matchAction(DEFAULT_KEYMAP, { key: "n", ctrl: false, alt: true, shift: false })).toBe("tabNext");
  expect(matchAction(DEFAULT_KEYMAP, { key: "p", ctrl: false, alt: true, shift: false })).toBe("tabPrev");
  expect(matchAction(DEFAULT_KEYMAP, { key: "3", ctrl: false, alt: true, shift: false })).toBeNull();
});

test("the help lines and the footer text show the chords as plain text only", () => {
  const lines = keymapLines(DEFAULT_KEYMAP);
  expect(lines).toHaveLength(KEY_ACTIONS.length);
  expect(lines[0]).toBe("Ctrl+K  open the command menu");
  expect(keymapSummary(DEFAULT_KEYMAP)).toContain("Ctrl+K palette");
  // The footer names each action in plain words, never by its id (card 21.20k).
  expect(keymapSummary(DEFAULT_KEYMAP)).toContain("Alt+T new tab, Alt+W close tab, Alt+N next tab, Alt+P previous tab");
  expect(keymapSummary(DEFAULT_KEYMAP)).not.toContain("tabNew");
  expect(chordText({ key: "f1", ctrl: false, alt: false })).toBe("F1");
  // Only printable ASCII: no escape, no bidi, no control character.
  for (const text of [...lines, keymapSummary(DEFAULT_KEYMAP)]) expect(/^[\x20-\x7e]*$/.test(text)).toBe(true);
});
