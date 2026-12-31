// Tests of the comment-preserving edit (ADR 0052 D4a). The fuzz oracle below is a separate tokenizer and does not
// import the edit's comment or gap code. Every case runs in memory; nothing reads or writes a file.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  checkComments,
  checkMeaning,
  checkOuter,
  editSettings,
  EDIT_REFUSED_TEXT,
  loadAsClient,
  type EditRefusal,
  type SettingChange,
  type TextEdit,
} from "./settings-edit";
import { parseJsonc, type SpanRecord } from "./jsonc";
import { chordId } from "./keymap";
import type { ConsoleConfig } from "./console-config";
import { SETTINGS_CATALOGUE, type SettingRow } from "./settings-catalogue";

const encoder = new TextEncoder();
const bytesOf = (text: string): Uint8Array => encoder.encode(text);
const theme = (value: string): SettingChange => ({ key: "theme", value });

/** The edit of a text. The result is the new text, or the refusal reason. */
function run(text: string, changes: SettingChange[]): { ok: true; text: string; edits: readonly TextEdit[] } | { ok: false; reason: EditRefusal } {
  return editSettings(bytesOf(text), changes);
}

/** The new text. A refused edit fails the test with its reason. */
function edited(text: string, changes: SettingChange[]): string {
  const result = run(text, changes);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.text;
}

function refusedBy(text: string, changes: SettingChange[]): EditRefusal | "none" {
  const result = run(text, changes);
  return result.ok ? "none" : result.reason;
}

/** A text of exactly `total` bytes: a root with a padded string and theme "dark" at the end. */
function sized(total: number): string {
  const head = '{"pad":"';
  const tail = '","theme":"dark"}';
  return head + "x".repeat(total - head.length - tail.length) + tail;
}

// ---------------------------------------------------------------------------------------------------------------
// Refusals. Each named refusal has its own test. A refusal holds one fixed reason and no input text.
// ---------------------------------------------------------------------------------------------------------------

test("an empty file is refused", () => {
  expect(refusedBy("", [theme("light")])).toBe("empty");
});

test("a byte order mark is refused", () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...bytesOf("{}")]);
  expect(editSettings(bytes, [theme("light")])).toEqual({ ok: false, reason: "bom" });
});

test("invalid UTF-8 is refused", () => {
  const bytes = new Uint8Array([0x7b, 0xff, 0x7d]);
  expect(editSettings(bytes, [theme("light")])).toEqual({ ok: false, reason: "not-utf8" });
});

test("a file over the cap is refused, and a file at the cap is read", () => {
  expect(refusedBy(sized(4097), [theme("light")])).toBe("over-cap");
  expect(refusedBy(sized(4096), [])).toBe("none");
});

test("a comment-only file and a broken file are refused", () => {
  expect(refusedBy("// only a comment\n", [theme("light")])).toBe("not-valid");
  expect(refusedBy('{"a":', [theme("light")])).toBe("not-valid");
  expect(refusedBy("{'a':1}", [theme("light")])).toBe("not-valid");
});

test("a root that is not an object is refused", () => {
  expect(refusedBy("[]", [theme("light")])).toBe("not-object");
  expect(refusedBy("1", [theme("light")])).toBe("not-object");
});

test("a keys value that is not an object is refused", () => {
  expect(refusedBy('{"keys":"x"}', [theme("light")])).toBe("keys-not-object");
  expect(refusedBy('{"keys":[]}', [{ key: "keys.help", value: "F6" }])).toBe("keys-not-object");
});

test("an unknown key is refused", () => {
  expect(refusedBy("{}", [{ key: "theme2", value: "light" }])).toBe("unknown-key");
  expect(refusedBy("{}", [{ key: "keys.nope", value: "F6" }])).toBe("unknown-key");
});

test("a key given twice is refused", () => {
  expect(refusedBy("{}", [theme("light"), theme("dark")])).toBe("duplicate-change");
});

