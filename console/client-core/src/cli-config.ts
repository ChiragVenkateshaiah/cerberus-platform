// The client settings of the terminal client (card 21.23c, ADR 0050 Amendment 2 D11 and D12). The file is
// cli.json or cli.jsonc under $XDG_CONFIG_HOME/cerberus (default ~/.config/cerberus). With no such file, the
// old ~/.cerberus/console.json is read, with a notice. Nothing here writes a file. Nothing here throws. A bad
// file gives the defaults and one notice; the notice holds the file name only, never the content or a path.
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { configFromRecord, defaultConfig, MAX_CONFIG_BYTES, type ConsoleConfig } from "./console-config";
import { parseJsonc } from "./jsonc";

type Env = Readonly<Record<string, string | undefined>>;

/** One read of a settings file. "missing" is no file; "refused" is a file the rules do not allow. */
export type FileRead = { status: "missing" } | { status: "ok"; text: string } | { status: "refused" };
/** The file reader. The default is readSettingsFile; a test may pass its own. */
export type ReadFile = (path: string) => FileRead;

/**
 * The settings and at most one notice line. The notice is fixed text with a file name, never file content.
 * refused is true when the file was not used and config is the defaults (both files, a bad, secret, or failed read).
 * A gated key or the old console.json notice does not set it: the config is then the file's own.
 */
export interface CliConfigLoad {
  config: ConsoleConfig;
  notice?: string;
  refused?: true;
}

const CLIENT_FOLDER = "cerberus";
const CLI_JSON = "cli.json";
const CLI_JSONC = "cli.jsonc";
const OLD_FOLDER = ".cerberus";
const OLD_NAME = "console.json";

/** The notice when both cli.json and cli.jsonc are present. It names both files. */
export const BOTH_TEXT = "cli.json and cli.jsonc are both present. Remove one. Using the defaults.";
/** The notice when the old console.json is used. The command creates the folder and sets mode 0600. Max 76 characters. */
export const FALLBACK_TEXT = "Run: install -Dm600 ~/.cerberus/console.json ~/.config/cerberus/cli.json";
/** The notice of the last resort: an unexpected error. */
export const FAILED_TEXT = "The settings could not be read. Using the defaults.";

/** The keys a settings file never holds (ADR 0050 Amendment 2 D11.9). Matched case-insensitively, ASCII only, at any depth. */
const SECRET_NAMES = ["token", "key", "secret", "password", "apiKey"] as const;
/** The keys of gated functions (ADR 0050 Amendment 2 D11.7). The client ignores them with a notice. */
const GATED_NAMES = ["plugin", "mcp", "shell", "edit", "provider", "share"] as const;

/** The settings folder: $XDG_CONFIG_HOME/cerberus when it is an absolute path with no "..", no NUL; else home/.config/cerberus. */
export function configDir(env: Env, home: string): string {
  const given = env.XDG_CONFIG_HOME;
  const usable = given !== undefined && isAbsolute(given) && !given.includes("\0") && !given.split(/[\\/]/).includes("..");
  return join(usable ? given : join(home, ".config"), CLIENT_FOLDER);
}

/**
 * Read a settings file without following a link. The same rules as readConsoleConfig: the descriptor is checked,
 * then read; a regular file of this user, with one link, no group or other write bit, at most MAX_CONFIG_BYTES.
 */
export function readSettingsFile(path: string): FileRead {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { status: "missing" } : { status: "refused" };
  }
  try {
    const info = fstatSync(fd);
    const uid = process.getuid?.();
    // A second link means the same bytes are also reachable under another name: the file is refused.
    if (!info.isFile() || uid === undefined || info.uid !== uid || info.nlink > 1 || info.size > MAX_CONFIG_BYTES) {
      return { status: "refused" };
    }
    if ((info.mode & 0o022) !== 0) return { status: "refused" };
    // One byte more than the cap, so a file over the cap is seen as over it.
    const buffer = Buffer.alloc(MAX_CONFIG_BYTES + 1);
    let total = 0;
    for (;;) {
      const count = readSync(fd, buffer, total, buffer.length - total, null);
      if (count === 0) break;
      total += count;
      if (total > MAX_CONFIG_BYTES) return { status: "refused" };
    }
    return { status: "ok", text: buffer.subarray(0, total).toString("utf8") };
  } catch {
    return { status: "refused" };
  } finally {
    closeSync(fd);
  }
}

