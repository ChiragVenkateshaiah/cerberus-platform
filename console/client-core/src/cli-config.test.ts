// The client settings loader (card 21.23c). Every test uses a temp home folder and an explicit env; nothing reads the real home.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BOTH_TEXT, configDir, FAILED_TEXT, FALLBACK_TEXT, loadCliConfig, readSettingsFile, type FileRead, type ReadFile } from "./cli-config";
import { DEFAULT_KEYMAP, DEFAULT_LEADER } from "./keymap";
import { MAX_CONFIG_BYTES, type ConsoleConfig } from "./console-config";
import { MAX_DEPTH } from "./jsonc";

const DEFAULTS: ConsoleConfig = { theme: "dark", keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER, startSidebar: true, startToolBlocks: "auto" };
const CANARY_VALUE = "canary-4711-value";
const isRoot = process.getuid?.() === 0;
let home = "";
let folder = "";

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "cli-config-"));
  folder = join(home, ".config", "cerberus");
  mkdirSync(folder, { recursive: true });
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

/** Write a settings file in the client folder, with the mode set (not left to the umask). */
function cli(name: string, text: string, mode = 0o600): string {
  const path = join(folder, name);
  writeFileSync(path, text);
  chmodSync(path, mode);
  return path;
}

/** Write the old file under the home folder. */
function oldFile(text: string, mode = 0o600): string {
  const dir = join(home, ".cerberus");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "console.json");
  writeFileSync(path, text);
  chmodSync(path, mode);
  return path;
}

/** Load with the temp home and no XDG_CONFIG_HOME. */
function load(env: Record<string, string | undefined> = {}) {
  return loadCliConfig({ env, home });
}

test("configDir uses an absolute XDG_CONFIG_HOME and the default otherwise", () => {
  expect(configDir({}, "/h/u")).toBe("/h/u/.config/cerberus");
  expect(configDir({ XDG_CONFIG_HOME: "/x/cfg" }, "/h/u")).toBe("/x/cfg/cerberus");
  expect(configDir({ XDG_CONFIG_HOME: "" }, "/h/u")).toBe("/h/u/.config/cerberus");
});

test("configDir ignores a relative path, a path with .., and a path with a NUL", () => {
  expect(configDir({ XDG_CONFIG_HOME: "rel/cfg" }, "/h/u")).toBe("/h/u/.config/cerberus");
  expect(configDir({ XDG_CONFIG_HOME: "/x/../etc" }, "/h/u")).toBe("/h/u/.config/cerberus");
  expect(configDir({ XDG_CONFIG_HOME: "/x/\0cfg" }, "/h/u")).toBe("/h/u/.config/cerberus");
});

test("with no file and no old file, the defaults and no notice; nothing is created", () => {
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toBeUndefined();
  // Nothing is written: the client folder stays empty.
  expect(readdirSync(folder)).toEqual([]);
});

test("a cli.json theme is read, with no notice", () => {
  cli("cli.json", '{"theme":"light"}');
  expect(load()).toEqual({ config: { ...DEFAULTS, theme: "light" } });
});

test("a cli.jsonc file with comments and a trailing comma is read", () => {
  cli("cli.jsonc", '// the theme\n{"theme":"light",}');
  expect(load().config.theme).toBe("light");
  expect(load().notice).toBeUndefined();
});

test("the XDG folder is used when it is set", () => {
  const xdg = join(home, "xdg");
  mkdirSync(join(xdg, "cerberus"), { recursive: true });
  writeFileSync(join(xdg, "cerberus", "cli.json"), '{"theme":"light"}');
  chmodSync(join(xdg, "cerberus", "cli.json"), 0o600);
  expect(load({ XDG_CONFIG_HOME: xdg }).config.theme).toBe("light");
});

test("cli.json and cli.jsonc together give the defaults and a notice that names both", () => {
  cli("cli.json", '{"theme":"light"}');
  cli("cli.jsonc", '{"theme":"light"}');
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toBe(BOTH_TEXT);
  expect(loaded.notice).toContain("cli.json");
  expect(loaded.notice).toContain("cli.jsonc");
});

test("cli.json wins over the old console.json, and no fallback notice shows", () => {
  cli("cli.json", '{"theme":"dark"}');
  oldFile('{"theme":"light"}');
  const loaded = load();
  expect(loaded.config.theme).toBe("dark");
  expect(loaded.notice).toBeUndefined();
});

test("the old console.json is read only when no cli file exists, with the exact fallback notice", () => {
  oldFile('{"theme":"light"}');
  const loaded = load();
  expect(loaded.config.theme).toBe("light");
  expect(loaded.notice).toBe(FALLBACK_TEXT);
  expect(FALLBACK_TEXT).toBe("Run: install -Dm600 ~/.cerberus/console.json ~/.config/cerberus/cli.json");
  expect(loaded.notice).not.toContain(home);
});

