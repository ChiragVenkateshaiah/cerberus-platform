import { afterEach, beforeEach, expect, test } from "bun:test";
import { ApiError, ConfigError, InputError, NetworkError, ProtocolError } from "./errors";
import { BASE_URL_TEXT, createApi, type FetchLike } from "./api";
import type { AwsView, FindingsList, RunView, StreamEvent } from "./api-schema.gen";

const TOKEN = "0123456789abcdef".repeat(4); // 64 hex characters, as the server writes it
const BASE = "http://127.0.0.1:8765";
const SID = "0123456789abcdef0123456789abcdef";
const enc = new TextEncoder();

interface Call {
  url: string;
  init: RequestInit;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

function fake(reply: (call: Call) => Response): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    return reply(call);
  };
  return { fetch, calls };
}

function sse(chunks: string[], status = 200): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

const logged: unknown[][] = [];
const methods = ["log", "info", "warn", "error", "debug"] as const;
const originals = new Map<string, (...args: unknown[]) => void>();

beforeEach(() => {
  logged.length = 0;
  for (const m of methods) {
    originals.set(m, console[m]);
    console[m] = (...args: unknown[]) => {
      logged.push(args);
    };
  }
});

afterEach(() => {
  for (const m of methods) console[m] = originals.get(m) as never;
});

test("the base URL must be http on a loopback host with no path", () => {
  for (const baseUrl of ["https://127.0.0.1:8765", "http://example.com", "http://10.0.0.1", "http://127.0.0.1:8765/x", "http://127.0.0.1?x=1", "not a url"]) {
    expect(() => createApi({ baseUrl, token: TOKEN, fetch: fake(() => json(200, {})).fetch })).toThrow(ConfigError);
  }
  expect(() => createApi({ baseUrl: "http://127.0.0.1:9", token: TOKEN })).not.toThrow();
});

test("localhost is refused, because it may resolve to ::1", () => {
  for (const baseUrl of ["http://localhost:9", "http://LOCALHOST:9/", "http://localhost"]) {
    expect(() => createApi({ baseUrl, token: TOKEN })).toThrow(ConfigError);
  }
});

// ADR 0050 Amendment 2 D13 e: only the two literal loopback forms, with a port from 1 to 65535.
const HOSTILE_BASES = [
  "http://localhost:1",
  "http://127.0.0.2:1",
  "http://0127.0.0.1:1",
  "http://127.1:1",
  "http://2130706433:1",
  "http://0x7f.1:1",
  "https://127.0.0.1:1",
  "http://canary-user@127.0.0.1:1",
  "http://127.0.0.1:80/path",
  "http://127.0.0.1:1?q",
  "http://127.0.0.1:1#f",
  "http://127.0.0.1.:1",
  "http://127.0.0.1:\t1",
  "http://127.0.0.1:1\n",
  "http://127.0.0.1: 1",
  "http://127.0.0.1:1\u001b",
  "http://127.0.0.1:1\u0000",
  "http://127.0.0.1:1" + "a".repeat(100 * 1024),
  "http://127.0.0.1:1\uD800",
  "http://[::1]",
  "http://[::1%25lo]:1",
  "http://[::ffff:127.0.0.1]:1",
  "http://[0:0:0:0:0:0:0:1]:1",
  "HTTP://127.0.0.1:1",
  "http://127.0.0.1:1//",
  "http://127.0.0.1:80\\@evil",
  "http:/127.0.0.1:1",
  "http://127.0.0.1:\uFF11\uFF12",
  "http://127.0.0.1:1e3",
  "http://127.0.0.1:08080",
  "http://127.0.0.1:123456",
  "http://\uFF3B::1\uFF3D:1",
  "http://127.0.0.1:1\r\n",
];

test("hostile base URLs are refused with the fixed text, and the text never echoes them", () => {
  for (const baseUrl of HOSTILE_BASES) {
    expect(() => createApi({ baseUrl, token: TOKEN })).toThrow(ConfigError);
    expect(() => createApi({ baseUrl, token: TOKEN })).toThrow(BASE_URL_TEXT);
  }
});

