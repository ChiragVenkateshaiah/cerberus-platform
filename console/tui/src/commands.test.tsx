// The slash commands and their menus, driven by keys only: the slash menu, the model list, the session
// list, the delete confirm and the help dialog. A fake session and a fake API record the calls.
import { describe, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import {
  ApiError,
  COMMAND_SPECS,
  commandLine,
  createConsoleStore,
  createTabSet,
  LIVE_CONFIRM_TEXT,
  NO_RETRY_TEXT,
  NO_SESSION_EXPORT_TEXT,
  NOT_READ_SOURCE_TEXT,
  SENT_STORED_TEXT,
  TOO_LONG_TO_RETRY,
  type Api,
  type AwsView,
  type HistoryPage,
  type SessionSummary,
} from "console-client-core";
import { App } from "./app";
import {
  BUSY_TEXT,
  EXPORT_FAILED_TEXT,
  type ExportWriter,
  HELP_BODY,
  NO_SESSION_TEXT,
  UNKNOWN_TEXT,
} from "./commands";
import { PENDING_TEXT, ROW_CHARS, wrapRows } from "./ui/aws";
import type { ConsoleSession } from "./session";

const ID1 = "0123456789abcdef0123456789abcdef";
const ID2 = "fedcba9876543210fedcba9876543210";
const MODELS = [
  { id: "m-a", label: "Model A", eval_status: "fixture ok" },
  { id: "m-b", label: "Model B", eval_status: "fixture held" },
];
// Only the help body shows this line. The composer hint shows "Enter sends.", so that is not a marker.
const HELP_MARK = "/quit  quit the terminal client";
const SUMMARY_A: SessionSummary = {
  session_id: ID1,
  model: "m-a",
  created: 1,
  turns: 2,
  busy: false,
  title: "Why was the run slow",
  preview: "",
};
const SUMMARY_B: SessionSummary = {
  session_id: ID2,
  model: "m-b",
  created: 2,
  turns: 0,
  busy: false,
  title: "Check the bronze load",
  preview: "",
};
const PAGE_ONE: HistoryPage = {
  ok: true,
  session_id: ID2,
  model: "m-b",
  created: 2,
  busy: false,
  offset: 0,
  total: 1,
  items: [{ kind: "user", turn: 1, text: "hi" }],
};

function fakeSession(running: boolean) {
  const sent: string[] = [];
  const models: string[] = [];
  const fake = {
    running,
    cancels: 0,
    sent,
    models,
    async send(text: string, onAccept?: () => void) {
      sent.push(text);
      onAccept?.();
    },
    async cancel() {
      fake.cancels += 1;
    },
    setModel(model: string) {
      models.push(model);
    },
  };
  return fake;
}

/** A fake API. A call that the test does not set up throws, so a test sees an unexpected call. */
function fakeApi(over: Partial<Api>): Api {
  const unused = (name: string) => async () => {
    throw new Error(`${name} was not expected`);
  };
  return {
    listModels: unused("listModels"),
    createSession: unused("createSession"),
    createTurn: unused("createTurn"),
    streamEvents: unused("streamEvents"),
    listSessions: unused("listSessions"),
    getHistory: unused("getHistory"),
    cancelTurn: unused("cancelTurn"),
    deleteSession: unused("deleteSession"),
    aws: unused("aws"),
    ...over,
  } as Api;
}

async function mount(
  api: Partial<Api> = {},
  running = false,
  size = { width: 100, height: 30 },
  writeExport?: ExportWriter,
) {
  const session = fakeSession(running);
  const store = createConsoleStore();
  store.dispatch({ type: "models/loaded", models: MODELS });
  let quits = 0;
  // A second tab, when one opens, gets its own fake session (card 21.20k).
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session: session as ConsoleSession } : { store: createConsoleStore(), session: fakeSession(false) as ConsoleSession }),
  });
  const setup = await testRender(
    () => (
      <App
        tabs={tabs}
        session={tabs.active().session}
        store={tabs.active().store}
        api={fakeApi(api)}
        writeExport={writeExport}
        onQuit={() => {
          quits += 1;
        }}
      />
    ),
    { ...size, exitOnCtrlC: false },
  );
  return { setup, session, store, tabs, quits: () => quits };
}

type Setup = Awaited<ReturnType<typeof mount>>["setup"];

async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Setup): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

/** Type a line and press Enter. */
async function command(setup: Setup, text: string): Promise<void> {
  await setup.mockInput.typeText(text);
  setup.mockInput.pressEnter();
  await setup.renderOnce();
}

describe("slash menu", () => {
  test("typing a slash and Enter opens the menu, with the marker on the first command", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/");
      const frame = await frameOf(setup);
      expect(frame).toContain("> /model");
      expect(frame).toContain("  /sessions");
      expect(frame).toContain("/help  show the keys and the commands");
      expect(frame).toContain("/status  live AWS status, asks first");
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("focus is trapped: typed text and a paste do not reach the draft, and Tab stays in the menu", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/");
      await setup.mockInput.typeText("zq");
      await setup.mockInput.pasteBracketedText("pq");
      setup.mockInput.pressTab();
      const frame = await frameOf(setup);
      expect(frame).not.toContain("zq|");
      expect(frame).not.toContain("pq|");
      expect(frame).toContain("> /model");
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Down and Up move the marker and stop at both ends", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/");
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> /sessions");
      setup.mockInput.pressArrow("up");
      setup.mockInput.pressArrow("up");
      expect(await frameOf(setup)).toContain("> /model");
    } finally {
      await setup.dispose();
    }
  });

  test("Home and End jump to the first command and to the last template", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/");
      setup.mockInput.pressKey("END");
      expect(await frameOf(setup)).toContain("> /cost-recent  recorded cost by day, totals only");
      setup.mockInput.pressKey("HOME");
      expect(await frameOf(setup)).toContain("> /model");
    } finally {
      await setup.dispose();
    }
  });

  test("Enter on /help runs the command, and the menu closes", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/");
      for (let i = 0; i < 5; i += 1) setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      const frame = await frameOf(setup);
      expect(frame).toContain(HELP_MARK);
      expect(frame).not.toContain("> /model");
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Enter on /status opens the live status confirm and closes the menu", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/");
      for (let i = 0; i < 7; i += 1) setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      const frame = await frameOf(setup);
      expect(frame).toContain(LIVE_CONFIRM_TEXT);
      expect(frame).not.toContain("> /model");
    } finally {
      await setup.dispose();
    }
  });

  test("Escape closes the menu, and focus returns to the composer", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/");
      await escape(setup);
      expect(await frameOf(setup)).not.toContain("> /model");
      await setup.mockInput.typeText("ok");
      expect(await frameOf(setup)).toContain("> ok|");
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl+C closes the menu and does not quit", async () => {
    const { setup, quits } = await mount();
    try {
      await command(setup, "/");
      setup.mockInput.pressCtrlC();
      expect(await frameOf(setup)).not.toContain("> /model");
      expect(quits()).toBe(0);
    } finally {
      await setup.dispose();
    }
  });

  test("hostile text: not applicable, the command rows are fixed text from commands.ts", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/");
      expect(await frameOf(setup)).toContain("/cost  recorded AWS cost");
    } finally {
      await setup.dispose();
    }
  });
});

