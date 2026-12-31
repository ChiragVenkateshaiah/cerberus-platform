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
  type RunView,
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
  THEME_BAD_TEXT,
  type SlashDeps,
  UNKNOWN_WEB_TEXT,
  COMPARE_MISSING_TEXT,
  POLICY_ARGUMENT_TEXT,
  RULES_ARGUMENT_TEXT,
} from "./commands";
import { NO_RETRY_TEXT, NO_SESSION_EXPORT_TEXT, QUIT_WEB_TEXT, SENT_STORED_TEXT, TOO_LONG_TO_RETRY, exportName } from "console-client-core";
import { EXPORT_NAME } from "./download";
import type { ConsoleSession } from "./session";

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
  const commands = createCommands({ api, store: () => store, session: () => session });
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

test("nothing is remembered: after a confirmed status read, an unconfirmed one asks and sends nothing", async () => {
  const calls: unknown[][] = [];
  const { commands } = setup(
    fakeApi({
      aws: async (...args) => {
        calls.push(args.slice(0, 2));
        return view({ command: "status", source: "live" });
      },
    }),
  );
  expect((await commands.readAws("status", true)).kind).toBe("done");
  expect(await commands.readAws("status", false)).toEqual({ kind: "ask" });
  expect(calls).toEqual([["status", true]]);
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
  // The texts shown as notes (not errors). A note is also in notes, so the other cases read one list.
  const noted: string[] = [];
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
    askLive: (command) => calls.push(`live ${command}`),
    exportSession: () => calls.push("export"),
    retry: () => calls.push("retry"),
    toggleTools: () => calls.push("tools"),
    openRun: () => calls.push("run"),
    openCompare: (arg) => calls.push(`compare ${arg}`),
    openFindings: () => calls.push("findings"),
    openPolicy: () => calls.push("policy"),
    openRules: () => calls.push("rules"),
    openImport: () => calls.push("import"),
    note: (text) => {
      noted.push(text);
      notes.push(text);
    },
    setTheme: (name) => calls.push(`theme ${name}`),
    tab: (arg) => calls.push(`tab ${arg}`),
    openTabs: () => calls.push("tabs"),
    fillDraft: (text) => calls.push(`fill ${text}`),
  };
  return { deps, calls, notes, noted };
}

