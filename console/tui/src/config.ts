// Start-up settings of the terminal client: the server URL and the token. The token is read once
// and held in memory. Its path, its size and its text are never printed; a refusal names no path.
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  ConfigError,
  MAX_CONFIG_BYTES,
  defaultConfig,
  loadCliConfig,
  parseConsoleConfig,
  type Api,
  type CliConfigLoad,
  type ConsoleConfig,
  type FetchLike,
  checkBaseUrl,
  createApi,
} from "console-client-core";

type Env = Readonly<Record<string, string | undefined>>;

/** The server default. createApi checks the value; only a loopback http URL is accepted. */
export const DEFAULT_URL = "http://127.0.0.1:8765";
/** A token is 64 hex characters. The bound stops a large file from being read. */
export const MAX_TOKEN_BYTES = 256;
// The default file name the server writes (ADR 0039 D3).
const TOKEN_NAME = "console.token";
/** The token file is not there: the server has not started, or it wrote another folder. Fixed text. */
export const TOKEN_MISSING_TEXT = "The token file is missing. Start the server with: make serve";

/** The token file: CERBERUS_INV_TOKEN_FILE, or the default under the home folder. */
export function tokenPath(env: Env = process.env): string {
  const given = env.CERBERUS_INV_TOKEN_FILE;
  return given !== undefined && given !== "" ? given : join(homedir(), ".cerberus", TOKEN_NAME);
}

/**
 * Read the token without a check-then-read race: open without following a link, check the
 * open descriptor, then read from that descriptor only.
 */
export function readToken(path: string): string {
  let fd: number;
  try {
    // O_NONBLOCK: a FIFO at this path is refused at the fstat check, not waited on.
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ELOOP") throw new ConfigError("The token file must not be a link.");
    if (code === "ENOENT") throw new ConfigError(TOKEN_MISSING_TEXT);
    throw new ConfigError("The token file is missing or cannot be opened.");
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile()) throw new ConfigError("The token file must be a regular file.");
    const uid = process.getuid?.();
    if (uid === undefined || info.uid !== uid) {
      throw new ConfigError("The token file must belong to the current user.");
    }
    if ((info.mode & 0o077) !== 0) {
      throw new ConfigError("The token file must not be readable by group or others (use mode 0600).");
    }
    if (info.size > MAX_TOKEN_BYTES) throw new ConfigError("The token file is too large.");
    const buffer = Buffer.alloc(MAX_TOKEN_BYTES + 1);
    let total = 0;
    for (;;) {
      const count = readSync(fd, buffer, total, buffer.length - total, null);
      if (count === 0) break;
      total += count;
      if (total > MAX_TOKEN_BYTES) throw new ConfigError("The token file is too large.");
    }
    return buffer.subarray(0, total).toString("utf8");
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError("The token file could not be read.");
  } finally {
    closeSync(fd);
  }
}

/**
 * The API client for the environment. The URL is the override (--server), else CERBERUS_INV_URL, else the default.
 * The URL is checked before the token file is opened, so a bad URL never reads the token (ADR 0050 Amendment 2 D13 e).
 */
export function loadApi(env: Env = process.env, fetchFn?: FetchLike, urlOverride?: string): Api {
  const given = env.CERBERUS_INV_URL;
  const baseUrl = urlOverride ?? (given !== undefined && given !== "" ? given : DEFAULT_URL);
  checkBaseUrl(baseUrl);
  const token = readToken(tokenPath(env));
  return createApi({ baseUrl, token, fetch: fetchFn });
}

// The settings file (card 21.20e). It holds no token. A missing, linked, foreign, large or bad file gives the
// defaults. Nothing is printed, so a bad file cannot break the screen.
const SETTINGS_NAME = "console.json";

/** The settings file under the home folder. */
export function settingsPath(home: string = homedir()): string {
  return join(home, ".cerberus", SETTINGS_NAME);
}

/**
 * The client settings (card 21.23c): cli.json or cli.jsonc under the settings folder, else the old file with a
 * notice. The result has the settings and at most one notice line. It never throws and never writes a file.
 */
export function readCliSettings(env: Env = process.env, home: string = homedir()): CliConfigLoad {
  return loadCliConfig({ env, home });
}

/**
 * Read the settings file without following a link. The same open rules as readToken: the descriptor is checked
 * and read, never the path again. The read is capped at MAX_CONFIG_BYTES.
 */
export function readConsoleConfig(path: string = settingsPath()): ConsoleConfig {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return defaultConfig();
  }
  try {
    const info = fstatSync(fd);
    const uid = process.getuid?.();
    // A group or other write bit (0o022) means another user could change the settings: the defaults are used.
    if (!info.isFile() || uid === undefined || info.uid !== uid || info.size > MAX_CONFIG_BYTES) {
      return defaultConfig();
    }
    if ((info.mode & 0o022) !== 0) return defaultConfig();
    const buffer = Buffer.alloc(MAX_CONFIG_BYTES + 1);
    let total = 0;
    for (;;) {
      const count = readSync(fd, buffer, total, buffer.length - total, null);
      if (count === 0) break;
      total += count;
      if (total > MAX_CONFIG_BYTES) return defaultConfig();
    }
    return parseConsoleConfig(buffer.subarray(0, total).toString("utf8"));
  } catch {
    return defaultConfig();
  } finally {
    closeSync(fd);
  }
}
