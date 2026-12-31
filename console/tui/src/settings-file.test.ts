// The writer of the client settings (ADR 0052 D4, slice ST3b). Each test uses its own temporary folder as the home folder
// and the settings folder under it. No test reads or writes the real settings folder. The file calls are replaced where a
// test needs a fault or a foreign owner (the FileOps argument of saveSettings and readBaseline).
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, closeSync, constants, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, writeSync, type Stats } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readFileSync as readSource, readdirSync as listSource } from "node:fs";
import { EDIT_REFUSED_TEXT, parseJsonc } from "console-client-core";
import {
  CARRY_NOTE,
  CARRY_REFUSED_NOTE,
  CHANGED_TEXT,
  FOLDER_TEXT,
  NOTHING_TEXT,
  WRITE_FAILED_TEXT,
  carryOver,
  readBaseline,
  saveSettings,
  type FileOps,
  type SaveInput,
} from "./settings-file";

const BOTH_SAVE = "cli.json and cli.jsonc are both present. Remove one. Nothing was saved.";
const NOT_SAFE = "cli.json cannot be read safely. Nothing was saved.";
const LIGHT = [{ key: "theme", value: "light" }];
const OWNER_MODE = 0o600;
const TEMP_NAME = /^\.cli-[0-9a-f]{16}\.tmp$/;

let root = "";
let home = "";
let dir = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cerberus-settings-file-"));
  home = join(root, "home");
  mkdirSync(home, { mode: 0o700 });
  dir = join(home, ".config", "cerberus");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A settings folder of this user, created at mode 0700 (the umask cannot widen it). */
function makeDir(): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

/** Write the cli.json file at a mode that the test sets (the umask cannot change it). */
function writeCli(text: string, name = "cli.json", mode = OWNER_MODE): string {
  makeDir();
  const path = join(dir, name);
  writeFileSync(path, text);
  chmodSync(path, mode);
  return path;
}

/** A save input: the baseline is read now, the way the panel reads it when it opens. */
function input(changes: SaveInput["changes"] = LIGHT): SaveInput {
  return { dir, home, changes, baseline: readBaseline(dir) };
}

/** The names in the settings folder, sorted. */
function names(): string[] {
  return readdirSync(dir).sort();
}

/** An injected error of a file call, as a file system error would show it. */
function injected(): Error {
  return Object.assign(new Error("injected"), { code: "EIO" });
}

/** The real stat of a descriptor, with another owner. The other fields stay as they are. */
function foreignStat(stat: Stats): Stats {
  return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { uid: stat.uid + 1 }) as Stats;
}

/** The real write of all the bytes, for a test that wraps only another call. */
function writeAll(fd: number, bytes: Uint8Array): void {
  let done = 0;
  while (done < bytes.length) done += writeSync(fd, bytes, done, bytes.length - done);
}

