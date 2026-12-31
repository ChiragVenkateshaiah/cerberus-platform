// The help overlay (ADR 0050 D5, slice 21.22e T4): F1 and leader h open it, Escape closes it, focus returns to the
// composer, it traps the keys, and it lists every key action and every command. A test fails when a new key has no
// line here, because the lines come from client-core.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import {
  chordText,
  COMMAND_SPECS,
  commandLine,
  createConsoleStore,
  DEFAULT_KEYMAP,
  DEFAULT_LEADER,
  KEY_ACTION_TEXT,
  KEY_ACTIONS,
  LEADER_DIGIT_KEYS,
  LEADER_DIGIT_TEXT,
  LEADER_KEYS,
  LEADER_ONLY_TEXT,
  type Api,
} from "console-client-core";
import { App } from "./app";
import { SETTINGS_HELP_LINE } from "./commands";
import { helpFooter, helpOverlayLines, HELP_TITLE, HELP_CHORDS_HEAD, HELP_COMMANDS_HEAD, HELP_LEADER_HEAD } from "./help-overlay";
import type { ConsoleSession } from "./session";

const F1 = "\u001bOP";
const ESCAPE = "\u001B";
const CTRL_L = "\u000c";
const PAGE_DOWN = "\u001B[6~";
const PAGE_UP = "\u001B[5~";
const ASCII = /^[\x20-\x7e]*$/;
const CLOSE_MARK = "Escape closes.";
const LAST_COMMAND = "/theme <name>  choose the colour theme, dark or light";

function session(sent: string[]): ConsoleSession {
  return {
    running: false,
    async send(text: string, onAccept?: () => void) {
      sent.push(text);
      onAccept?.();
    },
    async cancel() {},
    setModel() {},
  } as unknown as ConsoleSession;
}

async function mount(width: number, height: number) {
  const sent: string[] = [];
  const store = createConsoleStore();
  const api = { getHistory: async () => ({ ok: true }), listSessions: async () => ({ ok: true, sessions: [] }) } as unknown as Api;
  const setup = await testRender(() => <App session={session(sent)} store={store} api={api} onQuit={() => {}} />, {
    width,
    height,
    exitOnCtrlC: false,
  });
  return { setup, sent };
}

async function frameOf(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

/** Escape is read after a short wait, as the sidebar test does (the parser waits for a possible sequence). */
async function escape(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<void> {
  await setup.mockInput.pressKeys([ESCAPE]);
  await Bun.sleep(50);
  await setup.renderOnce();
}

test("every key action of the keymap has a line in the overlay (a new key without a line fails here)", () => {
  const lines = helpOverlayLines(DEFAULT_KEYMAP, DEFAULT_LEADER);
  for (const action of KEY_ACTIONS) {
    expect(lines).toContain(`${chordText(DEFAULT_KEYMAP[action])}  ${KEY_ACTION_TEXT[action]}`);
  }
  // The leader lines use the same text as the hint: the chord actions, then the leader-only actions.
  const leaderText: Record<string, string> = { ...KEY_ACTION_TEXT, ...LEADER_ONLY_TEXT };
  for (const action of Object.keys(LEADER_KEYS)) {
    const key = LEADER_KEYS[action as keyof typeof LEADER_KEYS];
    expect(lines).toContain(`${key}  ${leaderText[action]}`);
  }
  expect(lines).toContain(`${LEADER_DIGIT_KEYS}  ${LEADER_DIGIT_TEXT}`);
});

test("no two actions share a leader key, and the digit keys do not clash with them", () => {
  const keys = [...Object.values(LEADER_KEYS), LEADER_DIGIT_KEYS];
  expect(new Set(keys).size).toBe(keys.length);
});

test("the overlay lists the leader-only keys, the digits, and every command", () => {
  const lines = helpOverlayLines(DEFAULT_KEYMAP, DEFAULT_LEADER);
  for (const key of ["[", "]", "f", "c", "b", "d"]) expect(lines.some((line) => line.startsWith(`${key}  `))).toBe(true);
  expect(lines).toContain(`b  ${LEADER_ONLY_TEXT.sidebar}`);
  for (const spec of COMMAND_SPECS) expect(lines).toContain(commandLine(spec));
  expect(lines).toContain(HELP_CHORDS_HEAD);
  expect(lines).toContain(HELP_LEADER_HEAD);
  expect(lines).toContain(HELP_COMMANDS_HEAD);
});

test("the overlay lists /settings after the shared commands (terminal only, ADR 0052 D2)", () => {
  const lines = helpOverlayLines(DEFAULT_KEYMAP, DEFAULT_LEADER);
  const lastShared = lines.indexOf(commandLine(COMMAND_SPECS[COMMAND_SPECS.length - 1]));
  expect(lastShared).toBeGreaterThan(-1);
  expect(lines[lastShared + 1]).toBe(SETTINGS_HELP_LINE);
});

test("the overlay lines are printable ASCII only, and the leader line shows the chord", () => {
  const lines = helpOverlayLines(DEFAULT_KEYMAP, DEFAULT_LEADER);
  for (const line of lines) expect(line).toMatch(ASCII);
  expect(lines).toContain(`${chordText(DEFAULT_LEADER)} then a key: see the hint`);
});

test("the footer counts the lines below and above the shown window", () => {
  expect(helpFooter(40, 0, 10)).toBe(`30 more lines. PageDown or j shows them. ${CLOSE_MARK}`);
  expect(helpFooter(40, 30, 10)).toBe(`PageUp or k goes back. ${CLOSE_MARK}`);
  expect(helpFooter(5, 0, 10)).toBe(CLOSE_MARK);
});

test("F1 opens the overlay, and Escape closes it and focus returns to the composer", async () => {
  const { setup } = await mount(100, 30);
  try {
    await setup.mockInput.typeText("ok");
    await setup.mockInput.pressKeys([F1]);
    const open = await frameOf(setup);
    expect(open).toContain(HELP_TITLE);
    expect(open).toContain(HELP_CHORDS_HEAD);
    expect(open).toContain(CLOSE_MARK);
    await escape(setup);
    const closed = await frameOf(setup);
    expect(closed).not.toContain(CLOSE_MARK);
    expect(closed).toContain("ok|");
  } finally {
    await setup.dispose();
  }
});

test("leader h opens the overlay", async () => {
  const { setup } = await mount(100, 30);
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["h"]);
    expect(await frameOf(setup)).toContain(HELP_CHORDS_HEAD);
  } finally {
    await setup.dispose();
  }
});

