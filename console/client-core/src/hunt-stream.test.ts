// Tester lane T4 (hunt): SSE parser, event decoder, API reply validators, reducer and store under random and hostile input (C2).
import { expect, test } from "bun:test";
import { unwrap } from "solid-js/store";
import { SCHEMAS } from "./api-schema.gen";
import type { Node } from "./node";
import { createApi, type FetchLike } from "./api";
import { ApiError, InputError, NetworkError, ProtocolError } from "./errors";
import { decodeFrame, EVENT_TYPES } from "./events";
import { initialState, MAX_ERRORS, MAX_TIMELINE, reduce, type Action, type ConsoleState } from "./reducer";
import { createConsoleStore } from "./store";
import { MAX_BYTES, SseParser, type SseItem } from "./sse";
import { conforms, violation } from "./validate";

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const HEX = "0123456789abcdef";
const hex = (r: () => number, n: number) => Array.from({ length: n }, () => HEX[Math.floor(r() * 16)]).join("");
const TOKEN = "0123456789abcdef".repeat(4);

/** A valid value of a schema node. Patterns are met by a table of the patterns in the generated file. */
function gen(node: Node, r: () => number, depth = 0): unknown {
  switch (node.t) {
    case "string": {
      const p = node.pattern;
      if (p === "^[0-9a-f]{32}$") return hex(r, 32);
      if (p === "^[0-9a-f]{32}(#[1-9][0-9]{0,2})?$") return hex(r, 32) + (r() < 0.5 ? "#3" : "");
      if (p === "^[0-9a-f]{64}$") return hex(r, 64);
      if (p === "^(absent|sha256:[0-9a-f]{64})$") return r() < 0.5 ? "absent" : `sha256:${hex(r, 64)}`;
      if (p === "^[a-z_ -]{1,40}$") return "ok_name";
      if (p === "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$") return "Abc.1";
      if (p === "^([0-9]+ of [0-9]+)?$") return r() < 0.5 ? "" : "3 of 9";
      if (p === "^(triage|review):[A-Za-z0-9][A-Za-z0-9._-]{0,63}$") return "triage:a1";
      const max = Math.min(node.maxLength ?? 30, 30);
      const min = node.minLength ?? 0;
      const len = Math.max(min, Math.floor(r() * (max + 1)));
      const alphabet = p === "^[\\n -~]*$" ? "ab \nZ~" : "abc XYZ-_.";
      return Array.from({ length: len }, () => alphabet[Math.floor(r() * alphabet.length)]).join("");
    }
    case "integer":
      return Math.floor(r() * 1000);
    case "boolean":
      return r() < 0.5;
    case "const":
      return node.v;
    case "enum":
      return pick(r, node.values);
    case "ref":
      return gen(SCHEMAS[node.name]!, r, depth);
    case "union":
      return gen(pick(r, node.members), r, depth + 1);
    case "array":
      return Array.from({ length: depth > 3 ? 0 : Math.floor(r() * 4) }, () => gen(node.items, r, depth + 1));
    case "map":
      return Object.fromEntries(Array.from({ length: Math.floor(r() * 3) }, (_, i) => [`k${i}`, gen(node.values, r, depth + 1)]));
    case "object": {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node.props)) if (node.required.includes(k) || r() < 0.5) out[k] = gen(v, r, depth + 1);
      return out;
    }
  }
}

const NASTY: unknown[] = [null, undefined, true, false, 0, -1, 1.5, NaN, Infinity, 2 ** 53, -(2 ** 53), Number.MAX_VALUE, 1e308, "", " ", "\x1b]52;c;QUJD\x07", "\u202e", "\ud800", "x".repeat(70_000), [], {}, [[]], { __proto__: null }, JSON.parse('{"__proto__":{"polluted":1}}'), "123456789012", "arn:aws:iam::123456789012:root", "0".repeat(32), "<<TOOL_OUTPUT"];
function mutate(v: unknown, r: () => number, depth = 0): unknown {
  if (r() < 0.12 || depth > 6) return pick(r, NASTY);
  if (Array.isArray(v)) {
    const a = v.map((x) => (r() < 0.2 ? mutate(x, r, depth + 1) : x));
    if (r() < 0.2) a.push(pick(r, NASTY));
    if (r() < 0.1) a.length = Math.floor(r() * a.length);
    return a;
  }
  if (v !== null && typeof v === "object") {
    const o: Record<string, unknown> = { ...(v as Record<string, unknown>) };
    for (const k of Object.keys(o)) {
      const x = r();
      if (x < 0.15) o[k] = mutate(o[k], r, depth + 1);
      else if (x < 0.2) delete o[k];
    }
    if (r() < 0.1) o[pick(r, ["__proto__", "constructor", "extra", "toString", "x\ny"])] = pick(r, NASTY);
    return o;
  }
  return r() < 0.3 ? pick(r, NASTY) : v;
}
const safeJson = (v: unknown): string => {
  const s = JSON.stringify(v);
  return s === undefined ? "null" : s;
};

