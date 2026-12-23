// The leader key and its which-key hint (card 21.20t). A fake session records the sends and the cancels.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, createTabSet, parseConsoleConfig, parseKeymap, type Api, type Chord, type Keymap } from "console-client-core";
import { App, NO_SUCH_TAB_TEXT } from "./app";
import type { ConsoleSession } from "./session";

const CTRL_L = "\u000c";
const ESCAPE = "\u001B";
const HINT_EXPORT = "e  save this session as text";
const HINT_CANCEL = "x  cancel the running turn";

function fakeSession() {
  const sent: string[] = [];
  const fake = {
    running: false,
    cancels: 0,
    sent,
    async send(text: string, onAccept?: () => void) {
      sent.push(text);
      onAccept?.();
    },
    async cancel() {
      fake.cancels += 1;
    },
    setModel() {},
  };
  return fake;
}

/** A lone Escape waits for the parser's flush timer, so the test waits a little after it. */
async function escape(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<void> {
  await setup.mockInput.pressKeys([ESCAPE]);
  await Bun.sleep(50);
  await setup.renderOnce();
}

async function mount(keys?: Keymap, leader?: Chord, onQuit: () => void = () => {}) {
  const session = fakeSession();
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={onQuit} keys={keys} leader={leader} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  return { setup, session, store };
}

async function frameOf(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

test("the leader chord shows the hint and types no text", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    const frame = await frameOf(setup);
    expect(frame).toContain(HINT_EXPORT);
    expect(frame).toContain(HINT_CANCEL);
    // The chord is not typed: Enter sends nothing once the hint closes, because the draft is empty.
    await escape(setup);
    await setup.renderOnce();
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("each leader key runs its action", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["x"]);
    await setup.renderOnce();
    expect(session.cancels).toBe(1);
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["h"]);
    expect(await frameOf(setup)).toContain("Help");
    await escape(setup);
    await setup.renderOnce();
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["p"]);
    expect(await frameOf(setup)).toContain("/sessions");
  } finally {
    await setup.dispose();
  }
});

test("Escape closes the hint first and does not cancel a running turn", async () => {
  const { setup, session } = await mount();
  try {
    session.running = true;
    await setup.mockInput.pressKeys([CTRL_L]);
    expect(await frameOf(setup)).toContain(HINT_EXPORT);
    await escape(setup);
    const frame = await frameOf(setup);
    expect(frame).not.toContain(HINT_EXPORT);
    expect(session.cancels).toBe(0);
    // A second Escape, with no leader, cancels the turn as before.
    await escape(setup);
    await setup.renderOnce();
    expect(session.cancels).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("an unknown key closes the hint and is not typed", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.typeText("abc");
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["z"]);
    expect(await frameOf(setup)).not.toContain(HINT_EXPORT);
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual(["abc"]);
  } finally {
    await setup.dispose();
  }
});

test("the hint is gone after the timeout", async () => {
  const { setup } = await mount();
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    expect(await frameOf(setup)).toContain(HINT_EXPORT);
    await Bun.sleep(2100);
    expect(await frameOf(setup)).not.toContain(HINT_EXPORT);
  } finally {
    await setup.dispose();
  }
});

test("no leader while a dialog or a list is open", async () => {
  const { setup, session } = await mount();
  try {
    // A dialog: Help. The leader chord does nothing while it is open.
    await setup.mockInput.pressKeys(["\u001bOP"]);
    expect(await frameOf(setup)).toContain("Help");
    await setup.mockInput.pressKeys([CTRL_L]);
    expect(await frameOf(setup)).not.toContain(HINT_EXPORT);
    await escape(setup);
    await setup.renderOnce();
    // A list: the command menu. The chord does nothing here either.
    await setup.mockInput.pressKeys(["\u000b"]);
    expect(await frameOf(setup)).toContain("/sessions");
    await setup.mockInput.pressKeys([CTRL_L]);
    expect(await frameOf(setup)).not.toContain(HINT_EXPORT);
    await escape(setup);
    await setup.renderOnce();
    // The "x" after both closes is typed, not run as a leader key.
    await setup.mockInput.pressKeys(["x"]);
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.cancels).toBe(0);
    expect(session.sent).toEqual(["x"]);
  } finally {
    await setup.dispose();
  }
});

test("the draft keeps its text when the leader is armed and cancelled", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.typeText("hello");
    await setup.mockInput.pressKeys([CTRL_L]);
    await escape(setup);
    await setup.renderOnce();
    expect(await frameOf(setup)).toContain("hello");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual(["hello"]);
  } finally {
    await setup.dispose();
  }
});

test("Alt+1 to Alt+8 and the tab chords still work", async () => {
  const session = fakeSession();
  const store = createConsoleStore();
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session: session as ConsoleSession } : { store: createConsoleStore(), session: { ...session } as ConsoleSession }),
  });
  const setup = await testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={{} as Api} onQuit={() => {}} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  try {
    // One tab: Alt+2 has no tab, so the notice shows, as before the leader key.
    await setup.mockInput.pressKeys(["\u001b2"]);
    expect(await frameOf(setup)).toContain(NO_SUCH_TAB_TEXT);
    // Alt+T opens a second tab, so Alt+2 is now a tab that exists.
    await setup.mockInput.pressKeys(["\u001bt"]);
    await setup.renderOnce();
    expect(tabs.tabs().length).toBe(2);
    await setup.mockInput.pressKeys(["\u001b2"]);
    expect(await frameOf(setup)).not.toContain(NO_SUCH_TAB_TEXT);
    expect(tabs.activeIndex()).toBe(1);
    // Alt+T is the tab chord, not the leader: the hint does not show after it.
    expect(await frameOf(setup)).not.toContain(HINT_EXPORT);
  } finally {
    await setup.dispose();
  }
});

test("the hint text is SafeText only; a hostile keys.leader shows no markup", async () => {
  const leader = parseConsoleConfig('{"keys":{"leader":"<b>x</b>"}}').leader;
  const { setup } = await mount(parseKeymap({}), leader);
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    const frame = await frameOf(setup);
    expect(frame).toContain(HINT_EXPORT);
    expect(frame).not.toContain("<b>");
    expect(frame).not.toContain("</b>");
  } finally {
    await setup.dispose();
  }
});

test("an unmount clears the timer", async () => {
  const original = globalThis.clearTimeout;
  let cleared = 0;
  globalThis.clearTimeout = ((timer: Parameters<typeof original>[0]) => {
    cleared += 1;
    return original(timer);
  }) as typeof globalThis.clearTimeout;
  try {
    const { setup } = await mount();
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.renderOnce();
    const before = cleared;
    await setup.dispose();
    expect(cleared).toBeGreaterThan(before);
  } finally {
    globalThis.clearTimeout = original;
  }
});
