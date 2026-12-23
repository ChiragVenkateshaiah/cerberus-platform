// The tool policy text (card 21.20s, PR 1): the rows, the limits line, the AWS rows from the live-read table, and
// the client reader of the route. The server holds the fixed text; the client refuses any extra key or any text
// that is not printable ASCII (the schema throws).
import { expect, test } from "bun:test";
import { AWS_COMMANDS, createApi, type FetchLike } from "./api";
import { ProtocolError } from "./errors";
import type { PolicyView } from "./api-schema.gen";
import { LIVE_READ_POLICY } from "./live-policy";
import { POLICY_HEADER, POLICY_TITLE, policyLimitsText, policyLine, policyRows, sizeText, toolLimitText } from "./policy";
import { commandSpec, filterCommands } from "./commands";

const TOKEN = "0123456789abcdef".repeat(4);
const BASE = "http://127.0.0.1:8765";

const VIEW: PolicyView = {
  ok: true,
  scope: "cerberus",
  live: false,
  decisions: false,
  limits: {
    calls_per_turn: 3,
    result_bytes: 16384,
    turn_result_tokens: 8000,
    calls_per_session: 12,
    arguments: 4,
    message_bytes: 4096,
  },
  rows: [
    { kind: "tool", name: "status", reads: "recorded data", allowed: true, reason: "recorded data, aggregates only; offline" },
    { kind: "tool", name: "query", reads: "recorded data", allowed: true, reason: "recorded data, aggregates only; no reader, answers unavailable" },
    { kind: "gated", name: "shell", reads: "none", allowed: false, reason: "off: needs its own ADR (ADR 0043 D3)" },
    { kind: "mark", name: "owner mark", reads: "none", allowed: false, reason: "not a model tool; record only; needs --decisions" },
  ],
};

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

test("the tool rows show the limit as calls and size, then the AWS rows, the gated rows and the mark", () => {
  const rows = policyRows(VIEW);
  expect(rows.map((row) => row.kind)).toEqual(["tool", "tool", "aws", "aws", "aws", "gated", "mark"]);
  expect(rows[0]).toEqual({ kind: "tool", name: "status", allowed: true, reason: "recorded data, aggregates only; offline", limit: "3 / 16 KiB" });
  expect(rows[1].limit).toBe("3 / 16 KiB");
  expect(rows.filter((row) => row.kind !== "tool").every((row) => row.limit === "")).toBe(true);
});

test("policyRows adds status as live and runs and cost as recorded, as the live-read table says", () => {
  const aws = policyRows(VIEW).filter((row) => row.kind === "aws");
  expect(aws.map((row) => [row.name, row.reason])).toEqual([
    ["status", "live, asks first, default No"],
    ["runs", "recorded"],
    ["cost", "recorded"],
  ]);
  for (const row of aws) {
    const live = LIVE_READ_POLICY[row.name as keyof typeof LIVE_READ_POLICY].live;
    expect(row.reason === "live, asks first, default No").toBe(live);
  }
});

test("every AWS command has a policy row", () => {
  const names = policyRows(VIEW).filter((row) => row.kind === "aws").map((row) => row.name);
  expect(names).toEqual([...AWS_COMMANDS]);
});

test("the gated and mark rows are never allowed", () => {
  const rows = policyRows(VIEW).filter((row) => row.kind === "gated" || row.kind === "mark");
  expect(rows.length).toBe(2);
  expect(rows.every((row) => row.allowed === false)).toBe(true);
});

test("the limits header line and the size text are fixed", () => {
  expect(policyLimitsText(VIEW.limits)).toBe(
    "3 calls a turn, 16 KiB a result, 8000 tokens of tool output a turn, 12 model calls a session, 4 arguments a call, 4 KiB a message",
  );
  expect(toolLimitText(VIEW.limits)).toBe("3 / 16 KiB");
  expect(sizeText(16384)).toBe("16 KiB");
  expect(sizeText(100)).toBe("100 bytes");
  expect(POLICY_TITLE).toBe("Tool policy");
  expect(POLICY_HEADER).toBe("Read only. Set in code, not here.");
});

test("one policy line has the kind, the name, allowed or not, the limit and the reason, on one line", () => {
  const line = policyLine(policyRows(VIEW)[0]);
  expect(line).toBe("tool  status  allowed  limit: 3 / 16 KiB  recorded data, aggregates only; offline");
  const gated = policyLine(policyRows(VIEW)[5]);
  expect(gated).toBe("gated  shell  not allowed  off: needs its own ADR (ADR 0043 D3)");
  expect(line.includes("\n")).toBe(false);
});

test("getPolicy GETs the route with the token header and returns the view", async () => {
  const { fetch, calls } = fake(() => json(200, VIEW));
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch });
  expect(await api.getPolicy()).toEqual(VIEW);
  expect(calls.map((c) => c.url)).toEqual([`${BASE}/api/inv/policy`]);
  expect(calls[0].init.method).toBe("GET");
  expect((calls[0].init.headers as Record<string, string>)["X-Cerberus-Token"]).toBe(TOKEN);
});

test("getPolicy refuses an extra key, a long reason and a control character", async () => {
  const refuse = async (body: unknown) => {
    const api = createApi({ baseUrl: BASE, token: TOKEN, fetch: fake(() => json(200, body)).fetch });
    await expect(api.getPolicy()).rejects.toBeInstanceOf(ProtocolError);
  };
  await refuse({ ...VIEW, extra: "x" });
  await refuse({ ...VIEW, rows: [{ ...VIEW.rows[0], reason: "x".repeat(121) }] });
  await refuse({ ...VIEW, rows: [{ ...VIEW.rows[0], reason: "bad\u0007text" }] });
});

test("getPolicy refuses a row name that breaks the name pattern", async () => {
  const refuse = async (name: string) => {
    const api = createApi({ baseUrl: BASE, token: TOKEN, fetch: fake(() => json(200, { ...VIEW, rows: [{ ...VIEW.rows[0], name }] })).fetch });
    await expect(api.getPolicy()).rejects.toBeInstanceOf(ProtocolError);
  };
  await refuse("Status");
  await refuse("bad;name");
  await refuse("x".repeat(41));
  await refuse("");
});

test("policy is a command after findings and the palette finds it", () => {
  expect(commandSpec("policy")?.summary).toBe("tool limits and what is allowed, read only");
  expect(filterCommands("po").map((spec) => spec.name)).toEqual(["policy", "export", "import"]);
});
