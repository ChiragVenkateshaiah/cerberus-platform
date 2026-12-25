// The import read (card 21.20r, slice B): a bare export file name is read from the export folder, and every other
// file or name is refused. The folder is read only: its listing and times are the same after each read. Each test
// uses its own temporary folder.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { IMPORT_MAX_BYTES } from "console-client-core";
import { writeExport } from "./export-file";
import { IMPORT_MISSING_TEXT, IMPORT_NAME_TEXT, IMPORT_REFUSED_TEXT, readExportFile, type ReadAt } from "./import-file";

const NAME = "cerberus-export-01234567-20261220T143005Z.txt";
const TEXT = "Cerberus console export\nend of export\n";
let root = "";
let folder = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cerberus-import-test-"));
  folder = join(root, "exports");
  mkdirSync(folder, { mode: 0o700 });
  writeFileSync(join(folder, NAME), TEXT, { mode: 0o600 });
  chmodSync(join(folder, NAME), 0o600);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** The bytes of a read, as text. A refused read gives its notice. */
async function readText(name: string): Promise<string> {
  const read = await readExportFile(name, folder);
  if (!read.ok) return read.notice;
  return new TextDecoder().decode(read.bytes);
}

describe("reading a bare export name", () => {
  test("a bare export file name reads the bytes of the file", async () => {
    const read = await readExportFile(NAME, folder);
    expect(read.ok).toBe(true);
    if (read.ok) expect(new TextDecoder().decode(read.bytes)).toBe(TEXT);
  });

  test("a file with the -2 collision suffix reads too", async () => {
    const second = NAME.replace(".txt", "-2.txt");
    writeFileSync(join(folder, second), TEXT, { mode: 0o600 });
    expect(await readText(second)).toBe(TEXT);
  });

  test("a path, a slash, dot dot, a tilde, a space, a wrong name and an empty name are refused by name", async () => {
    const names = [
      `../${NAME}`,
      `sub/${NAME}`,
      `~/${NAME}`,
      `/${NAME}`,
      `..${NAME}`,
      ` ${NAME}`,
      `cerberus export.txt`,
      "other.txt",
      NAME.replace(".txt", "-1.txt"),
      NAME.replace(".txt", "-10.txt"),
      NAME.toUpperCase(),
      "",
    ];
    for (const name of names) {
      const read = await readExportFile(name, folder);
      expect(read).toEqual({ ok: false, notice: IMPORT_NAME_TEXT });
    }
  });

  test("a missing file gives the fixed missing notice", async () => {
    const other = NAME.replace("01234567", "89abcdef");
    expect(await readText(other)).toBe(IMPORT_MISSING_TEXT);
  });

  test("a symlink to a private file is refused, and the target is not read", async () => {
    const victim = join(root, "victim.txt");
    writeFileSync(victim, TEXT, { mode: 0o600 });
    symlinkSync(victim, join(folder, NAME.replace(".txt", "-2.txt")));
    expect(await readText(NAME.replace(".txt", "-2.txt"))).toBe(IMPORT_REFUSED_TEXT);
  });

  test("a FIFO is refused without waiting for a writer", async () => {
    const pipe = NAME.replace(".txt", "-3.txt");
    execFileSync("mkfifo", [join(folder, pipe)]);
    expect(await readText(pipe)).toBe(IMPORT_REFUSED_TEXT);
  });

  test("a folder with an export name is refused", async () => {
    const dir = NAME.replace(".txt", "-4.txt");
    mkdirSync(join(folder, dir), { mode: 0o700 });
    expect(await readText(dir)).toBe(IMPORT_REFUSED_TEXT);
  });

  test("a file of 256 KiB is read, and a file of 256 KiB plus 1 byte is refused", async () => {
    const exact = NAME.replace(".txt", "-5.txt");
    writeFileSync(join(folder, exact), "x".repeat(IMPORT_MAX_BYTES), { mode: 0o600 });
    const read = await readExportFile(exact, folder);
    expect(read.ok && read.bytes.byteLength).toBe(IMPORT_MAX_BYTES);

    const over = NAME.replace(".txt", "-6.txt");
    writeFileSync(join(folder, over), "x".repeat(IMPORT_MAX_BYTES + 1), { mode: 0o600 });
    expect(await readText(over)).toBe(IMPORT_REFUSED_TEXT);
  });

  test("a file with a group or other write bit is refused", async () => {
    const cases: [number, string][] = [
      [0o620, "-2"],
      [0o602, "-3"],
      [0o666, "-4"],
    ];
    for (const [mode, suffix] of cases) {
      const file = NAME.replace(".txt", `${suffix}.txt`);
      writeFileSync(join(folder, file), TEXT);
      chmodSync(join(folder, file), mode);
      expect(await readText(file)).toBe(IMPORT_REFUSED_TEXT);
    }
  });

  test("the notices never show the home folder or the test folder", async () => {
    const notices: string[] = [];
    for (const name of [NAME.replace(".txt", "-7.txt"), "../x.txt", ""]) {
      const read = await readExportFile(name, folder);
      if (!read.ok) notices.push(read.notice);
    }
    notices.push(IMPORT_MISSING_TEXT, IMPORT_REFUSED_TEXT, IMPORT_NAME_TEXT);
    for (const notice of notices) {
      expect(notice).not.toContain(homedir());
      expect(notice).not.toContain(root);
      expect(notice).not.toContain("/");
    }
  });

  test("the folder listing and the times are the same after the reads", async () => {
    const snapshot = () =>
      readdirSync(folder)
        .sort()
        .map((entry) => {
          const info = statSync(join(folder, entry));
          return [entry, info.size, info.mtimeMs, info.mode & 0o777, readFileSync(join(folder, entry), "utf8")];
        });
    const folderTime = statSync(folder).mtimeMs;
    const before = snapshot();
    await readExportFile(NAME, folder);
    await readExportFile("../x.txt", folder);
    await readExportFile(NAME.replace(".txt", "-8.txt"), folder);
    expect(snapshot()).toEqual(before);
    expect(statSync(folder).mtimeMs).toBe(folderTime);
  });
});

