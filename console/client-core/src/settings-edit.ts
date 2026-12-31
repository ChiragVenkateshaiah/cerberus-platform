// The comment-preserving edit of the client settings file (ADR 0052 D4a). It is pure: the bytes of the file and the
// changes go in; the new text and its edit list, or one fixed refusal, come out. It reads and writes no file. Check d
// runs the loader on the new text through an in-memory reader. No terminal import.
// Only the catalogue keys change. Three edit types: replace a scalar value, insert a member, insert "keys".
import { chordId, parseChord, type Chord } from "./keymap";
import { SETTINGS_CATALOGUE, type SettingRow } from "./settings-catalogue";
import { MAX_CONFIG_BYTES, type ConsoleConfig } from "./console-config";
import { loadCliConfig, secretName, type CliConfigLoad } from "./cli-config";
import { JsoncError, parseJsonc, type MemberSpan, type ObjectSpan, type SpanRecord } from "./jsonc";

/** One change: a catalogue key and its new value as file text (a choice, or a chord text such as "Ctrl+K"). */
export interface SettingChange {
  readonly key: string;
  readonly value: string;
}

/** One edit of the original text: replace [start, end) with text. Offsets are UTF-16 indexes into the original text. */
export interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** The reasons of a refusal. None holds input text. */
export type EditRefusal =
  | "empty"
  | "over-cap"
  | "bom"
  | "not-utf8"
  | "not-valid"
  | "not-object"
  | "keys-not-object"
  | "unknown-key"
  | "duplicate-change"
  | "bad-value"
  | "container-value"
  | "check-a"
  | "check-b"
  | "check-c"
  | "check-d"
  | "check-e"
  | "internal";

export type EditResult = { ok: true; text: string; edits: readonly TextEdit[] } | { ok: false; reason: EditRefusal };

/** The one line the owner sees for every refusal. It names no file content, no key and no value (ADR 0052 D4a). */
export const EDIT_REFUSED_TEXT = "The file cannot be edited safely. Nothing was saved. Edit it by hand.";

/** Loads the text of a settings file the way the client does. Tests only: the writer never passes a loader (ADR 0052 D4). */
export type TextLoader = (text: string) => CliConfigLoad;

/** The client loader on one in-memory file, named cli.json. Nothing is read from disk. */
export function loadAsClient(text: string): CliConfigLoad {
  return loadCliConfig({
    env: {},
    home: "/",
    readFile: (path) => (path.endsWith("cli.json") ? { status: "ok", text } : { status: "missing" }),
  });
}

/** A refusal inside the edit. The message is the reason only. */
class Refusal extends Error {
  readonly reason: EditRefusal;

  constructor(reason: EditRefusal) {
    super(reason);
    this.name = "Refusal";
    this.reason = reason;
  }
}

/** A member to add: its key and its JSON value text. */
interface Put {
  key: string;
  text: string;
}

/** A change in catalogue order, with its row. */
interface Ordered {
  readonly row: SettingRow;
  readonly value: string;
}

/** The UTF-8 bytes of a text. A function, not a module constant, so the web bundle keeps no top-level code of this file. */
function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
const BOM = [0xef, 0xbb, 0xbf];

/**
 * Edit the settings file. `bytes` is the file as read, and `changes` the catalogue keys to set. Any doubt is a refusal.
 * The result is the new text and its edit list; the writer encodes the text as UTF-8.
 * The third argument is for tests only (check d with another loader). The writer calls this with two arguments.
 */
export function editSettings(bytes: Uint8Array, changes: readonly SettingChange[], load: TextLoader = loadAsClient): EditResult {
  try {
    const { text, edits } = plan(bytes, changes, load);
    return { ok: true, text, edits };
  } catch (error) {
    return { ok: false, reason: error instanceof Refusal ? error.reason : "internal" };
  }
}

function refuse(reason: EditRefusal): never {
  throw new Refusal(reason);
}

