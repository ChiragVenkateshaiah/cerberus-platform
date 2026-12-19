import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigError } from "console-client-core";
import { DEFAULT_URL, MAX_TOKEN_BYTES, loadApi, readToken, tokenPath } from "./config";

// A token of the shape the server writes (64 hex characters, no newline).
const TOKEN = "0123456789abcdef".repeat(4);
let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tui-config-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function tokenFile(name: string, text: string, mode: number): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  chmodSync(path, mode);
  return path;
}

async function refusal(path: string): Promise<string> {
  try {
    readToken(path);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as Error).message;
  }
  throw new Error("the token file was accepted");
}

test("the default token path is under the home folder", () => {
  expect(tokenPath({})).toMatch(/[/\\]\.cerberus[/\\]console\.token$/);
  expect(tokenPath({ CERBERUS_INV_TOKEN_FILE: "/x/token" })).toBe("/x/token");
});

test("a 0600 token file is read and returned as text", () => {
  const path = tokenFile("ok.token", TOKEN, 0o600);
  expect(readToken(path)).toBe(TOKEN);
});

test("the API client takes the URL and the token from the environment", async () => {
  const path = tokenFile("env.token", TOKEN, 0o600);
  const seen: string[] = [];
  const api = loadApi({ CERBERUS_INV_TOKEN_FILE: path }, async (input) => {
    seen.push(input);
    return new Response(JSON.stringify({ ok: true, models: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  await api.listModels();
  expect(seen[0].startsWith(`${DEFAULT_URL}/`)).toBe(true);
});

test("a symlink to a good token file is refused", async () => {
  const target = tokenFile("real.token", TOKEN, 0o600);
  const link = join(dir, "link.token");
  symlinkSync(target, link);
  const message = await refusal(link);
  expect(message).toBe("The token file must not be a link.");
  expect(message).not.toContain(TOKEN);
});

test("a token file with mode 0644 is refused", async () => {
  const path = tokenFile("open.token", TOKEN, 0o644);
  const message = await refusal(path);
  expect(message).toContain("mode 0600");
  expect(message).not.toContain(TOKEN);
});

test("a token file with a group or a world read bit is refused", async () => {
  for (const mode of [0o640, 0o604]) {
    const path = tokenFile(`open-${mode}.token`, TOKEN, mode);
    const message = await refusal(path);
    expect(message).toContain("mode 0600");
    expect(message).not.toContain(TOKEN);
  }
});

test("a token file of another user is refused", async () => {
  const path = tokenFile("other.token", TOKEN, 0o600);
  const realGetuid = process.getuid;
  process.getuid = () => (realGetuid ? realGetuid.call(process) : 0) + 1;
  try {
    expect(await refusal(path)).toBe("The token file must belong to the current user.");
  } finally {
    process.getuid = realGetuid;
  }
});

test("a directory at the token path is refused", async () => {
  const path = join(dir, "dir.token");
  mkdirSync(path, { mode: 0o700 });
  const message = await refusal(path);
  expect(message).toBe("The token file must be a regular file.");
});

test("a missing token file is refused with fixed text", async () => {
  const message = await refusal(join(dir, "missing.token"));
  expect(message).toBe("The token file is missing or cannot be opened.");
});

test("a token file over the size bound is refused without its content", async () => {
  const big = TOKEN + "a".repeat(MAX_TOKEN_BYTES);
  const path = tokenFile("big.token", big, 0o600);
  const message = await refusal(path);
  expect(message).toBe("The token file is too large.");
  expect(message).not.toContain(TOKEN);
});

test("loadApi refuses a token file that is not valid", async () => {
  const path = tokenFile("short.token", "abc", 0o600);
  let caught = "";
  try {
    loadApi({ CERBERUS_INV_TOKEN_FILE: path });
  } catch (error) {
    caught = (error as Error).message;
  }
  expect(caught).toBe("The token is not valid.");
});
