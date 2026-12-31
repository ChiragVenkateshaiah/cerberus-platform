// The draft read (ADR 0047 D3): one `<name>.txt` file is read from the draft folder, under the import reader's rules.
// Every refusal gives a fixed notice. The console writes, makes, lists and removes nothing: a tree hash of the home
// folder is the same before and after each read. Each test uses its own temporary folder, never the real ~/.cerberus.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { DRAFT_MAX_BYTES } from "console-client-core";
import {
  DRAFT_CHANGED_TEXT,
  DRAFT_EMPTY_TEXT,
  DRAFT_FILE_TEXT,
  DRAFT_FOLDER_TEXT,
  DRAFT_LARGE_TEXT,
  DRAFT_MISSING_TEXT,
  DRAFT_NAME_TEXT,
  DRAFT_NOT_UTF8_TEXT,
  defaultDraftDir,
  readDraftFile,
  type ReadAt,
} from "./draft-file";

let root = "";
let home = "";
let folder = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cerberus-draft-test-"));
  home = join(root, "home");
  folder = join(home, ".cerberus", "drafts");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(join(home, ".cerberus"), 0o700);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Write a draft file with the given bytes and a private mode. */
function putDraft(name: string, bytes: string | Uint8Array, mode = 0o600): string {
  const path = join(folder, `${name}.txt`);
  writeFileSync(path, bytes, { mode });
  chmodSync(path, mode);
  return path;
}

/** The notice, or the text, of one read. */
async function read(name: string, dir = folder, readAt?: ReadAt): Promise<string> {
  const result = await readDraftFile(name, dir, readAt);
  return result.ok ? result.text : result.notice;
}

/** A hash of every name, mode, size, time and byte under dir. Used to show that a read changes nothing. */
function treeHash(dir: string): string {
  const hash = createHash("sha256");
  const walk = (path: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(path, entry.name);
      const label = relative(dir, full);
      if (entry.isDirectory()) {
        hash.update(`${label}|dir\n`);
        walk(full);
        continue;
      }
      // One open, then the metadata and the bytes from the descriptor (no check-then-use on the path).
      let fd: number;
      try {
        fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      } catch {
        hash.update(`${label}|unopenable\n`); // a link or an entry that cannot be opened read-only
        continue;
      }
      try {
        const info = fstatSync(fd);
        hash.update(`${label}|${info.mode}|${info.size}|${info.mtimeMs}|${info.ino}|${info.uid}\n`);
        if (info.isFile()) hash.update(readFileSync(fd));
      } finally {
        closeSync(fd);
      }
    }
  };
  walk(dir);
  return hash.digest("hex");
}