/** Every step of the edit, then the checks a to e. Throws a Refusal for every refusal. */
function plan(bytes: Uint8Array, changes: readonly SettingChange[], load: TextLoader): { text: string; edits: TextEdit[] } {
  if (bytes.length === 0) refuse("empty");
  if (bytes.length > MAX_CONFIG_BYTES) refuse("over-cap");
  if (BOM.every((byte, index) => bytes[index] === byte)) refuse("bom");
  const original = decodeExact(bytes);
  const ordered = orderChanges(changes);
  const record: SpanRecord = { root: null, keys: null };
  try {
    parseJsonc(original, record);
  } catch (error) {
    if (error instanceof JsoncError) refuse("not-valid");
    refuse("internal");
  }
  const root = record.root;
  if (root === null) refuse("not-object");
  const keysMember = findMember(root, "keys");
  if (keysMember !== undefined && keysMember.kind !== "object") refuse("keys-not-object");

  const edits: TextEdit[] = [];
  const rootPuts: Put[] = [];
  const keysNew: Put[] = [];
  const keysPuts: Put[] = [];
  let keysSlot = -1;
  for (const { row, value } of ordered) {
    const text = JSON.stringify(value);
    if (!row.key.startsWith("keys.")) {
      const member = findMember(root, row.key);
      if (member === undefined) rootPuts.push({ key: row.key, text });
      else edits.push(replaceValue(member, text));
      continue;
    }
    const name = row.key.slice("keys.".length);
    if (keysMember === undefined) {
      if (keysSlot === -1) {
        keysSlot = rootPuts.length;
        rootPuts.push({ key: "keys", text: "" });
      }
      keysNew.push({ key: name, text });
      continue;
    }
    const keys = record.keys;
    if (keys === null) refuse("internal");
    const inner = findMember(keys, name);
    if (inner === undefined) keysPuts.push({ key: name, text });
    else edits.push(replaceValue(inner, text));
  }
  const slot = rootPuts[keysSlot];
  if (keysSlot !== -1 && slot !== undefined) slot.text = objectText(keysNew);

  if (rootPuts.length > 0) edits.push(...insertMembers(original, root, rootPuts));
  if (keysPuts.length > 0) {
    const keys = record.keys;
    if (keys === null) refuse("internal");
    edits.push(...insertMembers(original, keys, keysPuts));
  }

  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  const text = applyEdits(original, sorted);
  checkOuter(original, sorted, text);
  checkMeaning(original, ordered, text);
  checkComments(original, text);
  // Size runs before the loader, so an oversize result is named check e, not check d.
  if (encode(text).length > MAX_CONFIG_BYTES) refuse("check-e");
  checkLoads(original, text, ordered, load);
  return { text, edits: sorted };
}

/** The bytes as text. The text must encode back to the same bytes, so invalid UTF-8 is refused. */
function decodeExact(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    refuse("not-utf8");
  }
  if (!sameBytes(encode(text), bytes)) refuse("not-utf8");
  return text;
}

/** The catalogue rows that change, in catalogue order. A key outside the catalogue, a key twice, or a bad value is refused. */
function orderChanges(changes: readonly SettingChange[]): Ordered[] {
  const byKey = new Map<string, string>();
  for (const change of changes) {
    const row = SETTINGS_CATALOGUE.find((item) => item.key === change.key);
    if (row === undefined) refuse("unknown-key");
    if (byKey.has(change.key)) refuse("duplicate-change");
    if (!validValue(row, change.value)) refuse("bad-value");
    byKey.set(change.key, change.value);
  }
  return SETTINGS_CATALOGUE.flatMap((row) => {
    const value = byKey.get(row.key);
    return value === undefined ? [] : [{ row, value }];
  });
}

/**
 * A choice must be one of its values. A chord must parse (16 characters at most). Printable ASCII only, checked first:
 * parseChord lower-cases the text, so a non-ASCII letter such as U+212A (Kelvin sign) would otherwise pass as "k".
 */
function validValue(row: SettingRow, value: string): boolean {
  if (!/^[\x20-\x7e]*$/.test(value)) return false;
  if (row.choices !== null) return row.choices.includes(value);
  return parseChord(value) !== null;
}

function findMember(span: ObjectSpan, key: string): MemberSpan | undefined {
  return span.members.find((member) => member.key === key);
}