describe("model list", () => {
  test("/model shows each label and eval_status, with the marker on the first model", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/model");
      const frame = await frameOf(setup);
      expect(frame).toContain("> Model A  fixture ok");
      expect(frame).toContain("  Model B  fixture held");
    } finally {
      await setup.dispose();
    }
  });

  test("focus is trapped: typed text and a paste do not reach the draft, and Tab stays in the list", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/model");
      await setup.mockInput.typeText("zq");
      await setup.mockInput.pasteBracketedText("pq");
      setup.mockInput.pressTab();
      const frame = await frameOf(setup);
      expect(frame).not.toContain("zq|");
      expect(frame).not.toContain("pq|");
      expect(frame).toContain("> Model A");
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Down and Up move the marker and stop at both ends", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/model");
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> Model B");
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> Model B");
      setup.mockInput.pressArrow("up");
      expect(await frameOf(setup)).toContain("> Model A");
    } finally {
      await setup.dispose();
    }
  });

  test("Home and End jump to the first and the last model", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/model");
      setup.mockInput.pressKey("END");
      expect(await frameOf(setup)).toContain("> Model B");
      setup.mockInput.pressKey("HOME");
      expect(await frameOf(setup)).toContain("> Model A");
    } finally {
      await setup.dispose();
    }
  });

  test("Enter sets the model for the next turn and closes the list; no message is sent", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/model");
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      const frame = await frameOf(setup);
      expect(session.models).toEqual(["m-b"]);
      expect(frame).not.toContain("> Model A");
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Escape closes the list without a change, and focus returns to the composer", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/model");
      await escape(setup);
      expect(session.models).toEqual([]);
      await setup.mockInput.typeText("ok");
      expect(await frameOf(setup)).toContain("> ok|");
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl+C closes the list and does not quit", async () => {
    const { setup, quits } = await mount();
    try {
      await command(setup, "/model");
      setup.mockInput.pressCtrlC();
      expect(await frameOf(setup)).not.toContain("> Model A");
      expect(quits()).toBe(0);
    } finally {
      await setup.dispose();
    }
  });

  test("hostile model labels show ESC as ?, and no control byte reaches the frame", async () => {
    const { setup, store } = await mount();
    try {
      store.dispatch({
        type: "models/loaded",
        models: [{ id: "m-h", label: "Bad\u001B[31m", eval_status: "x\u0007y" }],
      });
      await command(setup, "/model");
      const frame = await frameOf(setup);
      expect(frame).toContain("> Bad?[31m  x?y");
      expect(frame).not.toContain("\u001B");
      expect(frame).not.toContain("\u0007");
    } finally {
      await setup.dispose();
    }
  });
});

