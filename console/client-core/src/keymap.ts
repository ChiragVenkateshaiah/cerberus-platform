// The keymap of the console clients (card 21.20i). A fixed set of actions, each with one key chord. The chord
// grammar is fixed: Ctrl, Alt or both, with one letter or one digit; or a function key F1 to F12, with or without
// a modifier. The file gives chords only. A chord is data: it is never run, never interpolated and never printed
// as code. An unknown action, a bad chord, a reserved key, or a chord that another action uses gives the default
// for that action (fail closed). The web console reads no file and uses DEFAULT_KEYMAP only.

/** The actions that a chord can run. Each name is a command name, except palette, which opens the command menu. */
export const KEY_ACTIONS = ["palette", "sessions", "new", "cancel", "export", "retry", "help", "tabNew", "tabClose", "tabNext", "tabPrev"] as const;
export type KeyAction = (typeof KEY_ACTIONS)[number];

/** One key chord. key is a lower-case letter, a digit, or a function key name such as "f1". */
export interface Chord {
  readonly key: string;
  readonly ctrl: boolean;
  readonly alt: boolean;
}

export type Keymap = Readonly<Record<KeyAction, Chord>>;

/**
 * The chord of each action with no file. Each is a Ctrl chord with a letter, or F1. None is a key that types
 * text, and Ctrl+K is the palette chord the web console has always used.
 */
export const DEFAULT_KEYMAP: Keymap = {
  palette: { key: "k", ctrl: true, alt: false },
  sessions: { key: "o", ctrl: true, alt: false },
  new: { key: "g", ctrl: true, alt: false },
  cancel: { key: "x", ctrl: true, alt: false },
  export: { key: "e", ctrl: true, alt: false },
  retry: { key: "y", ctrl: true, alt: false },
  help: { key: "f1", ctrl: false, alt: false },
  tabNew: { key: "t", ctrl: false, alt: true },
  tabClose: { key: "w", ctrl: false, alt: true },
  tabNext: { key: "n", ctrl: false, alt: true },
  tabPrev: { key: "p", ctrl: false, alt: true },
};

/** The longest chord text the clients read, in characters. A longer text is a bad chord. */
export const MAX_CHORD_CHARS = 16;

/** The text of each action in the help. Plain words only. */
export const KEY_ACTION_TEXT: Readonly<Record<KeyAction, string>> = {
  palette: "open the command menu",
  sessions: "open a stored session",
  new: "start a new session",
  cancel: "cancel the running turn",
  export: "save this session as text",
  retry: "send the last turn again",
  help: "show the keys and the commands",
  tabNew: "open a new tab",
  tabClose: "close the tab, after a confirm if it runs",
  tabNext: "show the next tab",
  tabPrev: "show the previous tab",
};

// Control keys that other keys already send in a terminal or a browser: Ctrl+H (Backspace), Ctrl+I (Tab),
// Ctrl+J (line feed), Ctrl+M (Enter), Ctrl+C (quit), and the flow control and suspend keys Ctrl+S, Ctrl+Q, Ctrl+Z.
// A letter with Ctrl is reserved whatever Alt is: Ctrl+Alt+C is as reserved as Ctrl+C.
// Enter, Escape, Tab, Backspace, the arrows, Home, End and the page keys are not in the grammar at all.
const RESERVED_CTRL_KEYS = ["c", "h", "i", "j", "m", "q", "s", "z"];
// Alt+1 to Alt+8 jump to a tab (card 21.20k). They are fixed keys, so no file may bind them.
const JUMP_KEYS = /^[1-8]$/;
const KEY_NAME = /^[a-z0-9]$/;
const FUNCTION_KEY = /^f(?:[1-9]|1[0-2])$/;

/** A text that compares equal for the same chord: "ctrl+alt+k", "alt+f1" or "f1". */
export function chordId(chord: Chord): string {
  return `${chord.ctrl ? "ctrl+" : ""}${chord.alt ? "alt+" : ""}${chord.key}`;
}

