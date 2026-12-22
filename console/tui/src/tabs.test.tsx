// The tabs of the terminal screen (card 21.20k, slice B): the chords, the /tab and /tabs commands, the confirm
// before a running tab closes, the limits, and a turn that keeps running in a background tab. The sessions are
// the real controller (session.ts) on a fake API whose stream never ends, so a turn runs until it is cancelled.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, createTabSet, type Api } from "console-client-core";
import { App, NO_SUCH_TAB_TEXT, TAB_USAGE_TEXT } from "./app";
import { createConsoleSession } from "./session";

const ESCAPE = "\u001B";
const TAB = "\t";
const alt = (key: string) => `\u001B${key}`;

function sessionId(n: number): string {
  return String(n).padStart(32, "0");
}

/** A fake API. Each turn starts at once, and its stream never ends until a cancel. */
function fakeApi() {
  const counts = { sessions: 0, turns: 0, cancels: 0 };
  const api = {
    async createSession() {
      counts.sessions += 1;
      return { session_id: sessionId(counts.sessions), model: "m-test" };
    },
    async createTurn() {
      counts.turns += 1;
      return { turn: counts.turns };
    },
    async streamEvents(_sessionId: string, handlers: { onEvent: (event: unknown) => void }) {
      handlers.onEvent({ type: "turn_started", turn: counts.turns, seq: 1, model: "m-test" });
      return new Promise<void>(() => {});
    },
    async cancelTurn() {
      counts.cancels += 1;
    },
  } as unknown as Api;
  return { api, counts };
}

async function mount(width = 100, height = 30) {
  const { api, counts } = fakeApi();
  const tabs = createTabSet({
    makeTab: () => {
      const store = createConsoleStore();
      return { store, session: createConsoleSession({ api, store, sleep: async () => {} }) };
    },
  });
  const setup = await testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={api} onQuit={() => {}} />,
    { width, height, exitOnCtrlC: false },
  );
  return { setup, tabs, counts };
}

type Mounted = Awaited<ReturnType<typeof mount>>;

