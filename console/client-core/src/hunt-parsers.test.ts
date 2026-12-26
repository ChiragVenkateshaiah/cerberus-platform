// Tester lane T4 (hunt): keymap, config, commands, templates, refs, compare arguments and the token file under hostile input (C2, C6).
import { afterAll, expect, test } from "bun:test";
import { chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync, ftruncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { chordId, DEFAULT_KEYMAP, DEFAULT_LEADER, KEY_ACTIONS, LEADER_KEYS, leaderStep, LEADER_TIMEOUT_MS, matchAction, parseChord, parseKeymap, parseLeader, type KeyInput } from "./keymap";
import { MAX_CONFIG_BYTES, parseConsoleConfig } from "./console-config";
import { COMMAND_SPECS, filterCommands, isKnownCommand, slashArgument, slashName } from "./commands";
import { expandSpec, expandTemplate, findTemplate, TEMPLATE_SPECS, templateRows } from "./templates";
import { completeRef, parseRefs, refAtCaret, refRows, shownRefs, refChipText } from "./refs";
import { parseCompareArgs } from "./compare";
import { MAX_TOKEN_BYTES, readTokenFile, TokenFileError } from "./token-file";
import { parseDraftName } from "./draft";

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const HOSTILE = ["\x00", "\x1b]52;c;QUJD\x07", "\u202e", "\ud800", "\u{1F600}", "\n", "\r\n", "$1", "$$", "$ARGUMENTS", "$&", "__proto__", "constructor", "toString", "@run:", "@run:" + "0".repeat(32), "`", "```", "~~~", "x".repeat(300), " ", "\t", "/", "//", "-", "+", "ctrl", "alt", "Ctrl+K", "F1", "f12", "Alt+9", "\u212a", "\u0130", "\u00a0", "\u2028", "\ufeff"];
const hostile = (r: () => number, max = 8) => Array.from({ length: Math.floor(r() * max) }, () => pick(r, HOSTILE)).join(pick(r, ["", " ", "+"]));

test("hunt C2: parseChord, parseKeymap, parseLeader and parseConsoleConfig are total over 50,000 hostile values (seed 6001)", () => {
  const r = rng(6001);
  const reserved = new Set(["c", "h", "i", "j", "m", "q", "s", "z"]);
  for (let i = 0; i < 50_000; i++) {
    const v = r() < 0.7 ? hostile(r) : pick(r, [null, undefined, 1, true, [], {}, ["Ctrl+K"], { x: 1 }, NaN]);
    const c = parseChord(v);
    if (c !== null) {
      if (c.ctrl && reserved.has(c.key)) throw new Error(`reserved chord accepted: ${chordId(c)}`);
      if (c.alt && /^[1-8]$/.test(c.key)) throw new Error(`tab jump chord accepted: ${chordId(c)}`);
      if (!/^([a-z0-9]|f(?:[1-9]|1[0-2]))$/.test(c.key)) throw new Error(`bad key accepted: ${c.key}`);
    }
    const keys: Record<string, unknown> = {};
    for (const a of [...KEY_ACTIONS, "leader", "__proto__", "constructor"]) if (r() < 0.5) keys[a] = r() < 0.7 ? hostile(r, 3) : v;
    const km = parseKeymap(keys);
    const ids = new Set<string>();
    for (const a of KEY_ACTIONS) {
      const id = chordId(km[a]);
      if (ids.has(id)) throw new Error(`two actions share ${id}`);
      ids.add(id);
      const m = matchAction(km, { key: km[a].key, ctrl: km[a].ctrl, alt: km[a].alt, shift: false });
      if (m !== a) throw new Error(`matchAction(${a}) gave ${String(m)}`);
    }
    const leader = parseLeader(keys.leader, km);
    if (ids.has(chordId(leader))) throw new Error(`the leader hides an action: ${chordId(leader)}`);
    const cfg = parseConsoleConfig(JSON.stringify({ theme: v, keys }));
    expect(["dark", "light"]).toContain(cfg.theme);
    parseConsoleConfig(hostile(r, 5));
  }
});

test("hunt C2: the config text caps, BOM, duplicate keys and huge JSON are refused with the defaults", () => {
  const base = parseConsoleConfig("");
  expect(parseConsoleConfig('{"theme":"light"}').theme).toBe("light");
  expect(parseConsoleConfig('\ufeff{"theme":"light"}').theme).toBe("dark");
  expect(parseConsoleConfig('{"theme":"light","theme":"dark"}').theme).toBe("dark");
  expect(parseConsoleConfig('{"theme":"dark","theme":"light"}').theme).toBe("light");
  expect(parseConsoleConfig('{"theme":"light"}\r\n').theme).toBe("light");
  expect(parseConsoleConfig(`{"theme":"light","pad":"${"x".repeat(MAX_CONFIG_BYTES)}"}`)).toEqual(base);
  expect(parseConsoleConfig("[".repeat(100_000))).toEqual(base);
  expect(parseConsoleConfig('{"keys":{"__proto__":{"sessions":"Alt+S"}}}').keys).toEqual(DEFAULT_KEYMAP);
  expect(parseConsoleConfig('{"keys":{"leader":"F1"}}').leader).toEqual(DEFAULT_LEADER);
  // The size cap counts bytes, not characters: 2049 two-byte characters are 4098 bytes.
  expect(parseConsoleConfig(`{"theme":"light","p":"${"\u00e9".repeat(2049)}"}`)).toEqual(base);
});

test("hunt C2: the leader never throws, and only a fixed letter runs an action (seed 6002)", () => {
  const r = rng(6002);
  const letters = new Set(Object.values(LEADER_KEYS));
  expect(letters.size).toBe(Object.keys(LEADER_KEYS).length);
  for (let i = 0; i < 20_000; i++) {
    const input: KeyInput = { key: pick(r, ["a", "d", "p", "s", "escape", "return", "", "\x1b", "\u212a", "K", "f1", "x".repeat(30), "\x00"]), ctrl: r() < 0.3, alt: r() < 0.3, shift: r() < 0.2 };
    const armed = { armedAt: pick(r, [null, 0, 1000, 1999, 2000, 2001, -5, NaN, Infinity]) };
    const now = pick(r, [0, 1000, 1999, 2000, 3999, 4000, NaN, Infinity, -1]);
    const s = leaderStep(armed, input, now, DEFAULT_LEADER);
    if (s.action !== null) {
      if (input.ctrl || input.alt || input.shift) throw new Error("a modified key ran a leader action");
      if (!letters.has(input.key.toLowerCase())) throw new Error("a non-letter ran a leader action");
      if (!s.swallowed) throw new Error("an action key was typed");
    }
  }
  expect(LEADER_TIMEOUT_MS).toBe(2000);
  const idle = leaderStep({ armedAt: 0 }, { key: "s", ctrl: false, alt: false, shift: false }, 2000);
  expect(idle.action).toBeNull();
});

test("hunt C2: the command parsers and the filter are total, and no argument changes the command name (seed 6003)", () => {
  const r = rng(6003);
  for (let i = 0; i < 30_000; i++) {
    const text = hostile(r, 6);
    const line = r() < 0.7 ? `/${pick(r, COMMAND_SPECS).name} ${text}` : text;
    const name = slashName(line);
    const arg = slashArgument(line);
    expect(arg).toMatch(/^[\x20-\x7e\n]*$/);
    if (name !== null && isKnownCommand(name)) expect(COMMAND_SPECS.some((s) => s.name === name)).toBe(true);
    for (const spec of filterCommands(text)) expect(isKnownCommand(spec.name)).toBe(true);
    const d = parseDraftName(text);
    if (d !== null) expect(d).toMatch(/^[a-z0-9][a-z0-9-]{0,39}$/);
    const c = parseCompareArgs(line, pick(r, [null, undefined, "0".repeat(32), "x"]));
    expect(["compare", "notice"]).toContain(c.kind);
  }
  // A name that holds a hostile suffix is not a command.
  for (const bad of ["/quit\x00", "/qu\u0131t", "/QUIT", "/quit\u200b", "/\u0435xport"]) {
    const n = slashName(bad);
    expect(n !== null && isKnownCommand(n)).toBe(false);
  }
  // NBSP and the Unicode spaces split the name in JavaScript (\s). The TUI cleans first, so these become "?".
  expect(slashName("/quit\u00a0x")).toBe("quit");
});

test("hunt C2: templates stay plain, below 4096 bytes, and never read a placeholder out of an argument (seed 6004)", () => {
  const r = rng(6004);
  for (const spec of TEMPLATE_SPECS) {
    for (let i = 0; i < 1500; i++) {
      const arg = r() < 0.4 ? `@run:${"a".repeat(32)} ${hostile(r, 4)}` : hostile(r, 6);
      const out = expandSpec(spec, arg);
      if (out.ok) {
        expect(new TextEncoder().encode(out.text).byteLength).toBeLessThanOrEqual(4096);
        expect(out.text).toMatch(/^[\x20-\x7e\n]*$/);
        expect(out.text).not.toMatch(/\$[123]/);
      } else expect(out.notice.length).toBeLessThan(200);
    }
  }
  for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty", "", "LAST-RUN", "last-run\n"]) {
    expect(findTemplate(name)).toBeUndefined();
    expect(expandTemplate(name, "x").ok).toBe(false);
  }
  expect(expandTemplate("why-failed", `@run:${"b".repeat(32)} $1`).ok).toBe(false);
  expect(expandTemplate("summarise", "x" + "y".repeat(5000)).ok).toBe(false);
  expect(templateRows("\x1b\u202e".repeat(100)).length).toBeLessThanOrEqual(TEMPLATE_SPECS.length);
  // A fourth distinct ref is refused (text template with three refs in the argument and one in the body).
  const four = Array.from({ length: 4 }, (_, i) => `@run:${String(i).repeat(32)}`).join(" ");
  expect(expandSpec({ name: "t", summary: "", args: [], body: "Look at $ARGUMENTS" }, four).ok).toBe(false);
});

