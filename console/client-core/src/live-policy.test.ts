import { expect, test } from "bun:test";
import { AWS_COMMANDS, createApi, type FetchLike } from "./api";
import type { AwsView } from "./api-schema.gen";
import { InputError } from "./errors";
import { LIVE_CONFIRM_TEXT, LIVE_NEEDS_CONFIRM_TEXT, LIVE_READ_POLICY, LIVE_TITLE, liveReadPolicy, NOT_READ_SOURCE_TEXT, shownSource, type AwsCommand } from "./live-policy";

const TOKEN = "0123456789abcdef".repeat(4); // 64 hex characters, as the server writes it
const BASE = "http://127.0.0.1:8765";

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

const view: AwsView = { ok: true, command: "status", source: "live", available: true, text: "rows: 3" };

// The guard: a name added to AWS_COMMANDS without a policy row fails here, and a row without a name fails here too.
test("every AWS command has a policy row, and every row is an AWS command", () => {
  for (const name of AWS_COMMANDS) expect(Object.keys(LIVE_READ_POLICY)).toContain(name);
  for (const key of Object.keys(LIVE_READ_POLICY)) expect(AWS_COMMANDS as readonly string[]).toContain(key);
});

test("status needs confirm, and runs and cost do not", () => {
  expect(liveReadPolicy("status").needsConfirm).toBe(true);
  expect(liveReadPolicy("runs").needsConfirm).toBe(false);
  expect(liveReadPolicy("cost").needsConfirm).toBe(false);
});

test("the default choice is always no", () => {
  for (const name of AWS_COMMANDS) expect(liveReadPolicy(name).defaultChoice).toBe("no");
});

test("the status title and text are the fixed texts of the dialog", () => {
  expect(LIVE_TITLE).toBe("Live status");
  expect(LIVE_CONFIRM_TEXT).toBe("Live read, costs cents. Run?");
  expect(liveReadPolicy("status")).toEqual({ needsConfirm: true, title: LIVE_TITLE, text: LIVE_CONFIRM_TEXT, defaultChoice: "no" });
});

test("an unknown command is refused by the policy, including a prototype name", () => {
  for (const name of ["nope", "constructor", "__proto__"]) {
    expect(() => liveReadPolicy(name as unknown as AwsCommand)).toThrow(InputError);
  }
});

test("api.aws status without confirm makes no request", async () => {
  const { fetch, calls } = fake(() => json(200, view));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  await expect(api.aws("status")).rejects.toBeInstanceOf(InputError);
  await expect(api.aws("status", false)).rejects.toBeInstanceOf(InputError);
  expect(calls).toHaveLength(0);
});

test("the refusal of a live read without confirm is fixed text", async () => {
  const { fetch } = fake(() => json(200, view));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  const error = await api.aws("status").catch((e: unknown) => e);
  expect((error as Error).message).toBe(LIVE_NEEDS_CONFIRM_TEXT);
  expect(LIVE_NEEDS_CONFIRM_TEXT).toBe("A live read needs confirm first.");
});

test("api.aws status with confirm makes exactly one call, with confirm=1", async () => {
  const { fetch, calls } = fake(() => json(200, view));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  expect(await api.aws("status", true)).toEqual(view);
  expect(calls.map((c) => c.url)).toEqual([`${BASE}/api/inv/aws/status?confirm=1`]);
});

test("api.aws runs and cost take no confirm and make one call each", async () => {
  const { fetch, calls } = fake(() => json(200, { ...view, command: "runs", source: "recorded" }));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  await api.aws("runs");
  await expect(api.aws("cost", true)).rejects.toBeInstanceOf(InputError);
  expect(calls.map((c) => c.url)).toEqual([`${BASE}/api/inv/aws/runs`]);
});

test("shownSource: a live view with no data says not read, a live view with data says live, recorded stays recorded", () => {
  expect(shownSource({ source: "live", available: false })).toBe(NOT_READ_SOURCE_TEXT);
  expect(shownSource({ source: "live", available: true })).toBe("live");
  expect(shownSource({ source: "recorded", available: true })).toBe("recorded");
  expect(NOT_READ_SOURCE_TEXT).not.toContain("Source: live");
});
