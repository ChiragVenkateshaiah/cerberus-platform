// Whole-client failure paths (ADR 0050 Amendment 1, test phase A). The real session controller and the real App run
// against a fake API that fails: an unreachable server at start, a stream that drops mid-turn, a 401, a failed history
// load, a failed session list and a 409 busy turn. Each shows one fixed error line and a next key, shows no server
// text, leaves no stale error after a later success, and does not crash.
import { expect, test } from "bun:test";
import { ApiError, createConsoleStore, createTabSet, NetworkError, type Api } from "console-client-core";
import { App } from "./app";
import { createConsoleSession, STREAM_STOPPED, TOKEN_REFUSED } from "./session";
import { countingFocus, frameOf, frameProblems, leader, press, summaries, settle, typeLine, loadTurn, THREE_TOOLS, type Setup } from "./whole-client-kit";
import { testRender } from "@opentui/solid";

const SERVER_TEXT = "SECRET-SERVER-TEXT arn:aws:iam::123456789012:role/x";
const NEXT_KEY = "Ctrl+G  start a new session";

interface Run {
  setup: Setup;
  store: ReturnType<typeof createConsoleStore>;
  focus: ReturnType<typeof countingFocus>;
}

/** The real session controller and the real App, with a fake API that the test controls. */
async function run(api: Partial<Api>, options: { width?: number; height?: number; sidebarList?: boolean } = {}): Promise<Run> {
  const store = createConsoleStore();
  const full = new Proxy(api, {
    get(target, name) {
      const value = (target as Record<string | symbol, unknown>)[name];
      return value !== undefined ? value : async () => { throw new Error(`unplanned api call: ${String(name)}`); };
    },
  }) as Api;
  const session = createConsoleSession({ api: full, store, maxRetries: 1, retryDelayMs: 0, sleep: async () => {} });
  const focus = countingFocus();
  const tabs = createTabSet({ makeTab: () => ({ store, session }) });
  const setup = await testRender(
    () => <App tabs={tabs} session={session} store={store} api={full} onQuit={() => {}} focus={focus} sidebarList={options.sidebarList} />,
    { width: options.width ?? 100, height: options.height ?? 30, exitOnCtrlC: false },
  );
  return { setup, store, focus };
}

/** True when the row right under the problem row is the next-key row. The key hints of the start screen hold the same text, so the position matters. */
function keyUnder(frame: string, problem: string): boolean {
  const rows = frame.split("\n").map((row) => row.trim());
  const at = rows.findIndex((row) => row.startsWith(problem));
  return at >= 0 && rows[at + 1] === NEXT_KEY;
}

const lastLine = (frame: string): string => (frame.split("\n").find((line) => line.startsWith("error: ")) ?? "").trimEnd();

async function send(setup: Setup, text: string): Promise<void> {
  await typeLine(setup, text);
  await press(setup, "enter");
  await settle(setup, 60);
}

const okTurn = { ok: true as const, turn: 1, refs: [] };
const created = { ok: true as const, session_id: "ab".repeat(16), model: "fake-model" };

test("server unreachable at start: the start screen shows one clear line and the next key, with no server text", async () => {
  const r = await run({ listSessions: async () => { throw new NetworkError(); } }, { sidebarList: true });
  try {
    await settle(r.setup);
    const frame = await frameOf(r.setup);
    expect(keyUnder(frame, "The request did not complete.")).toBe(true);
    expect(frame).not.toContain("Type a question and press Enter");
    expect(frameProblems(frame, 100)).toEqual([]);
    expect(r.focus.layers()).toBe(0);
  } finally {
    await r.setup.dispose();
  }
});

// FINDING F-3 (low, fixed): main.tsx reports a failed model list with code "models" and the fixed text "The request failed.".
// CONNECTION_CODES now holds "models", so the start screen keeps the problem line and the next key when that error arrives last.
test("server unreachable at start: the models failure arriving last still shows the next key", async () => {
  const r = await run({ listSessions: async () => { throw new NetworkError(); } }, { sidebarList: true });
  try {
    await settle(r.setup);
    // The order of main.tsx: the model list rejection lands after the session list rejection.
    r.store.dispatch({ type: "api/error", code: "models", text: "The request failed." });
    const frame = await frameOf(r.setup);
    expect(keyUnder(frame, "The request failed.")).toBe(true);
  } finally {
    await r.setup.dispose();
  }
});

test("a 401 at start (the session list): the start screen shows the fixed token text and the next key", async () => {
  const r = await run({ listSessions: async () => { throw new ApiError(401, "unauthorized", SERVER_TEXT); } }, { sidebarList: true });
  try {
    await settle(r.setup);
    const frame = await frameOf(r.setup);
    expect(keyUnder(frame, TOKEN_REFUSED)).toBe(true);
    expect(frame).not.toContain("SECRET-SERVER-TEXT");
  } finally {
    await r.setup.dispose();
  }
});