test("a bad choice or a bad chord is refused, and a chord over 16 characters too", () => {
  expect(refusedBy("{}", [theme("blue")])).toBe("bad-value");
  expect(refusedBy("{}", [{ key: "startToolBlocks", value: "closed" }])).toBe("bad-value");
  expect(refusedBy("{}", [{ key: "keys.palette", value: "Ctrl+" }])).toBe("bad-value");
  expect(refusedBy("{}", [{ key: "keys.palette", value: "Ctrl+Ctrl+k" }])).toBe("bad-value");
  expect(refusedBy("{}", [{ key: "keys.palette", value: "Ctrl+" + "k".repeat(12) }])).toBe("bad-value");
});

test("an object or an array at a catalogue key is refused", () => {
  expect(refusedBy('{"theme":{"x":1}}', [theme("light")])).toBe("container-value");
  expect(refusedBy('{"theme":[1]}', [theme("light")])).toBe("container-value");
  expect(refusedBy('{"keys":{"palette":[1]}}', [{ key: "keys.palette", value: "Ctrl+B" }])).toBe("container-value");
});

test("a duplicate key in the file is refused", () => {
  expect(refusedBy('{"theme":"dark","theme":"light"}', [theme("light")])).toBe("not-valid");
});

test("a secret key in the file is refused by the loader check", () => {
  expect(refusedBy('{"token":"x"}', [theme("light")])).toBe("check-d");
  expect(refusedBy('{"a":{"apiKey":"x"}}', [theme("light")])).toBe("check-d");
});

test("a gated key that the file already holds is not a new notice, so the edit goes on", () => {
  expect(refusedBy('{"plugin":1}', [theme("light")])).toBe("none");
});

test("a change that creates a notice is refused by the loader check", () => {
  // The seam: a loader that adds a notice only to the edited text. The file itself has no notice.
  const noticeOnEdit = (text: string) => (text.includes('"light"') ? { ...loadAsClient(text), notice: "new notice" } : loadAsClient(text));
  const result = editSettings(bytesOf("{}"), [theme("light")], noticeOnEdit);
  expect(result).toEqual({ ok: false, reason: "check-d" });
  const kept = editSettings(bytesOf("{}"), [theme("dark")], noticeOnEdit);
  expect(kept.ok).toBe(true);
});

test("a change that leaves another key with a new value is refused by the effective check", () => {
  // tabPrev is F5 in the file. Setting palette to F5 takes F5 first, so tabPrev falls back to its default.
  expect(refusedBy('{"keys":{"tabPrev":"F5"}}', [{ key: "keys.palette", value: "F5" }])).toBe("check-d");
  // The leader is F7 in the file. Setting help to F7 takes F7, so the leader falls back to its default.
  expect(refusedBy('{"keys":{"leader":"F7"}}', [{ key: "keys.help", value: "F7" }])).toBe("check-d");
  // tabPrev is ignored in the file, because palette holds F5. Setting palette to F6 makes tabPrev active.
  expect(refusedBy('{"keys":{"palette":"F5","tabPrev":"F5"}}', [{ key: "keys.palette", value: "F6" }])).toBe("check-d");
});

test("a swap of two keys, with both in the changes, still passes", () => {
  const changes = [
    { key: "keys.palette", value: "F6" },
    { key: "keys.help", value: "Ctrl+B" },
  ];
  expect(edited('{"keys":{"palette":"Ctrl+B","help":"F6"}}', changes)).toBe('{"keys":{"palette":"F6","help":"Ctrl+B"}}');
});

test("a chord with a non-ASCII character is refused, even when it lowercases to ASCII", () => {
  // U+212A (Kelvin sign) lowercases to "k", so parseChord reads it as Ctrl+K unless the ASCII rule runs first.
  expect(refusedBy("{}", [{ key: "keys.palette", value: "Ctrl+\u212A" }])).toBe("bad-value");
});

test("a chord that another action already uses is refused by the loader check", () => {
  expect(refusedBy("{}", [{ key: "keys.palette", value: "Ctrl+O" }])).toBe("check-d");
});

