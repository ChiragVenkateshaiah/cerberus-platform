// The settings of the console clients (card 21.20e): the file ~/.cerberus/console.json. The file holds no
// token and no secret. It is read as data only: a theme is one name from THEMES, never CSS or a colour
// from the file. Unknown keys and bad values are ignored. Any problem gives the defaults (fail closed).
// Nothing here throws. The terminal client reads the file (console/tui/src/config.ts); the web console
// cannot read a home folder, so its theme is set with /theme for one page only. The "keys" object is read by
// parseKeymap (card 21.20i); the web console uses the default keys. The leader chord is "keys.leader" (card 21.20t).

import { DEFAULT_KEYMAP, DEFAULT_LEADER, parseKeymap, parseLeader, type Chord, type Keymap } from "./keymap";

/** The built-in themes. A name outside this list is a bad value. */
export const THEMES = ["dark", "light"] as const;
export type ThemeName = (typeof THEMES)[number];

/** The theme when the file has none, or a bad one. Dark is the look the terminal client had before card 21.20e. */
export const DEFAULT_THEME: ThemeName = "dark";

/** The largest settings file the clients read, in bytes. A larger file gives the defaults. */
export const MAX_CONFIG_BYTES = 4096;

export interface ConsoleConfig {
  theme: ThemeName;
  keys: Keymap;
  /** The chord that arms the leader key (card 21.20t). Ctrl+L unless the file sets a valid one. */
  leader: Chord;
}

/** The settings with no file, or with a file that cannot be used. */
export function defaultConfig(): ConsoleConfig {
  return { theme: DEFAULT_THEME, keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER };
}

/** True for one of the built-in theme names. Any other value, including a non-string, is false. */
export function isThemeName(value: unknown): value is ThemeName {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

/**
 * The settings from the text of the file. A file over MAX_CONFIG_BYTES, bad JSON, a value that is not an
 * object, or a bad theme gives the defaults. Only the theme and the keys are read.
 */
export function parseConsoleConfig(text: string): ConsoleConfig {
  if (new TextEncoder().encode(text).byteLength > MAX_CONFIG_BYTES) return defaultConfig();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return defaultConfig();
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return defaultConfig();
  return configFromRecord(value as Record<string, unknown>);
}

/**
 * The settings from an object that is already parsed (card 21.20e, the client config of 21.23c). A bad
 * theme, keys or leader gives its default. Other keys are not read here.
 */
export function configFromRecord(record: Record<string, unknown>): ConsoleConfig {
  const keys = parseKeymap(record.keys);
  return { theme: isThemeName(record.theme) ? record.theme : DEFAULT_THEME, keys, leader: parseLeader(ownLeader(record.keys), keys) };
}

/** The "leader" value of the keys object, from own properties only. Anything else is undefined. */
function ownLeader(keys: unknown): unknown {
  if (typeof keys !== "object" || keys === null || Array.isArray(keys)) return undefined;
  const source = keys as Record<string, unknown>;
  return Object.prototype.hasOwnProperty.call(source, "leader") ? source.leader : undefined;
}
