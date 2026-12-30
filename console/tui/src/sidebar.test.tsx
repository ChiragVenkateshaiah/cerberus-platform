// The left sidebar and the bottom status line (ADR 0050 D2, slice 21.22c T2). The leader b toggle, the leader 1 to 9
// jump, the empty and narrow states, and the status line at several widths. A fake session records the sends.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { ApiError, createConsoleStore, createTabSet, type Api, type HistoryPage, type SessionSummary } from "console-client-core";
import { App, RELOAD_DELAY_MS, SESSION_GONE_TEXT } from "./app";
import { SIDEBAR_COLUMNS, SIDEBAR_TEXT_COLUMNS } from "./sidebar";
import { Footer } from "./status";
import type { ConsoleSession } from "./session";

const CTRL_L = "\u000c";
const ESCAPE = "\u001B";
const ID1 = "a".repeat(32);
const ID2 = "b".repeat(32);
const HINT_SIDEBAR = "b  show or hide the sidebar";
// A leader-hint row that the start screen never shows. The start screen repeats the sidebar row, so the hint is gone
// only when this row is gone (ADR 0050 D4).
const HINT_ONLY = "c  show the focused tool block to copy by hand";
const RECORDED = "Recorded data";

function summary(id: string, title: string): SessionSummary {
  return { session_id: id, model: "m-a", created: 1, turns: 2, busy: false, title, preview: "" };
}

function page(id: string): HistoryPage {
  return { ok: true, session_id: id, model: "m-a", created: 1, busy: false, offset: 0, total: 1, items: [{ kind: "user", turn: 1, text: "hi" }] };
}

interface MountOptions {
  height?: number;
  /** The history read of a jump. Default: a one-item page. */
  history?: (id: string) => Promise<HistoryPage>;
  /** The session list read. Default: an empty list. */
  list?: () => Promise<{ ok: true; sessions: SessionSummary[] }>;
  /** Passed as the start-up list flag. The sidebar then reloads the list at a turn end. */
  sidebarList?: boolean;
}

/** A screen with a tab set. The first tab is the store the test holds; a jump opens a new tab. */
async function mount(width: number, sessions: SessionSummary[] = [], options: MountOptions = {}) {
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
  const api = {
    getHistory: options.history ?? (async (id: string) => page(id)),
    listSessions: options.list ?? (async () => ({ ok: true as const, sessions: [] })),
  } as Partial<Api> as Api;
  const setup = await testRender(
    () => (
      <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={api} onQuit={() => {}} sidebarList={options.sidebarList} />
    ),
    { width, height: options.height ?? 30, exitOnCtrlC: false },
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
    expect(frame).not.toContain(HINT_ONLY);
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

/** One turn of the shown tab, as the stream gives it: it starts, then it ends with turn_done. */
function runTurn(store: ReturnType<typeof createConsoleStore>, turn: number): void {
  store.dispatch({ type: "turn/submitted", turn, text: "hi" });
  store.dispatch({ type: "stream/event", event: { seq: 1, turn, type: "turn_started", model: "m-a" } });
}

/** The turn_done event. Each call takes its own seq: a repeated seq is a replay and is dropped. */
function endTurn(store: ReturnType<typeof createConsoleStore>, turn: number, seq: number): void {
  store.dispatch({ type: "stream/event", event: { seq, turn, type: "turn_done", text: "ok", model_calls: 1 } });
}

test("a jump to a session the server deleted closes its new tab and shows the session gone notice", async () => {
  // The server answers not_found for a deleted session (finding F-4: only not_found says gone).
  const { setup, tabs } = await mount(120, [summary(ID1, "Gone soon")], {
    history: async () => {
      throw new ApiError(404, "not_found", "server text");
    },
  });
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["1"]);
    await Bun.sleep(30);
    await setup.renderOnce();
    expect(tabs.tabs().length).toBe(1);
    expect(tabs.activeIndex()).toBe(0);
    expect(tabs.tabs().some((tab) => tab.store.state.session.id === ID1)).toBe(false);
    expect(await frameOf(setup)).toContain(SESSION_GONE_TEXT);
  } finally {
    await setup.dispose();
  }
});

test("a successful jump to a tab that is open clears the old note in that tab", async () => {
  const { setup, tabs } = await mount(120, [summary(ID1, "First"), summary(ID2, "Second")]);
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["1"]);
    await Bun.sleep(30);
    tabs.tabs()[1].store.dispatch({ type: "api/error", code: "note", text: "stale note" });
    tabs.select(0);
    await setup.renderOnce();
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["1"]);
    await setup.renderOnce();
    expect(tabs.activeIndex()).toBe(1);
    expect(tabs.tabs()[1].store.state.errors.length).toBe(0);
    expect(await frameOf(setup)).not.toContain("stale note");
  } finally {
    await setup.dispose();
  }
});