test("a leader chord equal to an action chord is refused by the loader check", () => {
  expect(refusedBy("{}", [{ key: "keys.leader", value: "Ctrl+K" }])).toBe("check-d");
});

test("the refusal message holds no input text", () => {
  expect(EDIT_REFUSED_TEXT).toBe("The file cannot be edited safely. Nothing was saved. Edit it by hand.");
});

// ---------------------------------------------------------------------------------------------------------------
// The three edit types, byte for byte.
// ---------------------------------------------------------------------------------------------------------------

test("a scalar value is replaced in place", () => {
  expect(edited('{"theme":"dark"}', [theme("light")])).toBe('{"theme":"light"}');
});

test("a value of another scalar type is replaced by our string", () => {
  expect(edited('{"theme":42}', [theme("light")])).toBe('{"theme":"light"}');
  expect(edited('{"theme":null}', [theme("light")])).toBe('{"theme":"light"}');
});

test("an escaped key matches and its value is replaced in place", () => {
  expect(edited('{"th\\u0065me":"dark"}', [theme("light")])).toBe('{"th\\u0065me":"light"}');
});

test("a block comment after a replaced value is kept", () => {
  expect(edited('{"theme":"dark" /* c */}', [theme("light")])).toBe('{"theme":"light" /* c */}');
});

test("a missing key is inserted after the last value with a comma, on one line", () => {
  expect(edited('{"a":1}', [theme("light")])).toBe('{"a":1, "theme": "light"}');
});

test("a missing key is inserted on its own line, with the indent of the last member", () => {
  expect(edited('{\n\t"a": 1\n}', [theme("light")])).toBe('{\n\t"a": 1,\n\t"theme": "light"\n}');
});

test("two missing keys on their own lines are separated by a comma", () => {
  expect(edited('{\n  "a": 1\n}', [theme("light"), { key: "startSidebar", value: "hidden" }])).toBe(
    '{\n  "a": 1,\n  "theme": "light",\n  "startSidebar": "hidden"\n}',
  );
});

test("a file with CRLF keeps CRLF on the new line", () => {
  expect(edited('{\r\n\t"a": 1\r\n}', [theme("light")])).toBe('{\r\n\t"a": 1,\r\n\t"theme": "light"\r\n}');
});

test("a line comment after the last value keeps its place, and the comma goes before it", () => {
  expect(edited('{\n  "a": 1 // keep me\n}', [theme("light")])).toBe('{\n  "a": 1, // keep me\n  "theme": "light"\n}');
});

test("a trailing comma is kept and the new member follows it", () => {
  expect(edited('{\n  "a": 1,\n}', [theme("light")])).toBe('{\n  "a": 1,\n  "theme": "light"\n}');
});

test("an empty object gets the member on the same line", () => {
  expect(edited("{}", [theme("light")])).toBe('{"theme": "light"}');
});

test("an empty object with a comment on the first line gets the member on its own line", () => {
  expect(edited("{ // c\n}", [theme("light")])).toBe('{ // c\n  "theme": "light"\n}');
});

test("a comment after the last brace stays after the brace", () => {
  expect(edited("{}\n// after", [theme("light")])).toBe('{"theme": "light"}\n// after');
});

test("a missing keys object is added as one member on one line", () => {
  expect(edited("{}", [{ key: "keys.palette", value: "Ctrl+B" }, { key: "keys.help", value: "F6" }])).toBe(
    '{"keys": {"palette": "Ctrl+B", "help": "F6"}}',
  );
});

test("a missing key inside an existing keys object is added on its own line", () => {
  expect(edited('{\n  "keys": {\n    "help": "F6"\n  }\n}', [{ key: "keys.palette", value: "Ctrl+B" }])).toBe(
    '{\n  "keys": {\n    "help": "F6",\n    "palette": "Ctrl+B"\n  }\n}',
  );
});

