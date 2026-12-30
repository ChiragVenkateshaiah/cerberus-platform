// The left sidebar and the bottom status line (ADR 0050 D2, slice 21.22c T2). The leader b toggle, the leader 1 to 9
// jump, the empty and narrow states, and the status line at several widths. A fake session records the sends.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, createTabSet, type Api, type HistoryPage, type SessionSummary } from "console-client-core";
import { App } from "./app";
import { SIDEBAR_COLUMNS, SIDEBAR_TEXT_COLUMNS } from "./sidebar";
import { Footer } from "./status";
import type { ConsoleSession } from "./session";

const CTRL_L = "\u000c";
const ESCAPE = "\u001B";
const ID1 = "a".repeat(32);
const ID2 = "b".repeat(32);
const HINT_SIDEBAR = "b  show or hide the sidebar";
const RECORDED = "Recorded data";

function summary(id: string, title: string): SessionSummary {
  return { session_id: id, model: "m-a", created: 1, turns: 2, busy: false, title, preview: "" };
}

function page(id: string): HistoryPage {
  return { ok: true, session_id: id, model: "m-a", created: 1, busy: false, offset: 0, total: 1, items: [{ kind: "user", turn: 1, text: "hi" }] };
}

/** A screen with a tab set. The first tab is the store the test holds; a jump opens a new tab. */
async function mount(width: number, sessions: SessionSummary[] = []) {
  const sent: string[] = [];
  const session = {
    running: false,
    sent,
    async send(text: string, onAccept?: () => void) {
      sent.push(text);
      onAccept?.();
    },
    async cancel() {},
    setModel() {},
  };
  const store = createConsoleStore();
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session: session as ConsoleSession } : { store: createConsoleStore(), session: { ...session } as ConsoleSession }),
  });
  if (sessions.length > 0) store.dispatch({ type: "sessions/loaded", sessions });
  const api = { getHistory: async (id: string) => page(id) } as Partial<Api> as Api;
  const setup = await testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={api} onQuit={() => {}} />,
    { width, height: 30, exitOnCtrlC: false },
  );
  return { setup, tabs, sent, store };
}

async function frameOf(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

async function escape(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<void> {
  await setup.mockInput.pressKeys([ESCAPE]);
  await Bun.sleep(50);
  await setup.renderOnce();
}

test("leader b hides and shows the sidebar at 120 columns, and the status line stays", async () => {
  const { setup } = await mount(120);
  try {
    expect(await frameOf(setup)).toContain(RECORDED);
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["b"]);
    let frame = await frameOf(setup);
    expect(frame).not.toContain(RECORDED);
    expect(frame).toContain("status: idle");
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["b"]);
    expect(await frameOf(setup)).toContain(RECORDED);
  } finally {
    await setup.dispose();
  }
});

test("the sidebar is absent below 120 columns, and leader b changes nothing else", async () => {
  const { setup } = await mount(100);
  try {
    expect(await frameOf(setup)).not.toContain(RECORDED);
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["b"]);
    const frame = await frameOf(setup);
    expect(frame).not.toContain(RECORDED);
    expect(frame).toContain("status: idle");
    expect(frame).toContain("FAKE MODEL - synthetic text only");
  } finally {
    await setup.dispose();
  }
});

test("the sidebar numbers the sessions and marks the open one with the shared glyph", async () => {
  const { setup, store } = await mount(120, [summary(ID1, "First incident"), summary(ID2, "Second incident")]);
  try {
    store.dispatch({ type: "session/created", id: ID2, model: "m-a" });
    const frame = await frameOf(setup);
    expect(frame).toContain("  1 First incident");
    expect(frame).toContain("> 2 Second incident");
  } finally {
    await setup.dispose();
  }
});

test("the sidebar shows the empty state with the next key when no session is listed", async () => {
  const { setup } = await mount(120);
  try {
    expect(await frameOf(setup)).toContain("No sessions. Ctrl+G: new.");
  } finally {
    await setup.dispose();
  }
});

test("leader 1 opens the first session in a tab, and the composer keeps the focus", async () => {
  const { setup, tabs, sent } = await mount(120, [summary(ID1, "First incident"), summary(ID2, "Second incident")]);
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["1"]);
    await Bun.sleep(30);
    await setup.renderOnce();
    expect(tabs.tabs().length).toBe(2);
    expect(tabs.active().store.state.session.id).toBe(ID1);
    // No panel opened: typed text and Enter go to the composer, and the turn is sent.
    await setup.mockInput.typeText("hi");
    setup.mockInput.pressEnter();
    await Bun.sleep(30);
    await setup.renderOnce();
    expect(sent).toEqual(["hi"]);
  } finally {
    await setup.dispose();
  }
});

test("leader 2 with one listed session shows 'no session 2' and opens nothing", async () => {
  const { setup, tabs } = await mount(120, [summary(ID1, "First incident")]);
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["2"]);
    const frame = await frameOf(setup);
    expect(frame).toContain("no session 2");
    expect(tabs.tabs().length).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("leader 1 with an empty list shows 'no session 1' and opens nothing", async () => {
  const { setup, tabs } = await mount(120);
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["1"]);
    expect(await frameOf(setup)).toContain("no session 1");
    expect(tabs.tabs().length).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("Escape after the leader closes the hint and keeps the sidebar as it was", async () => {
  const { setup, sent } = await mount(120);
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    expect(await frameOf(setup)).toContain(HINT_SIDEBAR);
    await escape(setup);
    const frame = await frameOf(setup);
    expect(frame).not.toContain(HINT_SIDEBAR);
    expect(frame).toContain(RECORDED);
    expect(sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("a digit typed without the leader is text, not a jump", async () => {
  const { setup, tabs, sent } = await mount(120, [summary(ID1, "First incident")]);
  try {
    await setup.mockInput.typeText("1");
    await setup.renderOnce();
    expect(tabs.tabs().length).toBe(1);
    setup.mockInput.pressEnter();
    await Bun.sleep(30);
    expect(sent).toEqual(["1"]);
  } finally {
    await setup.dispose();
  }
});

test("the status line is one row at each width, cut to the width, and holds the meters at 140", async () => {
  const store = createConsoleStore();
  for (const width of [40, 80, 120, 140]) {
    const setup = await testRender(() => <Footer state={store.state} />, { width, height: 6 });
    try {
      await setup.renderOnce();
      const rows = setup.captureCharFrame().split("\n");
      const status = rows.filter((row) => row.includes("status: idle"));
      expect(status.length).toBe(1);
      expect(status[0].trimEnd().length).toBeLessThanOrEqual(width);
      // The line is one row: the next row is the error line, and no wrapped text follows it.
      const at = rows.indexOf(status[0]);
      expect(rows[at + 1]?.trimEnd().startsWith("error:")).toBe(true);
      if (width === 140) {
        expect(status[0]).toContain("mode: fake");
        expect(status[0]).toContain("model cost:");
        expect(status[0]).toContain("context: no turn yet");
        expect(status[0]).toContain("conn: loopback");
      }
    } finally {
      await setup.dispose();
    }
  }
});

test("the sidebar column constants leave room for the text and the border", () => {
  expect(SIDEBAR_COLUMNS).toBe(28);
  expect(SIDEBAR_TEXT_COLUMNS).toBe(26);
});