test("hunt C2: refs are total over hostile text and carets, and fast on 1 MB (seed 6005)", () => {
  const r = rng(6005);
  for (let i = 0; i < 20_000; i++) {
    const text = hostile(r, 10);
    const caret = pick(r, [0, 1, text.length, text.length + 1, -1, 1.5, NaN, Infinity, Math.floor(r() * (text.length + 2))]);
    const t = refAtCaret(text, caret);
    if (t !== null) {
      expect(t.start).toBeGreaterThanOrEqual(0);
      expect(t.end).toBeGreaterThanOrEqual(t.start);
      expect(t.end).toBeLessThanOrEqual(text.length);
      expect(text[t.start]).toBe("@");
    }
    const done = completeRef(text, caret, pick(r, ["0".repeat(32), "x", "0".repeat(32) + "\n"]));
    if (done !== null) {
      expect(done.caret).toBeLessThanOrEqual(done.text.length);
      expect(new TextEncoder().encode(done.text).byteLength).toBeLessThanOrEqual(4096);
    }
    expect(parseRefs(text).refs.length).toBeLessThanOrEqual(3);
    expect(shownRefs([{ ref: "0".repeat(32) + pick(r, ["", "#3", "#0", "\n"]), line: text }, null, 3, { ref: 5 }]).length).toBeLessThanOrEqual(3);
    refChipText(text);
    refRows([{ session_id: "0".repeat(32), title: text, preview: text, model: "m", turns: 1, busy: false, created: 1 }], text);
  }
  const shapes = ["```\n".repeat(250_000), "`".repeat(1_000_000), "@run:".repeat(200_000), " ".repeat(1_000_000) + "@", "~~~ \n".repeat(200_000), ("@run:" + "0".repeat(32) + " ").repeat(30_000)];
  for (const s of shapes) {
    const t0 = performance.now();
    parseRefs(s);
    refAtCaret(s, s.length);
    expect(performance.now() - t0).toBeLessThan(1500);
  }
});

