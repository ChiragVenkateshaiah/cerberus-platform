// The web command logic with fakes and no DOM (ADR 0041 D3 and D5, ADR 0040 D2). The cases are the
// terminal client's command cases: the late history reply, the discard, the refusal while a turn runs,
// the confirm default No, and hostile server text that stays data.
import { expect, test } from "bun:test";
import {
  ApiError,
  createConsoleStore,
  type Api,
  type AwsView,
  type HistoryPage,
  type Model,
  type SessionSummary,
} from "console-client-core";
import {
  AWS_BUSY_TEXT,
  BUSY_TEXT,
  NO_SESSION_TEXT,
  deleteBody,
  createCommands,
  historyRows,
  modelRows,
  sessionRows,
  MORE_ROW,
  HELP_WEB_TEXT,
  NO_MODEL_TEXT,
  runSlash,
  type SlashDeps,
  UNKNOWN_WEB_TEXT,
} from "./commands";
import { EXPORT_TEXT, QUIT_WEB_TEXT } from "console-client-core";

const A = "a".repeat(32);
const B = "b".repeat(32);
const HOSTILE = "<img src=x onerror=alert(1)>\u001b[31m";
const unused = (name: string) => () => {
  throw new Error(`not used in this test: ${name}`);
};

function summary(id: string, over: Partial<SessionSummary> = {}): SessionSummary {
  return { busy: false, created: 1, model: "fake-1", session_id: id, turns: 2, title: "a title", preview: "", ...over };
}

function page(id: string, offset = 0, items: HistoryPage["items"] = [], total = items.length): HistoryPage {
  return { ok: true, session_id: id, model: "fake-1", created: 1, busy: false, total, offset, items };
}

function view(over: Partial<AwsView> = {}): AwsView {
  return { ok: true, command: "runs", source: "recorded", available: true, text: "one run", ...over };
}

