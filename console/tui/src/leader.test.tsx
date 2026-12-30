// The leader key and its which-key hint (card 21.20t). A fake session records the sends and the cancels.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, createTabSet, LEADER_TIMEOUT_MS, parseConsoleConfig, parseKeymap, type Api, type Chord, type Keymap } from "console-client-core";
import { App, NO_SUCH_TAB_TEXT } from "./app";
import { BUSY_TEXT } from "./commands";
import type { ConsoleSession } from "./session";
import { createFocusStack } from "./ui/focus";

const CTRL_L = "\u000c";
const ESCAPE = "\u001B";
const PAGE_UP = "\u001B[5~";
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

/** A screen with a TabSet of two tabs made by the test: the first tab's session is the fake one. */
async function mountTabs() {
  const session = fakeSession();
  const store = createConsoleStore();
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session: session as ConsoleSession } : { store: createConsoleStore(), session: { ...session } as ConsoleSession }),
  });
  const setup = await testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={{} as Api} onQuit={() => {}} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  return { setup, tabs, session };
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
    // The timer ends the armed leader after LEADER_TIMEOUT_MS. The test polls the frame for up to 4 s.
    const deadline = Date.now() + 4000;
    let frame = await frameOf(setup);
    while (frame.includes(HINT_EXPORT) && Date.now() < deadline) {
      await Bun.sleep(50);
      frame = await frameOf(setup);
    }
    expect(frame).not.toContain(HINT_EXPORT);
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

test("a dialog that opens and closes inside the window leaves the leader idle", async () => {
  const session = fakeSession();
  const store = createConsoleStore();
  const focus = createFocusStack();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} focus={focus} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    expect(await frameOf(setup)).toContain(HINT_EXPORT);
    // A layer opens while the leader is armed. A key that reaches the screen while it is open ends the leader.
    const layer = focus.open();
    await setup.mockInput.pressKeys(["z"]);
    expect(await frameOf(setup)).not.toContain(HINT_EXPORT);
    focus.close(layer);
    await setup.renderOnce();
    // The "a" after the layer closes is typed, not swallowed by the leader.
    await setup.mockInput.typeText("a");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual(["a"]);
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

test("a leader key for a blocked command gives the BUSY notice and runs nothing", async () => {
  // Each key gets its own screen, so an earlier notice cannot show for a later key.
  for (const key of ["n", "e", "r", "s"]) {
    const { setup, session } = await mount();
    try {
      session.running = true;
      await setup.mockInput.pressKeys([CTRL_L]);
      await setup.mockInput.pressKeys([key]);
      const frame = await frameOf(setup);
      expect(frame).toContain(BUSY_TEXT);
      expect(frame).not.toContain("/sessions");
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  }
});

test("Ctrl+C while armed disarms the leader and clears the draft", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.typeText("hello");
    await setup.mockInput.pressKeys([CTRL_L]);
    setup.mockInput.pressCtrlC();
    await setup.renderOnce();
    const frame = await frameOf(setup);
    expect(frame).not.toContain("hello");
    expect(frame).not.toContain(HINT_EXPORT);
    // The leader is idle now, so the "a" is typed and sent.
    await setup.mockInput.typeText("a");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual(["a"]);
  } finally {
    await setup.dispose();
  }
});

test("leader then Enter does not submit the draft", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.typeText("hello");
    await setup.mockInput.pressKeys([CTRL_L]);
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
    expect(await frameOf(setup)).toContain("hello");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual(["hello"]);
  } finally {
    await setup.dispose();
  }
});

test("leader then PageUp does not scroll the timeline", async () => {
  const { setup, store } = await mount();
  try {
    for (let turn = 1; turn <= 40; turn++) {
      store.dispatch({ type: "turn/submitted", turn, text: `line ${turn}` });
    }
    expect(await frameOf(setup)).toContain("line 40");
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys([PAGE_UP]);
    expect(await frameOf(setup)).toContain("line 40");
    // The leader is idle now, so the same key scrolls. The first PageUp did not scroll by chance.
    await setup.mockInput.pressKeys([PAGE_UP]);
    expect(await frameOf(setup)).not.toContain("line 40");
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

test("leader then Alt+1 does not jump to a tab", async () => {
  const { setup, tabs } = await mountTabs();
  try {
    await setup.mockInput.pressKeys(["\u001bt"]);
    await setup.renderOnce();
    await setup.mockInput.pressKeys(["\u001b2"]);
    await setup.renderOnce();
    expect(tabs.activeIndex()).toBe(1);
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["\u001b1"]);
    await setup.renderOnce();
    expect(tabs.activeIndex()).toBe(1);
    expect(await frameOf(setup)).not.toContain(NO_SUCH_TAB_TEXT);
    // Without the leader, the same Alt+1 jumps to the first tab.
    await setup.mockInput.pressKeys(["\u001b1"]);
    await setup.renderOnce();
    expect(tabs.activeIndex()).toBe(0);
  } finally {
    await setup.dispose();
  }
});

test("leader then t, j and k run the tab actions on a TabSet", async () => {
  const { setup, tabs } = await mountTabs();
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["t"]);
    await setup.renderOnce();
    expect(tabs.tabs().length).toBe(2);
    const start = tabs.activeIndex();
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["j"]);
    await setup.renderOnce();
    expect(tabs.activeIndex()).not.toBe(start);
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["k"]);
    await setup.renderOnce();
    expect(tabs.activeIndex()).toBe(start);
  } finally {
    await setup.dispose();
  }
});

test("a hostile keys.leader gives the default leader", async () => {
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
  // Only the timer of the leader (LEADER_TIMEOUT_MS) is followed, so the renderer's own timers do not count.
  const originalSet = globalThis.setTimeout;
  const originalClear = globalThis.clearTimeout;
  const armed: unknown[] = [];
  const cleared: unknown[] = [];
  globalThis.setTimeout = ((...args: Parameters<typeof originalSet>) => {
    const handle = originalSet(...args);
    if (args[1] === LEADER_TIMEOUT_MS) armed.push(handle);
    return handle;
  }) as typeof globalThis.setTimeout;
  globalThis.clearTimeout = ((handle: Parameters<typeof originalClear>[0]) => {
    cleared.push(handle);
    return originalClear(handle);
  }) as typeof globalThis.clearTimeout;
  try {
    const { setup } = await mount();
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.renderOnce();
    expect(armed.length).toBe(1);
    await setup.dispose();
    expect(cleared).toContain(armed[0]);
  } finally {
    globalThis.setTimeout = originalSet;
    globalThis.clearTimeout = originalClear;
  }
});

test("leader [ and ] are swallowed and not typed into the draft", async () => {
  const { setup, session } = await mount();
  try {
    await setup.mockInput.typeText("a");
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["["]);
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["]"]);
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(session.sent).toEqual(["a"]);
  } finally {
    await setup.dispose();
  }
});
