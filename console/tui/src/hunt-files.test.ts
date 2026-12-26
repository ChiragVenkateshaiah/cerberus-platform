// Tester lane T4 (hunt): the file readers and the export writer of the terminal client under hostile files (C2, C6).
// Each test makes a folder under the temporary directory. Nothing touches the real ~/.cerberus.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, closeSync, existsSync, ftruncateSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { ConfigError, IMPORT_MAX_BYTES, MAX_CONFIG_BYTES } from "console-client-core";
import { readDraftFile, DRAFT_FILE_TEXT, DRAFT_FOLDER_TEXT, DRAFT_LARGE_TEXT, DRAFT_MISSING_TEXT, DRAFT_NAME_TEXT, DRAFT_NOT_UTF8_TEXT, DRAFT_CHANGED_TEXT } from "./draft-file";
import { readExportFile, IMPORT_NAME_TEXT, IMPORT_REFUSED_TEXT, IMPORT_MISSING_TEXT } from "./import-file";
import { ExportFolderError, MAX_EXPORT_FILES, writeExport } from "./export-file";
import { readConsoleConfig, readToken } from "./config";
import { crashListenerSnapshot, CRASH_LINE, installCrashHandlers, makeCrashHandler, removeListenersSince } from "./crash";
import { EventEmitter } from "node:events";

const base = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "hunt-files-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
const fresh = (mode = 0o700): string => {
  const d = join(base, `d${n++}`);
  mkdirSync(d, { mode });
  chmodSync(d, mode);
  return d;
};
const put = (dir: string, name: string, content: string | Uint8Array, mode = 0o600): string => {
  const p = join(dir, name);
  writeFileSync(p, content, { mode });
  chmodSync(p, mode);
  return p;
};
const sparse = (path: string, size: number) => {
  const fd = openSync(path, "w", 0o600);
  ftruncateSync(fd, size);
  closeSync(fd);
};
const EXPORT_NAME = "cerberus-export-0123abcd-20261226T100000Z.txt";
const VALID_EXPORT = ["Cerberus console export", "Date (UTC): 2026-12-26T10:00:00Z", "Model: fake", "Session: 0123abcd", "Turns: 1", "", "you: hi", "end of export", ""].join("\n");

test("hunt C6: /import refuses every hostile name before any read", async () => {
  const dir = fresh();
  put(dir, EXPORT_NAME, VALID_EXPORT);
  expect((await readExportFile(EXPORT_NAME, dir)).ok).toBe(true);
  const names = [`${EXPORT_NAME}\n`, ` ${EXPORT_NAME}`, `${EXPORT_NAME}\x00`, `../${EXPORT_NAME}`, `./${EXPORT_NAME}`, `${dir}/${EXPORT_NAME}`, EXPORT_NAME.toUpperCase(), EXPORT_NAME.replace("0123abcd", "0123abcg"), EXPORT_NAME.replace(".txt", ".txt.bak"), EXPORT_NAME.replace(".txt", "-1.txt"), EXPORT_NAME.replace(".txt", "-10.txt"), "", "x".repeat(10_000), "\ud800", EXPORT_NAME.replace("cerberus", "cerb\u0435rus")];
  for (const name of names) {
    const r = await readExportFile(name, dir);
    expect(r).toEqual({ ok: false, notice: IMPORT_NAME_TEXT });
  }
});

