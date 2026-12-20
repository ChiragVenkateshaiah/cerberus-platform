// The export file (card 21.20c): a new file each time, 0600 in a 0700 folder, no overwrite, no link followed,
// the folder checks and the file limit. Each test uses its own temporary folder.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXPORT_FOLDER_FULL_TEXT, ExportFolderError, MAX_EXPORT_FILES, writeExport } from "./export-file";

const NAME = "cerberus-export-01234567-20261220T143005Z.txt";
let root = "";
let folder = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cerberus-export-test-"));
  folder = join(root, "exports");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("writing a new file", () => {
  test("the first write makes the folder 0700 and the file 0600 with the text", async () => {
    const saved = await writeExport(NAME, "you: hi\nend of export\n", folder);
    expect(saved).toBe(`${NAME} in ~/.cerberus/exports`);
    expect(readFileSync(join(folder, NAME), "utf8")).toBe("you: hi\nend of export\n");
    expect(lstatSync(folder).mode & 0o777).toBe(0o700);
    expect(lstatSync(join(folder, NAME)).mode & 0o777).toBe(0o600);
  });

  test("a taken name gets the suffixes -2 and -3 and nothing is overwritten", async () => {
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(join(folder, NAME), "old");
    expect(await writeExport(NAME, "new one", folder)).toBe(NAME.replace(".txt", "-2.txt") + " in ~/.cerberus/exports");
    expect(await writeExport(NAME, "new two", folder)).toBe(NAME.replace(".txt", "-3.txt") + " in ~/.cerberus/exports");
    expect(readFileSync(join(folder, NAME), "utf8")).toBe("old");
    expect(readFileSync(join(folder, NAME.replace(".txt", "-2.txt")), "utf8")).toBe("new one");
  });

  test("after the suffix -9 the write is refused, and no file is added", async () => {
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(join(folder, NAME), "old");
    for (let n = 2; n <= 9; n += 1) writeFileSync(join(folder, NAME.replace(".txt", `-${n}.txt`)), "old");
    await expect(writeExport(NAME, "late", folder)).rejects.toBeInstanceOf(ExportFolderError);
    expect(readdirSync(folder)).toHaveLength(9);
  });

  test("a link at the target is never followed: the write takes the next name and the link target stays", async () => {
    mkdirSync(folder, { mode: 0o700 });
    const victim = join(root, "victim.txt");
    writeFileSync(victim, "keep me");
    symlinkSync(victim, join(folder, NAME));
    expect(await writeExport(NAME, "safe", folder)).toBe(NAME.replace(".txt", "-2.txt") + " in ~/.cerberus/exports");
    expect(readFileSync(victim, "utf8")).toBe("keep me");
  });

  test("a folder with a group or other write bit is refused and nothing is written", async () => {
    mkdirSync(folder, { mode: 0o700 });
    chmodSync(folder, 0o777);
    await expect(writeExport(NAME, "x", folder)).rejects.toBeInstanceOf(ExportFolderError);
    expect(existsSync(join(folder, NAME))).toBe(false);
  });

  test("a folder that is a file is refused", async () => {
    writeFileSync(folder, "not a folder");
    await expect(writeExport(NAME, "x", folder)).rejects.toBeInstanceOf(ExportFolderError);
  });

  test("a folder that holds 100 files refuses the write with the fixed notice", async () => {
    mkdirSync(folder, { mode: 0o700 });
    for (let n = 0; n < MAX_EXPORT_FILES; n += 1) writeFileSync(join(folder, `f${n}.txt`), "x");
    const error = await writeExport(NAME, "x", folder).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ExportFolderError);
    expect((error as ExportFolderError).notice).toBe(EXPORT_FOLDER_FULL_TEXT);
    expect(existsSync(join(folder, NAME))).toBe(false);
  });

  test("a name that is not an export name is refused before any folder change", async () => {
    await expect(writeExport("../../escape.txt", "x", folder)).rejects.toBeInstanceOf(ExportFolderError);
    expect(existsSync(folder)).toBe(false);
  });
});