describe("session list", () => {
  const api = (over: Partial<Api> = {}): Partial<Api> => ({
    listSessions: async () => ({ ok: true, sessions: [SUMMARY_A, SUMMARY_B] }),
    getHistory: async () => PAGE_ONE,
    ...over,
  });

  test("/sessions loads the list and shows each model and turn count, with the marker on the first row", async () => {
    const { setup, store } = await mount(api());
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => store.state.sessions.length === 2);
      const frame = await frameOf(setup);
      expect(frame).toContain("> Why was the run slow  m-a  2 turns  01234567");
      expect(frame).toContain("  Check the bronze load  m-b  0 turns  fedcba98");
    } finally {
      await setup.dispose();
    }
  });

  test("/sessions during a running turn shows the busy text and does not open the list", async () => {
    const { setup, store } = await mount(api(), true);
    try {
      await command(setup, "/sessions");
      const frame = await frameOf(setup);
      expect(frame).toContain("A turn is running.");
      expect(frame).not.toContain("> Why was the run slow");
      expect(store.state.sessions).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("focus is trapped: typed text and a paste do not reach the draft, and Tab stays in the list", async () => {
    const { setup, store } = await mount(api());
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => store.state.sessions.length === 2);
      // Typed keys edit the filter; a paste does not reach it (the panel has focus, not the draft).
      await setup.mockInput.typeText("zq");
      await setup.mockInput.pasteBracketedText("pq");
      setup.mockInput.pressTab();
      const frame = await frameOf(setup);
      expect(frame).not.toContain("zq|");
      expect(frame).not.toContain("pq");
      expect(frame).toContain("Filter: zq");
      expect(frame).toContain("No session matches the filter.");
    } finally {
      await setup.dispose();
    }
  });

  test("Down and Up move the marker and stop at both ends", async () => {
    const { setup, store } = await mount(api());
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => store.state.sessions.length === 2);
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> Check the bronze load");
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> Check the bronze load");
      setup.mockInput.pressArrow("up");
      expect(await frameOf(setup)).toContain("> Why was the run slow");
    } finally {
      await setup.dispose();
    }
  });

  test("Home and End jump to the first and the last session", async () => {
    const { setup, store } = await mount(api());
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => store.state.sessions.length === 2);
      setup.mockInput.pressKey("END");
      expect(await frameOf(setup)).toContain("> Check the bronze load");
      setup.mockInput.pressKey("HOME");
      expect(await frameOf(setup)).toContain("> Why was the run slow");
    } finally {
      await setup.dispose();
    }
  });

  test("Enter opens the session: the store holds its id, and its first history page is shown", async () => {
    const calls: unknown[] = [];
    const { setup, tabs } = await mount(
      api({
        getHistory: async (id, options) => {
          calls.push([id, options]);
          return PAGE_ONE;
        },
      }),
    );
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => tabs.active().store.state.sessions.length === 2);
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => tabs.active().store.state.history !== null);
      expect(tabs.active().store.state.session.id).toBe(ID2);
      expect(calls).toEqual([[ID2, { limit: 50 }]]);
      expect(await frameOf(setup)).toContain("you: hi");
    } finally {
      await setup.dispose();
    }
  });

  test("the more row appears when the server has more items, and Enter loads the next page", async () => {
    const calls: unknown[] = [];
    const more: HistoryPage = { ...PAGE_ONE, total: 2 };
    const second: HistoryPage = {
      ...PAGE_ONE,
      offset: 1,
      total: 2,
      items: [{ kind: "user", turn: 2, text: "second" }],
    };
    const { setup, tabs } = await mount(
      api({
        getHistory: async (id, options) => {
          calls.push([id, options]);
          return options?.offset === 1 ? second : more;
        },
      }),
    );
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => tabs.active().store.state.sessions.length === 2);
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => tabs.active().store.state.history !== null);
      setup.mockInput.pressKey("END");
      expect(await frameOf(setup)).toContain("> more");
      setup.mockInput.pressEnter();
      await setup.waitFor(() => tabs.active().store.state.history?.offset === 1);
      expect(calls[1]).toEqual([ID2, { offset: 1, limit: 50 }]);
      const frame = await frameOf(setup);
      expect(frame).toContain("you: second");
      expect(frame).not.toContain("> more");
    } finally {
      await setup.dispose();
    }
  });

  test("Escape closes the list without opening a session, and focus returns to the composer", async () => {
    const { setup, tabs } = await mount(api());
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => tabs.active().store.state.sessions.length === 2);
      await escape(setup);
      expect(tabs.active().store.state.session.id).toBeNull();
      await setup.mockInput.typeText("ok");
      expect(await frameOf(setup)).toContain("> ok|");
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl+C closes the list and does not quit", async () => {
    const { setup, tabs, quits } = await mount(api());
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => tabs.active().store.state.sessions.length === 2);
      setup.mockInput.pressCtrlC();
      expect(await frameOf(setup)).not.toContain("> Why was the run slow");
      expect(quits()).toBe(0);
    } finally {
      await setup.dispose();
    }
  });

  /** A promise that the test resolves or rejects when it chooses. */
  function deferred<T>() {
    let resolve: (value: T) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  test("the history panel opens at once, pending, and fills when the reply comes", async () => {
    const reply = deferred<HistoryPage>();
    const { setup, tabs } = await mount(api({ getHistory: async () => reply.promise }));
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => tabs.active().store.state.sessions.length === 2);
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      expect(await frameOf(setup)).toContain("Reading the history.");
      reply.resolve(PAGE_ONE);
      await setup.waitFor(() => tabs.active().store.state.history !== null);
      expect(await frameOf(setup)).toContain("you: hi");
    } finally {
      await setup.dispose();
    }
  });

  test("a failed history read closes its pending panel and shows the fixed text", async () => {
    const reply = deferred<HistoryPage>();
    const { setup, tabs } = await mount(api({ getHistory: async () => reply.promise }));
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => tabs.active().store.state.sessions.length === 2);
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      reply.reject(new Error("server text"));
      await setup.waitFor(() => tabs.active().store.state.errors.length > 0);
      const frame = await frameOf(setup);
      expect(frame).toContain("The request failed.");
      expect(frame).not.toContain("Reading the history.");
      expect(frame).not.toContain("server text");
    } finally {
      await setup.dispose();
    }
  });

  test("Escape before the history reply discards it: no panel opens and the composer gets keys", async () => {
    const reply = deferred<HistoryPage>();
    const { setup, tabs } = await mount(api({ getHistory: async () => reply.promise }));
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => tabs.active().store.state.sessions.length === 2);
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      await escape(setup);
      reply.resolve(PAGE_ONE);
      await setup.waitFor(() => tabs.active().store.state.history !== null);
      expect(await frameOf(setup)).not.toContain("you: hi");
      await setup.mockInput.typeText("ok");
      expect(await frameOf(setup)).toContain("> ok|");
    } finally {
      await setup.dispose();
    }
  });

  test("a late history reply does not replace the help dialog that is open", async () => {
    const reply = deferred<HistoryPage>();
    const { setup, tabs } = await mount(api({ getHistory: async () => reply.promise }));
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => tabs.active().store.state.sessions.length === 2);
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      await escape(setup);
      await command(setup, "/help");
      expect(await frameOf(setup)).toContain(HELP_MARK);
      reply.resolve(PAGE_ONE);
      await setup.waitFor(() => tabs.active().store.state.history !== null);
      const frame = await frameOf(setup);
      expect(frame).toContain(HELP_MARK);
      expect(frame).not.toContain("you: hi");
    } finally {
      await setup.dispose();
    }
  });

  test("a late history failure does not close the help dialog that is open", async () => {
    const reply = deferred<HistoryPage>();
    const { setup, tabs } = await mount(api({ getHistory: async () => reply.promise }));
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => tabs.active().store.state.sessions.length === 2);
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressEnter();
      await escape(setup);
      await command(setup, "/help");
      reply.reject(new Error("server text"));
      await setup.waitFor(() => tabs.active().store.state.errors.length > 0);
      expect(await frameOf(setup)).toContain(HELP_MARK);
    } finally {
      await setup.dispose();
    }
  });

  test("hostile titles and models show ESC as ?, and each row stays on one line", async () => {
    const { setup, store } = await mount(
      api({
        listSessions: async () => ({
          ok: true,
          sessions: [{ ...SUMMARY_A, model: "m-\u001B[2J", title: "Bad\u001B[31m\n\u202eend" }],
        }),
      }),
    );
    try {
      await command(setup, "/sessions");
      await setup.waitFor(() => store.state.sessions.length === 1);
      const frame = await frameOf(setup);
      expect(frame).toContain("> Bad?[31m ?end  m-?[2J  2 turns");
      expect(frame).not.toContain("\u001B");
    } finally {
      await setup.dispose();
    }
  });
});