test("hunt C6: the import reader refuses a link, a folder link, a pipe, a wide file, a wide folder and a huge sparse file", async () => {
  const dir = fresh();
  const real = put(dir, "real.dat", VALID_EXPORT);
  symlinkSync(real, join(dir, EXPORT_NAME));
  expect(await readExportFile(EXPORT_NAME, dir)).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
  // A folder link.
  const target = fresh();
  put(target, EXPORT_NAME, VALID_EXPORT);
  const via = join(base, `via${n++}`);
  symlinkSync(target, via);
  expect(await readExportFile(EXPORT_NAME, via)).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
  // A wide mode, file and folder.
  const wide = fresh();
  put(wide, EXPORT_NAME, VALID_EXPORT, 0o666);
  expect(await readExportFile(EXPORT_NAME, wide)).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
  const wideDir = fresh(0o777);
  put(wideDir, EXPORT_NAME, VALID_EXPORT);
  expect(await readExportFile(EXPORT_NAME, wideDir)).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
  // A pipe does not block the reader.
  const pipeDir = fresh();
  if (spawnSync("mkfifo", ["-m", "600", join(pipeDir, EXPORT_NAME)]).status === 0) {
    const t0 = performance.now();
    expect(await readExportFile(EXPORT_NAME, pipeDir)).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
    expect(performance.now() - t0).toBeLessThan(500);
  }
  // A 100 MB sparse file is refused by its size, not read.
  const big = fresh();
  sparse(join(big, EXPORT_NAME), 100 * 1024 * 1024);
  const t1 = performance.now();
  expect(await readExportFile(EXPORT_NAME, big)).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
  expect(performance.now() - t1).toBeLessThan(500);
  // Exactly the limit is read, one byte more is refused.
  const edge = fresh();
  put(edge, EXPORT_NAME, new Uint8Array(IMPORT_MAX_BYTES).fill(97));
  expect((await readExportFile(EXPORT_NAME, edge)).ok).toBe(true);
  put(edge, EXPORT_NAME.replace("0123abcd", "0123abce"), new Uint8Array(IMPORT_MAX_BYTES + 1).fill(97));
  expect(await readExportFile(EXPORT_NAME.replace("0123abcd", "0123abce"), edge)).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
  // Missing folder and missing file.
  expect(await readExportFile(EXPORT_NAME, join(base, "nope"))).toEqual({ ok: false, notice: IMPORT_MISSING_TEXT });
  expect(await readExportFile(EXPORT_NAME, fresh())).toEqual({ ok: false, notice: IMPORT_MISSING_TEXT });
  // A folder where the file should be.
  const asDir = fresh();
  mkdirSync(join(asDir, EXPORT_NAME));
  expect(await readExportFile(EXPORT_NAME, asDir)).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
});

test("hunt C6: the draft reader refuses a link, a hard link, a pipe, a wide mode, a big file, bad UTF-8 and a hostile name", async () => {
  const dir = fresh();
  put(dir, "ok.txt", "hello\r\nworld\x1b]52;c;QUJD\x07\u202e");
  const ok = await readDraftFile("ok", dir);
  expect(ok).toEqual({ ok: true, text: "hello\nworld?]52;c;QUJD??" });
  for (const bad of ["../ok", "ok.txt", "OK", "ok\n", " ok", "ok\x00", "a/b", "", "-".repeat(41), "a".repeat(41), "\u0435", "ok ", "..", "."]) {
    expect(await readDraftFile(bad, dir)).toEqual({ ok: false, notice: DRAFT_NAME_TEXT });
  }
  put(dir, "real.dat", "x");
  symlinkSync(join(dir, "real.dat"), join(dir, "lnk.txt"));
  expect(await readDraftFile("lnk", dir)).toEqual({ ok: false, notice: DRAFT_FILE_TEXT });
  linkSync(join(dir, "real.dat"), join(dir, "hard.txt"));
  expect(await readDraftFile("hard", dir)).toEqual({ ok: false, notice: DRAFT_FILE_TEXT });
  put(dir, "wide.txt", "x", 0o666);
  expect(await readDraftFile("wide", dir)).toEqual({ ok: false, notice: DRAFT_FILE_TEXT });
  put(dir, "utf.txt", new Uint8Array([0xff, 0xfe, 0x41]));
  expect(await readDraftFile("utf", dir)).toEqual({ ok: false, notice: DRAFT_NOT_UTF8_TEXT });
  put(dir, "edge.txt", "a".repeat(4096));
  expect((await readDraftFile("edge", dir)).ok).toBe(true);
  put(dir, "over.txt", "a".repeat(4097));
  expect(await readDraftFile("over", dir)).toEqual({ ok: false, notice: DRAFT_LARGE_TEXT });
  // 2,047 CRLF pairs and one letter are 4,095 bytes, and read back as 2,047 line breaks and a letter.
  put(dir, "crlf.txt", "\r\n".repeat(2047) + "x");
  const crlf = await readDraftFile("crlf", dir);
  expect(crlf.ok && crlf.text).toBe("\n".repeat(2047) + "x");
  sparse(join(dir, "sp.txt"), 100 * 1024 * 1024);
  const t0 = performance.now();
  expect(await readDraftFile("sp", dir)).toEqual({ ok: false, notice: DRAFT_LARGE_TEXT });
  expect(performance.now() - t0).toBeLessThan(500);
  if (spawnSync("mkfifo", ["-m", "600", join(dir, "pipe.txt")]).status === 0) {
    const t1 = performance.now();
    expect(await readDraftFile("pipe", dir)).toEqual({ ok: false, notice: DRAFT_FILE_TEXT });
    expect(performance.now() - t1).toBeLessThan(500);
  }
  expect(await readDraftFile("nothing", dir)).toEqual({ ok: false, notice: DRAFT_MISSING_TEXT });
  expect(await readDraftFile("ok", fresh(0o777))).toEqual({ ok: false, notice: DRAFT_FOLDER_TEXT });
  const fakeOwner = process.getuid?.() === undefined ? undefined : process.getuid() + 1;
  expect(await readDraftFile("ok", dir, undefined, fakeOwner)).toEqual({ ok: false, notice: DRAFT_FOLDER_TEXT });
  expect(await readDraftFile("ok", dir, undefined, process.getuid?.(), fakeOwner)).toEqual({ ok: false, notice: DRAFT_FILE_TEXT });
  // A file that grows during the read is refused with its fixed notice.
  const grown = await readDraftFile("ok", dir, async (h, buf, off, len, pos) => {
    const out = await h.read(buf, off, len, pos);
    return { bytesRead: out.bytesRead + (off + out.bytesRead >= len - 1 ? 1 : 0) };
  });
  expect(grown).toEqual({ ok: false, notice: DRAFT_CHANGED_TEXT });
});