test("the two loopback forms are accepted; port 1 and 65535 are accepted, port 0 and 65536 are refused", () => {
  for (const baseUrl of [BASE, "http://127.0.0.1:8765/", "http://[::1]:8765", "http://[::1]:8765/", "http://127.0.0.1:1", "http://127.0.0.1:65535", "http://[::1]:65535"]) {
    expect(() => createApi({ baseUrl, token: TOKEN })).not.toThrow();
  }
  for (const baseUrl of ["http://127.0.0.1:0", "http://127.0.0.1:65536", "http://[::1]:0", "http://[::1]:65536", "http://127.0.0.1:099999"]) {
    expect(() => createApi({ baseUrl, token: TOKEN })).toThrow(BASE_URL_TEXT);
  }
});

test("a server that is down gives the fixed network text", async () => {
  const fetch: FetchLike = async () => {
    throw new TypeError("connect refused");
  };
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  let caught: unknown;
  try {
    await api.listModels();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(NetworkError);
  expect((caught as Error).message).toBe("The request did not complete.");
});

test("a 3xx reply is not followed: one fetch, and the request asks for redirect error", async () => {
  const { fetch, calls } = fake(() => new Response(null, { status: 302, headers: { Location: "http://127.0.0.1:9/elsewhere" } }));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  await expect(api.listModels()).rejects.toBeInstanceOf(ApiError);
  expect(calls).toHaveLength(1);
  expect(calls[0].init.redirect).toBe("error");
});

test("every fetched URL starts with the given origin, for 127.0.0.1 and for [::1]", async () => {
  for (const baseUrl of [BASE, "http://[::1]:8765/"]) {
    const origin = new URL(baseUrl).origin;
    const { fetch, calls } = fake(() => json(200, { ok: true, models: [] }));
    const api = createApi({ baseUrl, token: TOKEN, fetch });
    await api.listModels();
    expect(calls).toHaveLength(1);
    expect(calls[0].url.startsWith(`${origin}/`)).toBe(true);
    expect(calls[0].url).toBe(`${origin}/api/inv/models`);
  }
});

test("a short or broken token is refused, and the message does not name it", () => {
  for (const token of ["short", "has space " + "a".repeat(40), "é".repeat(40)]) {
    try {
      createApi({ baseUrl: BASE, token });
      throw new Error("no refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(String((error as Error).message)).not.toContain(token);
    }
  }
});

test("the token goes in one header, never in the URL, and the call is locked down", async () => {
  const { fetch, calls } = fake(() => json(200, { ok: true, models: [{ id: "fake", label: "Fake", eval_status: "not-a-model" }] }));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  const list = await api.listModels();
  expect(list.models[0].id).toBe("fake");
  const [call] = calls;
  expect(call.url).toBe(`${BASE}/api/inv/models`);
  expect(call.url).not.toContain(TOKEN);
  expect((call.init.headers as Record<string, string>)["X-Cerberus-Token"]).toBe(TOKEN);
  expect(call.init.credentials).toBe("omit");
  expect(call.init.redirect).toBe("error");
  expect(call.init.method).toBe("GET");
});

test("createSession posts JSON with the exact content type and no model unless one is given", async () => {
  const { fetch, calls } = fake(() => json(201, { ok: true, session_id: SID, model: "fake" }));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  expect((await api.createSession()).session_id).toBe(SID);
  await api.createSession("fake");
  expect(calls[0].init.body).toBe("{}");
  expect(calls[1].init.body).toBe('{"model":"fake"}');
  const headers = calls[1].init.headers as Record<string, string>;
  expect(headers["Content-Type"]).toBe("application/json; charset=utf-8");
  expect(calls[1].init.method).toBe("POST");
});

test("createTurn returns the refs the server accepted with the turn (card 21.20f)", async () => {
  const refs = [{ ref: `${SID}#2`, line: "step 2 of the run" }];
  const { fetch } = fake(() => json(202, { ok: true, turn: 1, refs }));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  expect(await api.createTurn(SID, `@run:${SID}#2 why`)).toEqual({ ok: true, turn: 1, refs });
});

test("createTurn refuses bad input before any request leaves", async () => {
  const { fetch, calls } = fake(() => json(202, { ok: true, turn: 1 }));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  const bad: [string, string][] = [
    [SID, ""],
    [SID, "é".repeat(2049)], // 4098 bytes
    [SID, "ok \uD800 broken"],
    ["../../etc/passwd", "hello"],
    ["0123", "hello"],
  ];
  for (const [sid, message] of bad) {
    await expect(api.createTurn(sid, message)).rejects.toBeInstanceOf(InputError);
  }
  expect(calls).toHaveLength(0);
  expect(await api.createTurn(SID, "é".repeat(2048))).toEqual({ ok: true, turn: 1 }); // exactly 4096 bytes
  expect(calls[0].url).toBe(`${BASE}/api/inv/sessions/${SID}/turns`);
});

test("a server refusal becomes a typed ApiError; the server text stays data", async () => {
  const text = "<b>not markup</b> \u001b[31m";
  const api = createApi({
    baseUrl: BASE,
    token: TOKEN,
    fetch: fake(() => json(401, { ok: false, error: "unauthorized", text })).fetch,
  });
  const error = await api.listModels().catch((e) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error.status).toBe(401);
  expect(error.code).toBe("unauthorized");
  expect(error.text).toBe(text);
  expect(error.message).not.toContain(TOKEN);
});

test("an unknown error code is 'unknown'; a non-envelope error is 'unexpected'", async () => {
  const a = createApi({ baseUrl: BASE, token: TOKEN, fetch: fake(() => json(409, { ok: false, error: "weird", text: "x" })).fetch });
  expect((await a.listModels().catch((e) => e)).code).toBe("unknown");
  const b = createApi({ baseUrl: BASE, token: TOKEN, fetch: fake(() => new Response("<html>", { status: 500 })).fetch });
  const err = await b.listModels().catch((e) => e);
  expect(err.code).toBe("unexpected");
  expect(err.status).toBe(500);
});

test("a reply with the wrong shape is a ProtocolError, not a value", async () => {
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch: fake(() => json(201, { ok: true, session_id: "nope", model: "fake" })).fetch });
  expect(await api.createSession().catch((e) => e)).toBeInstanceOf(ProtocolError);
  const wrongStatus = createApi({ baseUrl: BASE, token: TOKEN, fetch: fake(() => json(200, { ok: true, session_id: SID, model: "fake" })).fetch });
  expect(await wrongStatus.createSession().catch((e) => e)).toBeInstanceOf(ProtocolError);
});