test("focus is trapped: typed text does not reach the draft while the overlay is open", async () => {
  const { setup, sent } = await mount(100, 30);
  try {
    await setup.mockInput.pressKeys([F1]);
    await setup.mockInput.typeText("zq");
    await escape(setup);
    const frame = await frameOf(setup);
    expect(frame).not.toContain("zq|");
    expect(sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("PageDown and j scroll the overlay to the commands, and PageUp and k go back", async () => {
  const { setup } = await mount(100, 30);
  try {
    await setup.mockInput.pressKeys([F1]);
    expect(await frameOf(setup)).not.toContain(LAST_COMMAND);
    for (let i = 0; i < 12; i += 1) await setup.mockInput.pressKeys([PAGE_DOWN]);
    const end = await frameOf(setup);
    expect(end).toContain(LAST_COMMAND);
    expect(end).toContain(`PageUp or k goes back. ${CLOSE_MARK}`);
    // PageUp goes back one window, then k one line; PageUp at the top keeps the top.
    await setup.mockInput.pressKeys([PAGE_UP]);
    await setup.mockInput.pressKeys(["k"]);
    expect(await frameOf(setup)).not.toContain(LAST_COMMAND);
    for (let i = 0; i < 8; i += 1) await setup.mockInput.pressKeys([PAGE_UP]);
    const top = await frameOf(setup);
    expect(top).toContain(HELP_CHORDS_HEAD);
    expect(top).toContain(CLOSE_MARK);
    await setup.mockInput.pressKeys(["j"]);
    const down = await frameOf(setup);
    expect(down).not.toContain(HELP_CHORDS_HEAD);
    expect(down).toContain(`Ctrl+K  ${KEY_ACTION_TEXT.palette}`);
  } finally {
    await setup.dispose();
  }
});

test("Ctrl+C closes the overlay and does not quit", async () => {
  const { setup } = await mount(100, 30);
  try {
    await setup.mockInput.pressKeys([F1]);
    await setup.mockInput.pressKeys(["\u0003"]);
    await Bun.sleep(50);
    expect(await frameOf(setup)).not.toContain(CLOSE_MARK);
  } finally {
    await setup.dispose();
  }
});

test("tiny sizes do not throw: 20 by 5 and 1 by 1 open the overlay", async () => {
  for (const [width, height] of [
    [20, 5],
    [1, 1],
  ] as const) {
    const { setup } = await mount(width, height);
    try {
      await setup.mockInput.pressKeys([F1]);
      await setup.renderOnce();
      expect(typeof setup.captureCharFrame()).toBe("string");
    } finally {
      await setup.dispose();
    }
  }
});

test("the overlay at 80 by 24 fits the pane and shows the 'more lines' footer", async () => {
  const { setup } = await mount(80, 24);
  try {
    await setup.mockInput.pressKeys([F1]);
    const frame = await frameOf(setup);
    expect(frame).toContain(HELP_TITLE);
    expect(frame).toMatch(/\d+ more lines\./);
  } finally {
    await setup.dispose();
  }
});

test("the overlay text is printable ASCII in the captured frame (ADR 0041 D5)", async () => {
  const { setup } = await mount(100, 30);
  try {
    await setup.mockInput.pressKeys([F1]);
    const frame = await frameOf(setup);
    expect(frame).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
  } finally {
    await setup.dispose();
  }
});