describe("the export folder", () => {
  /** The listing and the mtimes of a folder, with each file's bytes. A read must leave this unchanged. */
  const folderState = (dir: string) =>
    readdirSync(dir)
      .sort()
      .map((entry) => {
        const info = statSync(join(dir, entry));
        return [entry, info.size, info.mtimeMs, info.mode & 0o777, readFileSync(join(dir, entry), "utf8")];
      });

  test("a symlinked export folder is refused, and the target folder is not read", async () => {
    const link = join(root, "linked");
    symlinkSync(folder, link);
    const read = await readExportFile(NAME, link);
    expect(read).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
  });

  test("a folder with a group write bit or an other write bit is refused", async () => {
    for (const mode of [0o720, 0o702]) {
      chmodSync(folder, mode);
      expect(await readText(NAME)).toBe(IMPORT_REFUSED_TEXT);
    }
    chmodSync(folder, 0o700);
  });

  test("a normal folder reads the file", async () => {
    chmodSync(folder, 0o755);
    expect(await readText(NAME)).toBe(TEXT);
    chmodSync(folder, 0o700);
  });

  test("a missing folder gives the fixed missing notice and is not made", async () => {
    const missing = join(root, "nowhere");
    expect(await readExportFile(NAME, missing)).toEqual({ ok: false, notice: IMPORT_MISSING_TEXT });
    expect(() => statSync(missing)).toThrow();
  });

  test("the folder checks make no change to the folder, its files or their times", async () => {
    const folderTime = statSync(folder).mtimeMs;
    const before = folderState(folder);
    const link = join(root, "linked");
    symlinkSync(folder, link);
    await readExportFile(NAME, link);
    chmodSync(folder, 0o720);
    await readExportFile(NAME, folder);
    chmodSync(folder, 0o700);
    await readExportFile(NAME, join(root, "nowhere"));
    await readExportFile(NAME, folder);
    expect(folderState(folder)).toEqual(before);
    expect(statSync(folder).mtimeMs).toBe(folderTime);
  });
});

describe("the size rule", () => {
  test("a read that gives more bytes than the size is refused with the fixed notice", async () => {
    const grown = NAME.replace(".txt", "-9.txt");
    writeFileSync(join(folder, grown), "0123456789", { mode: 0o600 });
    const fakeRead: ReadAt = async (_handle, buffer, offset, length) => {
      buffer.fill(0x78, offset, offset + length);
      return { bytesRead: length };
    };
    const read = await readExportFile(grown, folder, fakeRead);
    expect(read).toEqual({ ok: false, notice: IMPORT_REFUSED_TEXT });
  });
});

describe("the source of the reader", () => {
  test("import-file.ts has no write, append, folder, rename or removal call", () => {
    const source = readFileSync(join(import.meta.dir, "import-file.ts"), "utf8");
    for (const word of ["writeFile", "appendFile", "mkdir", "rename", "unlink", "readdir"]) {
      expect(source).not.toContain(word);
    }
  });
});

// B8 (the first /import after /export showed no panel once). The export write closes its file before it resolves,
// so a read right after the write must see every byte. 50 runs of write-then-read, each with its own name.
describe("an export read right after its write (B8)", () => {
  test("50 of 50 runs read the whole export file", async () => {
    const text = "Cerberus console export\nyou: question\nend of export\n";
    for (let run = 0; run < 50; run += 1) {
      const name = `cerberus-export-01234567-20261220T1500${String(run).padStart(2, "0")}Z.txt`;
      expect(await writeExport(name, text, folder)).toBe(`${name} in ~/.cerberus/exports`);
      expect(statSync(join(folder, name)).size).toBe(Buffer.byteLength(text));
      const read = await readExportFile(name, folder);
      expect(read.ok).toBe(true);
      if (read.ok) expect(new TextDecoder().decode(read.bytes)).toBe(text);
    }
  });
});
