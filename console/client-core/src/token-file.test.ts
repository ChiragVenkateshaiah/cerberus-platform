// The shared token-file reader (src/token-file.ts, ADR 0039 D3). Each refusal names no path.
import { afterAll, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { MAX_TOKEN_BYTES, readTokenFile, TokenFileError, TokenFileMissingError } from "./token-file";

const TOKEN = "0123456789abcdef".repeat(4); // 64 hex characters, as the server writes it
const dir = mkdtempSync(join(tmpdir(), "client-core-token-file-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function privateFile(name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  chmodSync(path, 0o600);
  return path;
}

/** The refusal must be a TokenFileError, and its text must not name the folder or the file. */
function refused(path: string, reason: string): void {
  let caught: unknown;
  try {
    readTokenFile(path);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(TokenFileError);
  const message = (caught as Error).message;
  expect(message).toContain(reason);
  expect(message).not.toContain(dir);
  expect(message).not.toContain(TOKEN);
}

test("a private regular file is read and trimmed", () => {
  expect(readTokenFile(privateFile("good", `${TOKEN}\n`))).toBe(TOKEN);
});

test("a missing file is refused as missing", () => {
  refused(join(dir, "missing"), "is missing or cannot be read");
});

test("a missing file is the missing class; a link or a folder is not", () => {
  let missing: unknown;
  try {
    readTokenFile(join(dir, "absent"));
  } catch (error) {
    missing = error;
  }
  expect(missing).toBeInstanceOf(TokenFileMissingError);
  const folder = join(dir, "folder-not-missing");
  mkdirSync(folder);
  let other: unknown;
  try {
    readTokenFile(folder);
  } catch (error) {
    other = error;
  }
  expect(other).toBeInstanceOf(TokenFileError);
  expect(other).not.toBeInstanceOf(TokenFileMissingError);
});

test("a link is refused, not followed", () => {
  const target = privateFile("target", `${TOKEN}\n`);
  const link = join(dir, "link");
  symlinkSync(target, link);
  refused(link, "must be a regular file and not a link");
});

test("a directory is refused as not a regular file", () => {
  const folder = join(dir, "folder");
  mkdirSync(folder);
  refused(folder, "must be a regular file.");
});

test("a FIFO is refused at the descriptor check, so the read cannot hang", () => {
  const fifo = join(dir, "fifo");
  execFileSync("mkfifo", [fifo]);
  refused(fifo, "must be a regular file.");
});

test("a file with group or other bits (mode 0644) is refused", () => {
  const path = join(dir, "mode-0644");
  writeFileSync(path, `${TOKEN}\n`);
  chmodSync(path, 0o644);
  refused(path, "must not be readable by group or others");
});

test("a file over the size bound is refused as too large", () => {
  const path = privateFile("large", "a".repeat(MAX_TOKEN_BYTES + 1));
  refused(path, "is too large");
});

test("a file owned by another user is refused", () => {
  const path = privateFile("owner", `${TOKEN}\n`);
  const real = process.getuid?.() ?? 0;
  const spy = spyOn(process, "getuid");
  try {
    spy.mockReturnValue(real + 1);
    refused(path, "must belong to the current user");
  } finally {
    spy.mockRestore();
  }
});
