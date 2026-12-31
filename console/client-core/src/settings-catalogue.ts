// The typed catalogue of the client settings (ADR 0052 D1). One table feeds the loader (console-config.ts) and the docs.
// The values and defaults here feed the loader; the panel (a later slice) reads the table. The names are ours and flat.
// Pure data and functions: no terminal import and no file import (ADR 0052 D8).

/** The built-in themes. A name outside this list is a bad value. */
export const THEMES = ["dark", "light"] as const;
export type ThemeName = (typeof THEMES)[number];
/** The theme when the file has none, or a bad one. Dark is the look the terminal client had before card 21.20e. */
export const DEFAULT_THEME: ThemeName = "dark";

/** The file values of startSidebar. shown is the sidebar at start, at 120 columns or more. */
export const SIDEBAR_VALUES = ["shown", "hidden"] as const;
export type SidebarValue = (typeof SIDEBAR_VALUES)[number];
export const DEFAULT_SIDEBAR: SidebarValue = "shown";

/** The file values of startToolBlocks. auto opens failed blocks only; open opens all; folded folds all. */
export const TOOL_BLOCK_VALUES = ["auto", "open", "folded"] as const;
export type ToolBlocksStart = (typeof TOOL_BLOCK_VALUES)[number];
export const DEFAULT_TOOL_BLOCKS: ToolBlocksStart = "auto";

export type SettingSection = "Look" | "Layout" | "Keys";

/** One row of the catalogue. A row with choices takes one of those values; a chord row (choices null) takes a chord text. */
export interface SettingRow {
  /** The name in the file. A chord row is "keys.<action>", or "keys.leader". */
  readonly key: string;
  readonly section: SettingSection;
  /** The fixed values, or null for a chord (the value is checked by parseChord). */
  readonly choices: readonly string[] | null;
  /** The default, as the file text: "dark", "shown" or "Ctrl+L". */
  readonly defaultText: string;
}

/**
 * Every setting the clients read, in panel order. The chord defaults are written out, so this table is plain data and the
 * web bundle does not grow (ADR 0052 D8). A test checks each chord default against DEFAULT_KEYMAP and DEFAULT_LEADER.
 */
export const SETTINGS_CATALOGUE: readonly SettingRow[] = [
  { key: "theme", section: "Look", choices: THEMES, defaultText: DEFAULT_THEME },
  { key: "startSidebar", section: "Layout", choices: SIDEBAR_VALUES, defaultText: DEFAULT_SIDEBAR },
  { key: "startToolBlocks", section: "Layout", choices: TOOL_BLOCK_VALUES, defaultText: DEFAULT_TOOL_BLOCKS },
  { key: "keys.palette", section: "Keys", choices: null, defaultText: "Ctrl+K" },
  { key: "keys.sessions", section: "Keys", choices: null, defaultText: "Ctrl+O" },
  { key: "keys.new", section: "Keys", choices: null, defaultText: "Ctrl+G" },
  { key: "keys.cancel", section: "Keys", choices: null, defaultText: "Ctrl+X" },
  { key: "keys.export", section: "Keys", choices: null, defaultText: "Ctrl+E" },
  { key: "keys.retry", section: "Keys", choices: null, defaultText: "Ctrl+Y" },
  { key: "keys.help", section: "Keys", choices: null, defaultText: "F1" },
  { key: "keys.tabNew", section: "Keys", choices: null, defaultText: "Alt+T" },
  { key: "keys.tabClose", section: "Keys", choices: null, defaultText: "Alt+W" },
  { key: "keys.tabNext", section: "Keys", choices: null, defaultText: "Alt+N" },
  { key: "keys.tabPrev", section: "Keys", choices: null, defaultText: "Alt+P" },
  { key: "keys.leader", section: "Keys", choices: null, defaultText: "Ctrl+L" },
];