test("a theme key inside another object is not matched, and a comment with the name is not matched", () => {
  expect(edited('{"x":{"theme":"dark"}}', [theme("light")])).toBe('{"x":{"theme":"dark"}, "theme": "light"}');
  expect(edited('{\n  // "theme": "dark"\n  "a": 1\n}', [theme("light")])).toBe(
    '{\n  // "theme": "dark"\n  "a": 1,\n  "theme": "light"\n}',
  );
});

test("a string that holds comment marks and braces is kept byte for byte", () => {
  const text = '{"a":"// x /* y */ }, {","theme":"dark"}';
  expect(edited(text, [theme("light")])).toBe('{"a":"// x /* y */ }, {","theme":"light"}');
});

test("multi-byte text outside the edit is kept byte for byte", () => {
  const text = '{"name":"caf\u00e9 \u{1F642}","theme":"dark"}';
  expect(edited(text, [theme("light")])).toBe('{"name":"caf\u00e9 \u{1F642}","theme":"light"}');
});

test("the size is counted in bytes, so a multi-byte text near the cap is refused", () => {
  const text = '{"pad":"' + "\u00e9".repeat(2100) + '"}';
  expect(bytesOf(text).length).toBeGreaterThan(4096);
  expect(refusedBy(text, [theme("light")])).toBe("over-cap");
});

test("the 4096-byte result is kept and the 4097-byte result is refused by the size check", () => {
  // The input is 4095 bytes; the change adds one byte (dark to light), so the result is 4096.
  expect(edited(sized(4095), [theme("light")]).length).toBe(4096);
  // The input is 4096 bytes, the result 4097.
  expect(editSettings(bytesOf(sized(4096)), [theme("light")])).toEqual({ ok: false, reason: "check-e" });
});

test("nesting of 32 levels is edited and 33 levels is refused", () => {
  // The root is level 1. Each "{" after the first adds one level, so 31 repeats make 32 levels and 32 make 33.
  const ok = '{"deep":' + '{"a":'.repeat(31) + "1" + "}".repeat(31) + "}";
  expect(edited(ok, [theme("light")])).toBe(ok.slice(0, -1) + ', "theme": "light"}');
  const deep = '{"deep":' + '{"a":'.repeat(32) + "1" + "}".repeat(32) + "}";
  expect(refusedBy(deep, [theme("light")])).toBe("not-valid");
});

test("the same change twice changes nothing more", () => {
  const once = edited('{\n  "a": 1 // c\n}', [theme("light"), { key: "keys.help", value: "F6" }]);
  expect(edited(once, [theme("light"), { key: "keys.help", value: "F6" }])).toBe(once);
});

test("no change returns the same text", () => {
  expect(edited('{\n  "a": 1 // c\n}', [])).toBe('{\n  "a": 1 // c\n}');
});

test("a keys key that sits at the root with the same name as a catalogue key does not change the root", () => {
  expect(edited('{"keys":{"theme":"dark"}}', [theme("light")])).toBe('{"keys":{"theme":"dark"}, "theme": "light"}');
});

test("the edit list is sorted, does not overlap, and lists the replace before the insert at its end", () => {
  const result = run('{"theme":"dark"}', [theme("light"), { key: "keys.help", value: "F6" }]);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  const starts = result.edits.map((edit) => edit.start);
  expect(starts).toEqual([...starts].sort((a, b) => a - b));
  for (let index = 1; index < result.edits.length; index++) {
    expect(result.edits[index]?.start).toBeGreaterThanOrEqual(result.edits[index - 1]?.end ?? 0);
  }
});

test("settings-edit.ts has no direct node: import (its loader import of cli-config is not checked here)", () => {
  const source = readFileSync(join(import.meta.dir, "settings-edit.ts"), "utf8");
  expect(source).not.toContain('from "node:');
});

// ---------------------------------------------------------------------------------------------------------------
// Each check on its own, with a tampered result. Each must refuse with its own reason (ADR 0052 D4a checks a to c).
// ---------------------------------------------------------------------------------------------------------------

const CHECK_ORIGINAL = '{\n  "a": 1, // note\n  "theme": "dark"\n}';

