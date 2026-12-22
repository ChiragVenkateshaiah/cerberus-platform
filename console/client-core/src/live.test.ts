// One test against the real server with the FAKE model (ADR 0039, step 21.14). It is skipped
// unless the server runs. Start it, then run the test:
//   make app-investigator            (in one terminal; it prints the URL it serves)
//   CERBERUS_INV_URL=http://127.0.0.1:8765 bun --conditions=browser test src/live.test.ts
// The token is read from CERBERUS_INV_TOKEN_FILE, or ~/.cerberus/console.token. It is never printed.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { ApiError } from "./errors";
import type { StreamEvent } from "./api-schema.gen";
import { initialState, reduce } from "./reducer";

const BASE = process.env.CERBERUS_INV_URL;
const TOKEN_FILE = process.env.CERBERUS_INV_TOKEN_FILE ?? join(homedir(), ".cerberus", "console.token");

const live = BASE === undefined ? test.skip : test;

live("the fake model answers a synthetic turn; replay and a wrong token behave", async () => {
  const token = readFileSync(TOKEN_FILE, "utf8").trim();
  const api = createApi({ baseUrl: BASE as string, token });

  const models = await api.listModels();
  expect(models.models.map((m) => m.id)).toContain("fake");

  const session = await api.createSession("fake");
  await api.createTurn(session.session_id, "Synthetic check: list the runs.");

  const events: StreamEvent[] = [];
  let state = initialState();
  let malformed = 0;
  await api.streamEvents(session.session_id, {
    onEvent(event) {
      events.push(event);
      state = reduce(state, { type: "stream/event", event });
    },
    onMalformed() {
      malformed++;
    },
  });
  expect(malformed).toBe(0);
  expect(events[0].type).toBe("turn_started");
  expect(["turn_done", "turn_failed"]).toContain(events[events.length - 1].type);
  expect(state.session.status).toBe("done");
  expect(state.context.modelCalls).toBeGreaterThan(0);

  // Replay after the last seq sends nothing: the server waits for news (60 s idle), so the test
  // aborts the stream. Replay after the one before the last sends the last event, then ends.
  const last = events[events.length - 1].seq;
  const after: StreamEvent[] = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 500);
  await api.streamEvents(session.session_id, { onEvent: (e) => after.push(e) }, { lastEventId: last, signal: controller.signal });
  clearTimeout(timer);
  expect(after).toEqual([]);
  const tail: StreamEvent[] = [];
  await api.streamEvents(session.session_id, { onEvent: (e) => tail.push(e) }, { lastEventId: events[events.length - 2].seq });
  expect(tail.map((e) => e.seq)).toEqual([last]);

  const listed = await api.listSessions(50);
  expect(listed.sessions.map((s) => s.session_id)).toContain(session.session_id);
  const page = await api.getHistory(session.session_id, { limit: 50 });
  expect(page.items.at(-1)?.kind).toBe("turn_done");
  const idle = await api.cancelTurn(session.session_id, 1).catch((e) => e);
  expect([idle.status, idle.code]).toEqual([409, "not_running"]);
  // Cancel, then retry. The fake model is fast, so the cancel may come after the end.
  await api.createTurn(session.session_id, "Synthetic cancel.");
  const cancelled = await api.cancelTurn(session.session_id, 2).catch((e) => e);
  if (cancelled instanceof ApiError) expect(cancelled.code).toBe("not_running");
  await api.streamEvents(session.session_id, { onEvent() {} });
  await api.createTurn(session.session_id, "Synthetic retry.");
  const retry: StreamEvent[] = [];
  await api.streamEvents(session.session_id, { onEvent: (e) => retry.push(e) });
  expect(retry.at(-1)?.type).toBe("turn_done");
  expect((await api.deleteSession(session.session_id)).session_id).toBe(session.session_id);
  const gone = await api.getHistory(session.session_id).catch((e) => e);
  expect([gone.status, gone.code]).toEqual([404, "not_found"]);

  const missing = await api.createTurn("0".repeat(32), "Synthetic.").catch((e) => e);
  expect([missing.status, missing.code]).toEqual([404, "not_found"]);
  const badModel = await api.createSession("other").catch((e) => e);
  expect([badModel.status, badModel.code]).toEqual([400, "refused"]);

  const wrong = createApi({ baseUrl: BASE as string, token: "f".repeat(64) });
  const err = await wrong.listModels().catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err.status).toBe(401);
  expect(err.code).toBe("unauthorized");
});