test("the fallback notice is at most 76 characters and holds the whole copy command", () => {
  expect(FALLBACK_TEXT.length).toBeLessThanOrEqual(76);
  expect(FALLBACK_TEXT).toContain("install -Dm600 ~/.cerberus/console.json ~/.config/cerberus/cli.json");
});

test("an old console.json with a gated key shows the fallback notice first, then the gated notice", () => {
  oldFile('{"plugin":1}');
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toBe(`${FALLBACK_TEXT} | console.json sets "plugin", which is gated by ADR 0043 D3. It is ignored.`);
});

test("the old console.json follows the JSONC rules: a duplicate key, __proto__ or a secret name gives the defaults and a notice", () => {
  for (const text of ['{"theme":"light","theme":"dark"}', '{"theme":"light","__proto__":{}}', '{"theme":"light","token":"x"}']) {
    oldFile(text);
    const loaded = load();
    expect(loaded.config).toEqual(DEFAULTS);
    expect(loaded.notice).toContain("console.json");
    rmSync(join(home, ".cerberus", "console.json"));
  }
  oldFile('{"theme":"light","theme":"dark"}');
  expect(load().notice).toBe("console.json could not be read or is not valid. Using the defaults.");
});

test("an old console.json with a group write bit gives the defaults and a notice with no path", () => {
  oldFile('{"theme":"light"}', parseInt("664", 8));
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toBe("console.json could not be read or is not valid. Using the defaults.");
  expect(loaded.notice).not.toContain(home);
});

test("a symlink named cli.json is refused, even when its target is valid", () => {
  const target = cli("real.json", '{"theme":"light"}');
  symlinkSync(target, join(folder, "cli.json"));
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toBe("cli.json could not be read or is not valid. Using the defaults.");
});

test("a FIFO named cli.json is refused without a wait", () => {
  const fifo = join(folder, "cli.json");
  Bun.spawnSync(["mkfifo", fifo]);
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toContain("cli.json");
});

test("a directory named cli.json is refused", () => {
  mkdirSync(join(folder, "cli.json"));
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toContain("cli.json");
});

test("a cli.json owned by another user is refused", () => {
  cli("cli.json", '{"theme":"light"}');
  const realGetuid = process.getuid;
  process.getuid = () => (realGetuid ? realGetuid.call(process) : 0) + 1;
  try {
    const loaded = load();
    expect(loaded.config).toEqual(DEFAULTS);
    expect(loaded.notice).toContain("cli.json");
  } finally {
    process.getuid = realGetuid;
  }
});

test("a cli.json with a group or a world write bit is refused", () => {
  for (const mode of [parseInt("620", 8), parseInt("602", 8), parseInt("666", 8)]) {
    cli("cli.json", '{"theme":"light"}', mode);
    expect(load().config).toEqual(DEFAULTS);
    rmSync(join(folder, "cli.json"));
  }
});

test("a cli.json with a second hard link is refused, and its notice names only the file", () => {
  const real = cli("real.json", '{"theme":"light"}');
  linkSync(real, join(folder, "cli.json"));
  expect(readSettingsFile(join(folder, "cli.json")).status).toBe("refused");
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toBe("cli.json could not be read or is not valid. Using the defaults.");
  expect(loaded.notice).not.toContain(home);
});

test("a symlinked parent folder is followed: the file in it loads, since O_NOFOLLOW covers the last name only", () => {
  const real = join(home, "real-cerberus");
  mkdirSync(real, { mode: 0o700 });
  writeFileSync(join(real, "cli.json"), '{"theme":"light"}');
  chmodSync(join(real, "cli.json"), 0o600);
  const xdg = join(home, "xdg");
  mkdirSync(xdg);
  symlinkSync(real, join(xdg, "cerberus"));
  const loaded = load({ XDG_CONFIG_HOME: xdg });
  expect(loaded.config.theme).toBe("light");
  expect(loaded.notice).toBeUndefined();
});

test("the size cap holds through an injected reader: 4096 characters are read, 4097 are refused", () => {
  const head = '{"theme":"light"}';
  const inject = (text: string): ReadFile => (path) => (path.endsWith("cli.json") ? { status: "ok", text } : { status: "missing" });
  expect(loadCliConfig({ env: {}, home, readFile: inject(head + " ".repeat(MAX_CONFIG_BYTES - head.length)) }).config.theme).toBe("light");
  const loaded = loadCliConfig({ env: {}, home, readFile: inject(head + " ".repeat(MAX_CONFIG_BYTES + 1 - head.length)) });
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toContain("cli.json");
});

