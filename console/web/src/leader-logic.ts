// The leader key of the web console (card 21.20t, web side). No JSX here, so bun test runs it. The second keys and
// the texts are the shared tables of console-client-core (LEADER_KEYS, KEY_ACTION_TEXT, KEY_ACTIONS): nothing is
// copied here. The state machine is leaderStep, also shared with the terminal client.
import { commandSpec, KEY_ACTION_TEXT, KEY_ACTIONS, type KeyAction, LEADER_KEYS } from "console-client-core";

/** True when the web can run an action. The palette and the tab chords have their own code; the others are commands. */
export function webCanRun(action: KeyAction): boolean {
  return action === "palette" || action.startsWith("tab") || commandSpec(action) !== undefined;
}

/** The hint rows of the actions the web can run, in table order: "s  open a stored session". */
export function leaderHintRows(canRun: (action: KeyAction) => boolean = webCanRun): string[] {
  return KEY_ACTIONS.filter((action) => canRun(action)).map((action) => `${LEADER_KEYS[action]}  ${KEY_ACTION_TEXT[action]}`);
}
