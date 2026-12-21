// The web session controller with fakes and no DOM (ADR 0040 D3). Ported from the terminal client's
// session tests; the cases are the same, the Bun-only parts are not used here.
import { expect, test } from "bun:test";
import {
  ApiError,
  NetworkError,
  createConsoleStore,
  type Api,
  type StreamEvent,
  type StreamHandlers,
} from "console-client-core";
import { STREAM_BUSY, STREAM_STOPPED, TOKEN_REFUSED, createConsoleSession } from "./session";

const SESSION = "a".repeat(32);
const unused = (name: string) => () => {
  throw new Error(`not used in this test: ${name}`);
};

/** A fake Api. Each test replaces the calls it needs; the others fail if they run. */
function fakeApi(over: Partial<Api>): Api {
  return {
    listModels: unused("listModels"),
    createSession: async () => ({ ok: true, session_id: SESSION, model: "fake-1" }),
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

const started = (turn: number, seq: number): StreamEvent => ({ type: "turn_started", turn, seq, model: "fake-1" });
const done = (turn: number, seq: number): StreamEvent => ({ type: "turn_done", turn, seq, text: "ok", model_calls: 1 });
const cancelled = (turn: number, seq: number): StreamEvent => ({
  type: "turn_failed",
  turn,
  seq,
  reason: "cancelled",
  text: "cancelled",
});

const noSleep = async () => {};

function setup(api: Api, extra: { maxRetries?: number } = {}) {
  const store = createConsoleStore();
  const session = createConsoleSession({
    api,
    store,
    sleep: noSleep,
    retryDelayMs: 0,
    maxRetries: extra.maxRetries ?? 3,
  });
  return { store, session };
}

test("the happy path creates a session, runs one turn and ends done", async () => {
  const calls: string[] = [];
  const api = fakeApi({
    createTurn: async (id, message) => {
      calls.push(`turn:${id}:${message}`);
      return { ok: true, turn: 1 };
    },
    streamEvents: async (_id, handlers: StreamHandlers) => {
      handlers.onEvent(started(1, 101));
      handlers.onEvent(done(1, 102));
    },
  });
  const { store, session } = setup(api);
  await session.send("hello");
  expect(calls).toEqual([`turn:${SESSION}:hello`]);
  expect(store.state.session.id).toBe(SESSION);
  expect(store.state.session.status).toBe("done");
  expect(store.state.timeline.map((e) => e.kind)).toEqual(["user", "started", "answer"]);
  expect(session.running).toBe(false);
});

test("the model set with setModel is used for the new session", async () => {
  const models: (string | undefined)[] = [];
  const api = fakeApi({
    createSession: async (model) => {
      models.push(model);
      return { ok: true, session_id: SESSION, model: "fake-2" };
    },
    createTurn: async () => ({ ok: true, turn: 1 }),
    streamEvents: async (_id, handlers) => {
      handlers.onEvent(done(1, 102));
    },
  });
  const { session } = setup(api);
  session.setModel("fake-2");
  await session.send("hello");
  expect(models).toEqual(["fake-2"]);
});

test("the refs of an accepted turn reach the user entry; a refused turn keeps the draft", async () => {
  const ref = { ref: `${SESSION}#2`, line: "step two of the run" };
  const api = fakeApi({
    createTurn: async () => ({ ok: true, turn: 1, refs: [ref] }),
    streamEvents: async (_id, handlers) => {
      handlers.onEvent(done(1, 102));
    },
  });
  const { store, session } = setup(api);
  let accepted = 0;
  await session.send("see @run", () => (accepted += 1));
  expect(accepted).toBe(1);
  const user = store.state.timeline.find((e) => e.kind === "user");
  expect(user?.refs).toEqual([{ ref: ref.ref, line: ref.line }]);

  const refused = fakeApi({
    createTurn: async () => {
      throw new ApiError(422, "bad_ref", "");
    },
  });
  const second = setup(refused);
  let calledBack = 0;
  await second.session.send("@run:x", () => (calledBack += 1));
  expect(calledBack).toBe(0);
  expect(second.store.state.errors.at(-1)?.code).toBe("bad_ref");
});

test("a stream that closes early is reopened from the last event id", async () => {
  const seen: (number | undefined)[] = [];
  let streams = 0;
  const api = fakeApi({
    createTurn: async () => ({ ok: true, turn: 1 }),
    streamEvents: async (_id, handlers, options) => {
      streams += 1;
      seen.push(options?.lastEventId);
      if (streams === 1) handlers.onEvent(started(1, 101));
      else handlers.onEvent(done(1, 102));
    },
  });
  const { store, session } = setup(api);
  await session.send("hello");
  expect(seen).toEqual([undefined, 101]);
  expect(store.state.session.status).toBe("done");
  expect(store.state.errors.length).toBe(0);
});

test("a network error while the stream opens is retried, then the turn ends", async () => {
  let streams = 0;
  const api = fakeApi({
    createTurn: async () => ({ ok: true, turn: 2 }),
    streamEvents: async (_id, handlers) => {
      streams += 1;
      if (streams === 1) throw new NetworkError();
      handlers.onEvent(done(2, 202));
    },
  });
  const { store, session } = setup(api);
  await session.send("again");
  expect(streams).toBe(2);
  expect(store.state.session.status).toBe("done");
});

test("the retries stop after the bound and the store shows the fixed text", async () => {
  let streams = 0;
  const waits: number[] = [];
  const api = fakeApi({
    createTurn: async () => ({ ok: true, turn: 1 }),
    streamEvents: async () => {
      streams += 1; // the stream closes at once, with no event
    },
  });
  const store = createConsoleStore();
  const session = createConsoleSession({
    api,
    store,
    maxRetries: 2,
    retryDelayMs: 7,
    sleep: async (ms) => {
      waits.push(ms);
    },
  });
  await session.send("hello");
  expect(streams).toBe(3); // one open and two retries
  expect(waits).toEqual([7, 7]);
  const last = store.state.errors.at(-1);
  expect(last?.text).toBe(STREAM_STOPPED);
  expect(session.running).toBe(false);
});

test("cancel names the turn that is running", async () => {
  const cancelCalls: [string, number][] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let opened: () => void = () => {};
  const streamOpened = new Promise<void>((resolve) => (opened = resolve));
  const api = fakeApi({
    createTurn: async () => ({ ok: true, turn: 3 }),
    streamEvents: async (_id, handlers) => {
      opened();
      await gate;
      handlers.onEvent(cancelled(3, 303));
    },
    cancelTurn: async (id, turn) => {
      cancelCalls.push([id, turn]);
      return { ok: true, turn };
    },
  });
  const { store, session } = setup(api);
  const sending = session.send("long task");
  await streamOpened;
  await session.cancel();
  expect(cancelCalls).toEqual([[SESSION, 3]]);
  release();
  await sending;
  expect(store.state.session.status).toBe("failed");
  expect(store.state.errors.length).toBe(0); // a cancel is not an error
});

/** Start a turn that stays open, change the screen with `change`, then cancel. Returns the cancel calls. */
async function cancelAfter(change: (store: ReturnType<typeof createConsoleStore>) => void) {
  const cancelCalls: [string, number][] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let opened: () => void = () => {};
  const streamOpened = new Promise<void>((resolve) => (opened = resolve));
  const api = fakeApi({
    createTurn: async () => ({ ok: true, turn: 4 }),
    streamEvents: async (_id, handlers) => {
      opened();
      await gate;
      handlers.onEvent(cancelled(4, 404));
    },
    cancelTurn: async (id, turn) => {
      cancelCalls.push([id, turn]);
      return { ok: true, turn };
    },
  });
  const { store, session } = setup(api);
  const sending = session.send("long task");
  await streamOpened;
  change(store);
  await session.cancel();
  release();
  await sending;
  return cancelCalls;
}

test("a cancel after a new session does not cancel the turn of the old session", async () => {
  const calls = await cancelAfter((store) => store.dispatch({ type: "session/cleared" }));
  expect(calls).toEqual([]);
});

test("a cancel after an opened session does not cancel the turn of the old session", async () => {
  const calls = await cancelAfter((store) =>
    store.dispatch({ type: "session/opened", id: "b".repeat(32), model: "fake-1", turn: 0 }),
  );
  expect(calls).toEqual([]);
});

test("cancel with no running turn does nothing", async () => {
  let called = false;
  const api = fakeApi({
    cancelTurn: async () => {
      called = true;
      throw new Error("not reached");
    },
  });
  const { session } = setup(api);
  await session.cancel();
  expect(called).toBe(false);
});

test("cancel before the turn number is known shows the fixed text and cancels nothing", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let cancelled = false;
  const api = fakeApi({
    createTurn: async () => {
      await gate;
      return { ok: true, turn: 1 };
    },
    streamEvents: async (_id, handlers) => {
      handlers.onEvent(done(1, 102));
    },
    cancelTurn: async () => {
      cancelled = true;
      return { ok: true, turn: 1 };
    },
  });
  const { store, session } = setup(api);
  const sending = session.send("hello");
  await session.cancel();
  release();
  await sending;
  expect(cancelled).toBe(false);
  expect(store.state.errors.map((e) => e.text)).toEqual(["No turn to cancel yet."]);
});

test("a not_running answer to cancel is ignored", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let opened: () => void = () => {};
  const streamOpened = new Promise<void>((resolve) => (opened = resolve));
  const api = fakeApi({
    createTurn: async () => ({ ok: true, turn: 1 }),
    streamEvents: async (_id, handlers) => {
      opened();
      await gate;
      handlers.onEvent(done(1, 102));
    },
    cancelTurn: async () => {
      throw new ApiError(409, "not_running", "No turn is running.");
    },
  });
  const { store, session } = setup(api);
  const sending = session.send("hello");
  await streamOpened;
  await session.cancel();
  release();
  await sending;
  expect(store.state.errors.length).toBe(0);
});

