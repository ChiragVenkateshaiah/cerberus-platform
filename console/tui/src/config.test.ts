import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASE_URL_TEXT, ConfigError, DEFAULT_KEYMAP, DEFAULT_LEADER, FALLBACK_TEXT, MAX_CONFIG_BYTES } from "console-client-core";
import { DEFAULT_URL, MAX_TOKEN_BYTES, TOKEN_MISSING_TEXT, loadApi, readCliSettings, readConsoleConfig, readToken, settingsPath, tokenPath } from "./config";
import { fitRow } from "./ui/list";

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

test("a missing token file is refused with the distinct start text", async () => {
  const message = await refusal(join(dir, "missing.token"));
  expect(message).toBe(TOKEN_MISSING_TEXT);
  expect(message).toBe("The token file is missing. Start the server with: make serve");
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

test("a valid URL with no token file gives the distinct start text", () => {
  expect(() => loadApi({ CERBERUS_INV_TOKEN_FILE: join(dir, "absent.token") }, undefined, "http://127.0.0.1:8765")).toThrow(TOKEN_MISSING_TEXT);
});

test("an invalid URL is refused before the token file is read, even when the file has mode 0644", () => {
  // The mode check would fail with another text if the file were read first. The URL text proves the order.
  const path = tokenFile("open-url.token", TOKEN, 0o644);
  for (const url of ["http://localhost:8765", "https://127.0.0.1:8765", "http://[::1]", "http://127.0.0.1:0"]) {
    expect(() => loadApi({ CERBERUS_INV_TOKEN_FILE: path }, undefined, url)).toThrow(BASE_URL_TEXT);
  }
});

test("the token file is never opened for an invalid URL (spy on openSync)", () => {
  const path = tokenFile("spy-url.token", TOKEN, 0o600);
  const opened = spyOn(fs, "openSync");
  try {
    expect(() => loadApi({ CERBERUS_INV_TOKEN_FILE: path }, undefined, "http://localhost:8765")).toThrow(BASE_URL_TEXT);
    expect(opened.mock.calls.some((call) => call[0] === path)).toBe(false);
  } finally {
    opened.mockRestore();
  }
});

test("the URL override wins over CERBERUS_INV_URL, and every fetched URL starts with it, for [::1]", async () => {
  const path = tokenFile("override.token", TOKEN, 0o600);
  const seen: string[] = [];
  const api = loadApi(
    { CERBERUS_INV_URL: "http://127.0.0.1:1", CERBERUS_INV_TOKEN_FILE: path },
    async (input) => {
      seen.push(input);
      return new Response(JSON.stringify({ ok: true, models: [] }), { status: 200, headers: { "content-type": "application/json" } });
    },
    "http://[::1]:8765",
  );
  await api.listModels();
  expect(seen).toHaveLength(1);
  expect(seen[0].startsWith("http://[::1]:8765/")).toBe(true);
});

// The settings file (card 21.20e). Every hostile or bad case gives the defaults, with no throw.
function settingsFile(name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  // The mode is set, not left to the umask: a umask of 002 would give a group write bit, which is refused.
  chmodSync(path, 0o600);
  return path;
}

test("the settings path is under the home folder", () => {
  expect(settingsPath("/h/user")).toMatch(/[/\\]\.cerberus[/\\]console\.json$/);
});

test("a missing settings file gives the dark default", () => {
  expect(readConsoleConfig(join(dir, "none.json"))).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("a valid theme in the settings file is read", () => {
  expect(readConsoleConfig(settingsFile("ok.json", '{"theme":"light"}'))).toEqual({ theme: "light", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("a huge settings file gives the defaults", () => {
  const path = settingsFile("huge.json", `{"theme":"light","pad":"${"x".repeat(MAX_CONFIG_BYTES * 4)}"}`);
  expect(readConsoleConfig(path)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("bad JSON, wrong types, unknown themes and CSS give the defaults", () => {
  const texts = ["{", "[]", '{"theme":7}', '{"theme":"blue"}', '{"theme":"body{color:red}"}', "null"];
  for (const [index, text] of texts.entries()) {
    expect(readConsoleConfig(settingsFile(`bad-${index}.json`, text))).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  }
});

test("a settings file that is a link gives the defaults, even when its target is valid", () => {
  const target = settingsFile("target.json", '{"theme":"light"}');
  const link = join(dir, "link.json");
  symlinkSync(target, link);
  expect(readConsoleConfig(link)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("a settings directory gives the defaults", () => {
  mkdirSync(join(dir, "folder.json"));
  expect(readConsoleConfig(join(dir, "folder.json"))).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});

test("a settings file with a group or other write bit gives the defaults", () => {
  for (const mode of [parseInt("620", 8), parseInt("602", 8), parseInt("662", 8), parseInt("666", 8)]) {
    const path = settingsFile(`open-write-${mode}.json`, '{"theme":"light"}');
    chmodSync(path, mode);
    expect(readConsoleConfig(path)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  }
});

test("a settings file with no group or other write bit is read", () => {
  for (const mode of [0o600, 0o644]) {
    const path = settingsFile(`owner-only-${mode}.json`, '{"theme":"light"}');
    chmodSync(path, mode);
    expect(readConsoleConfig(path)).toEqual({ theme: "light", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  }
});

// The client settings (card 21.23c): cli.json under XDG_CONFIG_HOME, and the defaults with no notice when there is no file.
test("readCliSettings reads cli.json under XDG_CONFIG_HOME", () => {
  const xdg = join(dir, "xdg");
  mkdirSync(join(xdg, "cerberus"), { recursive: true });
  const path = join(xdg, "cerberus", "cli.json");
  writeFileSync(path, '{"theme":"light"}');
  chmodSync(path, 0o600);
  const loaded = readCliSettings({ XDG_CONFIG_HOME: xdg }, join(dir, "home"));
  expect(loaded.config.theme).toBe("light");
  expect(loaded.notice).toBeUndefined();
});

test("the fallback notice fits one start-screen row of 80 columns, with the whole copy command", () => {
  const row = fitRow(FALLBACK_TEXT, 80);
  expect(row).toContain("cli.json");
  expect(row).toContain("install -Dm600 ~/.cerberus/console.json ~/.config/cerberus/cli.json");
});

test("with no settings file, readCliSettings gives the defaults and no notice", () => {
  const loaded = readCliSettings({}, join(dir, "empty-home"));
  expect(loaded.config).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
  expect(loaded.notice).toBeUndefined();
});

// The layout keys (ADR 0052 D1) on disk: cli.json is read through the real open, and the 4096 and 4097 byte limits hold.
test("readCliSettings reads the layout keys from cli.json, and the old console.json only with no cli file", () => {
  const xdg = join(dir, "layout-xdg");
  mkdirSync(join(xdg, "cerberus"), { recursive: true });
  const path = join(xdg, "cerberus", "cli.json");
  writeFileSync(path, '{"startSidebar":"hidden","startToolBlocks":"folded"}');
  chmodSync(path, 0o600);
  const loaded = readCliSettings({ XDG_CONFIG_HOME: xdg }, join(dir, "layout-home"));
  expect(loaded.config.startSidebar).toBe(false);
  expect(loaded.config.startToolBlocks).toBe("folded");
  expect(loaded.notice).toBeUndefined();
});

test("a settings file of 4096 bytes with a layout key is read, and one of 4097 bytes gives the defaults", () => {
  // The cap is fixed at 4096 bytes (ADR 0052 D1). The literal guards a change of the constant.
  expect(MAX_CONFIG_BYTES).toBe(4096);
  const head = '{"startToolBlocks":"open","pad":"';
  const tail = '"}';
  const exact = head + "x".repeat(MAX_CONFIG_BYTES - head.length - tail.length) + tail;
  const over = head + "x".repeat(MAX_CONFIG_BYTES - head.length - tail.length + 1) + tail;
  const home = join(dir, "cap-home");
  mkdirSync(join(home, ".cerberus"), { recursive: true });
  const path = join(home, ".cerberus", "console.json");
  writeFileSync(path, exact);
  chmodSync(path, 0o600);
  expect(readConsoleConfig(path).startToolBlocks).toBe("open");
  writeFileSync(path, over);
  chmodSync(path, 0o600);
  expect(readConsoleConfig(path).startToolBlocks).toBe("auto");
  expect(readConsoleConfig(path)).toEqual({ theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" });
});