describe("delete confirm", () => {
  /** A screen with a session open, so /delete has a session to name. */
  async function withSession(api: Partial<Api> = {}, running = false) {
    const mounted = await mount(api, running);
    mounted.store.dispatch({ type: "session/created", id: ID1, model: "m-a" });
    return mounted;
  }

  test("/delete opens the confirm with No as the first button", async () => {
    const { setup } = await withSession();
    try {
      await command(setup, "/delete");
      const frame = await frameOf(setup);
      expect(frame).toContain("Delete this session?");
      expect(frame).toContain(`> No`);
      expect(frame).toContain("  Yes");
    } finally {
      await setup.dispose();
    }
  });

  test("Enter at once picks No, so the default is No and nothing is deleted", async () => {
    const deleted: string[] = [];
    const { setup, store } = await withSession({
      deleteSession: async (id) => {
        deleted.push(id);
        return { ok: true, session_id: id };
      },
    });
    try {
      await command(setup, "/delete");
      setup.mockInput.pressEnter();
      const frame = await frameOf(setup);
      expect(frame).not.toContain("Delete this session?");
      expect(deleted).toEqual([]);
      expect(store.state.session.id).toBe(ID1);
    } finally {
      await setup.dispose();
    }
  });

  test("focus is trapped: typed text and a paste do not reach the draft; Tab moves between the buttons and stays", async () => {
    const { setup, session } = await withSession();
    try {
      await command(setup, "/delete");
      await setup.mockInput.typeText("zq");
      await setup.mockInput.pasteBracketedText("pq");
      setup.mockInput.pressTab();
      let frame = await frameOf(setup);
      expect(frame).not.toContain("zq|");
      expect(frame).not.toContain("pq|");
      expect(frame).toContain("> Yes");
      setup.mockInput.pressTab();
      frame = await frameOf(setup);
      expect(frame).toContain("Delete this session?");
      expect(frame).toContain("> No");
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Up and Down do not apply: the buttons move with Tab, so the marker stays on No", async () => {
    const { setup } = await withSession();
    try {
      await command(setup, "/delete");
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressArrow("up");
      expect(await frameOf(setup)).toContain("> No");
    } finally {
      await setup.dispose();
    }
  });

  test("Home and End do not apply: the buttons move with Tab, so the marker stays on No", async () => {
    const { setup } = await withSession();
    try {
      await command(setup, "/delete");
      setup.mockInput.pressKey("END");
      expect(await frameOf(setup)).toContain("> No");
      setup.mockInput.pressKey("HOME");
      expect(await frameOf(setup)).toContain("> No");
    } finally {
      await setup.dispose();
    }
  });

  test("Tab to Yes and Enter deletes the session and clears the screen's session", async () => {
    const deleted: string[] = [];
    const { setup, store } = await withSession({
      deleteSession: async (id) => {
        deleted.push(id);
        return { ok: true, session_id: id };
      },
    });
    try {
      await command(setup, "/delete");
      setup.mockInput.pressTab();
      setup.mockInput.pressEnter();
      await setup.waitFor(() => store.state.session.id === null);
      expect(deleted).toEqual([ID1]);
      expect(await frameOf(setup)).not.toContain("Delete this session?");
    } finally {
      await setup.dispose();
    }
  });

  test("Escape closes the confirm without deleting, and focus returns to the composer", async () => {
    const deleted: string[] = [];
    const { setup, store } = await withSession({
      deleteSession: async (id) => {
        deleted.push(id);
        return { ok: true, session_id: id };
      },
    });
    try {
      await command(setup, "/delete");
      await escape(setup);
      expect(deleted).toEqual([]);
      expect(store.state.session.id).toBe(ID1);
      await setup.mockInput.typeText("ok");
      expect(await frameOf(setup)).toContain("> ok|");
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl+C closes the confirm and does not quit", async () => {
    const { setup, quits } = await withSession();
    try {
      await command(setup, "/delete");
      setup.mockInput.pressCtrlC();
      expect(await frameOf(setup)).not.toContain("Delete this session?");
      expect(quits()).toBe(0);
    } finally {
      await setup.dispose();
    }
  });

  test("/delete with no session shows the fixed text and opens no confirm", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/delete");
      const frame = await frameOf(setup);
      expect(frame).toContain(NO_SESSION_TEXT);
      expect(frame).not.toContain("Delete this session?");
    } finally {
      await setup.dispose();
    }
  });

  test("/delete during a running turn shows the busy text and opens no confirm", async () => {
    const { setup } = await withSession({}, true);
    try {
      await command(setup, "/delete");
      const frame = await frameOf(setup);
      expect(frame).toContain("A turn is running.");
      expect(frame).not.toContain("Delete this session?");
    } finally {
      await setup.dispose();
    }
  });

  test("hostile session id shows ESC as ?, and no control byte reaches the frame", async () => {
    const { setup, store } = await mount();
    try {
      store.dispatch({ type: "session/created", id: "x\u001B9", model: "m-a" });
      await command(setup, "/delete");
      const frame = await frameOf(setup);
      expect(frame).toContain("Session x?9.");
      expect(frame).not.toContain("\u001B");
    } finally {
      await setup.dispose();
    }
  });
});

describe("help dialog", () => {
  test("/help lists the keys and every command", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/help");
      const frame = await frameOf(setup);
      expect(frame).toContain("Help");
      expect(frame).toContain(HELP_MARK);
      expect(frame).toContain("/model <name>  choose the model for the next turn");
      expect(frame).toContain("/quit  quit the terminal client");
      expect(frame).toContain("Ctrl+L, then a key: the leader key. The hint lists b and 1 to 9 too.");
    } finally {
      await setup.dispose();
    }
  });

  test("focus is trapped: typed text and a paste do not reach the draft, and Tab stays in the dialog", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/help");
      await setup.mockInput.typeText("zq");
      await setup.mockInput.pasteBracketedText("pq");
      setup.mockInput.pressTab();
      const frame = await frameOf(setup);
      expect(frame).not.toContain("zq|");
      expect(frame).not.toContain("pq|");
      expect(frame).toContain(HELP_MARK);
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Up and Down do not apply: the help has no rows, so the dialog does not change", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/help");
      setup.mockInput.pressArrow("down");
      setup.mockInput.pressArrow("up");
      expect(await frameOf(setup)).toContain(HELP_MARK);
    } finally {
      await setup.dispose();
    }
  });

  test("Home and End do not apply: the help has no rows, so the dialog does not change", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/help");
      setup.mockInput.pressKey("END");
      setup.mockInput.pressKey("HOME");
      expect(await frameOf(setup)).toContain(HELP_MARK);
    } finally {
      await setup.dispose();
    }
  });

  test("Enter does nothing: the help has no buttons, and nothing is sent", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/help");
      setup.mockInput.pressEnter();
      expect(await frameOf(setup)).toContain(HELP_MARK);
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Escape closes the help, and focus returns to the composer", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/help");
      await escape(setup);
      expect(await frameOf(setup)).not.toContain(HELP_MARK);
      await setup.mockInput.typeText("ok");
      expect(await frameOf(setup)).toContain("> ok|");
    } finally {
      await setup.dispose();
    }
  });

  test("the focus marker does not apply: the help has no button or row to mark", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/help");
      const frame = await frameOf(setup);
      expect(frame).not.toContain("> Yes");
      expect(frame).not.toContain("> No");
      expect(frame).not.toContain("> /");
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl+C closes the help and does not quit", async () => {
    const { setup, quits } = await mount();
    try {
      await command(setup, "/help");
      setup.mockInput.pressCtrlC();
      expect(await frameOf(setup)).not.toContain(HELP_MARK);
      expect(quits()).toBe(0);
    } finally {
      await setup.dispose();
    }
  });

  test("hostile text: not applicable, the help text is fixed in commands.ts", async () => {
    const { setup } = await mount();
    try {
      await command(setup, "/help");
      expect(await frameOf(setup)).toContain(HELP_MARK);
    } finally {
      await setup.dispose();
    }
  });
});