describe("the refusals of the target and the folder (ADR 0052 D4 steps 1 to 4)", () => {
  test("a symlink named cli.json is refused, and the link target keeps its bytes", () => {
    const other = join(root, "other.json");
    writeFileSync(other, '{"theme":"dark"}\n');
    // The link target is a valid file of this user (mode 0600), so only the link is the reason for the refusal.
    chmodSync(other, OWNER_MODE);
    makeDir();
    symlinkSync(other, join(dir, "cli.json"));
    const result = saveSettings(input());
    expect(result).toEqual({ saved: false, notice: NOT_SAFE });
    expect(readFileSync(other, "utf8")).toBe('{"theme":"dark"}\n');
  });

  test("a symlink settings folder is refused and nothing is written through it", () => {
    const real = join(root, "real-folder");
    mkdirSync(real, { mode: 0o700 });
    writeFileSync(join(real, "cli.json"), '{"theme":"dark"}\n');
    chmodSync(join(real, "cli.json"), OWNER_MODE);
    mkdirSync(join(home, ".config"), { mode: 0o700 });
    symlinkSync(real, dir);
    const result = saveSettings(input());
    expect(result).toEqual({ saved: false, notice: FOLDER_TEXT });
    expect(readFileSync(join(real, "cli.json"), "utf8")).toBe('{"theme":"dark"}\n');
    expect(readdirSync(real)).toEqual(["cli.json"]);
  });

  test("a foreign owner of the file, by an injected fstat, is refused", () => {
    writeCli('{"theme":"dark"}\n');
    const before = readBaseline(dir);
    const fstat = (fd: number) => foreignStat(fstatSync(fd));
    expect(saveSettings({ dir, home, changes: LIGHT, baseline: before }, { fstat })).toEqual({ saved: false, notice: NOT_SAFE });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe('{"theme":"dark"}\n');
    expect(readBaseline(dir, { fstat })).toEqual({ kind: "refused", notice: NOT_SAFE });
  });

  test("a foreign owner of the folder, by an injected lstat, is refused", () => {
    makeDir();
    const lstat = (path: string) => {
      const stat = lstatSync(path);
      return path === dir ? foreignStat(stat) : stat;
    };
    expect(saveSettings({ dir, home, changes: LIGHT, baseline: { kind: "absent" } }, { lstat })).toEqual({ saved: false, notice: FOLDER_TEXT });
    expect(names()).toEqual([]);
  });

  test("a second hard link to cli.json is refused", () => {
    const path = writeCli('{"theme":"dark"}\n');
    linkSync(path, join(root, "second.json"));
    expect(saveSettings(input())).toEqual({ saved: false, notice: NOT_SAFE });
    expect(readFileSync(path, "utf8")).toBe('{"theme":"dark"}\n');
  });

  test("the modes 0620 and 0602 are refused, because they give a write bit to others", () => {
    for (const mode of [parseInt("620", 8), parseInt("602", 8)]) {
      writeCli('{"theme":"dark"}\n', "cli.json", mode);
      expect(saveSettings(input())).toEqual({ saved: false, notice: NOT_SAFE });
      expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe('{"theme":"dark"}\n');
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a settings folder with a group write bit is refused, and its mode is not changed", () => {
    makeDir();
    chmodSync(dir, parseInt("770", 8));
    expect(saveSettings({ dir, home, changes: LIGHT, baseline: { kind: "absent" } })).toEqual({ saved: false, notice: FOLDER_TEXT });
    expect(lstatSync(dir).mode & 0o777).toBe(parseInt("770", 8));
  });

  test("a writable parent folder is refused when the settings folder is missing", () => {
    chmodSync(home, parseInt("777", 8));
    expect(saveSettings({ dir, home, changes: LIGHT, baseline: { kind: "absent" } })).toEqual({ saved: false, notice: FOLDER_TEXT });
    expect(lstatSync(home).mode & 0o777).toBe(parseInt("777", 8));
  });

  test("an existing 0700 settings folder under a 0777 parent is refused, and the parent mode is not changed", () => {
    makeDir();
    chmodSync(dirname(dir), parseInt("777", 8));
    expect(saveSettings({ dir, home, changes: LIGHT, baseline: { kind: "absent" } })).toEqual({ saved: false, notice: FOLDER_TEXT });
    expect(lstatSync(dirname(dir)).mode & 0o777).toBe(parseInt("777", 8));
    expect(names()).toEqual([]);
  });

  test("three missing levels under the home folder are refused, and no level is made", () => {
    const deep = join(home, "a", "b", "c");
    expect(saveSettings({ dir: deep, home, changes: LIGHT, baseline: { kind: "absent" } })).toEqual({ saved: false, notice: FOLDER_TEXT });
    expect(existsSync(join(home, "a"))).toBe(false);
  });

  test("with cli.json and cli.jsonc both present, the save is refused and both files keep their bytes", () => {
    writeCli('{"theme":"dark"}\n', "cli.json");
    writeCli('{"theme":"light"}\n', "cli.jsonc");
    expect(readBaseline(dir)).toEqual({ kind: "refused", notice: BOTH_SAVE });
    expect(saveSettings(input())).toEqual({ saved: false, notice: BOTH_SAVE });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe('{"theme":"dark"}\n');
    expect(readFileSync(join(dir, "cli.jsonc"), "utf8")).toBe('{"theme":"light"}\n');
  });

  test("a secret key at depth gives a refusal with the edit line, and the file keeps its bytes", () => {
    writeCli('{"theme":"dark","nested":{"token":"x"}}\n');
    expect(saveSettings(input())).toEqual({ saved: false, notice: EDIT_REFUSED_TEXT });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe('{"theme":"dark","nested":{"token":"x"}}\n');
  });

  test("keys that is not an object is refused with the edit line", () => {
    writeCli('{"keys": "x"}\n');
    expect(saveSettings(input())).toEqual({ saved: false, notice: EDIT_REFUSED_TEXT });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe('{"keys": "x"}\n');
  });

  test("invalid UTF-8 is refused with the edit line, and the bytes are kept", () => {
    makeDir();
    const bytes = Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d]);
    writeFileSync(join(dir, "cli.json"), bytes);
    chmodSync(join(dir, "cli.json"), OWNER_MODE);
    expect(saveSettings(input())).toEqual({ saved: false, notice: EDIT_REFUSED_TEXT });
    expect(readFileSync(join(dir, "cli.json"))).toEqual(bytes);
  });
});

