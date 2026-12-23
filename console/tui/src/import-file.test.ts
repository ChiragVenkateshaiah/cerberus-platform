// The import read (card 21.20r, slice B): a bare export file name is read from the export folder, and every other
// file or name is refused. The folder is read only: its listing and times are the same after each read. Each test
// uses its own temporary folder.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { IMPORT_MAX_BYTES } from "console-client-core";
import { IMPORT_MISSING_TEXT, IMPORT_NAME_TEXT, IMPORT_REFUSED_TEXT, readExportFile } from "./import-file";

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

describe("the source of the reader", () => {
  test("import-file.ts has no write, append, folder, rename or removal call", () => {
    const source = readFileSync(join(import.meta.dir, "import-file.ts"), "utf8");
    for (const word of ["writeFile", "appendFile", "mkdir", "rename", "unlink", "readdir"]) {
      expect(source).not.toContain(word);
    }
  });
});