/** The refusal reason of a check, or "none" when it passes. */
function checkReason(check: () => void): string {
  try {
    check();
    return "none";
  } catch (error) {
    return (error as { reason?: string }).reason ?? "unexpected";
  }
}

function rowOf(key: string): SettingRow {
  const row = SETTINGS_CATALOGUE.find((item) => item.key === key);
  if (row === undefined) throw new Error(`no catalogue row ${key}`);
  return row;
}

test("check a refuses a changed byte outside the edits and overlapping edits, and passes the real result", () => {
  const result = run(CHECK_ORIGINAL, [theme("light")]);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  expect(checkReason(() => checkOuter(CHECK_ORIGINAL, result.edits, result.text))).toBe("none");
  const tampered = result.text.replace('"a": 1', '"a": 2');
  expect(checkReason(() => checkOuter(CHECK_ORIGINAL, result.edits, tampered))).toBe("check-a");
  const overlapping: TextEdit[] = [
    { start: 5, end: 9, text: "x" },
    { start: 7, end: 10, text: "y" },
  ];
  expect(checkReason(() => checkOuter(CHECK_ORIGINAL, overlapping, CHECK_ORIGINAL))).toBe("check-a");
});

test("check b refuses a changed value outside the changed keys and a reordered key list, and passes the real result", () => {
  const ordered = [{ row: rowOf("theme"), value: "light" }];
  const result = run(CHECK_ORIGINAL, [theme("light")]);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  expect(checkReason(() => checkMeaning(CHECK_ORIGINAL, ordered, result.text))).toBe("none");
  const changedOther = result.text.replace('"a": 1', '"a": 2');
  expect(checkReason(() => checkMeaning(CHECK_ORIGINAL, ordered, changedOther))).toBe("check-b");
  const reordered = '{\n  "theme": "light",\n  "a": 1 // note\n}';
  expect(checkReason(() => checkMeaning(CHECK_ORIGINAL, ordered, reordered))).toBe("check-b");
});

test("check c refuses a lost comment and an altered comment, and passes the real result", () => {
  const result = run(CHECK_ORIGINAL, [theme("light")]);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  expect(checkReason(() => checkComments(CHECK_ORIGINAL, result.text))).toBe("none");
  const lost = result.text.replace(" // note", "");
  expect(checkReason(() => checkComments(CHECK_ORIGINAL, lost))).toBe("check-c");
  const altered = result.text.replace("// note", "// NOTE");
  expect(checkReason(() => checkComments(CHECK_ORIGINAL, altered))).toBe("check-c");
});

// ---------------------------------------------------------------------------------------------------------------
// Seeded fuzz. The oracle below is its own tokenizer; it does not use the comment or gap code of the edit.
// ---------------------------------------------------------------------------------------------------------------

const FUZZ_SEED = Number(process.env.SETTINGS_FUZZ_SEED ?? 52031);
const FUZZ_CASES = Number(process.env.SETTINGS_FUZZ_CASES ?? 5000);