test("hunt C2: decodeFrame over 50,000 mutated stream events never throws, and an accepted event conforms (seed 4101)", () => {
  const r = rng(4101);
  const kinds = EVENT_TYPES.length;
  expect(kinds).toBe(7);
  let accepted = 0;
  for (let i = 0; i < 50_000; i++) {
    const body = gen(SCHEMAS.StreamEvent!, r) as Record<string, unknown>;
    const mutated = r() < 0.75 ? mutate(body, r) : body;
    const data = r() < 0.05 ? pick(r, ["{", "", "null", "[]", '{"type":', "\u0000", "1e999", "[".repeat(5000)]) : safeJson(mutated);
    const event = r() < 0.9 ? String((body as { type: string }).type) : pick(r, ["message", "", "x", "__proto__", "turn_started\n"]);
    const id = r() < 0.9 ? String((body as { seq: number }).seq) : pick(r, [null, "", "-1", "1e3", "\0"]);
    const out = decodeFrame({ kind: "frame", id: id as string | null, event, data });
    if (out.kind === "event") {
      accepted++;
      expect(conforms("StreamEvent", out.event)).toBe(true);
      // The reducer takes an accepted event without an exception.
      reduce(initialState(), { type: "stream/event", event: out.event });
    } else expect(out.reason.length).toBeLessThan(200);
  }
  expect(accepted).toBeGreaterThan(5000);
});

test("hunt C2: API replies, mutated, end in a value or a typed error only (seed 4102)", async () => {
  const r = rng(4102);
  const calls: [string, string, number, (api: ReturnType<typeof createApi>) => Promise<unknown>][] = [
    ["ModelList", "listModels", 200, (a) => a.listModels()],
    ["SessionList", "listSessions", 200, (a) => a.listSessions()],
    ["HistoryPage", "getHistory", 200, (a) => a.getHistory("a".repeat(32).replace(/a/g, "0"))],
    ["RunView", "getRun", 200, (a) => a.getRun("0".repeat(32))],
    ["FindingsList", "getFindings", 200, (a) => a.getFindings()],
    ["PolicyView", "getPolicy", 200, (a) => a.getPolicy()],
    ["AwsView", "aws", 200, (a) => a.aws("runs")],
    ["SessionCreated", "createSession", 201, (a) => a.createSession()],
    ["TurnAccepted", "createTurn", 202, (a) => a.createTurn("0".repeat(32), "hi")],
    ["Deleted", "deleteSession", 200, (a) => a.deleteSession("0".repeat(32))],
    ["CancelAccepted", "cancelTurn", 202, (a) => a.cancelTurn("0".repeat(32), 1)],
  ];
  let values = 0;
  for (let i = 0; i < 6000; i++) {
    const [shape, , status, call] = pick(r, calls);
    const valid = gen(SCHEMAS[shape]!, r);
    const bad = r() < 0.7;
    const body = bad ? mutate(valid, r) : valid;
    const useStatus = r() < 0.85 ? status : pick(r, [200, 201, 202, 204, 301, 400, 401, 404, 409, 500, 503]);
    const text = r() < 0.05 ? pick(r, ["", "<html>", "{", "\u0000\u0000", "[".repeat(100000)]) : safeJson(body);
    const fetch: FetchLike = async () => new Response(text, { status: useStatus, headers: { "content-type": "application/json" } });
    const api = createApi({ baseUrl: "http://127.0.0.1:1", token: TOKEN, fetch });
    try {
      const out = await call(api);
      values++;
      expect(violation(SCHEMAS[shape]!, out)).toBeNull();
    } catch (error) {
      if (!(error instanceof ApiError || error instanceof ProtocolError || error instanceof NetworkError || error instanceof InputError)) {
        throw new Error(`untyped error from ${shape}: ${String(error).slice(0, 100)}`);
      }
      if (error instanceof ApiError) expect(typeof error.text).toBe("string");
    }
  }
  expect(values).toBeGreaterThan(300);
});