test("a second send while a turn runs is refused", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let opened: () => void = () => {};
  const streamOpened = new Promise<void>((resolve) => (opened = resolve));
  let turns = 0;
  const api = fakeApi({
    createTurn: async () => {
      turns += 1;
      return { ok: true, turn: 1 };
    },
    streamEvents: async (_id, handlers) => {
      opened();
      await gate;
      handlers.onEvent(done(1, 102));
    },
  });
  const { store, session } = setup(api);
  const first = session.send("one");
  await streamOpened;
  await session.send("two");
  expect(turns).toBe(1);
  expect(store.state.errors.at(-1)?.code).toBe("busy");
  release();
  await first;
});

test("a 401 shows the token text and nothing else", async () => {
  const api = fakeApi({
    createTurn: async () => {
      throw new ApiError(401, "unauthorized", "That request is not allowed.");
    },
  });
  const { store, session } = setup(api);
  await session.send("hello");
  expect(store.state.errors.at(-1)?.text).toBe(TOKEN_REFUSED);
  expect(TOKEN_REFUSED).toBe("Token refused. Another server may have replaced it. Restart one server.");
  expect(session.running).toBe(false);
});

test("another error shows the fixed text of its code, not the server text", async () => {
  const api = fakeApi({
    createTurn: async () => {
      throw new ApiError(404, "not_found", "server words");
    },
  });
  const { store, session } = setup(api);
  await session.send("hello");
  const last = store.state.errors.at(-1);
  expect(last?.code).toBe("not_found");
  expect(last?.text).toBe("The session was not found.");
  expect(last?.text).not.toContain("server words");
});