describe("slash input", () => {
  test("an unknown command shows the fixed text and sends nothing", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/nope");
      const frame = await frameOf(setup);
      expect(frame).toContain(UNKNOWN_TEXT);
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("/cancel calls the session cancel and sends nothing", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/cancel");
      expect(session.cancels).toBe(1);
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("/quit calls onQuit", async () => {
    const { setup, quits } = await mount();
    try {
      await command(setup, "/quit");
      expect(quits()).toBe(1);
    } finally {
      await setup.dispose();
    }
  });

});

const PAGE_UP = "\u001B[5~";
const PAGE_DOWN = "\u001B[6~";
const SMALL = { width: 80, height: 24 };

/** One AWS reply in the shape the server sends (ADR 0041 D3). */
function reply(command: AwsView["command"], source: AwsView["source"], text: string, available = true): AwsView {
  return { ok: true, command, source, available, text };
}

/** A promise the test settles by hand, so a read can stay pending. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A screen with a fake AWS reader. Each read is recorded; `answer` gives its reply or a pending promise. */
async function withReader(
  answer: (command: AwsView["command"]) => AwsView | Promise<AwsView>,
  size?: { width: number; height: number },
) {
  const calls: { command: string; confirm: boolean | undefined }[] = [];
  const mounted = await mount(
    {
      aws: async (command, confirm) => {
        calls.push({ command, confirm });
        return answer(command);
      },
    },
    false,
    size,
  );
  return { ...mounted, calls };
}

/** A read resolves in a promise, so wait for it, then draw the screen. */
async function settle(setup: Setup): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  await setup.renderOnce();
}

describe("status confirm", () => {
  test("/status opens the confirm with No first, and sends no read", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      const frame = await frameOf(setup);
      expect(frame).toContain("Live status");
      expect(frame).toContain(LIVE_CONFIRM_TEXT);
      expect(frame).toContain("> No");
      expect(frame).toContain("  Yes");
      expect(calls).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Enter at once picks No: no read is sent and the confirm closes", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      setup.mockInput.pressEnter();
      await settle(setup);
      expect(await frameOf(setup)).not.toContain(LIVE_CONFIRM_TEXT);
      expect(calls).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Tab to Yes and Enter sends one live read with confirm, and the view shows the reply as live", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      setup.mockInput.pressTab();
      setup.mockInput.pressEnter();
      await settle(setup);
      const frame = await frameOf(setup);
      expect(calls).toEqual([{ command: "status", confirm: true }]);
      expect(frame).toContain("source: live");
      expect(frame).toContain("Live line");
      expect(frame).not.toContain(LIVE_CONFIRM_TEXT);
    } finally {
      await setup.dispose();
    }
  });

  test("a reply with available false shows its text, as the server sends it", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "live", "Live status is off.", false));
    try {
      await command(setup, "/status");
      setup.mockInput.pressTab();
      setup.mockInput.pressEnter();
      await settle(setup);
      const frame = await frameOf(setup);
      expect(calls.length).toBe(1);
      expect(frame).toContain("Live status is off.");
    } finally {
      await setup.dispose();
    }
  });

  test("live off: the view says the source was not read, and never live", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "live", "Live status is off.", false));
    try {
      await command(setup, "/status");
      setup.mockInput.pressTab();
      setup.mockInput.pressEnter();
      await settle(setup);
      const frame = await frameOf(setup);
      expect(calls.length).toBe(1);
      expect(frame).toContain(`source: ${NOT_READ_SOURCE_TEXT}`);
      expect(frame).not.toContain("source: live");
    } finally {
      await setup.dispose();
    }
  });

  test("every /status asks again: after the view closes, /status shows the confirm once more", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      setup.mockInput.pressTab();
      setup.mockInput.pressEnter();
      await settle(setup);
      await escape(setup);
      await command(setup, "/status");
      expect(await frameOf(setup)).toContain(LIVE_CONFIRM_TEXT);
      expect(calls.length).toBe(1);
    } finally {
      await setup.dispose();
    }
  });

  test("focus is trapped: typed text and a paste do not reach the draft, and the confirm stays open", async () => {
    const { setup } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      await setup.mockInput.typeText("zq");
      await setup.mockInput.pasteBracketedText("pq");
      const frame = await frameOf(setup);
      expect(frame).not.toContain("zq|");
      expect(frame).not.toContain("pq|");
      expect(frame).toContain(LIVE_CONFIRM_TEXT);
    } finally {
      await setup.dispose();
    }
  });

  test("Tab moves between the buttons and stays inside the confirm", async () => {
    const { setup } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      setup.mockInput.pressTab();
      expect(await frameOf(setup)).toContain("> Yes");
      setup.mockInput.pressTab();
      const frame = await frameOf(setup);
      expect(frame).toContain("> No");
      expect(frame).toContain(LIVE_CONFIRM_TEXT);
    } finally {
      await setup.dispose();
    }
  });

  test("Up and Down do not apply: the buttons move with Tab, so the marker stays on No", async () => {
    const { setup } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      setup.mockInput.pressArrow("down");
      expect(await frameOf(setup)).toContain("> No");
      setup.mockInput.pressArrow("up");
      expect(await frameOf(setup)).toContain("> No");
    } finally {
      await setup.dispose();
    }
  });

  test("Home and End do not apply: the buttons move with Tab, so the marker stays on No", async () => {
    const { setup } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      setup.mockInput.pressKey("END");
      expect(await frameOf(setup)).toContain("> No");
      setup.mockInput.pressKey("HOME");
      expect(await frameOf(setup)).toContain("> No");
    } finally {
      await setup.dispose();
    }
  });

  test("Escape closes the confirm without a read, and focus returns to the composer", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      await escape(setup);
      expect(await frameOf(setup)).not.toContain(LIVE_CONFIRM_TEXT);
      await setup.mockInput.typeText("ok");
      expect(await frameOf(setup)).toContain("> ok|");
      expect(calls).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl+C closes the confirm, sends no read and does not quit", async () => {
    const { setup, calls, quits } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      setup.mockInput.pressCtrlC();
      expect(await frameOf(setup)).not.toContain(LIVE_CONFIRM_TEXT);
      expect(calls).toEqual([]);
      expect(quits()).toBe(0);
    } finally {
      await setup.dispose();
    }
  });

  test("hostile text: not applicable, the confirm text is fixed in commands.ts", async () => {
    const { setup } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      expect(await frameOf(setup)).toContain(LIVE_CONFIRM_TEXT);
    } finally {
      await setup.dispose();
    }
  });

  test("nothing is remembered: after Yes, a second /status asks again and sends nothing until its own Yes", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "live", "Live line"));
    try {
      await command(setup, "/status");
      setup.mockInput.pressTab();
      setup.mockInput.pressEnter();
      await settle(setup);
      await escape(setup);
      await command(setup, "/status");
      expect(await frameOf(setup)).toContain(LIVE_CONFIRM_TEXT);
      expect(calls.length).toBe(1);
      setup.mockInput.pressTab();
      setup.mockInput.pressEnter();
      await settle(setup);
      expect(calls.length).toBe(2);
    } finally {
      await setup.dispose();
    }
  });

  test("hostile text in the live reply renders as text", async () => {
    const { setup } = await withReader((c) => reply(c, "live", "<img src=x> [bold]live"));
    try {
      await command(setup, "/status");
      setup.mockInput.pressTab();
      setup.mockInput.pressEnter();
      await settle(setup);
      const frame = await frameOf(setup);
      expect(frame).toContain("<img src=x> [bold]live");
    } finally {
      await setup.dispose();
    }
  });

  test("at 80x24 the confirm keeps its buttons, the composer and the footer on screen", async () => {
    const { setup } = await withReader((c) => reply(c, "live", "Live line"), SMALL);
    try {
      await command(setup, "/status");
      const frame = await frameOf(setup);
      expect(frame).toContain(LIVE_CONFIRM_TEXT);
      expect(frame).toContain("> No");
      expect(frame).toContain("  Yes");
      expect(frame).toContain("Enter sends");
      expect(frame).toContain("status: idle");
    } finally {
      await setup.dispose();
    }
  });
});