/** A linear congruential generator. Each seed gives the same cases. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return {
    next,
    int: (count: number): number => Math.floor(next() * count),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

type Gen = ReturnType<typeof generator>;

const CHANGE_CHORDS = ["Ctrl+B", "Ctrl+D", "Ctrl+U", "Ctrl+P", "Alt+R", "F6"];
const JUNK_CHORDS = ['"F7"', '"Alt+Z"', '"x"', "1"];
const VALUES = ['"x"', '"// not a comment"', '"/* a */"', '"}, {"', '"a,b"', '"say \\"hi\\""', '"\\u0041"', '"tab\\tx"', '"\u00fcn\u00ef"', '"dark"', '"blue"', "1", "-2.5e3", "true", "false", "null", "[1, 2, ]", '{"deep": [{"x": "theme"}]}'];
const ROOT_NAMES = ["theme", "startSidebar", "startToolBlocks", "keys", "alpha", "beta", "gamma", "nested", "items"];
const KEY_NAMES = ["palette", "sessions", "leader", "help", "tabNew", "junk"];
const CATALOGUE_NAMES = ["startSidebar", "startToolBlocks"];

/** A name as written: the plain name, or with its first character escaped. */
function nameText(g: Gen, name: string): string {
  if (g.int(3) === 0) return `"\\u${name.charCodeAt(0).toString(16).padStart(4, "0")}${name.slice(1)}"`;
  return `"${name}"`;
}

/** Whitespace or a comment. A line comment always ends with a line break, so the next token starts on a new line. */
function gap(g: Gen, eol: string): string {
  switch (g.int(10)) {
    case 0:
    case 1:
    case 2:
      return "";
    case 3:
      return " ";
    case 4:
      return "\t";
    case 5:
      return ` /* c ${g.int(9)} */ `;
    case 6:
      return ` // note "theme" {x}${eol}`;
    case 7:
      return eol;
    default:
      return " ";
  }
}

/** The members of one object. Names are unique by decoded value, so the text is valid JSONC. */
function members(g: Gen, names: readonly string[], eol: string, joiner: string, valueOf: (name: string) => string): string {
  const count = g.int(names.length + 1);
  const chosen = [...names].sort(() => g.next() - 0.5).slice(0, count);
  const parts = chosen.map((name) => `${gap(g, eol)}${nameText(g, name)}${gap(g, eol)}:${gap(g, eol)}${valueOf(name)}${gap(g, eol)}`);
  if (parts.length === 0) return gap(g, eol);
  const trailing = g.int(4) === 0 ? `${gap(g, eol)},` : "";
  return parts.join("," + joiner) + trailing;
}

/** A generated settings file. It is valid JSONC by construction, small, and holds no secret or gated key. */
function generateFile(g: Gen): string {
  const eol = g.int(3) === 0 ? "\r\n" : "\n";
  const indent = g.int(2) === 0 ? "" : `${eol}  `;
  const rootValue = (name: string): string => {
    if (name === "keys") return `{${members(g, KEY_NAMES, eol, indent, () => g.pick(JUNK_CHORDS))}}`;
    if (name === "theme") return g.pick(['"dark"', '"light"', '"blue"', "7"]);
    // A catalogue key holds a scalar: an object or an array there is refused by design, so the valid cases avoid it.
    if (CATALOGUE_NAMES.includes(name)) return g.pick(VALUES.filter((value) => !value.startsWith("[") && !value.startsWith("{")));
    return g.pick(VALUES);
  };
  const body = members(g, ROOT_NAMES, eol, indent, rootValue);
  const tail = g.int(4) === 0 ? ` // tail${eol}` : "";
  return `${gap(g, eol)}{${body}}${tail}`;
}

/** A random set of 1 to 5 changes. Chords come from a pool that no default or generated file chord uses. */
function generateChanges(g: Gen): SettingChange[] {
  const rows = [...SETTINGS_CATALOGUE].sort(() => g.next() - 0.5).slice(0, 1 + g.int(5));
  const chords = [...CHANGE_CHORDS].sort(() => g.next() - 0.5);
  return rows.map((row) => {
    if (row.choices !== null) return { key: row.key, value: g.pick(row.choices) };
    return { key: row.key, value: chords.pop() ?? "F6" };
  });
}

/** Oracle: the text with each edit applied in order. A gap must be copied, so the result equals this. */
function oracleApply(original: string, edits: readonly TextEdit[]): string {
  let out = "";
  let pos = 0;
  for (const edit of edits) {
    if (edit.start < pos) throw new Error("oracle: edits overlap");
    out += original.slice(pos, edit.start) + edit.text;
    pos = edit.end;
  }
  return out + original.slice(pos);
}

/** Oracle: the comments of a text, from its own regular expression. A string token is skipped first. */
const TOKEN = /"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[\s\S]/g;
function oracleComments(text: string): string[] {
  return [...text.matchAll(TOKEN)].map((match) => match[0]).filter((token) => token.startsWith("//") || token.startsWith("/*"));
}

/** Oracle: the original keys keep their order and their values, except the changed ones; new keys are only the changed ones. */
function oracleMeaning(before: Record<string, unknown>, after: Record<string, unknown>, changes: SettingChange[]): string | null {
  const beforeKeys = Object.keys(before);
  const afterKeys = Object.keys(after);
  if (beforeKeys.some((key, index) => afterKeys[index] !== key)) return "root key order";
  const rootChanged = new Map<string, string>();
  const keysChanged = new Map<string, string>();
  for (const change of changes) {
    if (change.key.startsWith("keys.")) keysChanged.set(change.key.slice(5), change.value);
    else rootChanged.set(change.key, change.value);
  }
  const has = (record: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);
  const addedRoot = [...rootChanged.keys()].filter((key) => !has(before, key));
  if (keysChanged.size > 0 && !has(before, "keys")) addedRoot.push("keys");
  if (JSON.stringify(afterKeys.slice(beforeKeys.length).sort()) !== JSON.stringify(addedRoot.sort())) return "added root keys";
  for (const key of afterKeys) {
    if (key === "keys" && keysChanged.size > 0) {
      const keysBefore = (before.keys ?? {}) as Record<string, unknown>;
      const keysAfter = after.keys as Record<string, unknown>;
      const keyNamesBefore = Object.keys(keysBefore);
      const keyNamesAfter = Object.keys(keysAfter);
      if (keyNamesBefore.some((name, index) => keyNamesAfter[index] !== name)) return "keys key order";
      const addedKeys = [...keysChanged.keys()].filter((name) => !has(keysBefore, name));
      if (JSON.stringify(keyNamesAfter.slice(keyNamesBefore.length).sort()) !== JSON.stringify(addedKeys.sort())) return "added keys";
      for (const name of keyNamesAfter) {
        const expected = keysChanged.has(name) ? keysChanged.get(name) : keysBefore[name];
        if (JSON.stringify(expected) !== JSON.stringify(keysAfter[name])) return "keys value";
      }
      continue;
    }
    const expected = rootChanged.has(key) ? rootChanged.get(key) : before[key];
    if (JSON.stringify(expected) !== JSON.stringify(after[key])) return `value of ${key}`;
  }
  return null;
}

/** The effective value of each catalogue row, as text, from the loader. The oracle uses it, not the edit's code. */
function effectsOf(config: ConsoleConfig): Record<string, string> {
  const out: Record<string, string> = {
    theme: config.theme,
    startSidebar: String(config.startSidebar),
    startToolBlocks: config.startToolBlocks,
    "keys.leader": chordId(config.leader),
  };
  for (const [name, chord] of Object.entries(config.keys)) out[`keys.${name}`] = chordId(chord);
  return out;
}

/**
 * Oracle: true when the changes would move the effect of a key they do not change, so check d must refuse. The expected
 * object is the parsed file with the changes set, loaded as JSON.
 */
function oracleShifts(text: string, changes: SettingChange[]): boolean {
  const expected = JSON.parse(JSON.stringify(parseJsonc(text))) as Record<string, unknown>;
  for (const change of changes) {
    if (!change.key.startsWith("keys.")) {
      expected[change.key] = change.value;
    } else {
      const keys = (expected.keys ?? {}) as Record<string, unknown>;
      keys[change.key.slice(5)] = change.value;
      expected.keys = keys;
    }
  }
  const before = effectsOf(loadAsClient(text).config);
  const after = effectsOf(loadAsClient(JSON.stringify(expected)).config);
  const changed = new Set(changes.map((change) => change.key));
  return Object.keys(before).some((key) => !changed.has(key) && before[key] !== after[key]);
}

/** The names whose value differs between two parsed texts: a root name, or "keys.<name>" inside keys. */
function movedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (name !== "keys" && JSON.stringify(before[name]) !== JSON.stringify(after[name])) out.push(name);
  }
  const beforeKeys = (before.keys ?? {}) as Record<string, unknown>;
  const afterKeys = (after.keys ?? {}) as Record<string, unknown>;
  for (const name of new Set([...Object.keys(beforeKeys), ...Object.keys(afterKeys)])) {
    if (JSON.stringify(beforeKeys[name]) !== JSON.stringify(afterKeys[name])) out.push(`keys.${name}`);
  }
  return out;
}