test("/policy with extra text is refused with its notice, and opens nothing", () => {
  const fake = slashFake();
  runSlash("policy", "now", fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([POLICY_ARGUMENT_TEXT]);
});

test("/rules with extra text is refused with its notice, and opens nothing", () => {
  const fake = slashFake();
  runSlash("rules", "now", fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([RULES_ARGUMENT_TEXT]);
});

test("runSlash maps each command to its action, the same as the buttons", () => {
  const cases: [string, string, string[]][] = [
    ["sessions", "", ["sessions"]],
    ["new", "", ["new"]],
    ["delete", "", ["delete"]],
    ["cancel", "", ["cancel"]],
    ["status", "", ["live status"]],
    ["runs", "", ["live runs"]],
    ["cost", "", ["live cost"]],
    ["tools", "", ["tools"]],
    ["run", "", ["run"]],
    ["findings", "", ["findings"]],
    ["policy", "", ["policy"]],
    ["rules", "", ["rules"]],
    ["compare", "", ["compare "]],
    ["compare", "a".repeat(32), [`compare ${"a".repeat(32)}`]],
    ["theme", "light", ["theme light"]],
    ["tab", "new", ["tab new"]],
    ["tab", "2", ["tab 2"]],
    ["tabs", "", ["tabs"]],
    ["templates", "", ["palette"]],
    ["theme", "dark", ["theme dark"]],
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

// The theme argument is one built-in name. Any other text shows the fixed notice and is never shown back (card 21.20e).
test("a theme name that is not built in shows the fixed notice and never the typed text", () => {
  const fake = slashFake();
  runSlash("theme", "body{background:red}", fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([THEME_BAD_TEXT]);
});

test("a model name that no model has shows the fixed notice and never the typed text", () => {
  const fake = slashFake();
  const typed = "<img src=x onerror=alert(1)>";
  runSlash("model", typed, fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([NO_MODEL_TEXT]);
  expect(fake.notes.join(" ")).not.toContain(typed);
});

test("a model id with a 12-digit run is chosen when the argument is passed raw", () => {
  // The model id is compared as it is. The web app passes the raw argument (rawSlashArgument), so the id matches.
  const withRun = "m-x123456789012y";
  const fake = slashFake({ models: [{ id: withRun, label: "Run model", eval_status: "fixture ok" }] });
  runSlash("model", withRun, fake.deps);
  expect(fake.calls).toEqual([`choose ${withRun}`]);
  expect(fake.notes).toEqual([]);
});

test("help and quit show their fixed notices and call nothing", () => {
  const fake = slashFake();
  runSlash("help", "", fake.deps);
  runSlash("quit", "", fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([HELP_WEB_TEXT, QUIT_WEB_TEXT]);
  expect(fake.noted).toEqual([HELP_WEB_TEXT, QUIT_WEB_TEXT]);
});

test("export and retry run their actions, and say no session when none is open", () => {
  const fake = slashFake();
  runSlash("export", "", fake.deps);
  runSlash("retry", "", fake.deps);
  expect(fake.calls).toEqual(["export", "retry"]);
  expect(fake.notes).toEqual([]);
  const none = slashFake({ session: false });
  runSlash("export", "", none.deps);
  runSlash("retry", "", none.deps);
  expect(none.calls).toEqual([]);
  expect(none.notes).toEqual([NO_SESSION_EXPORT_TEXT, NO_RETRY_TEXT]);
});

test("export and retry are refused while a turn runs", () => {
  for (const name of ["export", "retry"]) {
    const fake = slashFake({ running: true });
    runSlash(name, "", fake.deps);
    expect(fake.calls).toEqual([]);
    expect(fake.notes).toEqual([BUSY_TEXT]);
  }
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

test("/import opens the import screen, with or without a typed argument, and sends nothing", () => {
  const fake = slashFake();
  runSlash("import", "", fake.deps);
  runSlash("import", "cerberus-export-01234567-20261220T143005Z.txt", fake.deps);
  expect(fake.calls).toEqual(["import", "import"]);
  expect(fake.notes).toEqual([]);
});

test("an unknown name shows the web notice and sends nothing", () => {
  const fake = slashFake();
  runSlash("zzz", "", fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toEqual([UNKNOWN_WEB_TEXT]);
});

const GOOD_ID = "0123456789abcdef0123456789abcdef";

/** A store with one open session and one user message in its timeline, and a fake API with a history. */
function openChat(items: HistoryPage["items"], total = items.length) {
  const store = createConsoleStore();
  store.dispatch({ type: "session/opened", id: GOOD_ID, model: "fake-1", turn: 1 });
  const sent: string[] = [];
  const api = {
    async getHistory(sessionId: string, options: { offset?: number; limit?: number } = {}) {
      const offset = options.offset ?? 0;
      return {
        ok: true,
        session_id: sessionId,
        model: "fake-1",
        created: 1,
        busy: false,
        offset,
        total,
        items: items.slice(offset, offset + (options.limit ?? 50)),
      } as HistoryPage;
    },
  } as unknown as Api;
  const session = { running: false, send: async (text: string) => void sent.push(text), cancel: async () => {}, setModel: () => {} };
  const commands = createCommands({ api, store: () => store, session: () => session as unknown as ConsoleSession });
  return { store, commands, sent, session };
}

test("the export of an open session is built from the history and named from the id and the clock", async () => {
  const chat = openChat([
    { kind: "user", turn: 1, text: "hello" },
    { kind: "assistant", turn: 1, text: "hi", tool_calls: [{ id: "c", name: "search", arguments: { q: "secret" } }] },
  ]);
  const out = await chat.commands.exportSession();
  expect(out).not.toBeNull();
  expect(EXPORT_NAME.test(out?.name ?? "")).toBe(true);
  expect(out?.name).toMatch(/^cerberus-export-01234567-\d{8}T\d{6}Z\.txt$/);
  expect(out?.text).toContain("you: hello\n");
  expect(out?.text).toContain("tool call: search\n");
  expect(out?.text).not.toContain("secret");
});

test("an export with no session open gives the notice and no file", async () => {
  const store = createConsoleStore();
  const api = { getHistory: async () => ({}) } as unknown as Api;
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const commands = createCommands({ api, store: () => store, session: () => session as unknown as ConsoleSession });
  expect(await commands.exportSession()).toBeNull();
  expect(store.state.errors.at(-1)?.text).toBe(NO_SESSION_EXPORT_TEXT);
});

test("retry sends the last message of the timeline once, with no stored-text notice", async () => {
  const chat = openChat([]);
  chat.store.dispatch({ type: "turn/submitted", turn: 1, text: "again please", sessionId: GOOD_ID });
  await chat.commands.retryLast();
  expect(chat.sent).toEqual(["again please"]);
  expect(chat.store.state.errors.some((e) => e.text === SENT_STORED_TEXT)).toBe(false);
});

test("retry from the history tail shows the stored-text notice before it sends", async () => {
  const chat = openChat([{ kind: "user", turn: 1, text: "short" }]);
  await chat.commands.retryLast();
  expect(chat.sent).toEqual(["short"]);
  expect(chat.store.state.errors.some((e) => e.text === SENT_STORED_TEXT)).toBe(true);
});

// B2 (web): a success note is a note entry, so the status bar labels it "note:", and a refusal stays "command" (error).
test("a success note has the note code and a refusal keeps the command code", () => {
  const { store, commands } = setup(fakeApi({}));
  commands.note("Export started: a.txt");
  expect(store.state.errors.at(-1)).toMatchObject({ code: "ui-note", text: "Export started: a.txt" });
  commands.notice("No such model.");
  expect(store.state.errors.at(-1)).toMatchObject({ code: "command", text: "No such model." });
});

test("the stored-text notice of a retry is a note, not an error", async () => {
  const chat = openChat([{ kind: "user", turn: 1, text: "short" }]);
  await chat.commands.retryLast();
  expect(chat.store.state.errors.find((e) => e.text === SENT_STORED_TEXT)?.code).toBe("ui-note");
});

test("retry reads the history tail of an opened session, and never sends a cut text", async () => {
  const cut = openChat([{ kind: "user", turn: 1, text: "long\n(truncated)" }]);
  await cut.commands.retryLast();
  expect(cut.sent).toEqual([]);
  expect(cut.store.state.errors.at(-1)?.text).toBe(TOO_LONG_TO_RETRY);
  const ok = openChat([{ kind: "user", turn: 1, text: "short" }]);
  await ok.commands.retryLast();
  expect(ok.sent).toEqual(["short"]);
});

test("retry with no user message gives the notice and sends nothing", async () => {
  const chat = openChat([{ kind: "assistant", turn: 1, text: "only", tool_calls: [] }]);
  await chat.commands.retryLast();
  expect(chat.sent).toEqual([]);
  expect(chat.store.state.errors.at(-1)?.text).toBe(NO_RETRY_TEXT);
});

test("the export name of any session id has the pinned shape", () => {
  expect(EXPORT_NAME.test(exportName(GOOD_ID, new Date("2026-12-20T14:30:05Z")))).toBe(true);
});

// The web console reads no settings file, so its help shows the default keys (card 21.20i).
test("the web help text shows the default chords as plain text", () => {
  expect(HELP_WEB_TEXT).toContain("Press Ctrl+K for the command list.");
  expect(HELP_WEB_TEXT).toContain("Keys: Ctrl+K palette, Ctrl+O sessions");
  expect(HELP_WEB_TEXT).toContain("F1 help, Alt+T new tab, Alt+W close tab, Alt+N next tab, Alt+P previous tab.");
});

function runView(id: string): RunView {
  return { ok: true, session_id: id, model: "fake-1", created: 1, busy: false, turns: 0, total: 0, truncated: false, cost: "none", steps: [] };
}

test("a run view that arrives after another session is opened is dropped, and the open one is kept", async () => {
  const late = deferred<RunView>();
  const { store, commands } = setup(
    fakeApi({
      getRun: async (id: string) => (id === A ? late.promise : runView(B)),
    }),
  );
  store.dispatch({ type: "session/opened", id: A, model: "fake-1", turn: 1 });
  const pending = commands.loadRun();
  store.dispatch({ type: "session/opened", id: B, model: "fake-1", turn: 1 });
  late.resolve(runView(A));
  expect(await pending).toBeNull();
  store.dispatch({ type: "session/opened", id: A, model: "fake-1", turn: 1 });
  expect((await commands.loadRun())?.session_id).toBe(A);
});

// The compare (card 21.20j, slice D): two GETs, a 404 gives the fixed sentence, a reply of another session is refused.
function runOf(id: string, steps: unknown[] = [], over: Partial<RunView> = {}): RunView {
  return { ok: true, session_id: id, model: "fake-1", created: 1, busy: false, turns: 1, total: steps.length, truncated: false, cost: "none", steps, ...over } as RunView;
}

const LEFT = "a".repeat(32);
const RIGHT = "b".repeat(32);
const STEP = { kind: "model_call", turn: 1, name: "", status: "ok", stop_reason: "tool_use", tokens_in: 3, tokens_out: 1, timed: false, duration_ms: 0 };

test("compare fetches the two runs, left then right, and returns the diff", async () => {
  const asked: string[] = [];
  const api = fakeApi({
    getRun: async (id: string) => {
      asked.push(id);
      return runOf(id, id === LEFT ? [STEP] : [{ ...STEP, status: "failed" }, STEP]);
    },
  });
  const { commands, store } = setup(api);
  const result = await commands.compare(`${LEFT} ${RIGHT}`);
  expect(asked).toEqual([LEFT, RIGHT]);
  expect(result?.identical).toBe(false);
  expect(result?.rows.map((row) => row.side)).toEqual(["both", "right_only"]);
  expect(footer(store)).toBe("none");
});

test("compare with a bad or same id gives the notice and fetches nothing", async () => {
  const asked: string[] = [];
  const api = fakeApi({
    getRun: async (id: string) => {
      asked.push(id);
      return runOf(id);
    },
  });
  const { commands, store } = setup(api);
  expect(await commands.compare("short")).toBeNull();
  expect(footer(store)).toBe("The session id is not valid.");
  expect(await commands.compare(`${LEFT} ${LEFT}`)).toBeNull();
  expect(footer(store)).toBe("Choose two different sessions. This is the same session twice.");
  expect(asked).toEqual([]);
});

test("a 404 on one run gives the fixed sentence, and the server text is not shown", async () => {
  const api = fakeApi({
    getRun: async (id: string) => {
      if (id === RIGHT) throw new ApiError(404, "not_found", "server text <b>x</b>");
      return runOf(id);
    },
  });
  const { commands, store } = setup(api);
  expect(await commands.compare(`${LEFT} ${RIGHT}`)).toBeNull();
  expect(footer(store)).toBe(COMPARE_MISSING_TEXT);
  expect(footer(store)).not.toContain("server text");
});

test("a reply for another session is refused, and nothing is compared", async () => {
  const api = fakeApi({ getRun: async () => runOf(RIGHT) });
  const { commands, store } = setup(api);
  expect(await commands.compare(`${LEFT} ${RIGHT}`)).toBeNull();
  expect(footer(store)).toBe("The reply is for another session. Nothing is compared.");
});

test("a run of more than 100 steps is cut to 100 and marked truncated", async () => {
  const api = fakeApi({
    getRun: async (id: string) => runOf(id, Array.from({ length: 150 }, () => STEP)),
  });
  const { commands } = setup(api);
  const result = await commands.compare(`${LEFT} ${RIGHT}`);
  expect(result?.rows.length).toBe(100);
  expect(result?.truncated).toBe(true);
});

// Card 21.20p: a name that is not a built-in is a template. The result fills the draft and nothing is sent.
test("a template with no argument fills the draft with its text, once, and sends nothing", () => {
  const fake = slashFake();
  runSlash("summarise", "", fake.deps);
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0]).toMatch(/^fill Summarise this session in five lines/);
  expect(fake.notes).toEqual([]);
});

test("a template with a run reference fills the draft with the reference", () => {
  const fake = slashFake();
  runSlash("why-failed", `@run:${A}`, fake.deps);
  expect(fake.calls).toEqual([`fill Use the run tool on @run:${A}. Say which step failed and why. Cite the step number and the recorded reason. If no step failed, say so.`]);
  expect(fake.notes).toEqual([]);
});

test("a template with the wrong argument shows its usage notice, and the draft is left alone", () => {
  const fake = slashFake();
  runSlash("why-failed", "", fake.deps);
  runSlash("summarise", "extra words", fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toHaveLength(2);
  expect(fake.notes[0]).toContain("/why-failed takes 1 argument");
  expect(fake.notes[1]).toBe("/summarise takes no argument.");
});

test("a hostile or 10 KB argument gives a fixed notice and is never shown back", () => {
  const fake = slashFake();
  const typed = `${HOSTILE}\u202e${"x".repeat(10_000)}`;
  runSlash("why-failed", typed, fake.deps);
  runSlash("why-failed", "x".repeat(10_000), fake.deps);
  expect(fake.calls).toEqual([]);
  expect(fake.notes).toHaveLength(2);
  expect(fake.notes[0]).toBe("/why-failed takes 1 argument: @run:<id>[#n].");
  expect(fake.notes[1]).toContain("must be one complete reference");
  expect(fake.notes.join(" ")).not.toContain("img");
});

test("a template still fills the draft while a turn runs, and sends nothing (owner decision 2026-12-22)", () => {
  const fake = slashFake({ running: true });
  runSlash("summarise", "", fake.deps);
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0]).toMatch(/^fill Summarise this session in five lines/);
  expect(fake.notes).toEqual([]);
});

test("a name that is no template and no command is unknown, including the object names", () => {
  for (const name of ["nope", "__proto__", "constructor", "toString"]) {
    const fake = slashFake();
    runSlash(name, "", fake.deps);
    expect(fake.calls).toEqual([]);
    expect(fake.notes).toEqual([UNKNOWN_WEB_TEXT]);
  }
});

test("a built-in name still wins over a template: /templates opens the palette and fills nothing", () => {
  const fake = slashFake();
  runSlash("templates", "", fake.deps);
  expect(fake.calls).toEqual(["palette"]);
  expect(fake.notes).toEqual([]);
});
