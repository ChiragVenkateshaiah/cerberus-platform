// The `@` completion menu of the composer (card 21.20f, slice S3): the keys, the filter, the loading and empty
// states, the Escape order with a running turn, the two tabs, the chips of a sent turn and a refused turn.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { ApiError, createConsoleStore, createTabSet, type Api, type SessionSummary } from "console-client-core";
import { App } from "./app";
import { REF_LOADING_TEXT, REF_NO_MATCH_TEXT, REF_NO_SESSION_TEXT } from "./ref-menu";
import { createConsoleSession, type ConsoleSession } from "./session";

const ESCAPE = "\u001B";

/** A 32-digit id, so the id is a valid session id. */
function sid(n: number): string {
  return String(n).padStart(32, "0");
}

function listed(n: number, title: string): SessionSummary {
  return { session_id: sid(n), title, preview: "", turns: 1, model: "fake", busy: false, created: 1 };
}

/** A session stand-in that records the sends and the cancels. */
function fakeSession(running = false) {
  const fake = {
    running,
    sent: [] as string[],
    cancels: 0,
    async send(text: string) {
      fake.sent.push(text);
    },
    async cancel() {
      fake.cancels += 1;
    },
    setModel() {},
  };
  return fake;
}

/** A fake API. The list call answers with `list`, or never answers when `list` is "pending". */
function fakeApi(list: SessionSummary[] | "pending") {
  return {
    listSessions: () => (list === "pending" ? new Promise<never>(() => {}) : Promise.resolve({ sessions: list })),
  } as unknown as Api;
}

async function mount(api: Api, options: { running?: boolean; sessions?: SessionSummary[] } = {}) {
  const session = fakeSession(options.running ?? false);
  const store = createConsoleStore();
  if (options.sessions !== undefined) store.dispatch({ type: "sessions/loaded", sessions: options.sessions });
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={api} onQuit={() => {}} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  return { setup, session, store };
}

type Mounted = Awaited<ReturnType<typeof mount>>;

async function frameOf(setup: Mounted["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Mounted["setup"]): Promise<void> {
  await setup.mockInput.pressKeys([ESCAPE]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

const THREE = [listed(1, "alpha"), listed(2, "beta"), listed(3, "gamma")];

test("typing @ opens the menu with the loaded sessions, the first row marked", async () => {
  const { setup } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("@");
    const frame = await frameOf(setup);
    expect(frame).toContain("> alpha  1 turn  00000000");
    expect(frame).toContain("  beta  1 turn");
    expect(frame).toContain("  gamma  1 turn");
  } finally {
    await setup.dispose();
  }
});

test("Down and Up move the mark, and it stops at both ends", async () => {
  const { setup } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("@");
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> alpha");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> beta");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> gamma");
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> beta");
  } finally {
    await setup.dispose();
  }
});

test("Home and End move the mark to the first and the last row", async () => {
  const { setup } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("@");
    setup.mockInput.pressKey("END");
    expect(await frameOf(setup)).toContain("> gamma");
    setup.mockInput.pressKey("HOME");
    expect(await frameOf(setup)).toContain("> alpha");
  } finally {
    await setup.dispose();
  }
});

test("Enter inserts the marked session as a ref, closes the menu, and does not send", async () => {
  const { setup, session } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("@");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    const frame = await frameOf(setup);
    expect(frame).toContain(`> @run:${sid(2)} |`);
    expect(frame).not.toContain("> beta");
    expect(session.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("Tab inserts the marked session as a ref, closes the menu, and keeps the composer focus", async () => {
  const { setup } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("@");
    setup.mockInput.pressTab();
    await setup.mockInput.typeText("why");
    const frame = await frameOf(setup);
    expect(frame).toContain(`> @run:${sid(1)} why|`);
  } finally {
    await setup.dispose();
  }
});

test("Escape closes the menu and keeps the draft, and typing in the same token does not reopen it", async () => {
  const { setup, session } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("hi @");
    expect(await frameOf(setup)).toContain("> alpha");
    await escape(setup);
    const closed = await frameOf(setup);
    expect(closed).not.toContain("> alpha");
    expect(closed).toContain("> hi @|");
    await setup.mockInput.typeText("x");
    expect(await frameOf(setup)).toContain("> hi @x|");
    expect(session.cancels).toBe(0);
  } finally {
    await setup.dispose();
  }
});

test("with a running turn, the first Escape closes the menu and the second Escape cancels the turn", async () => {
  const { setup, session } = await mount(fakeApi([]), { running: true, sessions: THREE });
  try {
    await setup.mockInput.typeText("@");
    await escape(setup);
    expect(session.cancels).toBe(0);
    expect(await frameOf(setup)).toContain("> @|");
    await escape(setup);
    expect(session.cancels).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("typing after @ filters the rows by the title", async () => {
  const { setup } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("@ga");
    const frame = await frameOf(setup);
    expect(frame).toContain("> gamma");
    expect(frame).not.toContain("alpha");
    expect(frame).not.toContain("beta");
  } finally {
    await setup.dispose();
  }
});

test("a filter with no match shows the no-match text, and Enter sends the draft", async () => {
  const { setup, session } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("@zzz");
    expect(await frameOf(setup)).toContain(REF_NO_MATCH_TEXT);
    setup.mockInput.pressEnter();
    await frameOf(setup);
    expect(session.sent).toEqual(["@zzz"]);
  } finally {
    await setup.dispose();
  }
});

test("hi @team with no match: Enter sends the draft, the menu takes no key", async () => {
  const { setup, session } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("hi @team");
    expect(await frameOf(setup)).toContain(REF_NO_MATCH_TEXT);
    setup.mockInput.pressEnter();
    await frameOf(setup);
    expect(session.sent).toEqual(["hi @team"]);
  } finally {
    await setup.dispose();
  }
});

test("a full ref typed by hand with no match: Enter sends it unchanged", async () => {
  const { setup, session } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText(`see @run:${sid(9)}`);
    setup.mockInput.pressEnter();
    await frameOf(setup);
    expect(session.sent).toEqual([`see @run:${sid(9)}`]);
  } finally {
    await setup.dispose();
  }
});