test("a hostile server field is never shown, in the error text or the code", async () => {
  const hostile = '<img src=x onerror="alert(1)">\u001b[31m‮ left';
  const api = fakeApi({
    createTurn: async () => {
      throw new ApiError(404, "not_found", hostile);
    },
  });
  const { store, session } = setup(api);
  await session.send("hello");
  const last = store.state.errors.at(-1);
  expect(last?.text).toBe("The session was not found.");
  expect(last?.text).not.toContain("<img");
  expect(last?.text).not.toContain("\u001b");
  expect(last?.text).not.toContain("‮");
  expect(last?.code).toBe("not_found");
});

test("a 409 busy on reconnect keeps the turn, so Escape still cancels it", async () => {
  const cancelCalls: [string, number][] = [];
  let streams = 0;
  const api = fakeApi({
    createTurn: async () => ({ ok: true, turn: 5 }),
    streamEvents: async (_id, handlers) => {
      streams += 1;
      if (streams === 1) {
        handlers.onEvent(started(5, 501));
        throw new NetworkError();
      }
      throw new ApiError(409, "busy", "server words");
    },
    cancelTurn: async (id, turn) => {
      cancelCalls.push([id, turn]);
      return { ok: true, turn };
    },
  });
  const { store, session } = setup(api);
  await session.send("long task");
  expect(store.state.errors.at(-1)?.code).toBe("busy");
  expect(store.state.errors.at(-1)?.text).toBe(STREAM_BUSY);
  expect(session.running).toBe(false);
  await session.cancel();
  expect(cancelCalls).toEqual([[SESSION, 5]]);
});