test.skipIf(isRoot)("an unreadable cli.json is refused", () => {
  cli("cli.json", '{"theme":"light"}', 0o000);
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toContain("cli.json");
});

test("a cli.json of 4096 bytes is read, and one of 4097 bytes is refused", () => {
  const head = '{"theme":"light"}';
  cli("cli.json", head + " ".repeat(MAX_CONFIG_BYTES - head.length));
  expect(load().config.theme).toBe("light");
  cli("cli.json", head + " ".repeat(MAX_CONFIG_BYTES + 1 - head.length));
  const loaded = load();
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toContain("cli.json");
});

test("a cli.json of 4097 bytes is refused by the reader, not only by the parser", () => {
  const head = '{"theme":"light"}';
  const path = cli("cli.json", head + " ".repeat(MAX_CONFIG_BYTES + 1 - head.length));
  expect(readSettingsFile(path).status).toBe("refused");
  expect(readSettingsFile(cli("ok.json", head + " ".repeat(MAX_CONFIG_BYTES - head.length))).status).toBe("ok");
});

test("nesting of 32 levels is read, and 33 levels gives the defaults", () => {
  cli("cli.json", '{"theme":"light","x":' + "[".repeat(MAX_DEPTH - 1) + "]".repeat(MAX_DEPTH - 1) + "}");
  expect(load().config.theme).toBe("light");
  cli("cli.json", '{"theme":"light","x":' + "[".repeat(MAX_DEPTH) + "]".repeat(MAX_DEPTH) + "}");
  expect(load().config).toEqual(DEFAULTS);
});

test("a secret key gives the defaults and a notice that names the key, at any depth and in any case", () => {
  const cases = [
    '{"theme":"light","token":"' + CANARY_VALUE + '"}',
    '{"theme":"light","TOKEN":"' + CANARY_VALUE + '"}',
    '{"theme":"light","apiKey":"' + CANARY_VALUE + '"}',
    '{"theme":"light","ApiKey":"' + CANARY_VALUE + '"}',
    '{"theme":"light","Secret":"' + CANARY_VALUE + '"}',
    '{"theme":"light","password":"' + CANARY_VALUE + '"}',
    '{"theme":"light","key":"' + CANARY_VALUE + '"}',
    '{"theme":"light","keys":{"new":"Alt+Q","Password":"' + CANARY_VALUE + '"}}',
    '{"theme":"light","x":[{"secret":"' + CANARY_VALUE + '"}]}',
  ];
  for (const text of cases) {
    cli("cli.json", text);
    const loaded = load();
    expect(loaded.config).toEqual(DEFAULTS);
    expect(loaded.notice).toContain("has a key named");
    expect(loaded.notice).not.toContain(CANARY_VALUE);
  }
});

test("a key that is not a secret name is not refused, and a Kelvin sign does not match", () => {
  cli("cli.json", '{"theme":"light","model":"m-a","apiK\u212ay":"v"}');
  const loaded = load();
  expect(loaded.config.theme).toBe("light");
  expect(loaded.notice).toBeUndefined();
});

test("each reserved gated key is ignored with a notice, and the other settings are read", () => {
  for (const word of ["plugin", "mcp", "shell", "edit", "provider", "share"]) {
    cli("cli.json", `{"theme":"light","${word}":{"x":1}}`);
    const loaded = load();
    expect(loaded.config.theme).toBe("light");
    expect(loaded.notice).toBe(`cli.json sets "${word}", which is gated by ADR 0043 D3. It is ignored.`);
  }
});

test("unknown keys are ignored with no notice", () => {
  cli("cli.json", '{"theme":"light","model":"m-a"}');
  expect(load()).toEqual({ config: { ...DEFAULTS, theme: "light" } });
});

test("a bad theme in cli.json gives the default theme with no notice, as in the old file", () => {
  cli("cli.json", '{"theme":"blue"}');
  expect(load()).toEqual({ config: DEFAULTS });
});

test("hostile theme and key values give the defaults; a lone surrogate or a control byte is refused", () => {
  cli("cli.json", '{"theme":"\\ud800"}');
  expect(load().config).toEqual(DEFAULTS);
  expect(load().notice).toContain("cli.json");
  cli("cli.json", '{"theme":"li\u0007ght"}');
  expect(load().config).toEqual(DEFAULTS);
  cli("cli.json", '{"keys":{"new":"\\ud800"}}');
  expect(load().config.keys).toEqual(DEFAULT_KEYMAP);
  // A lookalike glyph in a chord is not a chord: the default is kept, and the file still loads.
  cli("cli.json", '{"theme":"light","keys":{"new":"\uff21lt+Q"}}');
  expect(load().config.keys.new).toEqual(DEFAULT_KEYMAP.new);
});