test("hunt C2: SSE parser: any chunking of any bytes gives the same items, no exception (seed 4103)", () => {
  const r = rng(4103);
  const enc = new TextEncoder();
  const piece = ["id: 1\n", "event: x\n", "data: {}\n", "data: a\r\n", "\n", "\r", "\r\n", ": comment\n", "retry: 5\n", "data:\n", "id: a\0b\n", "data: \u00e9\u{1F600}\n", "dat", "a: z\n\n", "event\n", "\u202e"];
  const parseWhole = (bytes: Uint8Array): SseItem[] => {
    const p = new SseParser();
    return p.push(bytes);
  };
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: Math.floor(r() * 25) }, () => pick(r, piece)).join("");
    const bytes = enc.encode(text);
    const whole = parseWhole(bytes);
    const p = new SseParser();
    const got: SseItem[] = [];
    for (let at = 0; at < bytes.length; ) {
      const n = 1 + Math.floor(r() * 7);
      got.push(...p.push(bytes.subarray(at, at + n)));
      at += n;
    }
    expect(got).toEqual(whole);
  }
  // Random bytes, including invalid UTF-8: the parser answers with items and keeps working after an "encoding" item.
  for (let i = 0; i < 3000; i++) {
    const bytes = new Uint8Array(Math.floor(r() * 200)).map(() => Math.floor(r() * 256));
    const p = new SseParser();
    const items = p.push(bytes);
    for (const it of items) expect(["frame", "oversize", "encoding"]).toContain(it.kind);
    // After any input, a clean frame still parses.
    p.push("\n\n");
    const after = p.push("event: ping\ndata: ok\n\n");
    expect(after).toEqual([{ kind: "frame", id: null, event: "ping", data: "ok" }]);
  }
});

test("hunt C2: SSE parser caps: one line and one event over 64 KiB are dropped as oversize, memory stays bounded", () => {
  const p = new SseParser();
  const big = "data: " + "x".repeat(MAX_BYTES + 10) + "\n\n";
  expect(p.push(big)).toEqual([{ kind: "oversize" }]);
  // Many 1-byte data lines add up to the event cap.
  const q = new SseParser();
  const items = q.push("data: a\n".repeat(MAX_BYTES) + "\n");
  expect(items).toEqual([{ kind: "oversize" }]);
  // A stream of 20 MB with no newline: the parser holds at most one capped line.
  const s = new SseParser();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 200; i++) s.push("y".repeat(100_000));
  expect(s.push("\n\ndata: ok\n\n").at(-1)).toEqual({ kind: "frame", id: null, event: "message", data: "ok" });
  expect(process.memoryUsage().heapUsed - before).toBeLessThan(80 * 1024 * 1024);
  // A line of exactly the cap is kept, one byte more is dropped (multi-byte at the boundary).
  const e1 = new SseParser().push(`data: ${"a".repeat(MAX_BYTES - 7)}\n\n`);
  expect(e1[0]?.kind).toBe("frame");
  const two = new SseParser().push(`data: ${"\u00e9".repeat((MAX_BYTES - 6) / 2 + 1)}\n\n`);
  expect(two).toEqual([{ kind: "oversize" }]);
});

// ---- Reducer ---------------------------------------------------------------------------------------------------

function randomAction(r: () => number, sid: string): Action {
  const x = r();
  const turn = Math.floor(r() * 6) - 1;
  const seq = r() < 0.1 ? -Math.floor(r() * 50) : Math.floor(r() * 400);
  const txt = pick(r, ["ok", "\x1b]52;c;QUJD\x07", "\u202e", "a\nb", "123456789012", "x".repeat(5000), ""]);
  if (x < 0.6) {
    const base = gen(SCHEMAS.StreamEvent!, r) as Record<string, unknown>;
    base.turn = turn;
    base.seq = seq;
    if ("text" in base) base.text = txt;
    if ("input_tokens" in base && r() < 0.2) base.input_tokens = pick(r, [0, 2 ** 53 - 1, -5]);
    return { type: "stream/event", event: base as never, sessionId: r() < 0.9 ? sid : "other" };
  }
  if (x < 0.7) return { type: "turn/submitted", turn: Math.abs(turn), text: txt, sessionId: r() < 0.9 ? sid : "other", refs: r() < 0.3 ? [{ ref: pick(r, ["@run:" + "0".repeat(32), "x\x1b", "@run:z"]), line: txt }] : undefined };
  if (x < 0.75) return { type: "stream/malformed", reason: txt };
  if (x < 0.8) return { type: "api/error", code: pick(r, ["note", "x", "busy"]), text: txt };
  if (x < 0.85) return { type: "session/opened", id: sid, model: "m", turn: Math.floor(r() * 5) };
  if (x < 0.88) return { type: "session/created", id: sid, model: "m" };
  if (x < 0.91) return { type: "session/cleared" };
  if (x < 0.94) return { type: "session/deleted", id: r() < 0.5 ? sid : "zz" };
  if (x < 0.97) return { type: "sessions/loaded", sessions: gen({ t: "array", items: { t: "ref", name: "SessionSummary" } }, r) as never };
  return { type: "history/loaded", page: gen(SCHEMAS.HistoryPage!, r) as never };
}