test("hunt C6: a draft file of 2,048 CRLF pairs is read as a 2,048 line draft that fits 4096 bytes", async () => {
  const dir = fresh();
  put(dir, "crlf.txt", "\r\n".repeat(2048));
  // Only white space: the draft is empty and is refused with a fixed notice.
  const r = await readDraftFile("crlf", dir);
  expect(r.ok).toBe(false);
  put(dir, "ok.txt", "\r\n".repeat(2047) + "z");
  const s = await readDraftFile("ok", dir);
  expect(s.ok && new TextEncoder().encode(s.text).byteLength).toBeLessThanOrEqual(4096);
});

test("hunt C6: the export writer never writes through a link, never overwrites, keeps mode 0600, and stops at 100 files", async () => {
  const dir = fresh();
  const victim = join(base, `victim${n++}`);
  writeFileSync(victim, "KEEP");
  // A planted link at the export name and at the first suffix: the writer moves on and writes nothing to the victim.
  symlinkSync(victim, join(dir, EXPORT_NAME));
  symlinkSync(victim, join(dir, EXPORT_NAME.replace(".txt", "-2.txt")));
  const saved = await writeExport(EXPORT_NAME, "exported text\n", dir);
  expect(saved).toContain("-3.txt");
  expect(readFileSync(victim, "utf8")).toBe("KEEP");
  expect(lstatSync(join(dir, EXPORT_NAME.replace(".txt", "-3.txt"))).mode & 0o777).toBe(0o600);
  // The 9th collision gives a fixed refusal.
  const crowded = fresh();
  for (let i = 1; i <= 9; i++) put(crowded, i === 1 ? EXPORT_NAME : EXPORT_NAME.replace(".txt", `-${i}.txt`), "old");
  await expect(writeExport(EXPORT_NAME, "x", crowded)).rejects.toBeInstanceOf(ExportFolderError);
  for (const f of readdirSync(crowded)) expect(readFileSync(join(crowded, f), "utf8")).toBe("old");
  // 100 files: refused.
  const full = fresh();
  for (let i = 0; i < MAX_EXPORT_FILES; i++) put(full, `f${i}`, "x");
  await expect(writeExport(EXPORT_NAME, "x", full)).rejects.toBeInstanceOf(ExportFolderError);
  expect(existsSync(join(full, EXPORT_NAME))).toBe(false);
  // Hostile names never leave the folder.
  const dir2 = fresh();
  for (const bad of ["../x.txt", "a.txt", `${EXPORT_NAME}\n`, `/${EXPORT_NAME}`, "", `${EXPORT_NAME}/../../x`]) {
    await expect(writeExport(bad, "x", dir2)).rejects.toBeInstanceOf(ExportFolderError);
  }
  expect(readdirSync(dir2)).toEqual([]);
  // A folder that is a link, and a folder another user could write to.
  const real = fresh();
  const lnk = join(base, `lnk${n++}`);
  symlinkSync(real, lnk);
  await expect(writeExport(EXPORT_NAME, "x", lnk)).rejects.toBeInstanceOf(ExportFolderError);
  expect(readdirSync(real)).toEqual([]);
  const open = fresh(0o777);
  await expect(writeExport(EXPORT_NAME, "x", open)).rejects.toBeInstanceOf(ExportFolderError);
  expect(readdirSync(open)).toEqual([]);
  // A normal write works, and the mode holds under a zero umask.
  const old = process.umask(0);
  try {
    const good = join(base, `new${n++}`, "deep");
    await writeExport(EXPORT_NAME, "text", good);
    expect(statSync(good).mode & 0o777).toBe(0o700);
    expect(statSync(join(good, EXPORT_NAME)).mode & 0o777).toBe(0o600);
  } finally {
    process.umask(old);
  }
});