/** Replace a scalar value. A value that is an object or an array is refused. */
function replaceValue(member: MemberSpan, text: string): TextEdit {
  if (member.kind !== "scalar") refuse("container-value");
  return { start: member.valueStart, end: member.valueEnd, text };
}

/** The text of a new "keys" object on one line. */
function objectText(puts: readonly Put[]): string {
  return `{${puts.map((put) => `"${put.key}": ${put.text}`).join(", ")}}`;
}

/**
 * The inserts into one object. A comma goes after the last value when there is none. On its own line the brace gets
 * the new members before its line, with the indent and line ending of the file. Otherwise they go before the brace.
 */
function insertMembers(text: string, span: ObjectSpan, puts: readonly Put[]): TextEdit[] {
  const edits: TextEdit[] = [];
  const last = span.members[span.members.length - 1];
  if (last !== undefined && span.comma === -1) edits.push({ start: span.lastEnd, end: span.lastEnd, text: "," });
  if (span.braceAlone) {
    const indent = last === undefined ? "  " : indentOf(text, last.keyStart);
    const eol = lineEnding(text, span.lastEnd);
    const body = puts.map((put) => `${indent}"${put.key}": ${put.text}`).join(`,${eol}`) + eol;
    edits.push({ start: span.lineStart, end: span.lineStart, text: body });
  } else {
    const body = puts.map((put) => `"${put.key}": ${put.text}`).join(", ");
    edits.push({ start: span.close, end: span.close, text: (last === undefined ? "" : " ") + body });
  }
  return edits;
}

/** The indent of the line of a key, when only spaces and tabs come before it. Otherwise two spaces. */
function indentOf(text: string, keyStart: number): string {
  const lineStart = text.lastIndexOf("\n", keyStart - 1) + 1;
  const prefix = text.slice(lineStart, keyStart);
  return /^[ \t]*$/.test(prefix) ? prefix : "  ";
}

/** The line ending of the file, read at the first line break after an offset: CRLF or LF. */
function lineEnding(text: string, from: number): string {
  const newline = text.indexOf("\n", from);
  return newline > 0 && text.charAt(newline - 1) === "\r" ? "\r\n" : "\n";
}

/** The text with each edit applied. Edits must be sorted and must not overlap (check a). */
function applyEdits(text: string, edits: readonly TextEdit[]): string {
  let out = "";
  let pos = 0;
  for (const edit of edits) {
    if (edit.start < pos || edit.end < edit.start || edit.end > text.length) refuse("check-a");
    out += text.slice(pos, edit.start) + edit.text;
    pos = edit.end;
  }
  return out + text.slice(pos);
}

/**
 * Check a: the outside bytes are unchanged. The gaps between the edits, in the original and in the result, must be
 * equal byte for byte. It uses the offsets of the edits only.
 */
export function checkOuter(original: string, edits: readonly TextEdit[], result: string): void {
  let oldPos = 0;
  let newPos = 0;
  for (const edit of edits) {
    if (edit.start < oldPos || edit.end < edit.start || edit.end > original.length) refuse("check-a");
    const gap = original.slice(oldPos, edit.start);
    const shown = result.slice(newPos, newPos + gap.length);
    if (!sameBytes(encode(gap), encode(shown))) refuse("check-a");
    newPos += gap.length + edit.text.length;
    oldPos = edit.end;
  }
  const tail = original.slice(oldPos);
  if (!sameBytes(encode(tail), encode(result.slice(newPos)))) refuse("check-a");
}

/**
 * Check b: the meaning. The original, with only the changed keys set, must equal the result: same key order at the root
 * and in "keys", same values everywhere else.
 */
export function checkMeaning(original: string, ordered: readonly Ordered[], result: string): void {
  const expected = parseJsonc(original) as Record<string, unknown>;
  for (const { row, value } of ordered) {
    if (!row.key.startsWith("keys.")) {
      expected[row.key] = value;
    } else {
      const keys = (expected.keys ?? {}) as Record<string, unknown>;
      keys[row.key.slice("keys.".length)] = value;
      expected.keys = keys;
    }
  }
  let actual: unknown;
  try {
    actual = parseJsonc(result);
  } catch {
    refuse("check-b");
  }
  if (!sameOrdered(actual, expected)) refuse("check-b");
}