describe("reading a draft by its name", () => {
  test("test_draft_name_with_path_refused: a path, a dot, upper case, a space or a link name is refused before any read", async () => {
    putDraft("notes", "hello");
    const names = ["../notes", "sub/notes", "notes.txt", "..", ".", "Notes", "a\\b", "/notes", "~notes", "my notes", "", "-notes", "notes\u0000"];
    let reads = 0;
    const spy: ReadAt = async (handle, buffer, offset, length, position) => {
      reads += 1;
      return handle.read(buffer, offset, length, position);
    };
    for (const name of names) expect(await read(name, folder, spy)).toBe(DRAFT_NAME_TEXT);
    expect(reads).toBe(0);
  });

  test("a draft file reads its text", async () => {
    putDraft("notes", "first line\nsecond line");
    expect(await read("notes")).toBe("first line\nsecond line");
  });

  test("a missing file gives the fixed missing notice", async () => {
    expect(await read("absent")).toBe(DRAFT_MISSING_TEXT);
  });

  test("a missing folder gives the fixed missing notice and the folder is not made", async () => {
    const missing = join(root, "nothing-here");
    expect(await read("notes", missing)).toBe(DRAFT_MISSING_TEXT);
    expect(() => lstatSync(missing)).toThrow();
  });

  test("test_draft_symlink_refused: a linked file is refused and its target is not read; a linked folder is refused", async () => {
    const victim = join(root, "victim.txt");
    writeFileSync(victim, "secret text", { mode: 0o600 });
    chmodSync(victim, 0o600);
    symlinkSync(victim, join(folder, "linked.txt"));
    expect(await read("linked")).toBe(DRAFT_FILE_TEXT);

    const real = join(root, "real-folder");
    mkdirSync(real, { mode: 0o700 });
    writeFileSync(join(real, "notes.txt"), "hello", { mode: 0o600 });
    chmodSync(join(real, "notes.txt"), 0o600);
    const linkedFolder = join(root, "linked-folder");
    symlinkSync(real, linkedFolder);
    expect(await read("notes", linkedFolder)).toBe(DRAFT_FOLDER_TEXT);
  });

  test("test_draft_folder_group_writable_refused: a folder with a group or other write bit is refused, and a file with one is refused", async () => {
    putDraft("notes", "hello");
    chmodSync(folder, 0o770);
    expect(await read("notes")).toBe(DRAFT_FOLDER_TEXT);
    chmodSync(folder, 0o707);
    expect(await read("notes")).toBe(DRAFT_FOLDER_TEXT);
    chmodSync(folder, 0o700);
    expect(await read("notes")).toBe("hello");
    chmodSync(join(folder, "notes.txt"), 0o620);
    expect(await read("notes")).toBe(DRAFT_FILE_TEXT);
    chmodSync(join(folder, "notes.txt"), 0o602);
    expect(await read("notes")).toBe(DRAFT_FILE_TEXT);
  });

  test("test_draft_foreign_owner_refused: another owner id refuses the folder, and no text is read", async () => {
    putDraft("notes", "hello");
    const other = (process.getuid?.() ?? 0) + 1;
    const result = await readDraftFile("notes", folder, undefined, other);
    expect(result).toEqual({ ok: false, notice: DRAFT_FOLDER_TEXT });
  });

  test("a folder that is a file, not a folder, is refused", async () => {
    const notAFolder = join(root, "plain");
    writeFileSync(notAFolder, "x", { mode: 0o600 });
    expect(await read("notes", notAFolder)).toBe(DRAFT_FOLDER_TEXT);
  });

  test("a folder with a file that is not a regular file (a pipe) is refused without waiting for a writer", async () => {
    // The pipe has a private mode, so only the regular file check can refuse it (the umask would make it group-writable).
    const pipe = join(folder, "pipe.txt");
    execFileSync("mkfifo", [pipe]);
    chmodSync(pipe, 0o600);
    expect(await read("pipe")).toBe(DRAFT_FILE_TEXT);
  });

  test("a draft name that is a folder is refused with the file notice", async () => {
    // A folder has a private mode here, so the mode check passes and the refusal comes from the file checks.
    const entry = join(folder, "dir.txt");
    mkdirSync(entry, { mode: 0o700 });
    chmodSync(entry, 0o700);
    expect(await read("dir")).toBe(DRAFT_FILE_TEXT);
  });

  test("a hard link to the draft file is refused, and its text is not read", async () => {
    putDraft("linked", "hello");
    linkSync(join(folder, "linked.txt"), join(root, "other.txt"));
    expect(await read("linked")).toBe(DRAFT_FILE_TEXT);
  });

  test("test_draft_file_owner_refused: a file of another owner is refused when the folder is this user's", async () => {
    putDraft("notes", "hello");
    const mine = process.getuid?.() ?? 0;
    const result = await readDraftFile("notes", folder, undefined, mine, mine + 1);
    expect(result).toEqual({ ok: false, notice: DRAFT_FILE_TEXT });
  });

  test("test_draft_close_failure_ignored: a failed close keeps the read text and does not reject", async () => {
    putDraft("notes", "hello");
    // The real handle is closed first, so no descriptor leaks; the failure is reported after it.
    const failingClose = async (handle: FileHandle) => {
      await handle.close();
      throw new Error("EIO on close");
    };
    const result = await readDraftFile("notes", folder, undefined, undefined, undefined, failingClose);
    expect(result).toEqual({ ok: true, text: "hello" });
  });

  test("test_draft_oversize_refused_not_cut: 4097 bytes are refused; exactly 4096 bytes are accepted", async () => {
    expect(DRAFT_MAX_BYTES).toBe(4096);
    putDraft("exact", "a".repeat(4096));
    const exact = await readDraftFile("exact", folder);
    expect(exact.ok && exact.text.length).toBe(4096);
    putDraft("over", "a".repeat(4097));
    expect(await read("over")).toBe(DRAFT_LARGE_TEXT);
  });

  test("test_draft_grew_after_stat_refused: a file that grows after its size was read is refused, not cut", async () => {
    const path = putDraft("grow", "a".repeat(100));
    const grow: ReadAt = async (handle, buffer, offset, length, position) => {
      appendFileSync(path, "b".repeat(50));
      return handle.read(buffer, offset, length, position);
    };
    expect(await read("grow", folder, grow)).toBe(DRAFT_CHANGED_TEXT);
  });

  test("test_draft_bad_utf8_refused: bytes that are not UTF-8 are refused", async () => {
    putDraft("bad", new Uint8Array([0x68, 0x69, 0xff, 0xfe]));
    expect(await read("bad")).toBe(DRAFT_NOT_UTF8_TEXT);
    putDraft("half", new Uint8Array([0xe2, 0x82]));
    expect(await read("half")).toBe(DRAFT_NOT_UTF8_TEXT);
  });

  test("an empty file, and a file with only spaces and line breaks, give the empty notice", async () => {
    putDraft("empty", "");
    expect(await read("empty")).toBe(DRAFT_EMPTY_TEXT);
    putDraft("spaces", "   \n  \t \n");
    expect(await read("spaces")).toBe(DRAFT_EMPTY_TEXT);
  });

  test("a read error other than a missing file gives a fixed notice with no system text", async () => {
    const failing: ReadAt = async () => {
      throw new Error("/somewhere/secret: EIO");
    };
    putDraft("broken", "hello");
    const result = await readDraftFile("broken", folder, failing);
    expect(result).toEqual({ ok: false, notice: expect.any(String) });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  test("a CRLF file becomes LF, and a file with a CR becomes LF", async () => {
    putDraft("crlf", "one\r\ntwo\r\nthree\r");
    expect(await read("crlf")).toBe("one\ntwo\nthree\n");
  });

  test("a multi-line file keeps its line breaks", async () => {
    putDraft("long", "first\n\nsecond\n  indented\nlast");
    expect(await read("long")).toBe("first\n\nsecond\n  indented\nlast");
  });

  test("test_draft_hostile_text_cleaned: escape sequences, OSC 52, a fake delimiter and a bare 12-digit number are shown as text, the number masked", async () => {
    putDraft("hostile", "a\u001b[31mb\u001b]52;c;SGVsbG8=\u0007 c\n<<TOOL_OUTPUT tool=x>>\n123456789012‮end\té");
    expect(await read("hostile")).toBe("a?[31mb?]52;c;SGVsbG8=? c\n<<TOOL_OUTPUT tool=x>>\n<ACCOUNT_ID>?end ?");
  });

  test("the default folder is ~/.cerberus/drafts under the home folder, as the export folder is", () => {
    expect(defaultDraftDir()).toBe(join(homedir(), ".cerberus", "drafts"));
  });
});

test("test_draft_console_writes_nothing: a read changes no file, folder, mode or time in the home folder", async () => {
  putDraft("notes", "hello\nworld");
  putDraft("bad", new Uint8Array([0xff]));
  putDraft("big", "a".repeat(5000));
  const before = treeHash(home);
  await read("notes");
  await read("bad");
  await read("big");
  await read("absent");
  await read("../notes");
  expect(treeHash(home)).toBe(before);
});

describe("the draft reader is read only (source scan)", () => {
  // Comment lines are left out: the words of a comment are not calls.
  const source = readFileSync(join(import.meta.dir, "draft-file.ts"), "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line))
    .join("\n");

  test("draft-file.ts imports only the allowed names from the allowed modules", () => {
    // A shallow allow-list: each import line names its module and its names. A new import, a new name, or an alias
    // (`mkdirSync as zz`) is not on the list, so it fails. It does not prove what the names do.
    const allowed: Record<string, string[]> = {
      "node:fs": ["constants"],
      "node:fs/promises": ["lstat", "open", "FileHandle"],
      "node:os": ["homedir"],
      "node:path": ["join"],
      "console-client-core": ["DRAFT_EXTENSION", "DRAFT_MAX_BYTES", "parseDraftName", "pasteText"],
    };
    const importLines = source.split("\n").filter((line) => /^\s*import\b/.test(line));
    const matches = [...source.matchAll(/^import\s+\{([^}]*)\}\s+from\s+"([^"]+)";$/gm)];
    // Every import line must be a plain named import: a namespace or a default import is not matched, and fails here.
    expect(matches.length).toBe(importLines.length);
    const outside: string[] = [];
    for (const [, names, module] of matches) {
      for (const raw of names.split(",")) {
        const name = raw.trim().replace(/^type\s+/, "");
        if (name !== "" && !(allowed[module] ?? []).includes(name)) outside.push(`${module} ${name}`);
      }
    }
    expect(outside).toEqual([]);
  });

  test("draft-file.ts has no dynamic import, no require, and no bracket access with a quoted name", () => {
    // A crude rule: it stops `import(`, `require(` and `x["name"]` forms that the allow-list cannot see.
    expect(source).not.toMatch(/\brequire\s*\(|\bimport\s*\(/);
    expect(source).not.toMatch(/\[\s*["'`]/);
  });

  test("the open flags are read only and do not follow a link", () => {
    expect(source).toContain("constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK");
  });
});

test("test_no_process_launch_in_clients: no client source file (not a test) starts a process", () => {
  const dirs = [join(import.meta.dir), join(import.meta.dir, "..", "..", "client-core", "src")];
  const banned = ["child_process", "Bun.spawn", "spawnSync", "execFile", "execSync"];
  const hits: string[] = [];
  for (const dir of dirs) {
    for (const entry of readdirSync(dir, { recursive: true }) as string[]) {
      if (!/\.(ts|tsx|js|jsx)$/.test(entry) || /\.test\./.test(entry)) continue;
      const text = readFileSync(join(dir, entry), "utf8");
      for (const word of banned) if (text.includes(word)) hits.push(`${entry} ${word}`);
    }
  }
  expect(hits).toEqual([]);
});