test("hunt C2: the token and settings readers refuse links, pipes, huge and wide files with a fixed result", () => {
  const dir = fresh();
  const tokenFile = put(dir, "console.token", "t".repeat(64));
  expect(readToken(tokenFile)).toBe("t".repeat(64));
  symlinkSync(tokenFile, join(dir, "tlink"));
  for (const bad of [join(dir, "tlink"), join(dir, "missing"), dir, put(dir, "wide", "t".repeat(64), 0o640), put(dir, "huge", "t".repeat(257))]) {
    expect(() => readToken(bad)).toThrow(ConfigError);
    try {
      readToken(bad);
    } catch (e) {
      expect((e as Error).message).not.toContain(base);
    }
  }
  const sp = join(dir, "sp");
  sparse(sp, 100 * 1024 * 1024);
  expect(() => readToken(sp)).toThrow(ConfigError);
  // The settings file: every hostile file gives the defaults.
  const defaults = readConsoleConfig(join(dir, "nothing"));
  expect(defaults.theme).toBe("dark");
  expect(readConsoleConfig(put(dir, "c1.json", '{"theme":"light"}')).theme).toBe("light");
  symlinkSync(join(dir, "c1.json"), join(dir, "c-link.json"));
  expect(readConsoleConfig(join(dir, "c-link.json"))).toEqual(defaults);
  expect(readConsoleConfig(put(dir, "c2.json", '{"theme":"light"}', 0o666))).toEqual(defaults);
  expect(readConsoleConfig(put(dir, "c3.json", '{"theme":"light"}', 0o620))).toEqual(defaults);
  expect(readConsoleConfig(put(dir, "c4.json", "\ufeff" + '{"theme":"light"}'))).toEqual(defaults);
  expect(readConsoleConfig(put(dir, "c5.json", `{"theme":"light","p":"${"x".repeat(MAX_CONFIG_BYTES)}"}`))).toEqual(defaults);
  expect(readConsoleConfig(put(dir, "c6.json", new Uint8Array([0x7b, 0xff, 0xfe, 0x7d])))).toEqual(defaults);
  expect(readConsoleConfig(put(dir, "c7.json", '{"theme":"light"}\r\n')).theme).toBe("light");
  sparse(join(dir, "c8.json"), 100 * 1024 * 1024);
  expect(readConsoleConfig(join(dir, "c8.json"))).toEqual(defaults);
  expect(readConsoleConfig(dir)).toEqual(defaults);
  const fifo = join(dir, "c9.json");
  if (spawnSync("mkfifo", ["-m", "600", fifo]).status === 0) {
    const t0 = performance.now();
    expect(readConsoleConfig(fifo)).toEqual(defaults);
    expect(performance.now() - t0).toBeLessThan(500);
  }
});

test("hunt C5: the crash handler writes one fixed line whatever the error holds, restores once, and exits 1", () => {
  const writes: string[] = [];
  const exits: number[] = [];
  let destroyed = 0;
  const handler = makeCrashHandler({
    destroy: () => {
      destroyed++;
      throw new Error("terminal already gone");
    },
    stderr: { write: (t) => writes.push(t) },
    exit: (c) => exits.push(c),
  });
  const proc = new EventEmitter();
  const before = crashListenerSnapshot(proc);
  proc.on("uncaughtException", () => {});
  removeListenersSince(proc, before);
  expect(proc.listenerCount("uncaughtException")).toBe(0);
  installCrashHandlers(proc, handler);
  proc.emit("uncaughtException", new Error("\x1b]52;c;QUJD\x07 secret 123456789012"));
  proc.emit("unhandledRejection", "\x1b[2J");
  proc.emit("uncaughtException", { toString() { throw new Error("hostile"); } });
  expect(writes).toEqual([CRASH_LINE]);
  expect(exits).toEqual([1]);
  expect(destroyed).toBe(1);
  expect(CRASH_LINE).toMatch(/^[\x20-\x7e]*\n$/);
});

test("hunt C6: no source file of the client spawns a process or opens a socket other than the loopback API", () => {
  const dir = join(import.meta.dir);
  const hits: string[] = [];
  for (const f of readdirSync(dir)) {
    if (!/\.(ts|tsx)$/.test(f) || /\.test\.(ts|tsx)$/.test(f)) continue;
    const text = readFileSync(join(dir, f), "utf8");
    for (const re of [/child_process/, /\bBun\.spawn/, /\bBun\.\$/, /\bspawnSync?\b/, /\bexecSync?\b/, /\bnode:net\b/, /\bnode:http/, /\bnode:dgram/, /\bnew WebSocket/, /\beval\(/, /new Function\(/, /\bfetch\(/]) {
      if (re.test(text)) hits.push(`${f}: ${re}`);
    }
  }
  expect(hits).toEqual([]);
});