test("a failed connection is a NetworkError with fixed text", async () => {
  const api = createApi({
    baseUrl: BASE,
    token: TOKEN,
    fetch: async () => {
      throw new Error(`refused ${TOKEN}`);
    },
  });
  const err = await api.listModels().catch((e) => e);
  expect(err).toBeInstanceOf(NetworkError);
  expect(err.message).not.toContain(TOKEN);
});

test("streamEvents parses split chunks, sends Last-Event-ID, and reports malformed frames", async () => {
  const good = { seq: 101, turn: 1, type: "turn_started", model: "fake" };
  const chunks = [
    `id: 101\nevent: turn_started\ndata: ${JSON.stringify(good)}\n\nid: 102\nevent: tool_call\r`,
    `\ndata: {"seq":102}\n\nid: 998\nevent: turn_done\ndata: {"seq":999,"turn":1,"type":"turn_done","text":"x","model_calls":1}\n\n`,
  ];
  const { fetch, calls } = fake(() => sse(chunks));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  const events: StreamEvent[] = [];
  const malformed: string[] = [];
  await api.streamEvents(SID, { onEvent: (e) => events.push(e), onMalformed: (r) => malformed.push(r) }, { lastEventId: 100 });
  expect(events.map((e) => e.seq)).toEqual([101]);
  expect(malformed.length).toBe(2);
  const headers = calls[0].init.headers as Record<string, string>;
  expect(headers["Last-Event-ID"]).toBe("100");
  expect(headers["X-Cerberus-Token"]).toBe(TOKEN);
  expect(calls[0].url).not.toContain(TOKEN);
});

test("streamEvents refuses a bad Last-Event-ID and a reply that is not a stream", async () => {
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch: fake(() => json(200, {})).fetch });
  for (const lastEventId of [-1, 1.5, 1e10]) {
    await expect(api.streamEvents(SID, { onEvent() {} }, { lastEventId })).rejects.toBeInstanceOf(InputError);
  }
  await expect(api.streamEvents(SID, { onEvent() {} })).rejects.toBeInstanceOf(ProtocolError);
});