/** Deep equal that also compares the key order of every object, and the length of every array. */
function sameOrdered(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => sameOrdered(item, b[index]));
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length || leftKeys.some((key, index) => key !== rightKeys[index])) return false;
  return leftKeys.every((key) => sameOrdered(left[key], right[key]));
}

/** Check c: the comments are the same, in order and in text. */
export function checkComments(original: string, result: string): void {
  const before = commentsOf(original);
  const after = commentsOf(result);
  if (before.length !== after.length || before.some((text, index) => text !== after[index])) refuse("check-c");
}

/** The comments of a JSONC text, in order. A string is skipped whole, so its comment marks are text. */
function commentsOf(text: string): string[] {
  const found: string[] = [];
  let pos = 0;
  while (pos < text.length) {
    const char = text.charAt(pos);
    if (char === '"') {
      pos = endOfString(text, pos);
    } else if (char === "/" && text.charAt(pos + 1) === "/") {
      const newline = text.indexOf("\n", pos);
      const stop = newline === -1 ? text.length : newline;
      found.push(text.slice(pos, stop));
      pos = stop;
    } else if (char === "/" && text.charAt(pos + 1) === "*") {
      const close = text.indexOf("*/", pos + 2);
      const stop = close === -1 ? text.length : close + 2;
      found.push(text.slice(pos, stop));
      pos = stop;
    } else {
      pos++;
    }
  }
  return found;
}

/** The offset after the closing quote of the string that starts at `start`. */
function endOfString(text: string, start: number): number {
  let pos = start + 1;
  while (pos < text.length) {
    const char = text.charAt(pos);
    if (char === "\\") pos += 2;
    else if (char === '"') return pos + 1;
    else pos++;
  }
  return text.length;
}

/**
 * Check d: the strict loader (cli-config) reads the original and the result. A secret key in the file is refused. The
 * result may not give a new notice. Each changed row holds its new value, and each other row keeps its effective value
 * (a key can change the effect of another key, as in ADR 0052 D4a). No file is read.
 */
function checkLoads(original: string, result: string, ordered: readonly Ordered[], load: TextLoader): void {
  if (secretName(parseJsonc(original)) !== null) refuse("check-d");
  const before = load(original);
  const after = load(result);
  if (after.notice !== before.notice) refuse("check-d");
  for (const row of SETTINGS_CATALOGUE) {
    const change = ordered.find((item) => item.row.key === row.key);
    if (change !== undefined) {
      if (!effectiveMatches(after.config, row, change.value)) refuse("check-d");
    } else if (effectiveOf(before.config, row) !== effectiveOf(after.config, row)) {
      refuse("check-d");
    }
  }
}

/** The effective value of one catalogue row as text: the choice, or the chord id. */
function effectiveOf(config: ConsoleConfig, row: SettingRow): string {
  if (row.key === "theme") return config.theme;
  if (row.key === "startSidebar") return config.startSidebar ? "shown" : "hidden";
  if (row.key === "startToolBlocks") return config.startToolBlocks;
  const name = row.key.slice("keys.".length);
  const chord: Chord | undefined = name === "leader" ? config.leader : (config.keys as Readonly<Record<string, Chord>>)[name];
  return chord === undefined ? "" : chordId(chord);
}

/** True when the loaded config holds the changed value. A chord is compared by its id. */
function effectiveMatches(config: ConsoleConfig, row: SettingRow, value: string): boolean {
  if (row.key === "theme") return config.theme === value;
  if (row.key === "startSidebar") return config.startSidebar === (value === "shown");
  if (row.key === "startToolBlocks") return config.startToolBlocks === value;
  const chord = parseChord(value);
  if (chord === null) return false;
  const name = row.key.slice("keys.".length);
  const shown: Chord | undefined = name === "leader" ? config.leader : (config.keys as Readonly<Record<string, Chord>>)[name];
  return shown !== undefined && chordId(shown) === chordId(chord);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}