describe("the size limit (ADR 0052 D4a check e)", () => {
  /** A file of exactly `size` bytes: a theme and a comment that pads it to the size. */
  function sized(size: number): string {
    const head = '{\n  "theme": "dark"\n}\n';
    return `${head}// ${"x".repeat(size - head.length - 4)}\n`;
  }

  test("a result of 4096 bytes saves, and a result of 4097 bytes is refused", () => {
    // "dark" becomes "light": one byte more. So a file of 4095 bytes gives 4096, and one of 4096 gives 4097.
    writeCli(sized(4095));
    expect(saveSettings(input())).toEqual({ saved: true, notice: "Saved to cli.json. A theme change applies at next start." });
    expect(statSync(join(dir, "cli.json")).size).toBe(4096);
    writeCli(sized(4096));
    expect(saveSettings(input())).toEqual({ saved: false, notice: EDIT_REFUSED_TEXT });
    expect(statSync(join(dir, "cli.json")).size).toBe(4096);
  });
});

describe("the write and its failures (ADR 0052 D4 steps 8 and 9)", () => {
  const ORIGINAL = '{\n  "theme": "dark", // keep me\n  "extra": 1\n}\n';

  test("a failure at open, write, fsync or rename leaves the old bytes and removes the temp file", () => {
    const faults: Partial<FileOps>[] = [
      { open: (path, flags, mode) => (flags & constants.O_EXCL ? (() => { throw injected(); })() : openSync(path, flags, mode)) },
      { write: () => { throw injected(); } },
      { fsync: () => { throw injected(); } },
      { rename: () => { throw injected(); } },
    ];
    for (const fault of faults) {
      writeCli(ORIGINAL);
      const result = saveSettings(input(), fault);
      expect(result).toEqual({ saved: false, notice: WRITE_FAILED_TEXT });
      expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe(ORIGINAL);
      expect(names()).toEqual(["cli.json"]);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the baseline is compared before the edit: a change after the panel opened is refused, and the new bytes stay", () => {
    writeCli(ORIGINAL);
    const baseline = readBaseline(dir);
    writeFileSync(join(dir, "cli.json"), '{"theme": "light"}\n');
    expect(saveSettings({ dir, home, changes: [{ key: "startSidebar", value: "hidden" }], baseline })).toEqual({ saved: false, notice: CHANGED_TEXT });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe('{"theme": "light"}\n');
  });

  test("a file that became invalid after the panel opened gives the changed line, not the edit line, and its bytes stay", () => {
    writeCli(ORIGINAL);
    const baseline = readBaseline(dir);
    writeFileSync(join(dir, "cli.json"), '{"theme":');
    expect(saveSettings({ dir, home, changes: LIGHT, baseline })).toEqual({ saved: false, notice: CHANGED_TEXT });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe('{"theme":');
  });

  test("a close that throws after the write does not stop the temp file from being removed", () => {
    writeCli(ORIGINAL);
    const close = (fd: number) => {
      closeSync(fd);
      throw injected();
    };
    expect(saveSettings(input(), { close })).toEqual({ saved: false, notice: WRITE_FAILED_TEXT });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe(ORIGINAL);
    expect(names()).toEqual(["cli.json"]);
  });

  test("a failed close of the temp file is not retried, so its descriptor is closed once", () => {
    writeCli(ORIGINAL);
    let calls = 0;
    const close = (fd: number) => {
      calls += 1;
      closeSync(fd);
      throw injected();
    };
    expect(saveSettings(input(), { close })).toEqual({ saved: false, notice: WRITE_FAILED_TEXT });
    expect(calls).toBe(1);
    expect(names()).toEqual(["cli.json"]);
  });

  test("a close that throws on the failure path does not stop the temp file from being removed", () => {
    writeCli(ORIGINAL);
    const write = () => {
      throw injected();
    };
    const close = (fd: number) => {
      closeSync(fd);
      throw injected();
    };
    expect(saveSettings(input(), { write, close })).toEqual({ saved: false, notice: WRITE_FAILED_TEXT });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe(ORIGINAL);
    expect(names()).toEqual(["cli.json"]);
  });

  test("the baseline is compared again before the rename: a write just before it is refused, and the other write stays", () => {
    writeCli(ORIGINAL);
    const target = join(dir, "cli.json");
    // The second writer changes the file inside the window, after the temp file is synced.
    const fsync = (fd: number) => {
      fsyncSync(fd);
      writeFileSync(target, '{"theme": "light", "other": true}\n');
    };
    expect(saveSettings(input(), { fsync })).toEqual({ saved: false, notice: CHANGED_TEXT });
    expect(readFileSync(target, "utf8")).toBe('{"theme": "light", "other": true}\n');
    expect(names()).toEqual(["cli.json"]);
  });

  test("the temp file has a 64-bit random name, mode 0600 while it is written, and is gone after the rename", () => {
    writeCli(ORIGINAL, "cli.json", parseInt("644", 8));
    let seen: string[] = [];
    let mode = -1;
    const write = (fd: number, bytes: Uint8Array) => {
      seen = readdirSync(dir).filter((name) => name.startsWith(".cli-"));
      mode = fstatSync(fd).mode & 0o777;
      writeAll(fd, bytes);
    };
    expect(saveSettings(input(), { write })).toEqual({ saved: true, notice: "Saved to cli.json. A theme change applies at next start." });
    expect(seen.length).toBe(1);
    expect(seen[0]).toMatch(TEMP_NAME);
    expect(mode).toBe(OWNER_MODE);
    expect(names()).toEqual(["cli.json"]);
    // An existing file that was 0644 becomes 0600: the stricter mode (ADR 0052 D4, U).
    expect(lstatSync(join(dir, "cli.json")).mode & 0o777).toBe(OWNER_MODE);
  });

  test("a temp file that is not ours is not removed when the name is taken", () => {
    writeCli(ORIGINAL);
    const open = (path: string, flags: number, mode?: number) => {
      if (flags & constants.O_EXCL) {
        writeFileSync(path, "someone else");
        throw Object.assign(new Error("exists"), { code: "EEXIST" });
      }
      return openSync(path, flags, mode);
    };
    expect(saveSettings(input(), { open })).toEqual({ saved: false, notice: WRITE_FAILED_TEXT });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe(ORIGINAL);
    expect(names().filter((name) => name.startsWith(".cli-")).length).toBe(1);
  });

  test("a save with no change writes nothing and says so", () => {
    writeCli(ORIGINAL);
    const before = statSync(join(dir, "cli.json")).mtimeMs;
    expect(saveSettings(input([]))).toEqual({ saved: false, notice: NOTHING_TEXT });
    expect(statSync(join(dir, "cli.json")).mtimeMs).toBe(before);
  });

  test("the changed key is written, and the owner's comments, spacing, order and unknown keys stay", () => {
    writeCli(ORIGINAL);
    expect(saveSettings(input(LIGHT))).toEqual({ saved: true, notice: "Saved to cli.json. A theme change applies at next start." });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe('{\n  "theme": "light", // keep me\n  "extra": 1\n}\n');
  });
});

// The text and the time of one open handle, so no path is checked and then used.
function snapshot(path: string): { text: string; mtimeMs: number } {
  const fd = openSync(path, "r");
  try {
    return { mtimeMs: fstatSync(fd).mtimeMs, text: readFileSync(fd, "utf8") };
  } finally {
    closeSync(fd);
  }
}

describe("the first save and the old file (ADR 0052 D9)", () => {
  test("the first save keeps the old theme and keys from console.json, and writes the change", () => {
    mkdirSync(join(home, ".cerberus"), { mode: 0o700 });
    const old = join(home, ".cerberus", "console.json");
    writeFileSync(old, '{"theme":"light","keys":{"palette":"Ctrl+B"}}\n');
    chmodSync(old, OWNER_MODE);
    const oldTime = new Date("2026-06-01T00:00:00Z");
    utimesSync(old, oldTime, oldTime);
    const before = snapshot(old);
    expect(carryOver(home).note).toBe(CARRY_NOTE);
    expect(saveSettings(input([{ key: "startSidebar", value: "hidden" }]))).toEqual({ saved: true, notice: "Saved to cli.json. A theme change applies at next start." });
    const saved = parseJsonc(readFileSync(join(dir, "cli.json"), "utf8")) as Record<string, unknown>;
    expect(saved).toEqual({ theme: "light", keys: { palette: "Ctrl+B" }, startSidebar: "hidden" });
    expect(snapshot(old)).toEqual(before);
  });

  test("the carry-over copies startSidebar and startToolBlocks with the theme when they differ from their defaults", () => {
    mkdirSync(join(home, ".cerberus"), { mode: 0o700 });
    writeFileSync(join(home, ".cerberus", "console.json"), '{"theme":"light","startSidebar":"hidden","startToolBlocks":"folded"}\n');
    chmodSync(join(home, ".cerberus", "console.json"), OWNER_MODE);
    expect(carryOver(home).note).toBe(CARRY_NOTE);
    expect(saveSettings(input([]))).toEqual({ saved: true, notice: "Saved to cli.json. A theme change applies at next start." });
    expect(parseJsonc(readFileSync(join(dir, "cli.json"), "utf8"))).toEqual({ theme: "light", startSidebar: "hidden", startToolBlocks: "folded" });
  });

  test("a startSidebar or startToolBlocks at its default is not carried over", () => {
    mkdirSync(join(home, ".cerberus"), { mode: 0o700 });
    writeFileSync(join(home, ".cerberus", "console.json"), '{"startSidebar":"shown","startToolBlocks":"auto"}\n');
    chmodSync(join(home, ".cerberus", "console.json"), OWNER_MODE);
    expect(carryOver(home)).toEqual({ changes: [], note: null });
  });

  test("a console.json with a secret key is not carried over, and the note says so", () => {
    mkdirSync(join(home, ".cerberus"), { mode: 0o700 });
    writeFileSync(join(home, ".cerberus", "console.json"), '{"theme":"light","token":"x"}\n');
    chmodSync(join(home, ".cerberus", "console.json"), OWNER_MODE);
    expect(carryOver(home)).toEqual({ changes: [], note: CARRY_REFUSED_NOTE });
    expect(saveSettings(input([{ key: "startSidebar", value: "hidden" }]))).toEqual({ saved: true, notice: "Saved to cli.json. A theme change applies at next start." });
    expect(parseJsonc(readFileSync(join(dir, "cli.json"), "utf8"))).toEqual({ startSidebar: "hidden" });
  });

  test("unknown keys of an existing cli.json stay, and the changed key moves alone", () => {
    writeCli('{\n  "theme": "dark",\n  "extra": {"keep": 1}\n}\n');
    expect(saveSettings(input(LIGHT))).toEqual({ saved: true, notice: "Saved to cli.json. A theme change applies at next start." });
    expect(parseJsonc(readFileSync(join(dir, "cli.json"), "utf8"))).toEqual({ theme: "light", extra: { keep: 1 } });
  });

  test("a new file is plain JSON with two spaces, in a folder made at mode 0700 and a file at mode 0600", () => {
    expect(saveSettings({ dir, home, changes: LIGHT, baseline: { kind: "absent" } })).toEqual({ saved: true, notice: "Saved to cli.json. A theme change applies at next start." });
    expect(readFileSync(join(dir, "cli.json"), "utf8")).toBe('{\n  "theme": "light"\n}\n');
    expect(lstatSync(dir).mode & 0o777).toBe(0o700);
    expect(lstatSync(join(dir, "cli.json")).mode & 0o777).toBe(OWNER_MODE);
  });
});

describe("the gate: only the writers write (ADR 0052 D4)", () => {
  /** Calls of write APIs by name. A flag that is held in a variable is not seen; the run tests of the writer cover that. */
  const WRITE_CALLS = [
    "writeFileSync", "writeFile", "writeSync", "appendFileSync", "appendFile", "createWriteStream", "renameSync", "rename",
    "unlinkSync", "unlink", "fsyncSync", "mkdirSync", "mkdir", "chmodSync", "chmod", "fchmodSync", "rmSync", "rm",
    "copyFileSync", "copyFile", "cpSync", "symlinkSync", "symlink", "linkSync", "link", "truncateSync", "truncate", "ftruncateSync",
  ];
  /** The forms of a write: a write call, an open with a write flag or a write mode, Bun.write, and a Bun file writer. */
  const WRITE_PATTERNS: RegExp[] = [
    ...WRITE_CALLS.map((call) => new RegExp(`\\b${call}\\(`)),
    /\bopen(?:Sync)?\([^;]*?\b(?:O_WRONLY|O_RDWR|O_CREAT|O_TRUNC|O_APPEND)\b/,
    /\bopen(?:Sync)?\([^;]*?["'](?:w|a|r\+|w\+|a\+)["']/,
    /\bBun\.write\(|\.writer\(\)/,
  ];
  /** A static import (multi-line, without a type-only form), a re-export, a side-effect import, a dynamic import or a require of settings-file. */
  const SETTINGS_IMPORT = /\b(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s*["']\.\/settings-file(?:\.ts)?["']|\bimport\s*\(\s*["']\.\/settings-file(?:\.ts)?["']\s*\)|\brequire\s*\(\s*["']\.\/settings-file(?:\.ts)?["']\s*\)|^\s*import\s*["']\.\/settings-file(?:\.ts)?["']/m;
  /** The terminal client file that may write besides settings-file.ts: the export writer, by name (card 21.20). */
  const OTHER_WRITER = "export-file.ts";

  const writes = (text: string): boolean => WRITE_PATTERNS.some((pattern) => pattern.test(text));

  /** The non-test source files of a folder, at any depth, with their paths. */
  function sources(folder: string): { path: string; text: string }[] {
    const out: { path: string; text: string }[] = [];
    for (const entry of listSource(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) out.push(...sources(path));
      else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) out.push({ path, text: readSource(path, "utf8") });
    }
    return out;
  }

  test("the patterns catch each form of a write and of an import, and let the reads and the type-only imports pass", () => {
    const writeForms = [
      "writeFileSync(p, t);",
      "await handle.writeFile(text, 'utf8');",
      "Bun.write(path, text);",
      "const w = Bun.file(path).writer();",
      "fd = openSync(\n  path,\n  constants.O_WRONLY | constants.O_CREAT,\n);",
      "const h = await fs.promises.open(path, 'w');",
      "createWriteStream(path);",
      "appendFileSync(path, text);",
    ];
    for (const form of writeForms) expect(writes(form), form).toBe(true);
    const reads = ["fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);", "const t = readFileSync(path, 'utf8');"];
    for (const form of reads) expect(writes(form), form).toBe(false);
    const importForms = [
      'import { a,\n  b } from "./settings-file";',
      'export { saveSettings } from "./settings-file";',
      'export * from "./settings-file";',
      'const m = await import("./settings-file");',
      'const m = require("./settings-file");',
      'import "./settings-file";',
    ];
    for (const form of importForms) expect(SETTINGS_IMPORT.test(form), form).toBe(true);
    expect(SETTINGS_IMPORT.test('import type { SaveResult } from "./settings-file";')).toBe(false);
    expect(SETTINGS_IMPORT.test('import { readBaseline } from "./settings-panel";')).toBe(false);
  });

  test("only settings-file.ts and export-file.ts call a write API in the terminal client, and only app.tsx imports settings-file", () => {
    const tui = sources(import.meta.dir);
    const writers = tui.filter((file) => writes(file.text)).map((file) => file.path.split("/").pop());
    // The writer must be seen by the scan, or the scan proves nothing.
    expect(writers).toContain("settings-file.ts");
    expect(writers.filter((name) => name !== OTHER_WRITER && name !== "settings-file.ts")).toEqual([]);
    const importers = tui.filter((file) => SETTINGS_IMPORT.test(file.text)).map((file) => file.path.split("/").pop());
    expect(importers).toEqual(["app.tsx"]);
  });

  test("the client core has no write call: the reader of the file is the only file system code there (ADR 0052 D4)", () => {
    // client-core already imports node:fs for the reader (cli-config.ts), so the gate is that no write call is there.
    const core = sources(join(import.meta.dir, "..", "..", "client-core", "src"));
    expect(core.filter((file) => writes(file.text)).map((file) => file.path)).toEqual([]);
  });
});