/** The settings for the terminal client. The order: cli.json or cli.jsonc, then the old console.json, then the defaults. */
export function loadCliConfig(options: { env: Env; home: string; readFile?: ReadFile }): CliConfigLoad {
  const readFile = options.readFile ?? readSettingsFile;
  try {
    return load(options.env, options.home, readFile);
  } catch {
    return refusedLoad(FAILED_TEXT);
  }
}

/** A load that did not use the file: the defaults and the fixed line (refused is set, see CliConfigLoad). */
function refusedLoad(notice: string): CliConfigLoad {
  return { config: defaultConfig(), notice, refused: true };
}

function load(env: Env, home: string, readFile: ReadFile): CliConfigLoad {
  const folder = configDir(env, home);
  const json = readFile(join(folder, CLI_JSON));
  const jsonc = readFile(join(folder, CLI_JSONC));
  const hasJson = json.status !== "missing";
  const hasJsonc = jsonc.status !== "missing";
  if (hasJson && hasJsonc) return refusedLoad(BOTH_TEXT);
  if (hasJson || hasJsonc) {
    const name = hasJson ? CLI_JSON : CLI_JSONC;
    const read = hasJson ? json : jsonc;
    if (read.status !== "ok") return refusedLoad(refusedText(name));
    return fromText(name, read.text);
  }
  // No cli file: the old file is read, with a notice. Nothing copies or moves it (ADR 0050 Amendment 2 D12).
  const old = readFile(join(home, OLD_FOLDER, OLD_NAME));
  if (old.status === "missing") return { config: defaultConfig() };
  if (old.status !== "ok") return refusedLoad(refusedText(OLD_NAME));
  return fromText(OLD_NAME, old.text, FALLBACK_TEXT);
}

/**
 * The settings from the text of one file: the size cap, JSONC, an object, no secret key, then the shared validation.
 * `lead` is the fallback notice of the old file. A gated notice follows it on the same line, after " | ".
 */
function fromText(name: string, text: string, lead?: string): CliConfigLoad {
  // The cap is checked here too, so a reader that skips the file cap cannot pass a large text.
  if (Buffer.byteLength(text, "utf8") > MAX_CONFIG_BYTES) return refusedLoad(refusedText(name));
  let value: unknown;
  try {
    value = parseJsonc(text);
  } catch {
    return refusedLoad(refusedText(name));
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return refusedLoad(refusedText(name));
  }
  const record = value as Record<string, unknown>;
  const secret = secretName(record);
  if (secret !== null) return refusedLoad(secretText(name, secret));
  const config = configFromRecord(record);
  const gated = GATED_NAMES.find((word) => Object.prototype.hasOwnProperty.call(record, word));
  if (gated === undefined) return lead === undefined ? { config } : { config, notice: lead };
  const own = gatedText(name, gated);
  return { config, notice: lead === undefined ? own : `${lead} | ${own}` };
}

/** The first secret key name at any depth, as the fixed name from SECRET_NAMES, or null. */
export function secretName(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = secretName(item);
      if (found !== null) return found;
    }
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  for (const name of Object.keys(record)) {
    const lower = asciiLower(name);
    const found = SECRET_NAMES.find((secret) => asciiLower(secret) === lower);
    if (found !== undefined) return found;
    const inner = secretName(record[name]);
    if (inner !== null) return inner;
  }
  return null;
}

/** Lower case for A to Z only. Other characters, such as the Kelvin sign, do not change, so they never match. */
function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

function refusedText(name: string): string {
  return `${name} could not be read or is not valid. Using the defaults.`;
}

function secretText(name: string, secret: string): string {
  return `${name} has a key named "${secret}". Secret keys are not read here. Using the defaults.`;
}

function gatedText(name: string, word: string): string {
  return `${name} sets "${word}", which is gated by ADR 0043 D3. It is ignored.`;
}