describe("AWS view", () => {
  const LINES = Array.from({ length: 30 }, (_, i) => `row ${String(i).padStart(2, "0")}`).join("\n");

  test("/runs opens the view labelled recorded, with the reply and the marker on Close, and sends no confirm", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "recorded", "Run line"));
    try {
      await command(setup, "/runs");
      await settle(setup);
      const frame = await frameOf(setup);
      expect(calls).toEqual([{ command: "runs", confirm: false }]);
      expect(frame).toContain("Runs");
      expect(frame).toContain("source: recorded");
      expect(frame).toContain("Run line");
      expect(frame).toContain("> Close");
    } finally {
      await setup.dispose();
    }
  });

  test("/cost opens the view labelled recorded", async () => {
    const { setup, calls } = await withReader((c) => reply(c, "recorded", "Cost line"));
    try {
      await command(setup, "/cost");
      await settle(setup);
      const frame = await frameOf(setup);
      expect(calls).toEqual([{ command: "cost", confirm: false }]);
      expect(frame).toContain("source: recorded");
      expect(frame).toContain("Cost line");
    } finally {
      await setup.dispose();
    }
  });

  test("while a read is pending, the view says Reading and typed keys send no second read", async () => {
    const pending = deferred<AwsView>();
    const { setup, calls } = await withReader(() => pending.promise);
    try {
      await command(setup, "/runs");
      expect(await frameOf(setup)).toContain(PENDING_TEXT);
      await setup.mockInput.typeText("/runs");
      await settle(setup);
      expect(calls.length).toBe(1);
      pending.resolve(reply("runs", "recorded", "Run line"));
      await settle(setup);
      expect(await frameOf(setup)).toContain("Run line");
    } finally {
      await setup.dispose();
    }
  });

  test("Escape while pending discards the read: a late reply opens nothing, and the turn is not cancelled", async () => {
    const pending = deferred<AwsView>();
    const { setup, session } = await withReader(() => pending.promise);
    try {
      await command(setup, "/runs");
      await escape(setup);
      expect(await frameOf(setup)).not.toContain(PENDING_TEXT);
      pending.resolve(reply("runs", "recorded", "Late line"));
      await settle(setup);
      const frame = await frameOf(setup);
      expect(frame).not.toContain("Late line");
      expect(frame).not.toContain("source:");
      expect(session.cancels).toBe(0);
    } finally {
      await setup.dispose();
    }
  });

  test("a failed read shows its fixed text in the footer and opens no view", async () => {
    const { setup } = await withReader(() => {
      throw new ApiError(503, "unavailable", "server text here");
    });
    try {
      await command(setup, "/runs");
      await settle(setup);
      const frame = await frameOf(setup);
      expect(frame).toContain("error: The server is not available right now.");
      expect(frame).not.toContain("source:");
      expect(frame).not.toContain("server text here");
    } finally {
      await setup.dispose();
    }
  });

  test("an empty reply shows the fixed text", async () => {
    const { setup } = await withReader((c) => reply(c, "recorded", ""));
    try {
      await command(setup, "/runs");
      await settle(setup);
      expect(await frameOf(setup)).toContain("The reply has no text.");
    } finally {
      await setup.dispose();
    }
  });

  test("Up and Down scroll one row, and Up at the top does nothing", async () => {
    const { setup } = await withReader((c) => reply(c, "recorded", LINES));
    try {
      await command(setup, "/runs");
      await settle(setup);
      expect(await frameOf(setup)).toContain("rows 1-10 of 30");
      setup.mockInput.pressArrow("up");
      expect(await frameOf(setup)).toContain("row 00");
      setup.mockInput.pressArrow("down");
      const down = await frameOf(setup);
      expect(down).toContain("rows 2-11 of 30");
      expect(down).toContain("row 10");
      expect(down).not.toContain("row 00");
    } finally {
      await setup.dispose();
    }
  });

  test("PageDown and PageUp move one page of rows", async () => {
    const { setup } = await withReader((c) => reply(c, "recorded", LINES));
    try {
      await command(setup, "/runs");
      await settle(setup);
      await setup.mockInput.pressKeys([PAGE_DOWN]);
      const down = await frameOf(setup);
      expect(down).toContain("rows 11-20 of 30");
      expect(down).toContain("row 19");
      await setup.mockInput.pressKeys([PAGE_UP]);
      expect(await frameOf(setup)).toContain("rows 1-10 of 30");
    } finally {
      await setup.dispose();
    }
  });

  test("Home and End go to the first row and to the last full view", async () => {
    const { setup } = await withReader((c) => reply(c, "recorded", LINES));
    try {
      await command(setup, "/runs");
      await settle(setup);
      setup.mockInput.pressKey("END");
      const end = await frameOf(setup);
      expect(end).toContain("rows 21-30 of 30");
      expect(end).toContain("row 29");
      setup.mockInput.pressKey("HOME");
      expect(await frameOf(setup)).toContain("rows 1-10 of 30");
    } finally {
      await setup.dispose();
    }
  });

  test("Enter presses Close: the view closes and focus returns to the composer", async () => {
    const { setup } = await withReader((c) => reply(c, "recorded", "Run line"));
    try {
      await command(setup, "/runs");
      await settle(setup);
      setup.mockInput.pressEnter();
      expect(await frameOf(setup)).not.toContain("source:");
      await setup.mockInput.typeText("ok");
      expect(await frameOf(setup)).toContain("> ok|");
    } finally {
      await setup.dispose();
    }
  });

  test("Escape closes the view, and focus returns to the composer", async () => {
    const { setup } = await withReader((c) => reply(c, "recorded", "Run line"));
    try {
      await command(setup, "/runs");
      await settle(setup);
      await escape(setup);
      expect(await frameOf(setup)).not.toContain("source:");
      await setup.mockInput.typeText("ok");
      expect(await frameOf(setup)).toContain("> ok|");
    } finally {
      await setup.dispose();
    }
  });

  test("Ctrl+C closes the view and does not quit", async () => {
    const { setup, quits } = await withReader((c) => reply(c, "recorded", "Run line"));
    try {
      await command(setup, "/runs");
      await settle(setup);
      setup.mockInput.pressCtrlC();
      expect(await frameOf(setup)).not.toContain("source:");
      expect(quits()).toBe(0);
    } finally {
      await setup.dispose();
    }
  });

  test("focus is trapped: typed text and a paste do not reach the draft", async () => {
    const { setup } = await withReader((c) => reply(c, "recorded", "Run line"));
    try {
      await command(setup, "/runs");
      await settle(setup);
      await setup.mockInput.typeText("zq");
      await setup.mockInput.pasteBracketedText("pq");
      const frame = await frameOf(setup);
      expect(frame).not.toContain("zq|");
      expect(frame).not.toContain("pq|");
      expect(frame).toContain("source: recorded");
    } finally {
      await setup.dispose();
    }
  });

  test("Tab does not apply: the view has one button, Close, so the marker stays on it", async () => {
    const { setup } = await withReader((c) => reply(c, "recorded", "Run line"));
    try {
      await command(setup, "/runs");
      await settle(setup);
      setup.mockInput.pressTab();
      expect(await frameOf(setup)).toContain("> Close");
    } finally {
      await setup.dispose();
    }
  });

  test("hostile reply text shows ESC and BEL as ?, and no control byte reaches the frame", async () => {
    const { setup } = await withReader((c) => reply(c, "recorded", "bad\u001B[31mred\u0007end"));
    try {
      await command(setup, "/runs");
      await settle(setup);
      const frame = await frameOf(setup);
      expect(frame).toContain("bad?[31mred?end");
      expect(frame).not.toContain("\u001B");
      expect(frame).not.toContain("\u0007");
    } finally {
      await setup.dispose();
    }
  });

  test("a long line is cut into rows of ROW_CHARS, and an empty text has no rows", () => {
    expect(wrapRows("")).toEqual([]);
    expect(wrapRows("x\ny")).toEqual(["x", "y"]);
    const rows = wrapRows("a".repeat(2 * ROW_CHARS + 5));
    expect(rows.map((row) => row.length)).toEqual([ROW_CHARS, ROW_CHARS, 5]);
  });

  test("at 80x24 the view keeps its Close button, the composer and the footer on screen, pending or not", async () => {
    const pending = deferred<AwsView>();
    const { setup } = await withReader(() => pending.promise, SMALL);
    try {
      await command(setup, "/runs");
      const busy = await frameOf(setup);
      expect(busy).toContain("> Close");
      expect(busy).toContain("Enter sends");
      expect(busy).toContain("status: idle");
      pending.resolve(reply("runs", "recorded", LINES));
      await settle(setup);
      const frame = await frameOf(setup);
      expect(frame).toContain("> Close");
      expect(frame).toContain("rows 1-10 of 30");
      expect(frame).toContain("Enter sends");
      expect(frame).toContain("status: idle");
    } finally {
      await setup.dispose();
    }
  });
});