test(`seeded fuzz: ${FUZZ_CASES} cases hold checks a to e and the oracle`, () => {
  // The seed is printed at start. Set SETTINGS_FUZZ_SEED to rerun a seed (an integer).
  if (!Number.isInteger(FUZZ_SEED)) throw new Error("SETTINGS_FUZZ_SEED must be an integer");
  console.log(`settings fuzz: seed ${FUZZ_SEED}, ${FUZZ_CASES} cases`);
  const g = generator(FUZZ_SEED);
  let refused = 0;
  for (let index = 0; index < FUZZ_CASES; index++) {
    const text = generateFile(g);
    const changes = generateChanges(g);
    const where = `seed ${FUZZ_SEED} case ${index}`;
    const result = run(text, changes);
    if (!result.ok) {
      // The only refusal a generated valid case may get is check d, when a change moves an unchanged key (ADR 0052 D4a).
      expect(result.reason, where).toBe("check-d");
      expect(oracleShifts(text, changes), where).toBe(true);
      refused++;
      continue;
    }
    expect(oracleApply(text, result.edits), where).toBe(result.text);
    expect(oracleComments(result.text), where).toEqual(oracleComments(text));
    const before = parseJsonc(text) as Record<string, unknown>;
    const after = parseJsonc(result.text) as Record<string, unknown>;
    expect(oracleMeaning(before, after, changes), where).toBeNull();
    // A saved case moves only the changed keys (ADR 0052 D3 and D4a): no unchanged key may move.
    const changed = changes.map((change) => change.key);
    expect(movedKeys(before, after).filter((name) => !changed.includes(name)), where).toEqual([]);
    expect(encoder.encode(result.text).length, where).toBeLessThanOrEqual(4096);
    const again = run(result.text, changes);
    expect(again.ok && again.text, where).toBe(result.text);
  }
  // A run where every case is refused would prove nothing, so most cases must be saved.
  console.log(`settings fuzz: ${FUZZ_CASES - refused} saved, ${refused} refused by check d`);
  expect(FUZZ_CASES - refused).toBeGreaterThan(FUZZ_CASES / 2);
}, 300_000);