async function frameOf(setup: Mounted["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

/** A lone Escape waits for the parser's flush timer, so the test waits for real time. */
async function pressEscape(setup: Mounted["setup"]): Promise<void> {
  await setup.mockInput.pressKeys([ESCAPE]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

/** Type a message in the shown tab, send it, and wait until its turn runs. */
async function sendIn(setup: Mounted["setup"], tabs: Mounted["tabs"], text: string): Promise<void> {
  await setup.mockInput.typeText(text);
  setup.mockInput.pressEnter();
  await setup.waitFor(() => tabs.active().session.running);
}

async function press(setup: Mounted["setup"], keys: string[]): Promise<void> {
  await setup.mockInput.pressKeys(keys);
  await setup.renderOnce();
}

test("Alt+T opens a tab, Alt+N and Alt+P move between tabs, and Alt+1 to Alt+8 jump", async () => {
  const { setup, tabs } = await mount();
  try {
    await press(setup, [alt("t")]);
    expect(tabs.tabs()).toHaveLength(2);
    expect(await frameOf(setup)).toContain("> 2 New");
    await press(setup, [alt("n")]);
    expect(tabs.activeIndex()).toBe(0);
    await press(setup, [alt("p")]);
    expect(tabs.activeIndex()).toBe(1);
    await press(setup, [alt("1")]);
    expect(tabs.activeIndex()).toBe(0);
    expect(await frameOf(setup)).toContain("> 1 New");
    await press(setup, [alt("2")]);
    expect(tabs.activeIndex()).toBe(1);
    // A jump to a tab that is not open changes nothing.
    await press(setup, [alt("8")]);
    expect(tabs.activeIndex()).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("Alt+W closes an idle tab with no dialog", async () => {
  const { setup, tabs } = await mount();
  try {
    await press(setup, [alt("t")]);
    await press(setup, [alt("w")]);
    expect(tabs.tabs()).toHaveLength(1);
    expect(await frameOf(setup)).not.toContain("Close this tab?");
  } finally {
    await setup.dispose();
  }
});

test("a turn in tab 1 keeps running while tab 2 is shown, and the tab bar marks it as text", async () => {
  const { setup, tabs, counts } = await mount();
  try {
    await sendIn(setup, tabs, "hello");
    await press(setup, [alt("t")]);
    const frame = await frameOf(setup);
    expect(frame).toContain("> 2 New");
    expect(frame).toContain("[run] hello");
    expect(tabs.tabs()[0].session.running).toBe(true);
    expect(counts.cancels).toBe(0);
  } finally {
    await setup.dispose();
  }
});

test("a command runs in the tab that is shown when it runs", async () => {
  const { setup, tabs } = await mount();
  try {
    tabs.active().store.dispatch({ type: "session/created", id: sessionId(99), model: "m-test" });
    await press(setup, [alt("t")]);
    tabs.active().store.dispatch({ type: "session/created", id: sessionId(98), model: "m-test" });
    await setup.mockInput.typeText("/new");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    // /new clears the session of the shown tab only.
    expect(tabs.tabs()[1].store.state.session.id).toBeNull();
    expect(tabs.tabs()[0].store.state.session.id).toBe(sessionId(99));
  } finally {
    await setup.dispose();
  }
});

test("/tab 2 shows the second tab, /tab 9 gives the number notice, and a bad argument gives the usage", async () => {
  const { setup, tabs } = await mount();
  try {
    await press(setup, [alt("t")]);
    await press(setup, [alt("p")]);
    await setup.mockInput.typeText("/tab 2");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(tabs.activeIndex()).toBe(1);
    await setup.mockInput.typeText("/tab 9");
    setup.mockInput.pressEnter();
    expect(await frameOf(setup)).toContain(NO_SUCH_TAB_TEXT);
    await setup.mockInput.typeText("/tab banana");
    setup.mockInput.pressEnter();
    expect(await frameOf(setup)).toContain(TAB_USAGE_TEXT);
    expect(tabs.tabs()).toHaveLength(2);
  } finally {
    await setup.dispose();
  }
});

test("/tab new opens a tab, and /tab close on an idle tab closes it", async () => {
  const { setup, tabs } = await mount();
  try {
    await setup.mockInput.typeText("/tab new");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(tabs.tabs()).toHaveLength(2);
    await setup.mockInput.typeText("/tab close");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(tabs.tabs()).toHaveLength(1);
  } finally {
    await setup.dispose();
  }
});

test("/tabs lists the tabs, and Enter on a row shows that tab", async () => {
  const { setup, tabs } = await mount();
  try {
    await press(setup, [alt("t")]);
    await press(setup, [alt("p")]);
    await setup.mockInput.typeText("/tabs");
    setup.mockInput.pressEnter();
    const listed = await frameOf(setup);
    expect(listed).toContain("1 New");
    expect(listed).toContain("2 New");
    // The list starts on row 1. Down moves to row 2, and Enter shows that tab.
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(tabs.activeIndex()).toBe(1);
    expect(await frameOf(setup)).toContain("> 2 New");
  } finally {
    await setup.dispose();
  }
});

test("closing a running tab asks first: the default is No, Escape keeps the tab, and Yes cancels it", async () => {
  const { setup, tabs, counts } = await mount();
  try {
    await sendIn(setup, tabs, "hello");
    await press(setup, [alt("t")]);
    await press(setup, [alt("p")]);
    await press(setup, [alt("w")]);
    let frame = await frameOf(setup);
    expect(frame).toContain("Close this tab?");
    expect(frame).toContain("> No");
    expect(frame).toContain("  Yes");
    // Escape is No: the dialog closes and the tab keeps its turn.
    await pressEscape(setup);
    expect(tabs.tabs()).toHaveLength(2);
    expect(await frameOf(setup)).not.toContain("Close this tab?");
    // Enter on the default button is No.
    await press(setup, [alt("w")]);
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(tabs.tabs()).toHaveLength(2);
    expect(counts.cancels).toBe(0);
    // Tab moves to Yes, and Enter on Yes cancels the turn and closes the tab.
    await press(setup, [alt("w")]);
    await press(setup, [TAB]);
    frame = await frameOf(setup);
    expect(frame).toContain("> Yes");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => tabs.tabs().length === 1);
    expect(counts.cancels).toBe(1);
    expect(tabs.tabs()[0].session.running).toBe(false);
  } finally {
    await setup.dispose();
  }
});

test("a ninth tab is refused with the limit notice", async () => {
  const { setup, tabs } = await mount();
  try {
    for (let i = 0; i < 7; i += 1) await press(setup, [alt("t")]);
    expect(tabs.tabs()).toHaveLength(8);
    await press(setup, [alt("t")]);
    expect(tabs.tabs()).toHaveLength(8);
    expect(await frameOf(setup)).toContain("Tab limit reached (8)");
  } finally {
    await setup.dispose();
  }
});

test("a fourth concurrent send is refused, and the three running turns keep running", async () => {
  const { setup, tabs } = await mount();
  try {
    for (let i = 1; i <= 3; i += 1) {
      await sendIn(setup, tabs, `turn ${i}`);
      await press(setup, [alt("t")]);
    }
    expect(tabs.tabs().filter((tab) => tab.session.running)).toHaveLength(3);
    await setup.mockInput.typeText("turn 4");
    setup.mockInput.pressEnter();
    const frame = await frameOf(setup);
    expect(frame).toContain("Too many turns are running. Wait for one to end.");
    expect(tabs.tabs().filter((tab) => tab.session.running)).toHaveLength(3);
  } finally {
    await setup.dispose();
  }
});
