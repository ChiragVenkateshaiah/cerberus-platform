// The sessions panel (card 21.20a): the filter keys, the list keys on filtered rows, Escape order,
// the hostile titles at 80x24, and the --last start. The keys go through the real App and a fake API.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, createTabSet, type Api, type HistoryPage, type SessionSummary } from "console-client-core";
import { App } from "./app";
import type { ConsoleSession } from "./session";

const cp = (hex: string): string => String.fromCharCode(Number.parseInt(hex, 16));
const ID = (c: string) => c.repeat(32);
const row = (c: string, title: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  session_id: ID(c),
  model: "fake-model",
  created: 1,
  turns: 1,
  busy: false,
  title,
  preview: "",
  ...extra,
});
const SESSIONS = [row("a", "Why was the run slow"), row("b", "Check the bronze load"), row("c", "Cost report")];

function page(id: string): HistoryPage {
  return { ok: true, session_id: id, model: "fake-model", created: 1, busy: false, total: 0, offset: 0, items: [] };
}

async function mount(sessions: SessionSummary[], resumeLast = false, size = { width: 80, height: 24 }) {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const opened: string[] = [];
  const api = {
    listSessions: async (limit?: number) => ({ ok: true, sessions: sessions.slice(0, limit ?? 20) }),
    getHistory: async (id: string) => {
      opened.push(id);
      return page(id);
    },
  } as unknown as Api;
  // A session opened from the list gets a second tab (card 21.20k); the shown tab is read at each use.
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session: session as ConsoleSession } : { store: createConsoleStore(), session: session as ConsoleSession }),
  });
  const setup = await testRender(
    () => (
      <App
        tabs={tabs}
        session={tabs.active().session}
        store={tabs.active().store}
        api={api}
        onQuit={() => {}}
        resumeLast={resumeLast}
      />
    ),
    { width: size.width, height: size.height, exitOnCtrlC: false },
  );
  return { setup, store, tabs, opened };
}

async function frameOf(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

async function openList(
  setup: Awaited<ReturnType<typeof mount>>["setup"],
  store: Awaited<ReturnType<typeof mount>>["store"],
  sessions: SessionSummary[] = SESSIONS,
) {
  await setup.mockInput.typeText("/sessions");
  setup.mockInput.pressEnter();
  await setup.renderOnce();
  store.dispatch({ type: "sessions/loaded", sessions });
  await setup.renderOnce();
}

test("typed keys edit the filter, Backspace deletes one character, and the rows follow", async () => {
  const { setup, store } = await mount(SESSIONS);
  try {
    await openList(setup, store);
    await setup.mockInput.typeText("RUN");
    let frame = await frameOf(setup);
    expect(frame).toContain("Filter: RUN");
    expect(frame).toContain("> Why was the run slow");
    expect(frame).not.toContain("Cost report");
    setup.mockInput.pressKey("BACKSPACE");
    frame = await frameOf(setup);
    expect(frame).toContain("Filter: RU");
  } finally {
    await setup.dispose();
  }
});

test("Escape clears a non-empty filter first; the second Escape closes the panel", async () => {
  const { setup, store } = await mount(SESSIONS);
  try {
    await openList(setup, store);
    await setup.mockInput.typeText("cost");
    await escape(setup);
    let frame = await frameOf(setup);
    expect(frame).toContain("Filter:");
    expect(frame).toContain("> Why was the run slow");
    await escape(setup);
    frame = await frameOf(setup);
    expect(frame).not.toContain("Filter:");
    // Focus is back in the composer: typed text reaches the draft.
    await setup.mockInput.typeText("k");
    expect(await frameOf(setup)).toContain("> k|");
  } finally {
    await setup.dispose();
  }
});

test("Up, Down, Home and End act on the filtered rows, and Enter opens the chosen one", async () => {
  const { setup, store, tabs, opened } = await mount(SESSIONS);
  try {
    await openList(setup, store);
    // "the" matches the first two rows only, so End and Down stop on the filtered list.
    await setup.mockInput.typeText("the");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> Check the bronze load");
    setup.mockInput.pressKey("HOME");
    expect(await frameOf(setup)).toContain("> Why was the run slow");
    setup.mockInput.pressKey("END");
    expect(await frameOf(setup)).toContain("> Check the bronze load");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => tabs.active().store.state.history !== null);
    expect(opened).toEqual([ID("b")]);
    expect(tabs.active().store.state.session.id).toBe(ID("b"));
  } finally {
    await setup.dispose();
  }
});

