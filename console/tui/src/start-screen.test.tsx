// The start screen (ADR 0050 D2 and D4, slice 21.22e T4): it shows for an empty tab, numbers the recent sessions, cuts
// the recent list first when the screen is short, reads hostile titles as text, and shows the connection problem with
// one next key. A fake session records the sends, and the store is the one the test holds.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, createTabSet, DEFAULT_KEYMAP, DEFAULT_LEADER, FOOTER_VERSION, KEY_ACTION_TEXT, type Api, type SessionSummary } from "console-client-core";
import { App } from "./app";
import { recentHint, RECENT_MIN_ROWS, START_RECENT, START_TEXT, startKeyLines, recentLine } from "./start-screen";
import type { ConsoleSession } from "./session";

const ESCAPE = "\u001B";
const TOP_LINE = "FAKE MODEL - synthetic text only";
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/;

function summary(index: number, title: string): SessionSummary {
  return { session_id: String(index).padStart(2, "0").repeat(16), model: "m-a", created: index, turns: 1, busy: false, title, preview: "" };
}

function session(): ConsoleSession {
  return {
    running: false,
    async send(_text: string, onAccept?: () => void) {
      onAccept?.();
    },
    async cancel() {},
    setModel() {},
  } as unknown as ConsoleSession;
}

async function mount(width: number, height: number, sessions: SessionSummary[] = []) {
  const store = createConsoleStore();
  if (sessions.length > 0) store.dispatch({ type: "sessions/loaded", sessions });
  const api = { getHistory: async () => ({ ok: true }), listSessions: async () => ({ ok: true, sessions: [] }) } as unknown as Api;
  const setup = await testRender(() => <App session={session()} store={store} api={api} onQuit={() => {}} />, {
    width,
    height,
    exitOnCtrlC: false,
  });
  return { setup, store };
}