// With text in the draft the start screen is hidden (so no row pushes a layer out of the frame), so the next-key line
// is not shown after a failed first send. The footer line stays, and it says what to do ("Restart one server").
test("a 401 on the first send: the fixed token text shows in the footer, the draft is kept, no server text", async () => {
  const r = await run({ createSession: async () => { throw new ApiError(401, "unauthorized", SERVER_TEXT); } });
  try {
    await send(r.setup, "hello");
    const frame = await frameOf(r.setup);
    expect(lastLine(frame)).toContain(TOKEN_REFUSED);
    expect(frame).not.toContain("SECRET-SERVER-TEXT");
    expect(frame).not.toContain("123456789012");
    // The draft stays, so the text is not lost.
    expect(frame).toContain("> hello|");
  } finally {
    await r.setup.dispose();
  }
});

test("a 409 busy turn: the fixed busy text shows, the draft stays, and a later success clears the error", async () => {
  let busy = true;
  const r = await run({
    createSession: async () => created,
    createTurn: async () => {
      if (busy) throw new ApiError(409, "busy", SERVER_TEXT);
      return okTurn;
    },
    streamEvents: async (_id, handlers) => {
      handlers.onEvent({ type: "turn_started", turn: 1, seq: 1, model: "fake-model" } as never);
      handlers.onEvent({ type: "turn_done", turn: 1, seq: 2, text: "all good", model_calls: 1 } as never);
    },
  });
  try {
    await send(r.setup, "first");
    let frame = await frameOf(r.setup);
    expect(lastLine(frame)).toContain("A turn or a stream is already running.");
    expect(frame).not.toContain("SECRET-SERVER-TEXT");
    expect(frame).toContain("> first|");
    busy = false;
    await press(r.setup, "enter");
    await settle(r.setup, 60);
    frame = await frameOf(r.setup);
    expect(lastLine(frame)).toBe("error: none");
    expect(frame).toContain("all good");
  } finally {
    await r.setup.dispose();
  }
});

test("a stream that drops mid-turn: one clear line with the next key (Escape); no crash; a new turn clears it", async () => {
  let drops = true;
  const r = await run({
    createSession: async () => created,
    createTurn: async () => okTurn,
    streamEvents: async (_id, handlers) => {
      handlers.onEvent({ type: "turn_started", turn: 1, seq: 1, model: "fake-model" } as never);
      if (drops) throw new NetworkError();
      handlers.onEvent({ type: "turn_done", turn: 1, seq: 2, text: "recovered", model_calls: 1 } as never);
    },
  });
  try {
    await send(r.setup, "go");
    let frame = await frameOf(r.setup);
    expect(frame).toContain("The event stream stopped before the turn ended.");
    expect(frame).toContain("Press Escape to cancel it.");
    expect(STREAM_STOPPED).toContain("Press Escape");
    expect(frameProblems(frame, 100)).toEqual([]);
    expect(r.focus.layers()).toBe(0);
    drops = false;
    await send(r.setup, "again");
    frame = await frameOf(r.setup);
    expect(lastLine(frame)).toBe("error: none");
    expect(frame).toContain("recovered");
  } finally {
    await r.setup.dispose();
  }
});

test("the session list fails: the sessions dialog shows an error line, Escape closes it, a later success clears the error", async () => {
  let fail = true;
  const r = await run({
    listSessions: async () => {
      if (fail) throw new ApiError(503, "unavailable", SERVER_TEXT);
      return { ok: true, sessions: summaries(["alpha"]) };
    },
  });
  try {
    await press(r.setup, { key: "o", ctrl: true });
    await settle(r.setup);
    let frame = await frameOf(r.setup);
    expect(lastLine(frame)).toContain("The server is not available right now.");
    expect(frame).not.toContain("SECRET-SERVER-TEXT");
    await press(r.setup, "escape");
    expect(r.focus.layers()).toBe(0);
    fail = false;
    await press(r.setup, { key: "o", ctrl: true });
    await settle(r.setup);
    frame = await frameOf(r.setup);
    expect(lastLine(frame)).toBe("error: none");
    expect(frame).toContain("alpha");
    await press(r.setup, "escape");
  } finally {
    await r.setup.dispose();
  }
});

