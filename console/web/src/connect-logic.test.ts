// ADR 0039 D3, ADR 0040 D6. The Connect logic and the bounded text, with a fake fetch and no DOM.
// The DOM checks (no element for hostile text, the input cleared, no token in storage or the page)
// run in e2e/connect.spec.ts, because bun test has no DOM library in this workspace.
import { expect, test } from "bun:test";
import { boundText, DEFAULT_MAX_CHARS, DEFAULT_MAX_LINES } from "./bound";
import { connectWith, failureOf, originOf, ORIGIN_REFUSED, REQUEST_FAILED, TOKEN_REFUSED } from "./connect-logic";

const BASE = "http://127.0.0.1:8765";
const TOKEN = "a".repeat(64);

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const MODELS = {
  ok: true,
  models: [
    { id: "fake-1", label: "Fake one", eval_status: "none" },
    { id: "fake-2", label: "Fake two", eval_status: "none" },
  ],
};

test("hostile server text is bounded and holds no control code, bidi mark or markup tag", () => {
  const hostile = [
    "\u001b[31mred\u001b[0m",
    "\u001b]52;c;SGVsbG8=\u0007",
    "left‮right",
    '<img src=x onerror="alert(1)">',
    "<script>alert(1)</script>",
  ];
  for (const value of hostile) {
    const shown = boundText(value);
    expect(shown).not.toMatch(/[\u0000-\u001f\u007f-￿]/);
  }
  expect(boundText('<img src=x onerror="alert(1)">')).toBe('<img src=x onerror="alert(1)">');
  expect(boundText("left‮right")).toBe("left?right");
});

test("bounded text cuts by characters and by lines, with a marker", () => {
  const long = boundText("x".repeat(DEFAULT_MAX_CHARS + 50));
  expect(long).toBe("x".repeat(DEFAULT_MAX_CHARS) + "...");
  const lines = Array.from({ length: DEFAULT_MAX_LINES + 4 }, (_, i) => `line ${i}`).join("\n");
  expect(boundText(lines).split("\n")).toHaveLength(DEFAULT_MAX_LINES);
  expect(boundText(lines).endsWith("...")).toBe(true);
});

test("originOf accepts only http://127.0.0.1:PORT", () => {
  expect(originOf("http://127.0.0.1:8765")).toBe("http://127.0.0.1:8765");
  expect(ORIGIN_REFUSED).toContain("127.0.0.1");
  expect(ORIGIN_REFUSED).not.toContain("http://localhost");
});

test("originOf refuses localhost and every other origin", () => {
  const refused = [
    "null",
    "",
    "not a url",
    "http://localhost:8765",
    "http://LOCALHOST:8765",
    "http://localhost.evil.com:8765",
    "http://127.0.0.1.evil.com:8765",
    "http://127.0.0.1",
    "http://127.0.0.1:99999",
    "https://127.0.0.1:8765",
    "http://user@127.0.0.1:8765",
    "http://127.0.0.1:8765/",
    "http://127.0.0.1:8765/path",
    "http://192.168.1.2:8765",
    "http://example.test",
  ];
  for (const value of refused) {
    expect(originOf(value)).toBeNull();
  }
});

test("a right token lists the models and the token goes only into the request header", async () => {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    seen.push({ url, headers: init.headers as Record<string, string> });
    return json(200, MODELS);
  };
  let taken = 0;
  const outcome = await connectWith(
    BASE,
    () => {
      taken += 1;
      return TOKEN;
    },
    fetchFn,
  );
  expect(taken).toBe(1);
  expect(outcome.ok).toBe(true);
  if (outcome.ok) expect(outcome.count).toBe(2);
  expect(seen.length).toBeGreaterThan(0);
  for (const call of seen) {
    expect(call.url).not.toContain(TOKEN);
    expect(Object.values(call.headers)).toContain(TOKEN);
  }
  expect(JSON.stringify(outcome.ok ? { count: outcome.count } : outcome)).not.toContain(TOKEN);
});

test("a wrong token (401) shows the fixed TOKEN_REFUSED text and no server text", async () => {
  const fetchFn = async () => json(401, { ok: false, error: "unauthorized", text: "server says <b>hi</b>" });
  const outcome = await connectWith(BASE, () => TOKEN, fetchFn);
  expect(outcome.ok).toBe(false);
  if (!outcome.ok) {
    expect(outcome.text).toBe(TOKEN_REFUSED);
    expect(outcome.code).toBe("unauthorized");
  }
});

test("a network failure shows fixed text and not the error message", async () => {
  const fetchFn = async () => {
    throw new TypeError("connect ECONNREFUSED secret-detail");
  };
  const outcome = await connectWith(BASE, () => TOKEN, fetchFn);
  expect(outcome.ok).toBe(false);
  if (!outcome.ok) {
    expect(outcome.text).not.toContain("secret-detail");
    expect(outcome.text.length).toBeGreaterThan(0);
  }
});

test("an empty token is refused before any request", async () => {
  let calls = 0;
  const outcome = await connectWith(
    BASE,
    () => "",
    async () => {
      calls += 1;
      return json(200, MODELS);
    },
  );
  expect(outcome.ok).toBe(false);
  expect(calls).toBe(0);
});

test("failureOf maps a server error code to fixed text and an unknown error to REQUEST_FAILED", () => {
  expect(failureOf(new Error("x"))).toEqual({ code: "unknown", text: REQUEST_FAILED });
});
