// The keymap of the console clients (card 21.20i). A fixed set of actions, each with one key chord. The chord
// grammar is fixed: Ctrl, Alt or both, with one letter or one digit; or a function key F1 to F12, with or without
// a modifier. The file gives chords only. A chord is data: it is never run, never interpolated and never printed
// as code. An unknown action, a bad chord, a reserved key, or a chord that another action uses gives the default
// for that action (fail closed). The web console reads no file and uses DEFAULT_KEYMAP only.

/** The actions that a chord can run. Each name is a command name, except palette, which opens the command menu. */
export const KEY_ACTIONS = ["palette", "sessions", "new", "cancel", "export", "retry", "help", "tabNew", "tabClose", "tabNext", "tabPrev"] as const;
export type ChordAction = (typeof KEY_ACTIONS)[number];
/** The actions that only the leader key runs. They have no chord, no help line and no footer text (ADR 0047 D3). */
export const LEADER_ONLY_ACTIONS = ["draft", "fold", "copy", "blockPrev", "blockNext", "sidebar"] as const;
export type LeaderOnlyAction = (typeof LEADER_ONLY_ACTIONS)[number];
/**
 * The leader digit action (ADR 0050 D5): the leader, then a digit 1 to 9, jumps to that session. It has no single
 * letter, so it is not in LEADER_KEYS. The digit is read from the key by the client.
 */
export const LEADER_DIGIT_ACTION = "jump" as const;
/** Every action the leader key can run: the chord actions, then the leader-only actions, then the digit action. */
export type KeyAction = ChordAction | LeaderOnlyAction | typeof LEADER_DIGIT_ACTION;

/** One key chord. key is a lower-case letter, a digit, or a function key name such as "f1". */
export interface Chord {
  readonly key: string;
  readonly ctrl: boolean;
  readonly alt: boolean;
}