test("a file that is not JSONC, or not an object, gives the defaults and a notice that names the file", () => {
  for (const text of ["{", "[]", "null", "{\"theme\":\"light\",\"theme\":\"dark\"}"]) {
    cli("cli.jsonc", text);
    const loaded = load();
    expect(loaded.config).toEqual(DEFAULTS);
    expect(loaded.notice).toBe("cli.jsonc could not be read or is not valid. Using the defaults.");
    rmSync(join(folder, "cli.jsonc"));
  }
});

test("a reader that refuses every file gives the defaults and a notice, and no throw", () => {
  const refuse = (): FileRead => ({ status: "refused" });
  const loaded = loadCliConfig({ env: {}, home, readFile: refuse });
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toBeDefined();
});

test("a reader that throws gives the defaults and the fixed failure notice", () => {
  const broken = (): FileRead => {
    throw new Error("boom");
  };
  const loaded = loadCliConfig({ env: {}, home, readFile: broken });
  expect(loaded.config).toEqual(DEFAULTS);
  expect(loaded.notice).toBe(FAILED_TEXT);
});

test("no notice names the home folder or the settings path", () => {
  cli("cli.json", '{"theme":"light","token":"x"}');
  expect(load().notice).not.toContain(home);
  rmSync(join(folder, "cli.json"));
  cli("cli.json", '{"theme":"light","plugin":1}');
  expect(load().notice).not.toContain(home);
});

test("the layout keys are read from cli.json, and from cli.jsonc with comments (ADR 0052 D1)", () => {
  cli("cli.json", '{"startSidebar":"hidden","startToolBlocks":"open"}');
  expect(load()).toEqual({ config: { ...DEFAULTS, startSidebar: false, startToolBlocks: "open" } });
  rmSync(join(folder, "cli.json"));
  cli("cli.jsonc", '// start state\n{ "startToolBlocks": "folded", /* sidebar */ "startSidebar": "hidden", }');
  expect(load()).toEqual({ config: { ...DEFAULTS, startSidebar: false, startToolBlocks: "folded" } });
});

test("bad layout values in a cli file give the defaults with no notice", () => {
  cli("cli.json", '{"startSidebar":true,"startToolBlocks":"all"}');
  expect(load()).toEqual({ config: DEFAULTS });
});

test("a cli.json of 4096 bytes is read, and one of 4097 bytes gives the defaults and the refusal notice", () => {
  // The cap is fixed at 4096 bytes (ADR 0050 Amendment 2 D11, ADR 0052 D1). The literal guards a change of the constant.
  expect(MAX_CONFIG_BYTES).toBe(4096);
  const head = '{"startSidebar":"hidden","pad":"';
  const tail = '"}';
  const exact = head + "x".repeat(MAX_CONFIG_BYTES - head.length - tail.length) + tail;
  expect(Buffer.byteLength(exact, "utf8")).toBe(MAX_CONFIG_BYTES);
  cli("cli.json", exact);
  expect(load()).toEqual({ config: { ...DEFAULTS, startSidebar: false } });
  rmSync(join(folder, "cli.json"));
  const over = head + "x".repeat(MAX_CONFIG_BYTES - head.length - tail.length + 1) + tail;
  expect(Buffer.byteLength(over, "utf8")).toBe(MAX_CONFIG_BYTES + 1);
  cli("cli.json", over);
  expect(load()).toEqual({ config: DEFAULTS, notice: "cli.json could not be read or is not valid. Using the defaults.", refused: true });
});

// The refused flag tells the panel that the file was not used (ADR 0052 D5). A gated key and the old file do not set it.
test("the refused flag is set for a bad file, and not for a gated key or the old console.json", () => {
  cli("cli.json", '{"theme":"light","plugin":true}');
  const gated = load();
  expect(gated.refused).toBeUndefined();
  expect(gated.config.theme).toBe("light");
  cli("cli.json", '{"theme":');
  expect(load().refused).toBe(true);
  rmSync(join(folder, "cli.json"));
  oldFile('{"theme":"light"}');
  const old = load();
  expect(old.refused).toBeUndefined();
  expect(old.config.theme).toBe("light");
});

test("the old console.json supplies the layout keys, with the fallback notice, when no cli file exists", () => {
  oldFile('{"startSidebar":"hidden","startToolBlocks":"folded"}');
  expect(load()).toEqual({ config: { ...DEFAULTS, startSidebar: false, startToolBlocks: "folded" }, notice: FALLBACK_TEXT });
});

test("a cli.json hides the layout keys of the old console.json", () => {
  oldFile('{"startSidebar":"hidden","startToolBlocks":"open"}');
  cli("cli.json", '{"theme":"light"}');
  expect(load()).toEqual({ config: { ...DEFAULTS, theme: "light" } });
});