test("no call logs or prints the token, and no error message holds it", async () => {
  const api = createApi({
    baseUrl: BASE,
    token: TOKEN,
    fetch: fake(() => json(404, { ok: false, error: "not_found", text: "Not found." })).fetch,
  });
  await api.createTurn(SID, "hello").catch((e) => e);
  await api.listModels().catch((e) => e);
  expect(JSON.stringify(logged)).not.toContain(TOKEN);
});

test("the session list, history, cancel and delete calls send the token in one header only", async () => {
  const { fetch, calls } = fake((call) => {
    if (call.url.endsWith("/cancel")) return json(202, { ok: true, turn: 1 });
    if (call.url.endsWith("/delete")) return json(200, { ok: true, session_id: SID });
    if (call.url.includes("/history")) return json(200, { ok: true, session_id: SID, model: "fake", created: 1, busy: false, total: 0, offset: 0, items: [] });
    return json(200, { ok: true, sessions: [] });
  });
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  await api.listSessions();
  await api.getHistory(SID, { offset: 5, limit: 10 });
  await api.cancelTurn(SID, 1);
  await api.deleteSession(SID);
  expect(calls.map((c) => c.url)).toEqual([
    `${BASE}/api/inv/sessions?limit=20`,
    `${BASE}/api/inv/sessions/${SID}/history?offset=5&limit=10`,
    `${BASE}/api/inv/sessions/${SID}/cancel`,
    `${BASE}/api/inv/sessions/${SID}/delete`,
  ]);
  for (const call of calls) {
    expect(call.url).not.toContain(TOKEN);
    expect((call.init.headers as Record<string, string>)["X-Cerberus-Token"]).toBe(TOKEN);
  }
  expect(calls.slice(2).map((c) => c.init.method)).toEqual(["POST", "POST"]);
  expect(calls[2].init.body).toBe('{"turn":1}');
});

test("the list and history bounds and the session id are checked before any request", async () => {
  const { fetch, calls } = fake(() => json(200, {}));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  for (const limit of [0, 101, 1.5]) await expect(api.listSessions(limit)).rejects.toBeInstanceOf(InputError);
  await expect(api.getHistory(SID, { offset: -1 })).rejects.toBeInstanceOf(InputError);
  await expect(api.getHistory(SID, { limit: 0 })).rejects.toBeInstanceOf(InputError);
  await expect(api.cancelTurn("../etc", 1)).rejects.toBeInstanceOf(InputError);
  await expect(api.cancelTurn(SID, 1.5)).rejects.toBeInstanceOf(InputError);
  await expect(api.cancelTurn(SID, "1" as unknown as number)).rejects.toBeInstanceOf(InputError);
  await expect(api.deleteSession("A".repeat(32))).rejects.toBeInstanceOf(InputError);
  expect(calls).toHaveLength(0);
});

test("a cancel with no turn running is a typed error", async () => {
  const { fetch } = fake(() => json(409, { ok: false, error: "not_running", text: "No turn is running." }));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  const error = await api.cancelTurn(SID, 2).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).code).toBe("not_running");
});

test("aws sends the view route, and confirm only with status (ADR 0041 D3)", async () => {
  const view: AwsView = { ok: true, command: "runs", source: "recorded", available: true, text: "runs: 4" };
  const { fetch, calls } = fake(() => json(200, view));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  const runs = await api.aws("runs");
  await api.aws("status", true);
  expect(runs).toEqual(view);
  expect(calls.map((c) => c.url)).toEqual([`${BASE}/api/inv/aws/runs`, `${BASE}/api/inv/aws/status?confirm=1`]);
  for (const call of calls) {
    expect(call.init.method).toBe("GET");
    expect(call.url).not.toContain(TOKEN);
    expect((call.init.headers as Record<string, string>)["X-Cerberus-Token"]).toBe(TOKEN);
  }
});

test("aws refuses an unknown command and confirm on a recorded view, before any call", async () => {
  const { fetch, calls } = fake(() => json(200, {}));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  await expect(api.aws("nope" as unknown as "runs")).rejects.toBeInstanceOf(InputError);
  await expect(api.aws("runs", true)).rejects.toBeInstanceOf(InputError);
  expect(calls).toHaveLength(0);
});