/** A promise the test resolves or rejects by hand, to show a reply that comes late. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A fake Api. Each test replaces the calls it needs; the others fail if they run. */
function fakeApi(over: Partial<Api>): Api {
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

/** A fake session: running is set by the test, and setModel is recorded. */
function fakeSession() {
  const models: string[] = [];
  const session = {
    running: false,
    send: unused("send"),
    cancel: unused("cancel"),
    setModel(model: string) {
      models.push(model);
    },
  };
  return { session, models };
}

function setup(api: Api) {
  const store = createConsoleStore();
  const { session, models } = fakeSession();
  const commands = createCommands({ api, store, session });
  return { store, session, models, commands };
}

/** The text of the footer: the last error entry, or "none". */
const footer = (store: ReturnType<typeof createConsoleStore>) => store.state.errors.at(-1)?.text ?? "none";

const MODEL: Model = { id: "fake-1", label: "Fake 1", eval_status: "pending" };

test("modelRows shows each label and eval status as data", () => {
  expect(modelRows([MODEL, { id: "x", label: HOSTILE, eval_status: "ok" }])).toEqual([
    "Fake 1  pending",
    `${HOSTILE}  ok`,
  ]);
});

test("loadModels stores the list the screen shows", async () => {
  const { store, commands } = setup(fakeApi({ listModels: async () => ({ ok: true, models: [MODEL] }) }));
  await commands.loadModels();
  expect(store.state.session.models).toEqual([MODEL]);
});

test("chooseModel sets the model for the next turn, and a bad index sets nothing", async () => {
  const { store, models, commands } = setup(fakeApi({}));
  store.dispatch({ type: "models/loaded", models: [MODEL] });
  expect(commands.chooseModel(0)).toBe(true);
  expect(commands.chooseModel(1)).toBe(false);
  expect(models).toEqual(["fake-1"]);
});

test("sessionRows shows the title, the model, the turns, the busy flag and the id prefix", () => {
  expect(sessionRows([summary(A, { busy: true, turns: 3 })])).toEqual([`a title  fake-1  3 turns  busy  ${A.slice(0, 8)}`]);
});

test("loadSessions stores the list of sessions", async () => {
  const { store, commands } = setup(fakeApi({ listSessions: async () => ({ ok: true, sessions: [summary(A)] }) }));
  await commands.loadSessions();
  expect(store.state.sessions.map((s) => s.session_id)).toEqual([A]);
});

test("openSession opens the session and shows its first page of 50 items", async () => {
  const calls: unknown[][] = [];
  const { store, commands } = setup(
    fakeApi({
      getHistory: async (...args) => {
        calls.push(args);
        return page(A, 0, [{ kind: "user", turn: 1, text: "hi" }], 1);
      },
    }),
  );
  expect(await commands.openSession(summary(A))).toBe(true);
  expect(calls).toEqual([[A, { limit: 50 }]]);
  expect(store.state.session.id).toBe(A);
  expect(store.state.history?.items.length).toBe(1);
  expect(commands.historyPending()).toBe(false);
});

test("openSession during a running turn shows the busy text and opens nothing", async () => {
  let asked = false;
  const { store, session, commands } = setup(
    fakeApi({
      getHistory: async () => {
        asked = true;
        return page(A);
      },
    }),
  );
  session.running = true;
  expect(await commands.openSession(summary(A))).toBe(false);
  expect(asked).toBe(false);
  expect(store.state.session.id).toBeNull();
  expect(footer(store)).toBe(BUSY_TEXT);
});

test("a late history reply does not replace the panel of a newer open", async () => {
  const late = deferred<HistoryPage>();
  const { store, commands } = setup(
    fakeApi({
      getHistory: async (id: string) => (id === A ? late.promise : page(B, 0, [], 0)),
    }),
  );
  const first = commands.openSession(summary(A));
  expect(commands.historyPending()).toBe(true);
  expect(await commands.openSession(summary(B))).toBe(true);
  late.resolve(page(A, 0, [], 0));
  expect(await first).toBe(false);
  expect(store.state.session.id).toBe(B);
  expect(store.state.history?.sessionId).toBe(B);
});

test("Escape discards a pending history reply: it opens nothing", async () => {
  const late = deferred<HistoryPage>();
  const { store, commands } = setup(fakeApi({ getHistory: async () => late.promise }));
  const pending = commands.openSession(summary(A));
  commands.discardHistory();
  late.resolve(page(A, 0, [{ kind: "user", turn: 1, text: "late" }], 1));
  expect(await pending).toBe(false);
  expect(commands.historyPending()).toBe(false);
  expect(store.state.history).toBeNull();
});

test("a failed history read shows the fixed text of its code, not the server text", async () => {
  const { store, commands } = setup(
    fakeApi({
      getHistory: async () => {
        throw new ApiError(403, "forbidden", HOSTILE);
      },
    }),
  );
  expect(await commands.openSession(summary(A))).toBe(false);
  expect(footer(store)).toBe("The server refused access.");
  expect(commands.historyPending()).toBe(false);
});

test("a failed read of a history reply that was discarded shows nothing", async () => {
  const late = deferred<HistoryPage>();
  const { store, commands } = setup(fakeApi({ getHistory: async () => late.promise }));
  const pending = commands.openSession(summary(A));
  commands.discardHistory();
  late.reject(new ApiError(403, "forbidden", "x"));
  expect(await pending).toBe(false);
  expect(footer(store)).toBe("none");
});

test("historyRows lists the items, then the more row only when the server has more", () => {
  const items: HistoryPage["items"] = [
    { kind: "user", turn: 1, text: "hi" },
    { kind: "turn_failed", turn: 1, reason: "boom" },
  ];
  const full = { sessionId: A, total: 2, offset: 0, items: items.map((i, n) => ({ ...i, key: `h${n}` })) };
  expect(historyRows(full)).toEqual(["you: hi", "turn 1 failed: boom"]);
  expect(historyRows({ ...full, total: 3 })).toEqual(["you: hi", "turn 1 failed: boom", MORE_ROW]);
  expect(historyRows(null)).toEqual([]);
});

test("loadMore asks for the next offset and appends nothing when no history is open", async () => {
  const calls: unknown[][] = [];
  const { store, commands } = setup(
    fakeApi({
      getHistory: async (...args) => {
        calls.push(args);
        return page(A, 1, [{ kind: "user", turn: 2, text: "next" }], 2);
      },
    }),
  );
  expect(await commands.loadMore()).toBe(false);
  expect(calls).toEqual([]);
  store.dispatch({ type: "session/opened", id: A, model: "fake-1", turn: 1 });
  store.dispatch({ type: "history/loaded", page: page(A, 0, [{ kind: "user", turn: 1, text: "first" }], 2) });
  expect(await commands.loadMore()).toBe(true);
  expect(calls).toEqual([[A, { offset: 1, limit: 50 }]]);
  expect(store.state.history?.offset).toBe(1);
});

test("a late load-more reply of an old session is dropped after another open", async () => {
  const late = deferred<HistoryPage>();
  const { store, commands } = setup(
    fakeApi({
      getHistory: async (id: string) => (id === A ? late.promise : page(B)),
    }),
  );
  store.dispatch({ type: "session/opened", id: A, model: "fake-1", turn: 1 });
  store.dispatch({ type: "history/loaded", page: page(A, 0, [], 2) });
  const more = commands.loadMore();
  expect(await commands.openSession(summary(B))).toBe(true);
  late.resolve(page(A, 1, [], 2));
  expect(await more).toBe(false);
  expect(store.state.history?.sessionId).toBe(B);
});

test("newSession is refused while a turn runs, and clears the session when idle", () => {
  const { store, session, commands } = setup(fakeApi({}));
  store.dispatch({ type: "session/created", id: A, model: "fake-1" });
  session.running = true;
  expect(commands.newSession()).toBe(false);
  expect(store.state.session.id).toBe(A);
  expect(footer(store)).toBe(BUSY_TEXT);
  session.running = false;
  expect(commands.newSession()).toBe(true);
  expect(store.state.session.id).toBeNull();
});

test("startDelete gives the id to confirm, or a notice when there is none or a turn runs", () => {
  const { store, session, commands } = setup(fakeApi({}));
  expect(commands.startDelete()).toBeNull();
  expect(footer(store)).toBe(NO_SESSION_TEXT);
  store.dispatch({ type: "session/created", id: A, model: "fake-1" });
  expect(commands.startDelete()).toBe(A);
  session.running = true;
  expect(commands.startDelete()).toBeNull();
  expect(footer(store)).toBe(BUSY_TEXT);
});

test("the delete body keeps the session id as data after the fixed sentence", () => {
  expect(deleteBody(A)).toBe(`Session ${A}. The server deletes the session file.`);
});

test("the delete confirm defaults to No: only an explicit true deletes", async () => {
  let deleted = 0;
  const { store, commands } = setup(
    fakeApi({
      deleteSession: async () => {
        deleted += 1;
        return { ok: true, session_id: A };
      },
    }),
  );
  store.dispatch({ type: "session/created", id: A, model: "fake-1" });
  expect(await commands.confirmDelete(A, false)).toBe(false);
  expect(deleted).toBe(0);
  expect(store.state.session.id).toBe(A);
  expect(await commands.confirmDelete(A, true)).toBe(true);
  expect(deleted).toBe(1);
  expect(store.state.session.id).toBeNull();
});

test("confirmDelete during a running turn deletes nothing and shows the busy text", async () => {
  let deleted = false;
  const { store, session, commands } = setup(
    fakeApi({
      deleteSession: async () => {
        deleted = true;
        return { ok: true, session_id: A };
      },
    }),
  );
  store.dispatch({ type: "session/created", id: A, model: "fake-1" });
  session.running = true;
  expect(await commands.confirmDelete(A, true)).toBe(false);
  expect(deleted).toBe(false);
  expect(footer(store)).toBe(BUSY_TEXT);
});

test("confirmDelete deletes nothing when the open session is no longer the one confirmed", async () => {
  let deleted = false;
  const { store, commands } = setup(
    fakeApi({
      deleteSession: async () => {
        deleted = true;
        return { ok: true, session_id: A };
      },
    }),
  );
  store.dispatch({ type: "session/created", id: B, model: "fake-1" });
  expect(await commands.confirmDelete(A, true)).toBe(false);
  expect(deleted).toBe(false);
});

test("a failed delete shows the fixed text of its code and keeps the session", async () => {
  const { store, commands } = setup(
    fakeApi({
      deleteSession: async () => {
        throw new ApiError(409, "busy", HOSTILE);
      },
    }),
  );
  store.dispatch({ type: "session/created", id: A, model: "fake-1" });
  expect(await commands.confirmDelete(A, true)).toBe(false);
  expect(footer(store)).toBe("A turn or a stream is already running.");
  expect(store.state.session.id).toBe(A);
});

test("runs is read with confirm false, and the reply is returned as it is", async () => {
  const calls: unknown[][] = [];
  const { commands } = setup(
    fakeApi({
      aws: async (...args) => {
        calls.push(args.slice(0, 2));
        return view({ command: "runs", text: HOSTILE });
      },
    }),
  );
  const outcome = await commands.readAws("runs", false);
  expect(calls).toEqual([["runs", false]]);
  expect(outcome).toEqual({ kind: "done", view: view({ command: "runs", text: HOSTILE }) });
  expect(commands.awsPending()).toBe(false);
});

test("status asks first: without the confirm no read is sent, every time", async () => {
  let reads = 0;
  const { commands } = setup(
    fakeApi({
      aws: async () => {
        reads += 1;
        return view({ command: "status", source: "live" });
      },
    }),
  );
  expect(await commands.readAws("status", false)).toEqual({ kind: "ask" });
  expect(await commands.readAws("status", false)).toEqual({ kind: "ask" });
  expect(reads).toBe(0);
});

test("only the confirmed status sends the live read with confirm true", async () => {
  const calls: unknown[][] = [];
  const { commands } = setup(
    fakeApi({
      aws: async (...args) => {
        calls.push(args.slice(0, 2));
        return view({ command: "status", source: "live" });
      },
    }),
  );
  const outcome = await commands.readAws("status", true);
  expect(calls).toEqual([["status", true]]);
  expect(outcome.kind).toBe("done");
});

test("a view with available false is returned with its text, as the server sends it", async () => {
  const { commands } = setup(
    fakeApi({ aws: async () => view({ command: "status", source: "live", available: false, text: "not set up" }) }),
  );
  expect(await commands.readAws("status", true)).toEqual({
    kind: "done",
    view: view({ command: "status", source: "live", available: false, text: "not set up" }),
  });
});

test("one AWS read at a time: a second read shows the busy text and sends nothing", async () => {
  const late = deferred<AwsView>();
  let reads = 0;
  const { store, commands } = setup(
    fakeApi({
      aws: async () => {
        reads += 1;
        return late.promise;
      },
    }),
  );
  const first = commands.readAws("runs", false);
  expect(commands.awsPending()).toBe(true);
  expect(await commands.readAws("cost", false)).toEqual({ kind: "busy" });
  expect(reads).toBe(1);
  expect(footer(store)).toBe(AWS_BUSY_TEXT);
  late.resolve(view());
  expect((await first).kind).toBe("done");
});

test("Escape discards a pending AWS read: its late reply is not shown", async () => {
  const late = deferred<AwsView>();
  const { commands } = setup(fakeApi({ aws: async () => late.promise }));
  const pending = commands.readAws("runs", false);
  commands.discardAws();
  expect(commands.awsPending()).toBe(false);
  late.resolve(view({ text: "late" }));
  expect(await pending).toEqual({ kind: "discarded" });
});

test("a read that fails after a discard is discarded, not failed", async () => {
  const late = deferred<AwsView>();
  const { store, commands } = setup(fakeApi({ aws: async () => late.promise }));
  const pending = commands.readAws("cost", false);
  commands.discardAws();
  late.reject(new ApiError(500, "unknown", HOSTILE));
  expect(await pending).toEqual({ kind: "discarded" });
  expect(footer(store)).toBe("none");
});

test("a failed AWS read shows the fixed text and no view", async () => {
  const { store, commands } = setup(
    fakeApi({
      aws: async () => {
        throw new ApiError(404, "not_found", HOSTILE);
      },
    }),
  );
  expect(await commands.readAws("runs", false)).toEqual({ kind: "failed" });
  expect(footer(store)).toBe("The session was not found.");
  expect(commands.awsPending()).toBe(false);
});

test("the notice of a fixed command text never holds server text", () => {
  const { store, commands } = setup(fakeApi({}));
  commands.notice("fixed");
  expect(footer(store)).toBe("fixed");
});

// The palette and the typed "/" line (card 21.20b): runSlash maps a name to the same actions as the buttons.
type SlashCall = string;
function slashFake(over: { running?: boolean; session?: boolean; models?: Model[] } = {}) {
  const calls: SlashCall[] = [];
  const notes: string[] = [];
  const models = over.models ?? [
    { id: "m-a", label: "Model A", eval_status: "fixture ok" },
    { id: "m-b", label: "Model B", eval_status: "fixture held" },
  ];
  const deps: SlashDeps = {
    running: () => over.running === true,
    sessionOpen: () => over.session !== false,
    models: () => models,
    notice: (text) => notes.push(text),
    chooseModel: (id) => calls.push(`choose ${id}`),
    focusModel: () => calls.push("focus model"),
    openPalette: () => calls.push("palette"),
    openSessions: () => calls.push("sessions"),
    newSession: () => calls.push("new"),
    askDelete: () => calls.push("delete"),
    cancel: () => calls.push("cancel"),
    askStatus: () => calls.push("status"),
    readView: (command) => calls.push(`view ${command}`),
    toggleTools: () => calls.push("tools"),
  };
  return { deps, calls, notes };
}

test("runSlash maps each command to its action, the same as the buttons", () => {
  const cases: [string, string, string[]][] = [
    ["sessions", "", ["sessions"]],
    ["new", "", ["new"]],
    ["delete", "", ["delete"]],
    ["cancel", "", ["cancel"]],
    ["status", "", ["status"]],
    ["runs", "", ["view runs"]],
    ["cost", "", ["view cost"]],
    ["tools", "", ["tools"]],
    ["model", "", ["focus model"]],
    ["model", "m-b", ["choose m-b"]],
    ["model", "Model A", ["choose m-a"]],
    ["", "", ["palette"]],
  ];
  for (const [name, arg, expected] of cases) {
    const fake = slashFake();
    runSlash(name, arg, fake.deps);
    expect(fake.calls).toEqual(expected);
    expect(fake.notes).toEqual([]);
  }
});

test("a model name that no model has shows the fixed notice and never the typed text", () => {
  const fake = slashFake();
  const typed = "<img src=x onerror=alert(1)>";
  runSlash("model", typed, fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([NO_MODEL_TEXT]);
  expect(fake.notes.join(" ")).not.toContain(typed);
});

test("help, quit and export show their fixed notices and call nothing", () => {
  const fake = slashFake();
  runSlash("help", "", fake.deps);
  runSlash("quit", "", fake.deps);
  runSlash("export", "", fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([HELP_WEB_TEXT, QUIT_WEB_TEXT, EXPORT_TEXT]);
  expect(EXPORT_TEXT).toBe("Export arrives in 21.20c");
});

test("the session commands are refused while a turn runs", () => {
  for (const name of ["sessions", "new", "delete"]) {
    const fake = slashFake({ running: true });
    runSlash(name, "", fake.deps);
    expect(fake.calls).toEqual([]);
    expect(fake.notes).toEqual([BUSY_TEXT]);
  }
  const cancel = slashFake({ running: true });
  runSlash("cancel", "", cancel.deps);
  expect(cancel.calls).toEqual(["cancel"]);
});

test("delete with no session open shows the notice and asks nothing", () => {
  const fake = slashFake({ session: false });
  runSlash("delete", "", fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([NO_SESSION_TEXT]);
});

test("an unknown name shows the web notice and sends nothing", () => {
  const fake = slashFake();
  runSlash("zzz", "", fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([UNKNOWN_WEB_TEXT]);
});

test("export is a notice only: no API is in reach of runSlash, and the store gets the fixed text", () => {
  const store = createConsoleStore();
  const fake = slashFake();
  runSlash("export", "", {
    ...fake.deps,
    notice: (text) => store.dispatch({ type: "api/error", code: "command", text }),
  });
  expect(fake.calls).toEqual([]);
  expect(store.state.errors.at(-1)?.text).toBe("Export arrives in 21.20c");
});