// ---------------------------------------------------------------------------------------------------------------
// The recorder must not change how the parser reads a text (ADR 0052 D4a). Every shared case runs both ways.
// ---------------------------------------------------------------------------------------------------------------

test("every shared JSONC case gives the same outcome with and without the recorder", () => {
  const fixture = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "jsonc-fixtures", "cases.json"), "utf8")) as {
    cases: { name: string; text: string }[];
  };
  const outcome = (text: string, record?: SpanRecord): unknown => {
    try {
      return { ok: true, value: parseJsonc(text, record) };
    } catch (error) {
      return { ok: false, name: (error as Error).name };
    }
  };
  expect(fixture.cases.length).toBeGreaterThan(30);
  for (const shared of fixture.cases) {
    expect(outcome(shared.text, { root: null, keys: null }), shared.name).toEqual(outcome(shared.text));
  }
});

test("the wiring: plan calls checks a, b, c, e and d, in that order, on the real code text (ADR 0052 D4a)", () => {
  const source = readFileSync(join(import.meta.dir, "settings-edit.ts"), "utf8");
  const start = source.indexOf("function plan(");
  expect(start).toBeGreaterThan(-1);
  const body = source.slice(start, source.indexOf("\n}\n", start));
  // checkOuter is check a, checkMeaning is b, checkComments is c, the size line is e, and checkLoads is d.
  const calls = [
    "checkOuter(original, sorted, text)",
    "checkMeaning(original, ordered, text)",
    "checkComments(original, text)",
    'refuse("check-e")',
    "checkLoads(original, text, ordered, load)",
  ];
  const at = calls.map((call) => body.indexOf(call));
  for (const [index, position] of at.entries()) expect(position, calls[index]).toBeGreaterThan(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});
