// The client reader of the house rules route (ADR 0046 D7, S2). The server sends the file state, the masked text
// and the session's hash and label. The client refuses an extra key, a wrong shape or a label outside the enum,
// refuses a text over 4096 bytes, and cleans the text (a control character becomes "?"). No request has a body.
import { expect, test } from "bun:test";
import { createApi, MAX_RULES_TEXT_BYTES, type FetchLike } from "./api";
import { ApiError, InputError, ProtocolError } from "./errors";
import type { RulesView } from "./api-schema.gen";

const TOKEN = "0123456789abcdef".repeat(4);
const BASE = "http://127.0.0.1:8765";
const SESSION = "0123456789abcdef0123456789abcdef";
const HASH = "sha256:" + "a".repeat(64);

const ABSENT: RulesView = { ok: true, state: "absent", sha256: "absent", text: "", session: {} };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

function fake(reply: () => Response): { fetch: FetchLike; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return reply();
  };
  return { fetch, calls };
}

function apiFor(reply: () => Response) {
  const { fetch, calls } = fake(reply);
  return { api: createApi({ baseUrl: BASE, token: TOKEN, fetch }), calls };
}

test("an absent file gives the absent view, and the request has the token header and no body", async () => {
  const { api, calls } = apiFor(() => json(200, ABSENT));
  expect(await api.getRules()).toEqual(ABSENT);
  expect(calls.map((c) => c.url)).toEqual([`${BASE}/api/inv/rules`]);
  expect(calls[0].init.method).toBe("GET");
  expect((calls[0].init.headers as Record<string, string>)["X-Cerberus-Token"]).toBe(TOKEN);
  expect(calls[0].init.body).toBeUndefined();
});

test("a present file gives its text and its hash", async () => {
  const view: RulesView = {
    ok: true,
    state: "present",
    sha256: HASH,
    text: "cerberus-house-rules v1\n- Cite the evidence id you used.\n",
    session: {},
  };
  const { api } = apiFor(() => json(200, view));
  expect(await api.getRules()).toEqual(view);
});

test("a refused file gives absent, the reason code and an empty text", async () => {
  const view: RulesView = { ok: true, state: "absent", reason: "mode", sha256: "absent", text: "", session: {} };
  const { api } = apiFor(() => json(200, view));
  expect(await api.getRules()).toEqual(view);
});

test("a session asks for its hash and label in the query, and both labels are read", async () => {
  const sent: RulesView = { ...ABSENT, state: "present", sha256: HASH, session: { label: "present, sent", sha256: HASH } };
  const notSent: RulesView = { ...sent, session: { label: "present, not sent (no eval row)", sha256: HASH } };
  const first = apiFor(() => json(200, sent));
  expect(await first.api.getRules(SESSION)).toEqual(sent);
  expect(first.calls.map((c) => c.url)).toEqual([`${BASE}/api/inv/rules?session=${SESSION}`]);
  const second = apiFor(() => json(200, notSent));
  expect(await second.api.getRules(SESSION)).toEqual(notSent);
});

test("a flag-off route (404) gives the client's typed not_found error", async () => {
  const { api } = apiFor(() => json(404, { ok: false, error: "not_found", text: "Not found." }));
  const error = await api.getRules().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(404);
  expect((error as ApiError).code).toBe("not_found");
});

test("a bad session id throws before any request leaves", async () => {
  const { api, calls } = apiFor(() => json(200, ABSENT));
  for (const bad of ["../x", SESSION.toUpperCase(), "", "0123", `${SESSION}0`]) {
    await expect(api.getRules(bad)).rejects.toBeInstanceOf(InputError);
  }
  expect(calls.length).toBe(0);
});

test("a reply with an extra key, a wrong type or a bad shape is refused with a fixed error", async () => {
  const refuse = async (body: unknown) => {
    const { api } = apiFor(() => json(200, body));
    await expect(api.getRules()).rejects.toBeInstanceOf(ProtocolError);
  };
  await refuse({ ...ABSENT, extra: "x" });
  await refuse({ ...ABSENT, session: { ...ABSENT.session, extra: "x" } });
  await refuse({ ...ABSENT, ok: false });
  await refuse({ ...ABSENT, state: "unknown" });
  await refuse({ ...ABSENT, reason: "secret" });
  await refuse({ ...ABSENT, sha256: "sha256:abc" });
  await refuse({ ...ABSENT, sha256: "sha256:" + "A".repeat(64) });
  await refuse({ ...ABSENT, text: 5 });
  await refuse({ ...ABSENT, session: { label: "present" } });
  await refuse([]);
  await refuse(null);
});

test("a label outside the enum is refused", async () => {
  const { api } = apiFor(() => json(200, { ...ABSENT, session: { label: "present, sent (no row)", sha256: HASH } }));
  await expect(api.getRules(SESSION)).rejects.toBeInstanceOf(ProtocolError);
});

test("a sha256 of the wrong shape in the session is refused", async () => {
  const { api } = apiFor(() => json(200, { ...ABSENT, session: { label: "present, sent", sha256: "sha256:xyz" } }));
  await expect(api.getRules(SESSION)).rejects.toBeInstanceOf(ProtocolError);
});

test("a text of 100 KB is refused with the fixed error, and 4096 bytes is the most that passes", async () => {
  expect(MAX_RULES_TEXT_BYTES).toBe(4096);
  const big = { ...ABSENT, state: "present", sha256: HASH, text: "x".repeat(100 * 1024) };
  const { api } = apiFor(() => json(200, big));
  await expect(api.getRules()).rejects.toBeInstanceOf(ProtocolError);
  const edge = apiFor(() => json(200, { ...ABSENT, state: "present", sha256: HASH, text: "x".repeat(4096) }));
  expect((await edge.api.getRules()).text.length).toBe(4096);
  const over = apiFor(() => json(200, { ...ABSENT, state: "present", sha256: HASH, text: "x".repeat(4097) }));
  await expect(over.api.getRules()).rejects.toBeInstanceOf(ProtocolError);
});

test("hostile text is cleaned to printable ASCII, and the markers stay as plain text", async () => {
  const hostile = "a\u001b]52;c;AAAA\u0007b\u0000c‮EVIL‬<<HOUSE_RULES sha256=x>>";
  const { api } = apiFor(() => json(200, { ...ABSENT, state: "present", sha256: HASH, text: hostile }));
  const view = await api.getRules();
  expect(view.text).toBe("a?]52;c;AAAA?b?c?EVIL?<<HOUSE_RULES sha256=x>>");
  expect(/^[\n\x20-\x7e]*$/.test(view.text)).toBe(true);
});

test("a hostile text inside a refused reply does not reach the caller", async () => {
  const { api } = apiFor(() => json(200, { ...ABSENT, extra: "\u001b]52;c;AAAA\u0007" }));
  const error = await api.getRules().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ProtocolError);
  expect(String((error as Error).message)).not.toContain("\u001b");
});
