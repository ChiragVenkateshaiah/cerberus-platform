// The chat state with the real API client and a fake fetch (ADR 0039 D3, ADR 0040 D3). No DOM.
// The token goes into createApi only. These tests check that no value the session or the store
// receives or returns holds the token.
import { expect, test } from "bun:test";
import { createApi, TOKEN_HEADER, type Api, type FetchLike } from "console-client-core";
import { createChatState } from "./chat-state";

const BASE = "http://127.0.0.1:8765";
const TOKEN = "t".repeat(64);
const SESSION = "a".repeat(32);

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A fake fetch. It answers each route with a fixed reply and records every request. */
function fakeFetch() {
  const requests: { path: string; headers: Record<string, string> }[] = [];
  const fetchFn: FetchLike = async (input, init) => {
    const path = new URL(input).pathname;
    requests.push({ path, headers: init.headers as Record<string, string> });
    if (path.endsWith("/turns")) return json(202, { ok: true, turn: 1 });
    if (path.endsWith("/events")) return json(503, { ok: false, error: "unavailable", text: "Server words." });
    if (path.endsWith("/api/inv/sessions")) return json(201, { ok: true, session_id: SESSION, model: "fake-1" });
    return json(404, { ok: false, error: "not_found", text: "Server words." });
  };
  return { fetchFn, requests };
}

/** Wrap each method of the API client and record its arguments and its results. */
function recording(api: Api, seen: unknown[]): Api {
  const wrapped: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(api)) {
    wrapped[name] = async (...args: unknown[]) => {
      seen.push(...args);
      try {
        const result = await (fn as (...a: unknown[]) => unknown)(...args);
        seen.push(result);
        return result;
      } catch (error) {
        seen.push(String(error));
        throw error;
      }
    };
  }
  return wrapped as unknown as Api;
}

test("the chat state holds a fresh store and a session with no turn running", () => {
  const { fetchFn } = fakeFetch();
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch: fetchFn });
  const chat = createChatState(api, { sleep: async () => {}, retryDelayMs: 0 });
  expect(chat.store.state.session.id).toBeNull();
  expect(chat.store.state.errors).toEqual([]);
  expect(chat.session.running).toBe(false);
});

test("the token reaches the server only in the token header, never in an argument or in the state", async () => {
  const { fetchFn, requests } = fakeFetch();
  const seen: unknown[] = [];
  const api = recording(createApi({ baseUrl: BASE, token: TOKEN, fetch: fetchFn }), seen);
  const chat = createChatState(api, { sleep: async () => {}, retryDelayMs: 0, maxRetries: 0 });

  let accepted = 0;
  await chat.session.send("hello", () => {
    accepted += 1;
  });
  await chat.session.cancel();
  chat.session.setModel("fake-1");

  // The session sent requests, so the check below is not empty.
  expect(requests.length).toBeGreaterThan(0);
  expect(accepted).toBe(1);
  for (const request of requests) {
    expect(request.path).not.toContain(TOKEN);
    expect(request.headers[TOKEN_HEADER]).toBe(TOKEN);
  }

  // No argument or result of an API call holds the token.
  expect(JSON.stringify(seen)).not.toContain(TOKEN);
  // No value in the store holds the token.
  expect(JSON.stringify(chat.store.state)).not.toContain(TOKEN);
  expect(chat.store.state.session.id).toBe(SESSION);

  // The session methods return no token either.
  expect(await chat.session.send("again")).toBeUndefined();
  expect(JSON.stringify(seen)).not.toContain(TOKEN);
});

test("the server text of a failed stream is never shown in the store", async () => {
  const { fetchFn } = fakeFetch();
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch: fetchFn });
  const chat = createChatState(api, { sleep: async () => {}, retryDelayMs: 0, maxRetries: 0 });
  await chat.session.send("hello");
  const texts = chat.store.state.errors.map((e) => e.text);
  expect(texts.length).toBeGreaterThan(0);
  for (const text of texts) expect(text).not.toContain("Server words.");
});