test("Enter on an empty result selects nothing and the panel stays open", async () => {
  const { setup, store, opened } = await mount(SESSIONS);
  try {
    await openList(setup, store);
    await setup.mockInput.typeText("zzz");
    expect(await frameOf(setup)).toContain("No session matches the filter.");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(opened).toEqual([]);
    expect(await frameOf(setup)).toContain("No session matches the filter.");
  } finally {
    await setup.dispose();
  }
});

test("the filter takes at most 40 characters", async () => {
  const { setup, store } = await mount(SESSIONS);
  try {
    await openList(setup, store);
    await setup.mockInput.typeText("x".repeat(45));
    const frame = await frameOf(setup);
    expect(frame).toContain(`Filter: ${"x".repeat(40)}`);
    expect(frame).not.toContain("x".repeat(41));
  } finally {
    await setup.dispose();
  }
});

test("--last opens the newest session at start", async () => {
  const { setup, store, opened } = await mount(SESSIONS, true);
  try {
    await setup.waitFor(() => store.state.session.id === ID("a"));
    expect(opened).toEqual([ID("a")]);
  } finally {
    await setup.dispose();
  }
});

test("--last with no session shows the notice and starts an empty session", async () => {
  const { setup, store, opened } = await mount([], true);
  try {
    await setup.waitFor(() => store.state.errors.length === 1);
    const frame = await frameOf(setup);
    expect(frame).toContain("No session to resume.");
    expect(store.state.session.id).toBeNull();
    expect(opened).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

// Hostile titles (ADR 0040 D6): the same fixture the screen test uses, plus the cases the card lists.
const HOSTILE_TITLES = [
  "\x1b]52;c;SGVsbG8=\x07",
  "\x1b[2J\x1b[31mred",
  cp("202E") + "evil" + cp("202C"),
  "z" + cp("200B") + "w" + cp("200D") + "x" + cp("2060") + "y" + cp("FEFF") + "z",
  "\u0000nul\u0001",
  cp("05D0") + cp("05D1") + " rtl",
  "<img src=x onerror=alert(1)>",
  "<script>alert(1)</script>",
  "",
  "q".repeat(10_000),
];
const PRINTABLE = /^[\x20-\x7e\n]*$/;
const FORBIDDEN = new RegExp(
  "[\\x00-\\x09\\x0b-\\x1f\\x7f-\\x9f" +
    ["061C", "200B-200F", "202A-202E", "2028-2029", "2060-2069", "FEFF"]
      .map((range) => range.split("-").map((hex) => cp(hex)).join("-"))
      .join("") +
    "]",
);

test("hostile titles show as one line of printable text at 80x24", async () => {
  const sessions = HOSTILE_TITLES.map((title, i) => row(String(i), title));
  const { setup, store } = await mount(sessions);
  try {
    await openList(setup, store, sessions);
    const frame = await frameOf(setup);
    expect(frame).not.toMatch(FORBIDDEN);
    // The markup is text: the script tag shows as its characters.
    expect(frame).toContain("<script>alert(1)</script>");
    expect(frame).toContain("<img src=x onerror=alert(1)>");
    expect(frame).toContain("(no message yet)");
    // The 10,000-character title is cut to one row of the screen.
    const cut = frame.split("\n").filter((line) => line.includes("qqqq"));
    expect(cut).toHaveLength(1);
    // The fixed glyph of the box bar is not server text, so it is removed before the check.
    for (const span of setup.captureSpans().lines.flatMap((line) => line.spans.map((piece) => piece.text))) {
      expect(span.replaceAll(cp("2502"), "")).toMatch(PRINTABLE);
    }
  } finally {
    await setup.dispose();
  }
});

test("the footer shows the model label, else the raw id", async () => {
  const { setup, store } = await mount(SESSIONS);
  try {
    store.dispatch({ type: "models/loaded", models: [{ id: "m-a", label: "Model A", eval_status: "fixture ok" }] });
    store.dispatch({ type: "session/opened", id: ID("a"), model: "m-a", turn: 1 });
    expect(await frameOf(setup)).toContain("model: Model A");
    store.dispatch({ type: "session/opened", id: ID("b"), model: "m-zz", turn: 0 });
    expect(await frameOf(setup)).toContain("model: m-zz");
  } finally {
    await setup.dispose();
  }
});
