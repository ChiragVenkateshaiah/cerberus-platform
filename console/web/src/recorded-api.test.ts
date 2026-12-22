import { describe, expect, it } from "bun:test";

import { ID_RE } from "./lib/replay";
import { parseSecurity } from "./lib/security";
import { LOAD_FAILED, loadReplay, loadRunDetail, loadRuns, loadSecurity, parseRuns } from "./recorded-api";
import { body, DETAIL, HOSTILE, RUNS, WINDOWS, win, runsBody } from "./test/data";

type Call = { url: string; init: RequestInit };

/** A fake fetch. It records each call and answers with the reply. */
function stub(reply: () => Promise<Response>, calls: Call[] = []) {
  return (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    return reply();
  };
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

/** The message of the error a promise rejects with, or "no error". */
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "no error";
  } catch (err) {
    return (err as Error).message;
  }
}

describe("the recorded requests", () => {
  it("asks the same origin with a relative URL, GET only, and no token", async () => {
    const calls: Call[] = [];
    await loadRuns({ fetchImpl: stub(() => Promise.resolve(json(runsBody())), calls) });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/runs");
    expect(calls[0].init.method).toBe("GET");
    expect(calls[0].init.credentials).toBe("same-origin");
    const sent = new Headers(calls[0].init.headers);
    expect(sent.has("authorization")).toBe(false);
    expect(sent.has("x-token")).toBe(false);
  });

  it("refuses a redirect: the request asks fetch to error on one", async () => {
    const calls: Call[] = [];
    await loadRuns({ fetchImpl: stub(() => Promise.resolve(json(runsBody())), calls) });
    expect(calls[0].init.redirect).toBe("error");
  });

  it("builds the detail and replay URLs from ids that pass ID_RE", async () => {
    const calls: Call[] = [];
    const id = WINDOWS[0].id as string;
    await loadReplay(id, { fetchImpl: stub(() => Promise.resolve(json({ ok: true, window: win(id) })), calls) });
    expect(calls[0].url).toBe(`/api/replay/${id}`);
    const runId = Object.keys(DETAIL)[0];
    const runCalls: Call[] = [];
    await loadRunDetail(runId, {
      fetchImpl: stub(() => Promise.resolve(json({ ok: true, id: runId, detail: DETAIL[runId] })), runCalls),
    });
    expect(runCalls[0].url).toBe(`/api/runs/${runId}`);
  });

  it("sends no request for an id that fails ID_RE", async () => {
    const calls: Call[] = [];
    const fetchImpl = stub(() => Promise.resolve(json({ ok: true })), calls);
    for (const id of ["../x", "a b", "<script>", "a".repeat(65), ""]) {
      expect(await failure(loadReplay(id, { fetchImpl }))).toBe(LOAD_FAILED);
      expect(await failure(loadRunDetail(id, { fetchImpl }))).toBe(LOAD_FAILED);
    }
    expect(calls).toHaveLength(0);
  });

  it("reads the security snapshot", async () => {
    const snap = await loadSecurity({ fetchImpl: stub(() => Promise.resolve(json(body()))) });
    expect(snap).toEqual(parseSecurity(body()));
  });
});

describe("the recorded bodies", () => {
  it("returns the parsed runs for a good body", async () => {
    const runs = await loadRuns({ fetchImpl: stub(() => Promise.resolve(json(runsBody()))) });
    expect(runs.windows.map((w) => w.id)).toEqual(WINDOWS.map((w) => w.id));
    expect(runs.runs).toHaveLength(RUNS.length);
  });

  it("returns the window when the body names the id asked for", async () => {
    const id = "w01";
    const w = await loadReplay(id, { fetchImpl: stub(() => Promise.resolve(json({ ok: true, window: win(id) }))) });
    expect(w.id).toBe(id);
  });

  it("refuses a body with the wrong shape with the fixed text", async () => {
    const bodies: unknown[] = [null, [], {}, { ok: true }, { ok: false }, { ok: true, labels: {}, replay: {} }];
    for (const bad of bodies) {
      expect(await failure(loadRuns({ fetchImpl: stub(() => Promise.resolve(json(bad))) }))).toBe(LOAD_FAILED);
    }
    const other = await loadReplay("w01", { fetchImpl: stub(() => Promise.resolve(json({ ok: true, window: win("w02") }))) }).catch((e: Error) => e.message);
    expect(other).toBe(LOAD_FAILED);
  });

  it("refuses a body that is not JSON with the fixed text", async () => {
    const reply = () => Promise.resolve(new Response("<html>not json</html>", { status: 200 }));
    expect(await failure(loadRuns({ fetchImpl: stub(reply) }))).toBe(LOAD_FAILED);
  });

  it("refuses a 500 with the fixed text and never the server text", async () => {
    const reply = () => Promise.resolve(new Response("<b>server says secret</b>", { status: 500 }));
    const message = await failure(loadSecurity({ fetchImpl: stub(reply) }));
    expect(message).toBe(LOAD_FAILED);
    expect(message).not.toContain("secret");
  });

  it("refuses a network error with the fixed text", async () => {
    const reply = () => Promise.reject(new TypeError("connect to a secret host failed"));
    const message = await failure(loadRuns({ fetchImpl: stub(reply) }));
    expect(message).toBe(LOAD_FAILED);
  });

  it("ends a request that does not answer in time with the fixed text", async () => {
    const fetchImpl = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    expect(await failure(loadRuns({ fetchImpl, timeoutMs: 5 }))).toBe(LOAD_FAILED);
  });

  it("refuses a body over the size cap with the fixed text", async () => {
    const big = () => Promise.resolve(new Response("x".repeat(200)));
    expect(await failure(loadRuns({ fetchImpl: stub(big), maxBytes: 50 }))).toBe(LOAD_FAILED);
    const declared = () =>
      Promise.resolve(new Response("{}", { headers: { "content-length": "99999" } }));
    expect(await failure(loadRuns({ fetchImpl: stub(declared), maxBytes: 50 }))).toBe(LOAD_FAILED);
  });

  it("keeps a hostile body to the values the parsers allow", async () => {
    const hostile = {
      ...runsBody(),
      runs: [{ id: "<script>alert(1)</script>", family: "scale" }, { id: "exercise-1", family: "scale" }],
      replay: { ...runsBody().replay, windows: [{ id: "<img src=x>" }, { id: "w01" }] },
      generated_from: [{ path: "<b>x</b>" }],
    };
    const runs = await loadRuns({ fetchImpl: stub(() => Promise.resolve(json(hostile))) });
    expect(runs.runs.map((r) => r.id)).toEqual(["exercise-1"]);
    expect(runs.windows.map((w) => w.id)).toEqual(["w01"]);
    expect(runs.sources).toEqual(["<b>x</b>"]);
    expect(JSON.stringify(runs)).not.toMatch(/<script|<img/);
  });

  it("reads a hostile security body without its markup", async () => {
    const snap = await loadSecurity({ fetchImpl: stub(() => Promise.resolve(json(body(HOSTILE as never)))) });
    expect(JSON.stringify(snap)).not.toMatch(/<script|<img|onerror/);
    expect(snap.sha).toBeNull();
  });
});

describe("parseRuns", () => {
  it("keeps only ids that pass ID_RE", () => {
    const parsed = parseRuns(runsBody());
    for (const r of parsed.runs) expect(ID_RE.test(r.id as string)).toBe(true);
  });
});
