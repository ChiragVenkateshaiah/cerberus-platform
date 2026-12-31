// Hostile and faulty input: the token's path, broken streams, late events and memory bounds.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEffect, createRoot } from "solid-js";
import { createApi, MAX_REPLY_BYTES, type FetchLike } from "./api";
import type { StreamEvent } from "./api-schema.gen";
import { ApiError, ConfigError, ERROR_CODES, NetworkError } from "./errors";
import { decodeFrame } from "./events";
import { initialState, MAX_ERRORS, MAX_TIMELINE, reduce, type Action, type ConsoleState } from "./reducer";
import { SseParser, type SseItem } from "./sse";
import { conforms } from "./validate";
import { createConsoleStore } from "./store";

const TOKEN = "0123456789abcdef".repeat(4);
const SID = "0123456789abcdef0123456789abcdef";
const enc = new TextEncoder();

const started = (turn: number): StreamEvent => ({ type: "turn_started", turn, seq: turn * 100 + 1, model: "fake" });
const done = (turn: number, pos = 2): StreamEvent => ({ type: "turn_done", turn, seq: turn * 100 + pos, text: "a", model_calls: turn });
const frame = (e: StreamEvent) => `id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
const apply = (state: ConsoleState, ...events: StreamEvent[]) =>
  events.reduce((s, event) => reduce(s, { type: "stream/event", event }), state);

test("the request goes to the literal loopback host for each accepted form, and no other host is accepted", async () => {
  // ADR 0050 Amendment 2 D13 e: only the two literal forms. "127.1" is refused (the URL parser would rewrite it).
  for (const [baseUrl, expected] of [
    ["http://127.0.0.1:8765", "http://127.0.0.1:8765/api/inv/models"],
    ["http://[::1]:8765", "http://[::1]:8765/api/inv/models"],
  ] as const) {
    let url = "";
    const fetch: FetchLike = async (input) => {
      url = input;
      return Response.json({ ok: true, models: [] });
    };
    await createApi({ baseUrl, token: TOKEN, fetch }).listModels();
    expect(url).toBe(expected);
  }
  for (const baseUrl of [
    "http://127.1:8765",
    "http://0.0.0.0:8765",
    "http://127.0.0.2:8765",
    "http://localhost:8765",
    "http://LOCALHOST:8765/",
    "http://localhost.:8765",
    "http://127.0.0.1.example.com",
    "http://localhost.example.com",
    "http://user@127.0.0.1:8765",
    "http://user:pw@127.0.0.1:8765",
    "http://127.0.0.1@example.com",
    "http://example.com\\@127.0.0.1",
    "http://127.0.0.1:8765#f",
    "ws://127.0.0.1:8765",
    "file:///etc/passwd",
  ]) {
    expect(() => createApi({ baseUrl, token: TOKEN })).toThrow(ConfigError);
  }
});

test("a redirect is not followed, for a request or for the stream", async () => {
  const seen: string[] = [];
  const other = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      seen.push(req.url);
      return Response.json({ ok: true, models: [] });
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(null, { status: 307, headers: { location: `http://127.0.0.1:${other.port}/` } }),
  });
  try {
    const api = createApi({ baseUrl: `http://127.0.0.1:${server.port}`, token: TOKEN });
    await expect(api.listModels()).rejects.toBeInstanceOf(NetworkError);
    await expect(api.streamEvents(SID, { onEvent() {} })).rejects.toBeInstanceOf(NetworkError);
    expect(seen).toEqual([]);
  } finally {
    server.stop(true);
    other.stop(true);
  }
});

test("an HTTP proxy in the environment never gets the request or the token", async () => {
  let proxied = 0;
  let reached = 0;
  const proxy = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      proxied++;
      return new Response("{}");
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      reached++;
      return Response.json({ ok: true, models: [] });
    },
  });
  try {
    const code = `import { createApi } from ${JSON.stringify(join(import.meta.dir, "api.ts"))};
      const api = createApi({ baseUrl: "http://127.0.0.1:${server.port}", token: "${TOKEN}" });
      await api.listModels();
      await api.streamEvents("${SID}", { onEvent() {} }).catch(() => {});`;
    const address = `http://127.0.0.1:${proxy.port}`;
    const child = Bun.spawn([process.execPath, "-e", code], {
      env: { HTTP_PROXY: address, http_proxy: address, ALL_PROXY: address },
    });
    expect(await child.exited).toBe(0);
    expect(proxied).toBe(0);
    expect(reached).toBe(2);
  } finally {
    proxy.stop(true);
    server.stop(true);
  }
});