test("the run call sends the session id route and the token in one header, and checks the id first", async () => {
  const run: RunView = { ok: true, session_id: SID, model: "fake", created: 1, busy: false, turns: 0, total: 0, truncated: false, cost: "none", steps: [] };
  const { fetch, calls } = fake(() => json(200, run));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  expect(await api.getRun(SID)).toEqual(run);
  expect(calls.map((c) => c.url)).toEqual([`${BASE}/api/inv/sessions/${SID}/run`]);
  expect(calls[0].init.method).toBe("GET");
  expect(calls[0].url).not.toContain(TOKEN);
  expect((calls[0].init.headers as Record<string, string>)["X-Cerberus-Token"]).toBe(TOKEN);
  await expect(api.getRun("../etc")).rejects.toBeInstanceOf(InputError);
  expect(calls).toHaveLength(1);
});

test("the findings call is a GET of the findings route, and a reply that breaks the schema is refused", async () => {
  const list: FindingsList = {
    ok: true,
    items: [],
    total: 0,
    truncated: false,
    skipped: 0,
    decisions: false,
    scope: "cerberus",
    marks_ignored: false,
    marks_ignored_lines: 0,
  };
  const { fetch, calls } = fake(() => json(200, list));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  expect(await api.getFindings()).toEqual(list);
  expect(calls.map((c) => c.url)).toEqual([`${BASE}/api/inv/findings`]);
  expect(calls[0].init.method).toBe("GET");
  expect((calls[0].init.headers as Record<string, string>)["X-Cerberus-Token"]).toBe(TOKEN);
  // A status the schema does not list is not shown: the reply is refused, not passed on.
  const item = { id: "triage:a1", kind: "triage", title: "t", status: "approved", cited: "", subject: "s", numbers: [], note: "" };
  const bad = fake(() => json(200, { ...list, items: [item], total: 1 }));
  const badApi = createApi({ baseUrl: BASE, token: TOKEN, fetch: bad.fetch });
  await expect(badApi.getFindings()).rejects.toBeInstanceOf(ProtocolError);
});

const MARK_REQUEST = { item_id: "triage:a1", item_sha256: "a".repeat(64), mark: "approved" as const };
const MARK_OWNER = { mark: "approved" as const, at: "2026-12-23T10:00:00Z", note: "", state: "current" as const };

test("createDecision POSTs to the decisions route with the token header and a JSON body", async () => {
  const { fetch, calls } = fake(() => json(200, { ok: true, unchanged: false, owner_mark: MARK_OWNER }));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  expect((await api.createDecision(MARK_REQUEST)).owner_mark).toEqual(MARK_OWNER);
  expect(calls.map((c) => c.url)).toEqual([`${BASE}/api/inv/decisions`]);
  expect(calls[0].init.method).toBe("POST");
  expect(calls[0].init.body).toBe(JSON.stringify(MARK_REQUEST));
  expect((calls[0].init.headers as Record<string, string>)["X-Cerberus-Token"]).toBe(TOKEN);
  expect((calls[0].init.headers as Record<string, string>)["Content-Type"]).toBe("application/json; charset=utf-8");
  expect(calls[0].url).not.toContain(TOKEN);
});

test("createDecision rejects an extra key before any request", async () => {
  const { fetch, calls } = fake(() => json(200, { ok: true, unchanged: false, owner_mark: MARK_OWNER }));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  const extra = { ...MARK_REQUEST, extra: "x" } as unknown as typeof MARK_REQUEST;
  await expect(api.createDecision(extra)).rejects.toBeInstanceOf(InputError);
  expect(calls).toHaveLength(0);
});

test("createDecision: a 409 item_changed becomes ApiError code item_changed", async () => {
  const api = createApi({
    baseUrl: BASE,
    token: TOKEN,
    fetch: fake(() => json(409, { ok: false, error: "item_changed", text: "The item changed. Reload the list." })).fetch,
  });
  const error = await api.createDecision(MARK_REQUEST).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).code).toBe("item_changed");
});

test("createDecision: a reply that breaks the schema is ProtocolError", async () => {
  const api = createApi({
    baseUrl: BASE,
    token: TOKEN,
    fetch: fake(() => json(200, { ok: true, unchanged: "no", owner_mark: MARK_OWNER })).fetch,
  });
  await expect(api.createDecision(MARK_REQUEST)).rejects.toBeInstanceOf(ProtocolError);
});
