import { expect, test } from "bun:test";
import { KEY_ACTION_TEXT, KEY_ACTIONS, LEADER_KEYS } from "console-client-core";
import { leaderHintRows, webCanRun } from "./leader-logic";

// Card 21.20t, web side. The hint rows come from the shared tables of console-client-core; this file checks that
// they are read from them, and that an action the web cannot run is left out of the hint.

test("the hint has one row per action, read from the shared key and text tables", () => {
  const expected = KEY_ACTIONS.map((action) => `${LEADER_KEYS[action]}  ${KEY_ACTION_TEXT[action]}`);
  expect(leaderHintRows()).toEqual(expected);
  expect(leaderHintRows()).toContain("s  open a stored session");
  expect(leaderHintRows()).toContain("x  cancel the running turn");
});

test("every action of the shared table is one the web can run", () => {
  for (const action of KEY_ACTIONS) expect(webCanRun(action)).toBe(true);
});

test("an action the web cannot run is left out of the hint", () => {
  const rows = leaderHintRows((action) => action !== "cancel");
  expect(rows).toHaveLength(KEY_ACTIONS.length - 1);
  expect(rows.some((row) => row.startsWith("x  "))).toBe(false);
});

test("the palette, the tab chords and the command names of the registry are runnable", () => {
  expect(webCanRun("sessions")).toBe(true);
  expect(webCanRun("tabNew")).toBe(true);
  expect(webCanRun("palette")).toBe(true);
});