test("each error code the server source sends is a known code", () => {
  const console_ = join(import.meta.dir, "..", "..");
  const app = readFileSync(join(console_, "cerberus_investigator", "app.py"), "utf8");
  const guard = readFileSync(join(console_, "cerberus_app", "server.py"), "utf8");
  const sent = [
    ...[...app.matchAll(/^ {4}"([a-z_]+)": \(\d{3},/gm)].map((m) => m[1]),
    ...[...guard.matchAll(/"error": "([a-z_]+)"/g)].map((m) => m[1]),
  ];
  expect(sent).toContain("forbidden");
  expect(sent.length).toBeGreaterThan(10);
  for (const code of sent) expect(ERROR_CODES as readonly string[]).toContain(code);
});

test("an endless error body is cut off and does not stay in memory", async () => {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 65536;
      controller.enqueue(new Uint8Array(65536).fill(32));
    },
  });
  const api = createApi({ baseUrl: "http://127.0.0.1:1", token: TOKEN, fetch: async () => new Response(body, { status: 500 }) });
  const error = await api.listModels().catch((e) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error.code).toBe("unexpected");
  expect(pulled).toBeLessThan(MAX_REPLY_BYTES * 2);
});

test("a handler that throws closes the stream", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(enc.encode(frame(started(1))));
    },
    cancel() {
      cancelled = true;
    },
  });
  const fetch: FetchLike = async () => new Response(body, { headers: { "content-type": "text/event-stream" } });
  const api = createApi({ baseUrl: "http://127.0.0.1:1", token: TOKEN, fetch });
  const boom = new Error("handler");
  await expect(
    api.streamEvents(SID, {
      onEvent() {
        throw boom;
      },
    }),
  ).rejects.toBe(boom);
  expect(cancelled).toBe(true);
});

test("characters of two, three and four bytes survive every split of the bytes", () => {
  const bytes = enc.encode("event: e\r\ndata: é € 😀\r\n\r\n");
  const want: SseItem[] = [{ kind: "frame", id: null, event: "e", data: "é € 😀" }];
  for (let cut = 0; cut <= bytes.length; cut++) {
    const parser = new SseParser();
    expect([...parser.push(bytes.slice(0, cut)), ...parser.push(bytes.slice(cut))]).toEqual(want);
  }
  const parser = new SseParser();
  expect([...bytes].flatMap((b) => parser.push(new Uint8Array([b])))).toEqual(want);
});

test("the byte decoder works again after bytes that are not UTF-8", () => {
  const parser = new SseParser();
  expect(parser.push(new Uint8Array([0x64, 0xc3]))).toEqual([]);
  expect(parser.push(new Uint8Array([0x28]))).toEqual([{ kind: "encoding" }]);
  expect(parser.push(enc.encode("data: é\n\n"))).toEqual([{ kind: "frame", id: null, event: "message", data: "é" }]);
});

test("after a lost connection, a reconnect from the last seq gives each event once", async () => {
  const events: StreamEvent[] = [started(1), done(1)];
  const bytes = enc.encode(events.map(frame).join(""));
  let call = 0;
  const fetch: FetchLike = async (_url, init) => {
    const last = Number((init.headers as Record<string, string>)["Last-Event-ID"] ?? 0);
    const first = call++ === 0;
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true;
          // the first connection breaks in the middle of the second frame
          controller.enqueue(first ? bytes.slice(0, frame(events[0]).length + 9) : enc.encode(events.filter((e) => e.seq > last).map(frame).join("")));
        } else if (first) {
          controller.error(new Error("reset"));
        } else {
          controller.close();
        }
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  };
  const api = createApi({ baseUrl: "http://127.0.0.1:1", token: TOKEN, fetch });
  let state = initialState();
  let last = 0;
  const handlers = {
    onEvent(event: StreamEvent) {
      last = event.seq;
      state = apply(state, event);
    },
  };
  await expect(api.streamEvents(SID, handlers)).rejects.toBeInstanceOf(NetworkError);
  expect(state.session.status).toBe("running");
  await api.streamEvents(SID, handlers, { lastEventId: last });
  expect(state.timeline.map((t) => t.seq)).toEqual([101, 102]);
  expect(state.errors).toEqual([]);
});

test("late and out-of-order events keep seq order and do not move the session back", () => {
  let state = apply(initialState(), done(1), started(1));
  expect(state.session.status).toBe("done");
  expect(state.timeline.map((t) => t.seq)).toEqual([101, 102]);

  state = apply(initialState(), started(2), done(1));
  expect(state.session).toMatchObject({ status: "running", turn: 2 });
  expect(state.context.lastTurnModelCalls).toBe(0);
  expect(state.context.modelCalls).toBe(1);
  state = apply(state, started(1));
  expect(state.session).toMatchObject({ status: "running", turn: 2 });
  expect(state.timeline.map((t) => t.seq)).toEqual([101, 102, 201]);
});

test("an event of another session is dropped and does not hide a new one", () => {
  let state = reduce(initialState(), { type: "session/created", id: SID, model: "fake" });
  const old = reduce(state, { type: "stream/event", event: done(1), sessionId: "f".repeat(32) });
  expect(old).toBe(state);
  state = reduce(old, { type: "stream/event", event: done(1), sessionId: SID });
  expect(state.timeline).toHaveLength(1);
});

