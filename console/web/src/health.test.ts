import { describe, expect, it } from "bun:test";

import { HEALTH_FAILED, HEALTH_URL, investigatorEnabled, loadHealth, parseHealth } from "./health";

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

function healthBody(investigator: unknown): unknown {
  return { ok: true, mode: "recorded", frontend: "dist", investigator };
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

describe("the health request", () => {
  it("asks the same origin with a relative URL, GET only, and no token", async () => {
    const calls: Call[] = [];
    await loadHealth({ fetchImpl: stub(() => Promise.resolve(json(healthBody(true))), calls) });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/health");
    expect(HEALTH_URL).toBe("/api/health");
    expect(calls[0].init.method).toBe("GET");
    expect(calls[0].init.credentials).toBe("same-origin");
    expect(calls[0].init.redirect).toBe("error");
    const sent = new Headers(calls[0].init.headers);
    expect(sent.has("authorization")).toBe(false);
    expect(sent.has("x-token")).toBe(false);
  });

  it("sends one request per call", async () => {
    const calls: Call[] = [];
    await investigatorEnabled({ fetchImpl: stub(() => Promise.resolve(json(healthBody(false))), calls) });
    expect(calls).toHaveLength(1);
  });
});

describe("the investigator flag", () => {
  it("is true only for a true flag", async () => {
    expect(await investigatorEnabled({ fetchImpl: stub(() => Promise.resolve(json(healthBody(true)))) })).toBe(true);
  });

  it("is false for a false flag", async () => {
    expect(await investigatorEnabled({ fetchImpl: stub(() => Promise.resolve(json(healthBody(false)))) })).toBe(false);
    expect((await loadHealth({ fetchImpl: stub(() => Promise.resolve(json(healthBody(false)))) })).investigator).toBe(false);
  });

  it("refuses every value that is not a real boolean, and the shell hides the Investigator", async () => {
    const bad = ["true", "false", 1, 0, null, [], {}, "", "yes"];
    for (const value of bad) {
      const fetchImpl = stub(() => Promise.resolve(json(healthBody(value))));
      expect(await failure(loadHealth({ fetchImpl }))).toBe(HEALTH_FAILED);
      expect(await investigatorEnabled({ fetchImpl: stub(() => Promise.resolve(json(healthBody(value)))) })).toBe(false);
    }
  });

  it("refuses a body without the flag", async () => {
    const reply = () => Promise.resolve(json({ ok: true, mode: "recorded", frontend: "dist" }));
    expect(await investigatorEnabled({ fetchImpl: stub(reply) })).toBe(false);
  });

  it("refuses a body that is not ok", async () => {
    const reply = () => Promise.resolve(json({ ok: false, investigator: true }));
    expect(await investigatorEnabled({ fetchImpl: stub(reply) })).toBe(false);
  });
});

describe("parseHealth", () => {
  it("returns only the boolean", () => {
    expect(parseHealth(healthBody(true))).toEqual({ investigator: true });
    expect(parseHealth(healthBody(false))).toEqual({ investigator: false });
  });

  it("rejects the shapes that are not objects", () => {
    for (const bad of [null, undefined, "true", 1, [true]]) {
      expect(() => parseHealth(bad)).toThrow();
    }
  });
});

describe("the failures", () => {
  it("gives the fixed text and false for a network error", async () => {
    const reply = () => Promise.reject(new TypeError("connect to a secret host failed"));
    expect(await failure(loadHealth({ fetchImpl: stub(reply) }))).toBe(HEALTH_FAILED);
    expect(await investigatorEnabled({ fetchImpl: stub(reply) })).toBe(false);
  });

  it("gives the fixed text and false for a 500, and never the server text", async () => {
    const reply = () => Promise.resolve(new Response("<b>server says secret</b>", { status: 500 }));
    const message = await failure(loadHealth({ fetchImpl: stub(reply) }));
    expect(message).toBe(HEALTH_FAILED);
    expect(message).not.toContain("secret");
    expect(await investigatorEnabled({ fetchImpl: stub(reply) })).toBe(false);
  });

  it("gives the fixed text and false for a body that is not JSON", async () => {
    const reply = () => Promise.resolve(new Response("<html>true</html>", { status: 200 }));
    expect(await investigatorEnabled({ fetchImpl: stub(reply) })).toBe(false);
  });

  it("ends a request that does not answer in time and gives false", async () => {
    const fetchImpl = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    expect(await failure(loadHealth({ fetchImpl, timeoutMs: 5 }))).toBe(HEALTH_FAILED);
    expect(await investigatorEnabled({ fetchImpl, timeoutMs: 5 })).toBe(false);
  });

  it("refuses a body over the size cap, declared or not, and gives false", async () => {
    const big = () => Promise.resolve(new Response("x".repeat(200)));
    expect(await investigatorEnabled({ fetchImpl: stub(big), maxBytes: 50 })).toBe(false);
    const declared = () => Promise.resolve(new Response("{}", { headers: { "content-length": "99999" } }));
    expect(await investigatorEnabled({ fetchImpl: stub(declared), maxBytes: 50 })).toBe(false);
  });
});

describe("a hostile health body", () => {
  it("keeps no markup from the body in the result", async () => {
    const hostile = {
      ok: true,
      mode: "<img src=x onerror=alert(1)>",
      frontend: "<script>alert(1)</script>",
      investigator: true,
      label: "<a href=https://evil.example>x</a>",
    };
    const result = await loadHealth({ fetchImpl: stub(() => Promise.resolve(json(hostile))) });
    expect(result).toEqual({ investigator: true });
    expect(JSON.stringify(result)).not.toMatch(/<script|<img|<a |onerror|evil\.example/);
  });

  it("hides the Investigator when the flag is a hostile string", async () => {
    const hostile = { ok: true, investigator: "<script>alert(1)</script>" };
    expect(await investigatorEnabled({ fetchImpl: stub(() => Promise.resolve(json(hostile))) })).toBe(false);
  });
});
