// Whole-client leader keys on a layout that needs Shift (ADR 0050 D5, Amendment 1 test phase A). On some keyboard layouts
// the characters "[" and "]" need Shift. This test records what the real key event of the test renderer looks like for "["
// in the legacy and in the kitty keyboard mode, and whether the leader accepts a shifted "[".
import { expect, test } from "bun:test";
import { leaderStep, LEADER_IDLE, type KeyInput } from "console-client-core";
import { useKeyboard } from "@opentui/solid";
import { testRender } from "@opentui/solid";
import { frameOf, leader, loadTurn, mount, THREE_TOOLS } from "./whole-client-kit";

/** The key events a small probe component sees for one key press, in the given keyboard mode. */
async function eventsFor(press1: (setup: Awaited<ReturnType<typeof testRender>>) => void, kitty: boolean): Promise<{ name: string; shift: boolean; ctrl: boolean; meta: boolean; sequence: string }[]> {
  const seen: { name: string; shift: boolean; ctrl: boolean; meta: boolean; sequence: string }[] = [];
  function Probe() {
    useKeyboard((key) => {
      seen.push({ name: key.name, shift: key.shift, ctrl: key.ctrl, meta: key.meta, sequence: key.sequence });
    });
    return <box />;
  }
  const setup = await testRender(() => <Probe />, { width: 20, height: 5, exitOnCtrlC: false, kittyKeyboard: kitty });
  try {
    press1(setup);
    await setup.renderOnce();
  } finally {
    await setup.dispose();
  }
  return seen;
}

test("the real key event of '[' in the test renderer: legacy mode has no shift flag; kitty mode carries shift", async () => {
  const legacy = await eventsFor((s) => s.mockInput.pressKey("[", { shift: true }), false);
  const kittyPlain = await eventsFor((s) => s.mockInput.pressKey("["), true);
  const kittyShifted = await eventsFor((s) => s.mockInput.pressKey("[", { shift: true }), true);
  expect(legacy.map((e) => [e.name, e.shift])).toEqual([["[", false]]);
  expect(kittyPlain.map((e) => [e.name, e.shift])).toEqual([["[", false]]);
  // A terminal that reports the Shift state of "[" (kitty protocol) sends name "[" with shift true.
  expect(kittyShifted.map((e) => [e.name, e.shift])).toEqual([["[", true]]);
});

test("leader [ and ] move the block focus in legacy mode, where the shift flag is not reported", async () => {
  const m = await mount({ width: 100, height: 40 });
  try {
    loadTurn(m.store, THREE_TOOLS);
    await leader(m.setup, { key: "[", shift: true });
    // The newest block has the focus mark first. After one leader [ the middle block has it.
    const frame = await frameOf(m.setup);
    const focusedRow = frame.split("\n").find((line) => / > [+-] \[ok\] /.test(line)) ?? "";
    expect(focusedRow).toContain("read_metric");
  } finally {
    await m.setup.dispose();
  }
});

test("leader [ and ] move the block focus in kitty mode with no shift flag", async () => {
  const m = await mount({ width: 100, height: 40, kitty: true });
  try {
    loadTurn(m.store, THREE_TOOLS);
    await leader(m.setup, "[");
    const frame = await frameOf(m.setup);
    expect(frame.split("\n").find((line) => / > [+-] \[ok\] /.test(line)) ?? "").toContain("read_metric");
  } finally {
    await m.setup.dispose();
  }
});

// FINDING F-6 (low): leaderAction in client-core keymap.ts refuses any key with Shift (`if (input.shift ...) return null`). A
// terminal that reports the Shift state of "[" (the kitty protocol with all keys as escape codes, on a layout where
// "[" needs Shift) sends name "[" with shift true, and the leader ends with no action and swallows the key. The default
// OpenTUI flags report text keys as plain text, so most terminals send shift false; the risk is for a terminal or a setting
// that reports the modifier. Proposed fix: in leaderAction, let shift pass for "[" and "]" only.
test.failing("leader accepts a shifted '[' and ']' on a layout that needs Shift (kitty mode)", async () => {
  const m = await mount({ width: 100, height: 40, kitty: true });
  try {
    loadTurn(m.store, THREE_TOOLS);
    await leader(m.setup, { key: "[", shift: true });
    const frame = await frameOf(m.setup);
    const focusedRow = frame.split("\n").find((line) => / > [+-] \[ok\] /.test(line)) ?? "";
    // The focus moves to the middle block, as with an unshifted "[".
    expect(focusedRow).toContain("read_metric");
  } finally {
    await m.setup.dispose();
  }
});

const armed = { armedAt: 1000 };
const step = (key: string, shift: boolean) => leaderStep(armed, { key, ctrl: false, alt: false, shift } as KeyInput, 1100).action;

test("leaderStep: an unshifted '[' and ']' give an action; a shifted letter is refused", () => {
  expect(step("[", false)).toBe("blockPrev");
  expect(step("]", false)).toBe("blockNext");
  // A shifted letter is a capital letter, which is not a leader key. It stays refused, and the key is swallowed.
  expect(step("f", true)).toBeNull();
  expect(leaderStep(armed, { key: "f", ctrl: false, alt: false, shift: true }, 1100).swallowed).toBe(true);
  expect(leaderStep(LEADER_IDLE, { key: "x", ctrl: false, alt: false, shift: false }, 0).swallowed).toBe(false);
});

test.failing("leaderStep: a shifted '[' and ']' give an action (finding F-6)", () => {
  expect(step("[", true)).toBe("blockPrev");
  expect(step("]", true)).toBe("blockNext");
});