test("the timeline, the tool results and the errors are bounded", () => {
  let state = initialState();
  for (let i = 1; i <= MAX_TIMELINE + 5; i++) {
    state = apply(state, { type: "tool_result", turn: 1, seq: i, call_id: "c", name: "runs", ok: true, text: "x", truncated: false });
  }
  expect(state.timeline).toHaveLength(MAX_TIMELINE);
  expect(state.tools).toHaveLength(MAX_TIMELINE);
  expect(state.timeline[0].seq).toBe(6);
  // a replay of a dropped event is not counted again
  expect(apply(state, { type: "tool_result", turn: 1, seq: 1, call_id: "c", name: "runs", ok: true, text: "x", truncated: false })).toBe(state);
  for (let i = 0; i < MAX_ERRORS + 5; i++) state = reduce(state, { type: "stream/malformed", reason: "r" });
  expect(state.errors).toHaveLength(MAX_ERRORS);
  expect(new Set(state.errors.map((e) => e.key)).size).toBe(MAX_ERRORS);
  expect(state.errors.at(-1)?.key).toBe(`e${MAX_ERRORS + 5}`);
});

test("prototype-named keys stay plain data, in the decoder, the reducer and the store", () => {
  const data = `{"type":"tool_call","turn":1,"seq":101,"call_id":"c","name":"runs","arguments":{"__proto__":"a","constructor":"b","prototype":"c","toString":"d"}}`;
  const decoded = decodeFrame({ kind: "frame", id: "101", event: "tool_call", data });
  if (decoded.kind !== "event") throw new Error(decoded.reason);
  createRoot((dispose) => {
    const { state, dispatch } = createConsoleStore();
    dispatch({ type: "stream/event", event: decoded.event });
    dispatch({ type: "stream/event", event: done(1) });
    expect(Object.getPrototypeOf(state.timeline[0].arguments)).toBe(Object.prototype);
    expect(state.timeline[0].arguments?.constructor as unknown).toBe("b");
    dispose();
  });
  expect(({} as Record<string, unknown>).a).toBeUndefined();
  expect(Object.prototype.toString.call({})).toBe("[object Object]");
  for (const event of ["__proto__", "constructor", "toString"]) {
    expect(decodeFrame({ kind: "frame", id: "1", event, data: "{}" }).kind).toBe("malformed");
  }
  const extra = data.replace('"turn":1', '"turn":1,"__proto__":{}');
  expect(decodeFrame({ kind: "frame", id: "101", event: "tool_call", data: extra }).kind).toBe("malformed");
});

test("a malformed reason does not repeat a key or a value of the server", () => {
  const data = `{"type":"tool_call","turn":1,"seq":101,"call_id":"c","name":"runs","arguments":{"SECRETKEY":1}}`;
  const decoded = decodeFrame({ kind: "frame", id: "101", event: "tool_call", data });
  expect(decoded.kind).toBe("malformed");
  expect(JSON.stringify(decoded)).not.toContain("SECRETKEY");
});

test("the store is reactive, follows an insert in the middle, and leaves the caller's objects alone", async () => {
  const models = [
    { id: "a", label: "A", eval_status: "x" },
    { id: "b", label: "B", eval_status: "x" },
  ];
  const events = [started(1), done(1), started(2)];
  const copy = structuredClone(events);
  const seen: number[] = [];
  let dispatch!: (action: Action) => void;
  let state!: ConsoleState;
  const dispose = createRoot((d) => {
    ({ state, dispatch } = createConsoleStore());
    createEffect(() => seen.push(state.timeline.length));
    return d;
  });
  dispatch({ type: "models/loaded", models });
  dispatch({ type: "models/loaded", models: [models[1], models[0]] });
  expect(models.map((m) => m.id)).toEqual(["a", "b"]);
  expect(state.session.models.map((m) => m.id)).toEqual(["b", "a"]);
  for (const i of [2, 0, 1]) dispatch({ type: "stream/event", event: events[i] });
  expect(state.timeline.map((t) => [t.seq, t.kind])).toEqual([[101, "started"], [102, "answer"], [201, "started"]]);
  expect(events).toEqual(copy);
  expect(seen).toEqual([0, 1, 2, 3]); // fails with Solid's server build, where a store is not reactive
  dispose();
});

test("a session row with a title over 60 characters, or a preview over 80, is refused", () => {
  const row = { session_id: SID, created: 1, model: "fake", turns: 0, busy: false, title: "t".repeat(10_000), preview: "" };
  expect(conforms("SessionSummary", row)).toBe(false);
  expect(conforms("SessionSummary", { ...row, title: "t".repeat(60), preview: "p".repeat(81) })).toBe(false);
  expect(conforms("SessionSummary", { ...row, title: "", preview: "" })).toBe(true);
});

test("the session list keeps the server order and holds at most 100 rows", () => {
  const many = Array.from({ length: 150 }, (_, i) => ({
    session_id: String(i).padStart(32, "0"), created: 150 - i, model: "fake", turns: 0, busy: false, title: "t", preview: "",
  }));
  const state = reduce(initialState(), { type: "sessions/loaded", sessions: many });
  expect(state.sessions).toHaveLength(100);
  expect(state.sessions.map((s) => s.session_id)).toEqual(many.slice(0, 100).map((s) => s.session_id));
});