describe("panels at 80x24", () => {
  test("the slash menu shows every command, the composer and the footer", async () => {
    const { setup } = await mount({}, false, SMALL);
    try {
      await command(setup, "/");
      const frame = await frameOf(setup);
      expect(frame).toContain("> /model");
      expect(frame).toContain("/cost  recorded AWS cost");
      expect(frame).toContain("Enter sends");
      expect(frame).toContain("status: idle");
    } finally {
      await setup.dispose();
    }
  });

  test("the model list shows its rows, the composer and the footer", async () => {
    const { setup } = await mount({}, false, SMALL);
    try {
      await command(setup, "/model");
      const frame = await frameOf(setup);
      expect(frame).toContain("> Model A");
      expect(frame).toContain("Enter sends");
      expect(frame).toContain("status: idle");
    } finally {
      await setup.dispose();
    }
  });

  test("the help shows its last line, the composer and the footer", async () => {
    const { setup } = await mount({}, false, SMALL);
    try {
      await command(setup, "/help");
      const frame = await frameOf(setup);
      expect(frame).toContain(HELP_MARK);
      expect(frame).toContain("Enter sends");
      expect(frame).toContain("status: idle");
    } finally {
      await setup.dispose();
    }
  });

  test("the delete confirm shows its buttons, the composer and the footer", async () => {
    const { setup, store } = await mount({}, false, SMALL);
    try {
      store.dispatch({ type: "session/created", id: ID1, model: "m-a" });
      await command(setup, "/delete");
      const frame = await frameOf(setup);
      expect(frame).toContain("> No");
      expect(frame).toContain("  Yes");
      expect(frame).toContain("Enter sends");
      expect(frame).toContain("status: idle");
    } finally {
      await setup.dispose();
    }
  });
});

describe("registry", () => {
  test("the help text is pinned line by line: the keys, then one line per registry command", () => {
    expect(HELP_BODY.split("\n")).toEqual([
      "Enter sends. Escape cancels a running turn. Ctrl+C clears the draft or quits.",
      "Alt+Enter adds a line break to the draft. A paste keeps its line breaks.",
      "Type / and press Enter to open the command menu.",
      "Ctrl+L, then a key: the leader key. The hint lists b and 1 to 9 too.",
      "/model <name>  choose the model for the next turn",
      "/sessions  open a stored session",
      "/new  start a new session",
      "/delete  delete this session",
      "/cancel  cancel the running turn",
      "/help  show the keys and the commands",
      "/quit  quit the terminal client",
      "/status  live AWS status, asks first",
      "/runs  recorded AWS runs",
      "/cost  recorded AWS cost",
      "/tools  open or fold every tool block",
      "/export  save this session as text",
      "/retry  send the last turn again",
      "/run  steps of this session, read only",
      "/compare <id> [id]  compare the steps of two runs, read only",
      "/tab new|close|<n>  open a new tab, close this tab, or show tab n",
      "/tabs  list the open tabs and choose one",
      "/findings  findings and reviews, recorded status, read only",
      "/policy  tool limits and what is allowed, read only",
      "/rules  house rules file and its session label, read only",
      "/import  read an export file, read only",
      "/templates  list the prompt templates; a template fills the draft",
      "/theme <name>  choose the colour theme, dark or light",
      "/settings  client settings: look and layout, run only",
      "Templates. A template fills the draft. Press Enter to send it.",
      "/last-run  what changed in the latest recorded run",
      "/why-failed @run:<id>[#n]  which step failed in a run, and why",
      "/explain-step @run:<id>[#n]  explain one step of a run in plain words",
      "/compare-runs @run:<id>[#n] @run:<id>[#n]  compare the steps of two runs",
      "/summarise  summarise this session in five lines",
      "/slo-dq  check the SLO and data-quality status",
      "/cost-recent  recorded cost by day, totals only",
    ]);
    // Four key lines come first (the keys, the line break, the menu, the leader key), then one line per command.
    expect(HELP_BODY.split("\n").slice(4, 4 + COMMAND_SPECS.length)).toEqual(COMMAND_SPECS.map((spec) => commandLine(spec)));
  });
});

