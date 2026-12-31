import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASE_URL_TEXT } from "console-client-core";
import { FOLDER_NOT_SENT_TEXT, FOLDER_TEXT, MAX_ARG_BYTES, USAGE_LINE, folderNotice, parseTuiArgs } from "./args";

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tui-args-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// A stub for the folder check: every path is a folder, so the tests need no real folder.
const anyFolder = { resolveFolder: (path: string) => `/stub/${path.length}` };

// The same hostile base URLs as api.test.ts (ADR 0050 Amendment 2 D13 e).
const HOSTILE_URLS = [
  "http://localhost:1",
  "http://127.0.0.2:1",
  "http://0127.0.0.1:1",
  "http://127.1:1",
  "http://2130706433:1",
  "http://0x7f.1:1",
  "https://127.0.0.1:1",
  "http://canary-user@127.0.0.1:1",
  "http://127.0.0.1:80/path",
  "http://127.0.0.1:1?q",
  "http://127.0.0.1:1#f",
  "http://127.0.0.1.:1",
  "http://127.0.0.1:\t1",
  "http://127.0.0.1:1\n",
  "http://127.0.0.1: 1",
  "http://127.0.0.1:1\u001b",
  "http://127.0.0.1:1\u0000",
  "http://127.0.0.1:1" + "a".repeat(100 * 1024),
  "http://127.0.0.1:1\uD800",
  "http://[::1]",
  "http://[::1%25lo]:1",
  "http://[::ffff:127.0.0.1]:1",
  "http://[0:0:0:0:0:0:0:1]:1",
];

test("each hostile --server value is refused, with the fixed URL text and no echo", () => {
  for (const url of HOSTILE_URLS) {
    const parsed = parseTuiArgs(["--server", url], anyFolder);
    expect(parsed.kind).toBe("refused");
    if (parsed.kind !== "refused") throw new Error("accepted");
    // A control byte or an oversize value is a usage refusal; a parseable URL gets the URL text.
    // Equality with a fixed text proves nothing of the input is echoed.
    expect([USAGE_LINE, BASE_URL_TEXT]).toContain(parsed.text);
  }
});

test("the --server URL forms: the two literal loopback forms are accepted, port 1 and 65535 too", () => {
  for (const url of ["http://127.0.0.1:1", "http://127.0.0.1:65535", "http://[::1]:8765", "http://[::1]:8765/"]) {
    expect(parseTuiArgs(["--server", url])).toEqual({ kind: "run", directory: undefined, server: url, last: false });
  }
});

test("port 0 and port 65536 are refused with the URL text", () => {
  for (const url of ["http://127.0.0.1:0", "http://127.0.0.1:65536", "http://[::1]:0", "http://[::1]:65536"]) {
    expect(parseTuiArgs(["--server", url])).toEqual({ kind: "refused", text: BASE_URL_TEXT });
  }
});

test("a control byte, NUL, ESC or a lone surrogate in any argument gives the usage line, and the argument is not echoed", () => {
  for (const arg of ["a\u001b[31m", "a\u0000b", "a\tb", "a\nb", "a\u007f", "a\uD800b"]) {
    const parsed = parseTuiArgs([arg], anyFolder);
    expect(parsed).toEqual({ kind: "refused", text: USAGE_LINE });
    expect(JSON.stringify(parsed)).not.toContain("\\u001b");
  }
  expect(parseTuiArgs(["--last", "a\u001b"])).toEqual({ kind: "refused", text: USAGE_LINE });
});

test("an argument of 4096 bytes is accepted as a folder and 4097 bytes gives the usage line", () => {
  const accepted = parseTuiArgs(["a".repeat(MAX_ARG_BYTES)], anyFolder);
  expect(accepted.kind).toBe("run");
  expect(parseTuiArgs(["a".repeat(MAX_ARG_BYTES + 1)], anyFolder)).toEqual({ kind: "refused", text: USAGE_LINE });
});