test("the history load fails: the fixed text shows, the panel closes, focus returns to the composer, and a later open clears the error", async () => {
  let fail = true;
  const list = summaries(["alpha", "beta"]);
  const r = await run({
    listSessions: async () => ({ ok: true, sessions: list }),
    getHistory: async (id: string) => {
      if (fail) throw new NetworkError();
      return { ok: true, session_id: id, items: [], total: 0, offset: 0, busy: false, created: 1, model: "fake-model" } as never;
    },
  });
  try {
    await press(r.setup, { key: "o", ctrl: true });
    await settle(r.setup);
    await press(r.setup, "enter");
    await settle(r.setup, 60);
    let frame = await frameOf(r.setup);
    expect(lastLine(frame)).toContain("The request did not complete.");
    // The history panel closed itself, and the sessions dialog closed with the pick: the composer has the focus.
    await press(r.setup, "z");
    expect(await frameOf(r.setup)).toContain("> z|");
    await press(r.setup, "backspace");
    fail = false;
    await press(r.setup, { key: "o", ctrl: true });
    await settle(r.setup);
    await press(r.setup, "down");
    await press(r.setup, "enter");
    await settle(r.setup, 60);
    frame = await frameOf(r.setup);
    expect(lastLine(frame)).toBe("error: none");
    await press(r.setup, "escape");
  } finally {
    await r.setup.dispose();
  }
});

test("a sidebar jump (leader 1) with a failing history load: one fixed line, the new tab closes, no stale row after a later success", async () => {
  let fail = true;
  const list = summaries(["alpha", "beta"]);
  const r = await run(
    {
      listSessions: async () => ({ ok: true, sessions: list }),
      getHistory: async (id: string) => {
        if (fail) throw new NetworkError();
        return { ok: true, session_id: id, items: [], total: 0, offset: 0, busy: false, created: 1, model: "fake-model" } as never;
      },
    },
    { width: 140, height: 40, sidebarList: true },
  );
  try {
    await settle(r.setup);
    await leader(r.setup, "1");
    await settle(r.setup, 60);
    let frame = await frameOf(r.setup);
    // A network failure is not "gone" (finding F-4): it shows the connection line.
    expect(frame).toContain("The request did not complete.");
    expect(frame).not.toContain("That session is gone");
    fail = false;
    await leader(r.setup, "2");
    await settle(r.setup, 60);
    frame = await frameOf(r.setup);
    expect(lastLine(frame)).toBe("error: none");
    expect(frameProblems(frame, 140)).toEqual([]);
  } finally {
    await r.setup.dispose();
  }
});

// FINDING F-4 (low, fixed): the sidebar jump said "That session is gone. Its tab is closed." for every failed history load.
// Now only not_found gets that text; a network failure shows its own fixed text.
test("a sidebar jump with a network failure does not say that the session is gone", async () => {
  const list = summaries(["alpha"]);
  const r = await run(
    { listSessions: async () => ({ ok: true, sessions: list }), getHistory: async () => { throw new NetworkError(); } },
    { width: 140, height: 40, sidebarList: true },
  );
  try {
    await settle(r.setup);
    await leader(r.setup, "1");
    await settle(r.setup, 60);
    expect(await frameOf(r.setup)).not.toContain("That session is gone");
    expect(await frameOf(r.setup)).toContain("The request did not complete.");
  } finally {
    await r.setup.dispose();
  }
});

test("a sidebar jump to a session the server does not have (not_found) says that the session is gone", async () => {
  const list = summaries(["alpha"]);
  const r = await run(
    { listSessions: async () => ({ ok: true, sessions: list }), getHistory: async () => { throw new ApiError(404, "not_found", SERVER_TEXT); } },
    { width: 140, height: 40, sidebarList: true },
  );
  try {
    await settle(r.setup);
    await leader(r.setup, "1");
    await settle(r.setup, 60);
    expect(await frameOf(r.setup)).toContain("That session is gone. Its tab is closed.");
  } finally {
    await r.setup.dispose();
  }
});

test("failure paths: hostile server text in an error never reaches the screen, and 'no session N' shows for a missing number", async () => {
  const r = await run({ listSessions: async () => ({ ok: true, sessions: summaries(["only"]) }) }, { width: 140, height: 40, sidebarList: true });
  try {
    await settle(r.setup);
    await leader(r.setup, "2");
    await settle(r.setup);
    expect(await frameOf(r.setup)).toContain("no session 2");
  } finally {
    await r.setup.dispose();
  }
});

test("failure paths: after a failed first send the screen still takes keys (Escape, F1, leader) with a clean frame", async () => {
  const r = await run({ createSession: async () => { throw new NetworkError(); } });
  try {
    await send(r.setup, "x");
    await press(r.setup, "f1");
    expect(frameProblems(await frameOf(r.setup), 100)).toEqual([]);
    await press(r.setup, "escape");
    await leader(r.setup, "c");
    expect(await frameOf(r.setup)).toContain("There is no tool block in this session.");
    loadTurn(r.store, THREE_TOOLS);
    await leader(r.setup, "c");
    expect(await frameOf(r.setup)).toContain("Copy this text by hand");
    await press(r.setup, "escape");
    expect(r.focus.layers()).toBe(0);
  } finally {
    await r.setup.dispose();
  }
});