export type Keymap = Readonly<Record<ChordAction, Chord>>;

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
export const KEY_ACTION_TEXT: Readonly<Record<ChordAction, string>> = {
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

/**
 * True when a chord is a reserved key: a Ctrl letter that the terminal uses, or an Alt+1 to Alt+8 tab key (card 21.20k).
 * parseChord refuses both already. The settings panel uses this to show its own line for them (ADR 0052 D2).
 */
export function isReservedChord(chord: Chord): boolean {
  return (chord.ctrl && RESERVED_CTRL_KEYS.includes(chord.key)) || (chord.alt && JUMP_KEYS.test(chord.key));
}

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
  const result: Record<ChordAction, Chord> = { ...DEFAULT_KEYMAP };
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

/** One help line per action: "Ctrl+K  open the command menu", then the leader line (card 21.20t). */
export function keymapLines(keys: Keymap, leader: Chord = DEFAULT_LEADER): string[] {
  const lines = KEY_ACTIONS.map((action) => `${chordText(keys[action])}  ${KEY_ACTION_TEXT[action]}`);
  return [...lines, `${chordText(leader)} then a key: see the hint`];
}

/** The short name of each action in the footer line. Plain words, never the action id. */
const KEY_ACTION_NAME: Readonly<Record<ChordAction, string>> = {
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

// The leader key (card 21.20t). A leader press arms a second key. The second keys are fixed here, in one table: a
// file may change only the leader chord, and only to a chord that no action uses.
/** The chord that arms the leader. Ctrl+L is not reserved and no action uses it. */
export const DEFAULT_LEADER: Chord = { key: "l", ctrl: true, alt: false };

/** The second key of each action: one lower-case letter, or "[" or "]" for the block focus. Every action has its own key. */
export const LEADER_KEYS: Readonly<Record<ChordAction | LeaderOnlyAction, string>> = {
  draft: "d",
  fold: "f",
  copy: "c",
  palette: "p",
  sessions: "s",
  new: "n",
  cancel: "x",
  export: "e",
  retry: "r",
  help: "h",
  tabNew: "t",
  tabClose: "w",
  tabNext: "j",
  tabPrev: "k",
  blockPrev: "[",
  blockNext: "]",
  sidebar: "b",
};

/** The text of each leader-only action in the hint. Plain words only. */
export const LEADER_ONLY_TEXT: Readonly<Record<LeaderOnlyAction, string>> = {
  draft: "show how to load a draft file",
  fold: "fold or unfold the focused tool block",
  copy: "show the focused tool block to copy by hand (no clipboard)",
  blockPrev: "move the focus to the previous tool block",
  blockNext: "move the focus to the next tool block",
  sidebar: "show or hide the sidebar",
};

/** The hint key and text of the digit action. The key shows as a range; it is not a single letter. */
export const LEADER_DIGIT_KEYS = "1-9";
export const LEADER_DIGIT_TEXT = "jump to the session with that number";

/** The text of every action the leader runs, in the hint. */
const LEADER_ACTION_TEXT: Readonly<Record<ChordAction | LeaderOnlyAction, string>> = { ...KEY_ACTION_TEXT, ...LEADER_ONLY_TEXT };

/** The leader actions in hint order: the chord actions, then the leader-only actions. */
const LEADER_ORDER: readonly (ChordAction | LeaderOnlyAction)[] = [...KEY_ACTIONS, ...LEADER_ONLY_ACTIONS];

/** How long an armed leader waits for its second key, in milliseconds. At this time the leader is idle. */
export const LEADER_TIMEOUT_MS = 2000;

/** The leader state. armedAt is the time of the leader press, or null when the leader is idle. */
export interface LeaderState {
  readonly armedAt: number | null;
}

export const LEADER_IDLE: LeaderState = { armedAt: null };

/** The result of one key: the next state, the action to run (or null), and whether the key is kept from the draft. */
export interface LeaderStep {
  readonly state: LeaderState;
  readonly action: KeyAction | null;
  readonly swallowed: boolean;
}

/**
 * The leader chord, or the file's chord when parseLeader accepts it, and the default when it does not. A chord that
 * an action uses (default or file) is refused, so the leader never hides an action. The grammar refuses the
 * reserved keys, the tab jump keys and the text keys already (parseChord).
 */
export function parseLeader(value: unknown, keys: Keymap): Chord {
  const chord = parseChord(value);
  if (chord === null) return DEFAULT_LEADER;
  const id = chordId(chord);
  const used = KEY_ACTIONS.some((action) => chordId(DEFAULT_KEYMAP[action]) === id || chordId(keys[action]) === id);
  return used ? DEFAULT_LEADER : chord;
}

/** True when a key press is this chord. A press with Shift is never the chord. */
function isChord(chord: Chord, input: KeyInput): boolean {
  return !input.shift && input.key.toLowerCase() === chord.key && input.ctrl === chord.ctrl && input.alt === chord.alt;
}

/**
 * The action of the second key, or null. Only a key of LEADER_KEYS matches: a letter, "[" or "]". Shift is refused for
 * every key except "[" and "]", because a layout that needs Shift for a bracket reports Shift with it (finding F-6).
 */
function leaderAction(input: KeyInput): KeyAction | null {
  const key = input.key.toLowerCase();
  const bracket = key === "[" || key === "]";
  if ((input.shift && !bracket) || input.ctrl || input.alt) return null;
  if (/^[1-9]$/.test(key)) return LEADER_DIGIT_ACTION;
  for (const action of LEADER_ORDER) {
    if (LEADER_KEYS[action] === key) return action;
  }
  return null;
}

/**
 * One key press of the leader. Idle: the leader chord arms it and is swallowed; any other key is not swallowed.
 * Armed: the key is swallowed, and the leader goes idle. A letter of LEADER_KEYS gives its action. Any other key
 * (Escape, an unknown key, Ctrl+key, Alt+key) gives no action. A key at or after LEADER_TIMEOUT_MS finds the leader
 * idle. The clock is passed in, so a test can use a fake one.
 */
export function leaderStep(state: LeaderState, input: KeyInput, now: number, leader: Chord = DEFAULT_LEADER): LeaderStep {
  const armed = state.armedAt !== null && now - state.armedAt < LEADER_TIMEOUT_MS;
  if (!armed) {
    if (isChord(leader, input)) return { state: { armedAt: now }, action: null, swallowed: true };
    return { state: LEADER_IDLE, action: null, swallowed: false };
  }
  return { state: LEADER_IDLE, action: leaderAction(input), swallowed: true };
}

/** The hint rows, one per action: "s  open a stored session". Built only from the fixed tables. */
export function leaderLines(): string[] {
  return [...LEADER_ORDER.map((action) => `${LEADER_KEYS[action]}  ${LEADER_ACTION_TEXT[action]}`), `${LEADER_DIGIT_KEYS}  ${LEADER_DIGIT_TEXT}`];
}