async function frameOf(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

const SESSIONS = [summary(1, "Why was the run slow"), summary(2, "Check the bronze load"), summary(3, "Cost of the last week")];

test("the start screen shows for an empty tab: the version, the notice, the start line and the key hints", async () => {
  const { setup } = await mount(100, 30);
  try {
    const frame = await frameOf(setup);
    expect(frame).toContain(FOOTER_VERSION);
    expect(frame).toContain(TOP_LINE);
    expect(frame).toContain(START_TEXT);
    expect(frame).toContain("Keys");
    expect(frame).toContain(`Ctrl+K  ${KEY_ACTION_TEXT.palette}`);
    expect(frame).toContain(`Ctrl+L, then b  show or hide the sidebar`);
  } finally {
    await setup.dispose();
  }
});

test("the start screen goes away when the first turn starts", async () => {
  const { setup, store } = await mount(100, 30);
  try {
    expect(await frameOf(setup)).toContain(START_TEXT);
    store.dispatch({ type: "turn/submitted", turn: 1, text: "hello there" });
    const frame = await frameOf(setup);
    expect(frame).not.toContain(START_TEXT);
    expect(frame).toContain("hello there");
  } finally {
    await setup.dispose();
  }
});

test("the recent sessions are numbered 1 to 5, and the hint names the leader digit", async () => {
  const many = [...SESSIONS, summary(4, "Fourth title"), summary(5, "Fifth title"), summary(6, "Sixth title")];
  const { setup } = await mount(100, 30, many);
  try {
    const frame = await frameOf(setup);
    expect(frame).toContain(recentLine(SESSIONS[0], 0));
    expect(frame).toContain("2  Check the bronze load");
    expect(frame).toContain("5  Fifth title");
    expect(frame).not.toContain("Sixth title");
    expect(frame).toContain(recentHint(DEFAULT_LEADER));
    expect(START_RECENT).toBe(5);
  } finally {
    await setup.dispose();
  }
});

test("at 80 by 24 the recent list is cut first, and the start line and the keys stay", async () => {
  const { setup } = await mount(80, 24, SESSIONS);
  try {
    const frame = await frameOf(setup);
    expect(RECENT_MIN_ROWS).toBeGreaterThan(24);
    expect(frame).not.toContain("Why was the run slow");
    expect(frame).toContain(START_TEXT);
    expect(frame).toContain("Keys");
    expect(frame).toContain(`Ctrl+G  ${KEY_ACTION_TEXT.new}`);
  } finally {
    await setup.dispose();
  }
});

test("hostile session titles show as one clean line each (control bytes, ESC, 5000 characters, a newline, a look-alike)", async () => {
  const hostile = [
    summary(1, "bad\x1b[31mred\x07bell\x00nul"),
    summary(2, "x".repeat(5000)),
    summary(3, "line one\nline two"),
    summary(4, "[ok] looks done"),
  ];
  const { setup } = await mount(100, 30, hostile);
  try {
    const frame = await frameOf(setup);
    expect(CONTROL.test(frame)).toBe(false);
    expect(frame).toContain("[ok] looks done");
    expect(frame).toContain("line one line two");
  } finally {
    await setup.dispose();
  }
});

test("the key hint rows come from the keymap data, and every row is ASCII", () => {
  const lines = startKeyLines(DEFAULT_KEYMAP, DEFAULT_LEADER);
  expect(lines.length).toBe(7);
  for (const line of lines) expect(line).toMatch(/^[\x20-\x7e]*$/);
  expect(lines[0]).toBe(`Ctrl+K  ${KEY_ACTION_TEXT.palette}`);
});

test("a server problem shows one line of what is wrong and one next key", async () => {
  const { setup, store } = await mount(100, 30);
  try {
    store.dispatch({ type: "api/error", code: "network", text: "The server did not answer." });
    const frame = await frameOf(setup);
    expect(frame).toContain("The server did not answer.");
    expect(frame).toContain(`Ctrl+G  ${KEY_ACTION_TEXT.new}`);
    expect(frame).not.toContain(START_TEXT);
  } finally {
    await setup.dispose();
  }
});

test("a command notice is not a connection problem, so the start line stays", async () => {
  const { setup, store } = await mount(100, 30);
  try {
    store.dispatch({ type: "api/error", code: "command", text: "Unknown command." });
    expect(await frameOf(setup)).toContain(START_TEXT);
  } finally {
    await setup.dispose();
  }
});

test("a new tab does not show the connection problem of an old tab (each tab has its own store)", async () => {
  const tabs = createTabSet({ makeTab: () => ({ store: createConsoleStore(), session: session() }) });
  const first = tabs.tabs()[0];
  first.store.dispatch({ type: "api/error", code: "network", text: "The server did not answer." });
  expect(tabs.open()).toBeNull();
  const next = tabs.active();
  expect(next.id).not.toBe(first.id);
  const api = { getHistory: async () => ({ ok: true }), listSessions: async () => ({ ok: true, sessions: [] }) } as unknown as Api;
  const setup = await testRender(() => <App session={next.session} store={next.store} api={api} onQuit={() => {}} tabs={tabs} />, {
    width: 100,
    height: 30,
    exitOnCtrlC: false,
  });
  try {
    const frame = await frameOf(setup);
    expect(frame).toContain(START_TEXT);
    expect(frame).not.toContain("The server did not answer.");
  } finally {
    await setup.dispose();
  }
});

test("tiny sizes do not throw: 20 by 5 and 1 by 1 render a frame", async () => {
  for (const [width, height] of [
    [20, 5],
    [1, 1],
  ] as const) {
    const { setup } = await mount(width, height, SESSIONS);
    try {
      await setup.renderOnce();
      expect(typeof setup.captureCharFrame()).toBe("string");
    } finally {
      await setup.dispose();
    }
  }
});

test("Escape does not hide the start screen (no keyboard focus layer is open)", async () => {
  const { setup } = await mount(100, 30);
  try {
    await setup.mockInput.pressKeys([ESCAPE]);
    expect(await frameOf(setup)).toContain(START_TEXT);
  } finally {
    await setup.dispose();
  }
});

// One settings line (card 21.23c): it shows only when the caller passes one, and it is cleaned and cut like the rest.
async function mountWithNotice(settingsNotice: string | undefined) {
  const store = createConsoleStore();
  const api = { getHistory: async () => ({ ok: true }), listSessions: async () => ({ ok: true, sessions: [] }) } as unknown as Api;
  return testRender(() => <App session={session()} store={store} api={api} onQuit={() => {}} settingsNotice={settingsNotice} />, {
    width: 100,
    height: 30,
    exitOnCtrlC: false,
  });
}

test("a settings notice shows as one line on the start screen, and no such line shows without one", async () => {
  const setup = await mountWithNotice("Settings read from ~/.cerberus/console.json. Copy it with: cp ~/.cerberus/console.json");
  try {
    expect(await frameOf(setup)).toContain("Settings read from ~/.cerberus/console.json");
  } finally {
    await setup.dispose();
  }
  const bare = await mountWithNotice(undefined);
  try {
    expect(await frameOf(bare)).not.toContain("Settings read from");
  } finally {
    await bare.dispose();
  }
});

test("a settings notice with an escape, a control byte and a look-alike shows as clean text", async () => {
  const setup = await mountWithNotice(`bad${ESCAPE}[31m\u0007 line\nnext \uff21`);
  try {
    const frame = await frameOf(setup);
    expect(frame).not.toContain(ESCAPE);
    expect(frame).not.toMatch(CONTROL);
  } finally {
    await setup.dispose();
  }
});
