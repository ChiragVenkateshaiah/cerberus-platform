// The example client (examples/list-sessions.ts, step 21.20h): a fake server only, no network.
import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTokenFile, summarise } from "../examples/list-sessions";
import { createApi } from "./api";

const TOKEN = "0123456789abcdef".repeat(4); // 64 hex characters, as the server writes it
const ID = "0123456789abcdef0123456789abcdef";

function fakeApi(sessions: unknown[]) {
  const fetch = async () => new Response(JSON.stringify({ ok: true, sessions }), { status: 200 });
  return createApi({ baseUrl: "http://127.0.0.1:8765", token: TOKEN, fetch });
}

const row = (title: string, busy: boolean, turns: number) => ({
  session_id: ID,
  created: 1,
  model: "fake",
  turns,
  busy,
  title,
  preview: "",
});

test("the example prints each session as text and one aggregate line", async () => {
  const api = fakeApi([row("first question", false, 2), row("second question", true, 3)]);
  const lines = await summarise(api);
  expect(lines).toHaveLength(3);
  expect(lines[2]).toBe("sessions 2, busy 1, turns 5");
});

test("hostile titles come out as printable text with no account number", async () => {
  const hostile = "bad\u001b[31m\u0007 arn:aws:iam::123456789012:role/x\nnext";
  const lines = await summarise(fakeApi([row(hostile, false, 1)]));
  const out = lines.join("\n");
  expect(out).not.toContain("\u001b");
  expect(out).not.toContain("\u0007");
  expect(out).not.toContain("123456789012");
  expect(out).toContain("<ACCOUNT_ID>");
});

test("an empty list prints only the aggregate", async () => {
  expect(await summarise(fakeApi([]))).toEqual(["sessions 0, busy 0, turns 0"]);
});

const dir = mkdtempSync(join(tmpdir(), "client-core-example-"));

test("a private regular token file is read and trimmed", () => {
  const path = join(dir, "token");
  writeFileSync(path, `${TOKEN}\n`);
  chmodSync(path, 0o600);
  expect(readTokenFile(path)).toBe(TOKEN);
  expect(() => readTokenFile(join(dir, "missing"))).toThrow("The token file is missing or cannot be read.");
});

test("a token file with a group or other bit is refused", () => {
  const path = join(dir, "wrong-mode");
  writeFileSync(path, `${TOKEN}\n`);
  for (const mode of [0o644, 0o640, 0o604]) {
    chmodSync(path, mode);
    expect(() => readTokenFile(path)).toThrow("must not be readable by group or others");
  }
});

test("a token file behind a symlink is refused", () => {
  const path = join(dir, "symlink-target");
  writeFileSync(path, `${TOKEN}\n`);
  chmodSync(path, 0o600);
  const link = join(dir, "symlink");
  symlinkSync(path, link);
  expect(() => readTokenFile(link)).toThrow("must be a regular file and not a link");
  rmSync(dir, { recursive: true, force: true });
});