test("a complete ref does not open the menu, so a session titled with that id is not swapped in", async () => {
  // Session 1 has the id of session 7 in its title. Typing the ref of session 7 must not offer session 1.
  const titled = [listed(1, `check @run:${sid(7)}`)];
  const { setup, session } = await mount(fakeApi([]), { sessions: titled });
  try {
    await setup.mockInput.typeText(`see @run:${sid(7)}`);
    const frame = await frameOf(setup);
    expect(frame).not.toContain("check @run:");
    setup.mockInput.pressEnter();
    await frameOf(setup);
    expect(session.sent).toEqual([`see @run:${sid(7)}`]);
  } finally {
    await setup.dispose();
  }
});

test("with no session loaded, the menu loads the list and shows the loading text, then the empty text", async () => {
  const pending = await mount(fakeApi("pending"));
  try {
    await pending.setup.mockInput.typeText("@");
    await pending.setup.waitFor(() => pending.setup.captureCharFrame().includes(REF_LOADING_TEXT));
  } finally {
    await pending.setup.dispose();
  }
  const empty = await mount(fakeApi([]));
  try {
    await empty.setup.mockInput.typeText("@");
    await empty.setup.waitFor(() => empty.setup.captureCharFrame().includes(REF_NO_SESSION_TEXT));
  } finally {
    await empty.setup.dispose();
  }
});

test("the menu closes when the caret leaves the token", async () => {
  const { setup } = await mount(fakeApi([]), { sessions: THREE });
  try {
    await setup.mockInput.typeText("@");
    expect(await frameOf(setup)).toContain("> alpha");
    setup.mockInput.pressArrow("left");
    expect(await frameOf(setup)).not.toContain("> alpha");
  } finally {
    await setup.dispose();
  }
});

test("the menu lists the sessions of the shown tab only", async () => {
  const stores = [createConsoleStore(), createConsoleStore()];
  stores[0]?.dispatch({ type: "sessions/loaded", sessions: [listed(1, "alpha")] });
  stores[1]?.dispatch({ type: "sessions/loaded", sessions: [listed(2, "omega")] });
  const session = fakeSession();
  const tabs = createTabSet({ makeTab: (id) => ({ store: stores[id] ?? createConsoleStore(), session: session as ConsoleSession }) });
  tabs.open();
  const setup = await testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={fakeApi([])} onQuit={() => {}} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  try {
    tabs.select(1);
    await setup.mockInput.typeText("@");
    let frame = await frameOf(setup);
    expect(frame).toContain("> omega");
    expect(frame).not.toContain("alpha");
    setup.mockInput.pressEnter();
    tabs.select(0);
    await setup.mockInput.typeText("@");
    frame = await frameOf(setup);
    expect(frame).toContain("> alpha");
    expect(frame).not.toContain("omega");
  } finally {
    await setup.dispose();
  }
});

test("a sent turn shows the chip of each accepted ref and the resolved line under the user text", async () => {
  const api = {
    async createSession() {
      return { session_id: sid(9), model: "fake" };
    },
    async createTurn() {
      return { ok: true, turn: 1, refs: [{ ref: `${sid(4)}#2`, line: "step 2 of the run" }] };
    },
    async streamEvents() {
      return new Promise<void>(() => {});
    },
  } as unknown as Api;
  const store = createConsoleStore();
  const session = createConsoleSession({ api, store, sleep: async () => {} });
  const setup = await testRender(
    () => <App session={session} store={store} api={api} onQuit={() => {}} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  try {
    await setup.mockInput.typeText(`@run:${sid(4)}#2 why`);
    setup.mockInput.pressEnter();
    await setup.waitFor(() => setup.captureCharFrame().includes("step 2 of the run"));
    const frame = await frameOf(setup);
    expect(frame).toContain("@run:00000000#2");
    expect(frame).toContain("step 2 of the run");
  } finally {
    await setup.dispose();
  }
});

test("a refused turn (bad_ref) keeps the draft and shows the fixed error text", async () => {
  const api = {
    async createSession() {
      return { session_id: sid(9), model: "fake" };
    },
    async createTurn() {
      throw new ApiError(422, "bad_ref", "server text that is never shown");
    },
  } as unknown as Api;
  const store = createConsoleStore();
  const session = createConsoleSession({ api, store, sleep: async () => {} });
  const setup = await testRender(
    () => <App session={session} store={store} api={api} onQuit={() => {}} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  try {
    await setup.mockInput.typeText("hi");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => setup.captureCharFrame().includes("could not be resolved"));
    const frame = await frameOf(setup);
    expect(frame).toContain("> hi|");
    expect(frame).not.toContain("server text that is never shown");
  } finally {
    await setup.dispose();
  }
});