describe("unknown command", () => {
  test("an unknown command shows the notice and keeps the typed text in the draft", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/zzz");
      const frame = await frameOf(setup);
      expect(frame).toContain(UNKNOWN_TEXT);
      expect(frame).toContain("/zzz");
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });
});

/** A store with one open session, its models and one user message in the timeline. */
function openWithMessage(store: ReturnType<typeof createConsoleStore>, message: string | null): void {
  store.dispatch({ type: "session/opened", id: ID1, model: "m-a", turn: 1 });
  if (message !== null) store.dispatch({ type: "turn/submitted", turn: 1, text: message, sessionId: ID1 });
}

const HISTORY_ONE: HistoryPage = {
  ok: true,
  session_id: ID1,
  model: "m-a",
  created: 1,
  busy: false,
  offset: 0,
  total: 2,
  items: [
    { kind: "user", turn: 1, text: "first question" },
    { kind: "assistant", turn: 1, text: "an answer", tool_calls: [] },
  ],
};

describe("export", () => {
  test("/export with no session shows the notice and calls no API and no writer", async () => {
    const writes: string[] = [];
    const { setup, session } = await mount({}, false, undefined, async (name) => {
      writes.push(name);
      return name;
    });
    try {
      await command(setup, "/export");
      await settle(setup);
      expect(await frameOf(setup)).toContain(NO_SESSION_EXPORT_TEXT);
      expect(writes).toEqual([]);
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("/export while a turn runs is refused with the busy text", async () => {
    const { setup } = await mount({}, true);
    try {
      await command(setup, "/export");
      expect(await frameOf(setup)).toContain(BUSY_TEXT);
    } finally {
      await setup.dispose();
    }
  });

  test("/export reads the history route and hands the text and the name to the writer", async () => {
    const reads: string[] = [];
    const written: { name: string; text: string }[] = [];
    const { setup, store } = await mount(
      {
        getHistory: async (id: string) => {
          reads.push(id);
          return HISTORY_ONE;
        },
      },
      false,
      undefined,
      async (name, text) => {
        written.push({ name, text });
        return `${name} in the folder`;
      },
    );
    try {
      openWithMessage(store, null);
      await command(setup, "/export");
      await settle(setup);
      expect(reads).toEqual([ID1]);
      expect(written).toHaveLength(1);
      expect(written[0]?.name).toMatch(/^cerberus-export-01234567-\d{8}T\d{6}Z\.txt$/);
      expect(written[0]?.text).toContain("you: first question\n");
      expect(written[0]?.text).toContain("assistant: an answer\n");
      expect(written[0]?.text.endsWith("end of export\n")).toBe(true);
      expect(await frameOf(setup)).toContain("Exported");
    } finally {
      await setup.dispose();
    }
  });

  test("an export note has no error label, and a refused command still shows error:", async () => {
    const { setup, store } = await mount({ getHistory: async () => HISTORY_ONE }, false, undefined, async (name) => name);
    try {
      openWithMessage(store, null);
      await command(setup, "/export");
      await settle(setup);
      const note = await frameOf(setup);
      expect(note).toContain("Exported cerberus-export-");
      expect(note).not.toContain("error:");
      await command(setup, "/nope");
      await settle(setup);
      expect(await frameOf(setup)).toContain(`error: ${UNKNOWN_TEXT}`);
    } finally {
      await setup.dispose();
    }
  });

  test("without a writer, /export shows the failed notice and saves nothing", async () => {
    const { setup, store } = await mount({ getHistory: async () => HISTORY_ONE });
    try {
      openWithMessage(store, null);
      await command(setup, "/export");
      await settle(setup);
      expect(await frameOf(setup)).toContain(EXPORT_FAILED_TEXT);
    } finally {
      await setup.dispose();
    }
  });

  test("a failed history read shows the failed notice and no file is written", async () => {
    const writes: string[] = [];
    const { setup, store } = await mount({}, false, undefined, async (name) => {
      writes.push(name);
      return name;
    });
    try {
      openWithMessage(store, null);
      await command(setup, "/export");
      await settle(setup);
      expect(await frameOf(setup)).toContain(EXPORT_FAILED_TEXT);
      expect(writes).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });
});

describe("retry", () => {
  test("/retry with no session shows the notice and sends nothing", async () => {
    const { setup, session } = await mount();
    try {
      await command(setup, "/retry");
      await settle(setup);
      expect(await frameOf(setup)).toContain(NO_RETRY_TEXT);
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("/retry while a turn runs is refused with the busy text", async () => {
    const { setup, session } = await mount({}, true);
    try {
      await command(setup, "/retry");
      expect(await frameOf(setup)).toContain(BUSY_TEXT);
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });

  test("/retry sends the last message of the timeline once", async () => {
    const { setup, session, store } = await mount();
    try {
      openWithMessage(store, "say it again");
      await command(setup, "/retry");
      await settle(setup);
      expect(session.sent).toEqual(["say it again"]);
      // The timeline text is the exact text, so no stored-text notice shows.
      expect(await frameOf(setup)).not.toContain(SENT_STORED_TEXT);
    } finally {
      await setup.dispose();
    }
  });

  test("/retry on an opened session reads the newest user message from the history tail", async () => {
    const reads: { offset: number; limit: number }[] = [];
    const { setup, session, store } = await mount({
      getHistory: async (_id: string, options?: { offset?: number; limit?: number }) => {
        reads.push({ offset: options?.offset ?? 0, limit: options?.limit ?? 50 });
        return { ...HISTORY_ONE, total: 2, offset: options?.offset ?? 0 };
      },
    });
    try {
      openWithMessage(store, null);
      await command(setup, "/retry");
      await settle(setup);
      expect(reads).toEqual([
        { offset: 0, limit: 1 },
        { offset: 0, limit: 50 },
      ]);
      expect(session.sent).toEqual(["first question"]);
      // The text came from the server's masked copy, so the notice says so.
      expect(await frameOf(setup)).toContain(SENT_STORED_TEXT);
    } finally {
      await setup.dispose();
    }
  });

  test("a message the server cut is never sent again", async () => {
    const { setup, session, store } = await mount({
      getHistory: async () => ({
        ...HISTORY_ONE,
        total: 1,
        items: [{ kind: "user", turn: 1, text: "long text\n(truncated)" }],
      }),
    });
    try {
      openWithMessage(store, null);
      await command(setup, "/retry");
      await settle(setup);
      expect(await frameOf(setup)).toContain(TOO_LONG_TO_RETRY);
      expect(session.sent).toEqual([]);
    } finally {
      await setup.dispose();
    }
  });
});