test("a jump while a turn runs in another tab leaves that run untouched", async () => {
  const { setup, tabs, store } = await mount(120, [summary(ID1, "First")]);
  try {
    runTurn(store, 1);
    await setup.renderOnce();
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["1"]);
    await Bun.sleep(30);
    await setup.renderOnce();
    expect(tabs.tabs().length).toBe(2);
    expect(tabs.activeIndex()).toBe(1);
    expect(tabs.tabs()[0].store.state.session.status).toBe("running");
    expect(tabs.tabs()[0].store.state.timeline.some((entry) => entry.kind === "user")).toBe(true);
    expect(tabs.tabs()[1].store.state.session.status).toBe("idle");
  } finally {
    await setup.dispose();
  }
});

test("the screen renders at 20 by 5 and at 1 by 1, with a jump, and nothing throws", async () => {
  for (const [width, height] of [
    [20, 5],
    [1, 1],
  ] as const) {
    const { setup } = await mount(width, [summary(ID1, "A long title that does not fit in the pane")], { height });
    try {
      await setup.renderOnce();
      expect(() => setup.captureCharFrame()).not.toThrow();
      await setup.mockInput.pressKeys([CTRL_L]);
      await setup.mockInput.pressKeys(["1"]);
      await Bun.sleep(30);
      await setup.renderOnce();
      expect(() => setup.captureCharFrame()).not.toThrow();
    } finally {
      await setup.dispose();
    }
  }
});

test("the digits 0 to 9 typed in the composer with no leader are text, and open no session", async () => {
  const { setup, tabs, sent } = await mount(120, [summary(ID1, "First incident")]);
  try {
    await setup.mockInput.typeText("0123456789");
    await setup.renderOnce();
    expect(tabs.tabs().length).toBe(1);
    setup.mockInput.pressEnter();
    await Bun.sleep(30);
    expect(sent).toEqual(["0123456789"]);
  } finally {
    await setup.dispose();
  }
});

test("the session list reloads once when a turn ends, not on every event", async () => {
  let listed = 0;
  const { setup, store } = await mount(120, [], {
    sidebarList: true,
    list: async () => {
      listed += 1;
      return { ok: true, sessions: [summary(ID1, "Made in this run")] };
    },
  });
  try {
    await Bun.sleep(30);
    const start = listed;
    store.dispatch({ type: "turn/submitted", turn: 1, text: "hi" });
    for (let seq = 1; seq <= 40; seq += 1) {
      store.dispatch({ type: "stream/event", event: { seq, turn: 1, type: "turn_started", model: "m-a" } });
    }
    await Bun.sleep(RELOAD_DELAY_MS + 50);
    expect(listed).toBe(start);
    endTurn(store, 1, 500);
    endTurn(store, 1, 501);
    await Bun.sleep(RELOAD_DELAY_MS + 100);
    expect(listed).toBe(start + 1);
    expect(await frameOf(setup)).toContain("Made in this run");
  } finally {
    await setup.dispose();
  }
});

test("a failing list call at a turn end keeps the old list and shows no error", async () => {
  let calls = 0;
  const { setup, store } = await mount(120, [], {
    sidebarList: true,
    list: async () => {
      calls += 1;
      if (calls === 1) return { ok: true, sessions: [summary(ID1, "Kept")] };
      throw new Error("down");
    },
  });
  try {
    await Bun.sleep(30);
    runTurn(store, 1);
    endTurn(store, 1, 2);
    await Bun.sleep(RELOAD_DELAY_MS + 100);
    expect(calls).toBe(2);
    expect(store.state.sessions.map((s) => s.session_id)).toEqual([ID1]);
    expect(store.state.errors.length).toBe(0);
    expect(await frameOf(setup)).toContain("Kept");
  } finally {
    await setup.dispose();
  }
});

test("a jump to a new session reloads the list once after it opens", async () => {
  let listed = 0;
  const { setup } = await mount(120, [summary(ID1, "First"), summary(ID2, "Second")], {
    sidebarList: true,
    list: async () => {
      listed += 1;
      return { ok: true, sessions: [summary(ID1, "First"), summary(ID2, "Second")] };
    },
  });
  try {
    await Bun.sleep(30);
    const start = listed;
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["2"]);
    await Bun.sleep(RELOAD_DELAY_MS + 100);
    expect(listed).toBe(start + 1);
  } finally {
    await setup.dispose();
  }
});
