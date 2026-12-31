// The key rows of the client settings panel (ADR 0052 D2, slice ST4). A key row takes one chord by capture: the next key
// press is the chord. A refused chord keeps the old one. The refusals follow the loader (parseKeymap and parseLeader), so a
// chord saved from the panel reads back the same. The leader also refuses a chord that an action uses, so the leader never
// hides an action. Pure: no terminal import and no file import (the writer is called only from app.tsx).
import { chordId, chordText, DEFAULT_KEYMAP, isReservedChord, KEY_ACTIONS, parseChord, type Chord, type ChordAction, type Keymap } from "console-client-core";

/** The name of each key row in the catalogue starts with this text ("keys.palette", "keys.leader"). */
export const KEY_PREFIX = "keys.";
/** The key name of a key press: one letter or digit, or a function key F1 to F12. Anything else is refused. */
const KEY_NAME = /^(?:[a-z0-9]|f(?:[1-9]|1[0-2]))$/;

/** The line under the list while a key row waits for its chord. */
export const CAPTURE_TEXT = "Press the new chord. Escape keeps the old one.";
/** The fixed lines of a capture. None holds a key value typed by the owner, a path or file content. */
export const KEPT_TEXT = "The old chord is kept. Nothing changed.";
export const BAD_CHORD_TEXT = "Use Ctrl or Alt with a letter or digit, or F1 to F12. Nothing changed.";
export const RESERVED_TEXT = "That key is reserved. Nothing changed.";
export const DEFAULT_OTHER_TEXT = "That chord is the default of another action. Nothing changed.";
export const TAKEN_TEXT = "Another action uses that chord. Nothing changed.";
export const LEADER_CLASH_TEXT = "The leader key uses that chord. Nothing changed.";
export const LEADER_TAKEN_TEXT = "An action uses that chord. Nothing changed.";
export const CHANGED_KEY_TEXT = "Changed for this run. Save writes it to the file.";

/** One key press as the panel reads it. name is the terminal's key name. */
export interface CaptureInput {
  readonly name: string;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}

/** The keys in use: the action chords and the leader chord. */
export interface KeyState {
  readonly keys: Keymap;
  readonly leader: Chord;
}

/** What a key row changes: one action, or the leader. */
export type KeyTarget = { readonly kind: "action"; readonly action: ChordAction } | { readonly kind: "leader" };

/** The target of a key row name, or null for a name that is not a key row. */
export function keyTarget(rowKey: string): KeyTarget | null {
  if (!rowKey.startsWith(KEY_PREFIX)) return null;
  const name = rowKey.slice(KEY_PREFIX.length);
  if (name === "leader") return { kind: "leader" };
  const action = KEY_ACTIONS.find((known) => known === name);
  return action === undefined ? null : { kind: "action", action };
}

/** The chord of a key press, or null when the press is not one key name with its modifiers (ADR 0052 D2). */
export function chordFromInput(input: CaptureInput): Chord | null {
  if (input.shift || !KEY_NAME.test(input.name)) return null;
  return { key: input.name, ctrl: input.ctrl, alt: input.alt };
}

/** The row values of the key rows, as the panel shows them: "Ctrl+K", "F1", "Ctrl+L". */
export function keyValues(state: KeyState): Record<string, string> {
  const values: Record<string, string> = {};
  for (const action of KEY_ACTIONS) values[KEY_PREFIX + action] = chordText(state.keys[action]);
  values[KEY_PREFIX + "leader"] = chordText(state.leader);
  return values;
}

/** The refusal of a chord for an action, or null when the chord is allowed. */
function actionRefusal(state: KeyState, action: ChordAction, chord: Chord): string | null {
  const id = chordId(chord);
  if (chordId(state.leader) === id) return LEADER_CLASH_TEXT;
  for (const other of KEY_ACTIONS) {
    if (other === action) continue;
    if (chordId(DEFAULT_KEYMAP[other]) === id) return DEFAULT_OTHER_TEXT;
    if (chordId(state.keys[other]) === id) return TAKEN_TEXT;
  }
  return null;
}

/** The refusal of a chord for the leader, or null when the chord is allowed. */
function leaderRefusal(state: KeyState, chord: Chord): string | null {
  const id = chordId(chord);
  const used = KEY_ACTIONS.some((action) => chordId(DEFAULT_KEYMAP[action]) === id || chordId(state.keys[action]) === id);
  return used ? LEADER_TAKEN_TEXT : null;
}

/**
 * One capture. input is the key press, or null when Escape or Ctrl+C ended the capture. The result is the new state and
 * one fixed line. A refused press keeps the old state. Any other press ends the capture, so the owner presses Enter again
 * to try another chord.
 */
export function captureKey(state: KeyState, rowKey: string, input: CaptureInput | null): { state: KeyState; notice: string } {
  const target = keyTarget(rowKey);
  if (input === null || target === null) return { state, notice: KEPT_TEXT };
  const chord = chordFromInput(input);
  if (chord === null) return { state, notice: BAD_CHORD_TEXT };
  if (isReservedChord(chord)) return { state, notice: RESERVED_TEXT };
  if (parseChord(chordText(chord)) === null) return { state, notice: BAD_CHORD_TEXT };
  if (target.kind === "leader") {
    const refusal = leaderRefusal(state, chord);
    if (refusal !== null) return { state, notice: refusal };
    return { state: { keys: state.keys, leader: chord }, notice: CHANGED_KEY_TEXT };
  }
  const refusal = actionRefusal(state, target.action, chord);
  if (refusal !== null) return { state, notice: refusal };
  return { state: { keys: { ...state.keys, [target.action]: chord }, leader: state.leader }, notice: CHANGED_KEY_TEXT };
}