test("a 100 KB argument gives the usage line, and a multi-byte character counts in bytes", () => {
  expect(parseTuiArgs(["x".repeat(100 * 1024)], anyFolder)).toEqual({ kind: "refused", text: USAGE_LINE });
  // 2049 characters of two bytes each is 4098 bytes: over the limit, though it is under 4096 characters.
  expect(parseTuiArgs(["é".repeat(2049)], anyFolder)).toEqual({ kind: "refused", text: USAGE_LINE });
});

test("a folder that is missing gives the folder text, and a real folder is accepted", () => {
  expect(parseTuiArgs([join(dir, "missing-folder")])).toEqual({ kind: "refused", text: FOLDER_TEXT });
  const parsed = parseTuiArgs([dir]);
  expect(parsed.kind).toBe("run");
});

test("an empty folder argument is refused with the folder text, not taken as the working folder", () => {
  expect(parseTuiArgs([""])).toEqual({ kind: "refused", text: FOLDER_TEXT });
  expect(parseTuiArgs([""], anyFolder)).toEqual({ kind: "refused", text: FOLDER_TEXT });
});

test("a repeated --server is refused, even when both values are valid loopback URLs", () => {
  expect(parseTuiArgs(["--server", "http://127.0.0.1:1", "--server", "http://127.0.0.1:2"])).toEqual({ kind: "refused", text: USAGE_LINE });
  expect(parseTuiArgs(["--server=http://127.0.0.1:1", "--server=http://127.0.0.1:2"])).toEqual({ kind: "refused", text: USAGE_LINE });
  expect(parseTuiArgs(["--server=http://127.0.0.1:1", "--server", "http://127.0.0.1:2"])).toEqual({ kind: "refused", text: USAGE_LINE });
});

test("the --server=URL form is accepted, because parseArgs reads it as the value (pinned here)", () => {
  expect(parseTuiArgs(["--server=http://127.0.0.1:8765"])).toEqual({ kind: "run", directory: undefined, server: "http://127.0.0.1:8765", last: false });
});

test("--server as the last word, with no value, gives the usage line", () => {
  expect(parseTuiArgs(["--server"])).toEqual({ kind: "refused", text: USAGE_LINE });
});

test("a repeated --last is accepted, because a repeated boolean changes nothing", () => {
  expect(parseTuiArgs(["--last", "--last"])).toEqual({ kind: "run", directory: undefined, server: undefined, last: true });
});

test("unknown options, two folders, and --server without a value give the usage line", () => {
  for (const args of [["--bogus-option-text"], ["a", "b"], ["--server"], ["--server", "--last"], ["-x"]]) {
    expect(parseTuiArgs(args, anyFolder)).toEqual({ kind: "refused", text: USAGE_LINE });
  }
});

test("-h and --help give the help result", () => {
  expect(parseTuiArgs(["-h"])).toEqual({ kind: "help" });
  expect(parseTuiArgs(["--help"])).toEqual({ kind: "help" });
});

test("a folder, --server and --last parse together", () => {
  const parsed = parseTuiArgs(["folder", "--server", "http://127.0.0.1:8765", "--last"], anyFolder);
  expect(parsed).toEqual({ kind: "run", directory: "/stub/6", server: "http://127.0.0.1:8765", last: true });
});

test("the notice shows only for a folder with --server, and its text fits one start-screen row", () => {
  expect(folderNotice({ directory: "/x", server: "http://127.0.0.1:8765" })).toBe(FOLDER_NOT_SENT_TEXT);
  // The start screen row is 80 columns. The owner's wording is 77 characters (see the report).
  expect(FOLDER_NOT_SENT_TEXT.length).toBeLessThanOrEqual(80);
  expect(FOLDER_NOT_SENT_TEXT.length).toBe(77);
});

test("a folder alone, or --server alone, gives no notice", () => {
  expect(folderNotice({ directory: "/x" })).toBeUndefined();
  expect(folderNotice({ server: "http://127.0.0.1:8765" })).toBeUndefined();
  expect(folderNotice({})).toBeUndefined();
});