// ---- The token file ------------------------------------------------------------------------------------------------

const dirs: string[] = [];
const work = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "hunt-token-"));
dirs.push(work);
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const file = (name: string, content: string | Uint8Array, mode = 0o600) => {
  const p = join(work, name);
  writeFileSync(p, content, { mode });
  chmodSync(p, mode);
  return p;
};
const refusal = (p: string) => {
  try {
    readTokenFile(p);
  } catch (e) {
    expect(e).toBeInstanceOf(TokenFileError);
    // The refusal names no path and no content.
    expect((e as Error).message).not.toContain(work);
    return (e as Error).message;
  }
  throw new Error("expected a refusal");
};

test("hunt C2/C6: the token reader refuses a link, a folder, a pipe, a wide mode, a big or sparse file, and names no path", () => {
  const good = file("good", "t".repeat(64));
  expect(readTokenFile(good)).toBe("t".repeat(64));
  expect(readTokenFile(file("crlf", `${"t".repeat(64)}\r\n`))).toBe("t".repeat(64));
  refusal(join(work, "nothing-here"));
  symlinkSync(good, join(work, "link"));
  refusal(join(work, "link"));
  mkdirSync(join(work, "folder"));
  refusal(join(work, "folder"));
  refusal(file("g", "x", 0o640));
  refusal(file("o", "x", 0o604));
  refusal(file("w", "x", 0o620));
  refusal(file("big", "t".repeat(MAX_TOKEN_BYTES + 1)));
  expect(readTokenFile(file("edge", "t".repeat(MAX_TOKEN_BYTES))).length).toBe(MAX_TOKEN_BYTES);
  const sparse = join(work, "sparse");
  const fd = openSync(sparse, "w", 0o600);
  ftruncateSync(fd, 100 * 1024 * 1024);
  closeSync(fd);
  const t0 = performance.now();
  refusal(sparse);
  expect(performance.now() - t0).toBeLessThan(500);
  // A FIFO is refused at once (O_NONBLOCK), with no wait for a writer.
  const fifo = join(work, "fifo");
  const mk = spawnSync("mkfifo", ["-m", "600", fifo]);
  if (mk.status === 0) {
    const t1 = performance.now();
    refusal(fifo);
    expect(performance.now() - t1).toBeLessThan(500);
  }
  // A file with no read bit for the owner is refused with a fixed text.
  const unreadable = file("unreadable", "t".repeat(64), 0o000);
  if (process.getuid?.() !== 0) refusal(unreadable);
  chmodSync(unreadable, 0o600);
});

test("hunt C2: token bytes of any kind come back as text or a fixed refusal (seed 6006)", () => {
  const r = rng(6006);
  for (let i = 0; i < 300; i++) {
    const bytes = new Uint8Array(Math.floor(r() * 300)).map(() => Math.floor(r() * 256));
    const p = file(`rnd${i % 10}`, bytes);
    try {
      const t = readTokenFile(p);
      expect(typeof t).toBe("string");
    } catch (e) {
      expect(e).toBeInstanceOf(TokenFileError);
    }
  }
});