function checkState(s: ConsoleState, where: string): void {
  if (s.timeline.length > MAX_TIMELINE) throw new Error(`${where}: timeline over cap`);
  if (s.tools.length > MAX_TIMELINE) throw new Error(`${where}: tools over cap`);
  if (s.errors.length > MAX_ERRORS) throw new Error(`${where}: errors over cap`);
  const keys = new Set<string>();
  for (const e of s.timeline) {
    if (keys.has(e.key)) throw new Error(`${where}: duplicate timeline key ${e.key}`);
    keys.add(e.key);
  }
  for (let i = 1; i < s.timeline.length; i++) if (s.timeline[i - 1]!.seq > s.timeline[i]!.seq) throw new Error(`${where}: timeline out of seq order`);
  const ek = new Set(s.errors.map((e) => e.key));
  if (ek.size !== s.errors.length) throw new Error(`${where}: duplicate error key`);
  if (!["idle", "running", "done", "failed"].includes(s.session.status)) throw new Error(`${where}: bad status`);
}

test("hunt C2: the reducer takes 10,000 random events in any order, keeps its caps, and never mutates its input (seed 4104)", () => {
  const r = rng(4104);
  const sid = "0".repeat(32);
  let s = reduce(initialState(), { type: "session/opened", id: sid, model: "m", turn: 0 });
  const heap0 = process.memoryUsage().heapUsed;
  for (let i = 0; i < 10_000; i++) {
    const a = randomAction(r, sid);
    // Deep-compare the input after the call, for a sample of the steps.
    const snap = i % 50 === 0 ? JSON.stringify(s) : null;
    const next = reduce(s, a, () => i);
    if (snap !== null && JSON.stringify(s) !== snap) throw new Error(`step ${i}: the reducer changed its input (${a.type})`);
    checkState(next, `step ${i} (${a.type})`);
    s = next;
  }
  expect(process.memoryUsage().heapUsed - heap0).toBeLessThan(100 * 1024 * 1024);
  expect(JSON.stringify(s).length).toBeLessThan(40 * 1024 * 1024);
});

test("hunt: the solid store and the pure reducer end in the same state after 1,500 random actions (seed 4105)", () => {
  const r = rng(4105);
  const sid = "1".repeat(32);
  const store = createConsoleStore();
  let s = initialState();
  const clock = () => 1;
  for (let i = 0; i < 1500; i++) {
    const a = randomAction(r, sid);
    s = reduce(s, a, Date.now);
    store.dispatch(a);
    // Compare without timestamps (the store uses Date.now itself).
    if (i % 100 === 99) {
      const strip = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (k === "startedAt" || k === "ms" ? undefined : x)));
      expect(strip(unwrap(store.state))).toEqual(strip(s));
    }
  }
  void clock;
});

test("hunt: duplicates, a missing turn_started, events after the end, and a seq that goes backwards", () => {
  const sid = "2".repeat(32);
  let s = reduce(initialState(), { type: "session/opened", id: sid, model: "m", turn: 0 });
  const ev = (type: string, turn: number, seq: number, extra: object = {}) => ({ type: "stream/event", sessionId: sid, event: { type, turn, seq, ...extra } }) as unknown as Action;
  s = reduce(s, ev("turn_done", 1, 10, { text: "a", model_calls: 2 }));
  expect(s.session.status).toBe("done");
  s = reduce(s, ev("turn_done", 1, 10, { text: "a", model_calls: 2 }));
  expect(s.timeline.length).toBe(1);
  expect(s.context.modelCalls).toBe(2);
  // A late turn_started for the ended turn does not reopen it.
  s = reduce(s, ev("turn_started", 1, 5, { model: "m" }));
  expect(s.session.status).toBe("done");
  // A tool result with no call has no gap.
  s = reduce(s, ev("tool_result", 1, 7, { call_id: "x", name: "run", ok: true, text: "t", truncated: false }));
  expect(s.timeline.find((e) => e.kind === "tool_result")?.ms).toBeUndefined();
  checkState(s, "end");
});

test("hunt: schema validators resist prototype keys and deep nesting", () => {
  const hostile = JSON.parse('{"__proto__":{"x":1},"type":"turn_started","turn":1,"seq":1,"model":"m"}');
  expect(violation(SCHEMAS.StreamEvent!, hostile)).not.toBeNull();
  expect(({} as { x?: number }).x).toBeUndefined();
  let deep: unknown = [];
  for (let i = 0; i < 100_000; i++) deep = [deep];
  expect(conforms("StreamEvent", deep)).toBe(false);
});