/** The chord as the help shows it: "Ctrl+Alt+K", "F1". */
export function chordText(chord: Chord): string {
  return `${chord.ctrl ? "Ctrl+" : ""}${chord.alt ? "Alt+" : ""}${chord.key.toUpperCase()}`;
}

/**
 * The chord of a text such as "Ctrl+K", "alt+ctrl+k" or "F5". Case does not matter. A letter or a digit needs
 * Ctrl or Alt. A modifier at most once. Anything else gives null.
 */
export function parseChord(value: unknown): Chord | null {
  if (typeof value !== "string" || value.length > MAX_CHORD_CHARS) return null;
  const parts = value.toLowerCase().split("+");
  const key = parts.pop() ?? "";
  let ctrl = false;
  let alt = false;
  for (const part of parts) {
    if (part === "ctrl" && !ctrl) ctrl = true;
    else if (part === "alt" && !alt) alt = true;
    else return null;
  }
  if (!KEY_NAME.test(key) && !FUNCTION_KEY.test(key)) return null;
  if (!ctrl && !alt && !FUNCTION_KEY.test(key)) return null;
  const chord = { key, ctrl, alt };
  if (ctrl && RESERVED_CTRL_KEYS.includes(key)) return null;
  if (alt && JUMP_KEYS.test(key)) return null;
  return chord;
}

/**
 * The keymap from the "keys" object of the settings file. Only the action names of KEY_ACTIONS are read, from
 * own properties only. A value that is not an object gives DEFAULT_KEYMAP. A bad chord, a reserved chord, a chord
 * that is already taken by an earlier action, or a chord that is the default of another action, is ignored, and
 * that action keeps its default.
 */
export function parseKeymap(value: unknown): Keymap {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULT_KEYMAP;
  const source = value as Record<string, unknown>;
  const taken: string[] = [];
  const result: Record<KeyAction, Chord> = { ...DEFAULT_KEYMAP };
  for (const action of KEY_ACTIONS) {
    if (!Object.prototype.hasOwnProperty.call(source, action)) continue;
    const chord = parseChord(source[action]);
    if (chord === null) continue;
    const id = chordId(chord);
    const isOtherDefault = KEY_ACTIONS.some((other) => other !== action && chordId(DEFAULT_KEYMAP[other]) === id);
    if (isOtherDefault || taken.includes(id)) continue;
    taken.push(id);
    result[action] = chord;
  }
  return result;
}

/** The input of one key press, as a client reads it. key is the lower-case key name. */
export interface KeyInput {
  readonly key: string;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}

/** The action of a key press, or null. A press with Shift never matches: the grammar has no Shift. */
export function matchAction(keys: Keymap, input: KeyInput): KeyAction | null {
  if (input.shift) return null;
  const key = input.key.toLowerCase();
  for (const action of KEY_ACTIONS) {
    const chord = keys[action];
    if (chord.key === key && chord.ctrl === input.ctrl && chord.alt === input.alt) return action;
  }
  return null;
}

/** One help line per action: "Ctrl+K  open the command menu". */
export function keymapLines(keys: Keymap): string[] {
  return KEY_ACTIONS.map((action) => `${chordText(keys[action])}  ${KEY_ACTION_TEXT[action]}`);
}

/** The short name of each action in the footer line. Plain words, never the action id. */
const KEY_ACTION_NAME: Readonly<Record<KeyAction, string>> = {
  palette: "palette",
  sessions: "sessions",
  new: "new",
  cancel: "cancel",
  export: "export",
  retry: "retry",
  help: "help",
  tabNew: "new tab",
  tabClose: "close tab",
  tabNext: "next tab",
  tabPrev: "previous tab",
};

/** One short line for a footer: "Ctrl+K palette, Ctrl+O sessions, Alt+T new tab, ...". */
export function keymapSummary(keys: Keymap): string {
  return KEY_ACTIONS.map((action) => `${chordText(keys[action])} ${KEY_ACTION_NAME[action]}`).join(", ");
}