test("exhausted retries keep the turn, so Escape still cancels it", async () => {
  const cancelCalls: [string, number][] = [];
  const api = fakeApi({
    createTurn: async () => ({ ok: true, turn: 6 }),
    streamEvents: async () => {
      // The stream closes at once, with no event.
    },
    cancelTurn: async (id, turn) => {
      cancelCalls.push([id, turn]);
      return { ok: true, turn };
    },
  });
  const { store, session } = setup(api, { maxRetries: 1 });
  await session.send("hello");
  expect(store.state.errors.at(-1)?.text).toBe(STREAM_STOPPED);
  expect(STREAM_STOPPED).toContain("Press Escape to cancel it.");
  expect(session.running).toBe(false);
  await session.cancel();
  expect(cancelCalls).toEqual([[SESSION, 6]]);
});

test("a refused send does not drop the turn number of an earlier turn that may run", async () => {
  const cancelCalls: [string, number][] = [];
  let streams = 0;
  let turns = 0;
  const api = fakeApi({
    createTurn: async () => {
      turns += 1;
      if (turns === 1) return { ok: true, turn: 7 };
      throw new ApiError(409, "busy", "server words");
    },
    streamEvents: async () => {
      streams += 1; // the stream closes at once, with no event
    },
    cancelTurn: async (id, turn) => {
      cancelCalls.push([id, turn]);
      return { ok: true, turn };
    },
  });
  const { store, session } = setup(api, { maxRetries: 0 });
  await session.send("first");
  await session.send("second");
  expect(store.state.errors.at(-1)?.code).toBe("busy");
  expect(streams).toBe(1);
  await session.cancel();
  expect(cancelCalls).toEqual([[SESSION, 7]]);
});

test("onAccept runs once the server accepts the turn, and not on a refusal", async () => {
  let accepts = 0;
  const accepting = fakeApi({
    createTurn: async () => ({ ok: true, turn: 1 }),
    streamEvents: async (_id, handlers) => {
      handlers.onEvent(done(1, 102));
    },
  });
  const { session } = setup(accepting);
  await session.send("hello", () => {
    accepts += 1;
  });
  expect(accepts).toBe(1);

  const refusing = fakeApi({
    createTurn: async () => {
      throw new ApiError(401, "unauthorized", "That request is not allowed.");
    },
  });
  const refused = setup(refusing);
  await refused.session.send("hello", () => {
    accepts += 1;
  });
  expect(accepts).toBe(1);
  expect(refused.store.state.errors.at(-1)?.text).toBe(TOKEN_REFUSED);
});
