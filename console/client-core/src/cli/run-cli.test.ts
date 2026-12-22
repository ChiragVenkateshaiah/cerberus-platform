// The headless run client (src/cli/run-cli.ts) against a fake server on 127.0.0.1. No real model, no AWS.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_MESSAGE_BYTES } from "../api";
import { MAX_STREAM_BYTES, NO_SERVER_TEXT, QUESTION_TEXT, runCli, SESSION_TEXT, TOKEN_REFUSED_TEXT, USAGE_TEXT } from "./run-cli";

const TOKEN = "0123456789abcdef".repeat(4); // 64 hex characters, as the server writes it
const OTHER_TOKEN = "fedcba9876543210".repeat(4);
const MARK = "Q9x".repeat(22); // a token marker: the output must never hold it
const SID = "0123456789abcdef0123456789abcdef";
const SID2 = "fedcba9876543210fedcba9876543210";
const enc = new TextEncoder();
const dir = mkdtempSync(join(tmpdir(), "client-core-run-cli-"));
const tokenFile = join(dir, "console.token");

interface Hit {
  method: string;
  path: string;
  body: string;
}

interface FakeOptions {
  /** The token the fake accepts. */
  accept?: string;
  sessions?: unknown[];
  /** The reply to a turn post. Default: 202 turn 1. */
  turn?: () => Response;
  /** Wait this long before the turn reply, so the stream events arrive first. */
  turnDelayMs?: number;
  /** SSE chunks, sent after the turn is posted. */
  events?: string[];
  /** Keep the stream open after the events. */
  hold?: boolean;
  onUnauthorized?: () => void;
}

interface Fake {
  url: string;
  hits: Hit[];
  stop(): void;
}

const fakes: Fake[] = [];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

function startFake(options: FakeOptions = {}): Fake {
  const hits: Hit[] = [];
  let posted: () => void = () => {};
  const turnPosted = new Promise<void>((resolve) => {
    posted = resolve;
  });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      const body = await req.text();
      hits.push({ method: req.method, path: url.pathname, body });
      if (req.headers.get("X-Cerberus-Token") !== (options.accept ?? TOKEN)) {
        options.onUnauthorized?.();
        return json(401, { ok: false, error: "unauthorized", text: "" });
      }
      if (req.method === "GET" && url.pathname === "/api/inv/sessions") {
        return json(200, { ok: true, sessions: options.sessions ?? [] });
      }
      if (req.method === "POST" && url.pathname === "/api/inv/sessions") {
        return json(201, { ok: true, session_id: SID, model: "fake" });
      }
      if (req.method === "POST" && url.pathname.endsWith("/turns")) {
        posted();
        if (options.turnDelayMs) await new Promise((resolve) => setTimeout(resolve, options.turnDelayMs));
        return options.turn ? options.turn() : json(202, { ok: true, turn: 1 });
      }
      if (req.method === "POST" && url.pathname.endsWith("/cancel")) return json(202, { ok: true, turn: 1 });
      if (req.method === "GET" && url.pathname.endsWith("/events")) {
        const chunks = options.events ?? [];
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            await turnPosted;
            for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
            if (!options.hold) controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
      }
      return json(404, { ok: false, error: "not_found", text: "" });
    },
  });
  const fake: Fake = {
    url: `http://127.0.0.1:${server.port}`,
    hits,
    stop: () => {
      server.stop(true);
    },
  };
  fakes.push(fake);
  return fake;
}

function frame(event: string, seq: number, data: object | string): string {
  const body = typeof data === "string" ? data : JSON.stringify(data);
  return `event: ${event}\nid: ${seq}\ndata: ${body}\n\n`;
}

const started = (seq = 1): string => frame("turn_started", seq, { type: "turn_started", seq, turn: 1, model: "fake" });
const done = (text: string, seq = 2): string =>
  frame("turn_done", seq, { type: "turn_done", seq, turn: 1, text, model_calls: 1 });
const failed = (reason: string, text: string, seq = 2): string =>
  frame("turn_failed", seq, { type: "turn_failed", seq, turn: 1, reason, text });
const tool = (name: string, ok: boolean, seq: number): string =>
  frame("tool_result", seq, { type: "tool_result", seq, turn: 1, call_id: "c1", name, ok, text: "", truncated: false });

function setToken(text: string, mode = 0o600): void {
  rmSync(tokenFile, { force: true }); // a link from an earlier case must not be written through
  writeFileSync(tokenFile, text);
  chmodSync(tokenFile, mode);
}

interface Result {
  code: number;
  out: string;
  err: string;
}

async function run(argv: string[], url: string, stdin?: string | Uint8Array): Promise<Result> {
  const out: string[] = [];
  const err: string[] = [];
  const exits: number[] = [];
  const bytes = typeof stdin === "string" ? enc.encode(stdin) : (stdin ?? new Uint8Array());
  const code = await runCli(argv, {
    env: { CERBERUS_INV_URL: url, CERBERUS_INV_TOKEN_FILE: tokenFile },
    home: dir,
    stdout: (text) => {
      out.push(text);
    },
    stderr: (text) => {
      err.push(text);
    },
    readStdin: async (max) => bytes.subarray(0, max),
    exit: (c) => {
      exits.push(c);
    },
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
  });
  expect(exits).toEqual([code]);
  return { code, out: out.join(""), err: err.join("") };
}

function turnPosts(fake: Fake): Hit[] {
  return fake.hits.filter((h) => h.method === "POST" && h.path.endsWith("/turns"));
}

beforeEach(() => {
  setToken(`${TOKEN}\n`);
});

afterEach(() => {
  for (const fake of fakes.splice(0)) fake.stop();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("a turn that ends well prints the answer and exits 0", async () => {
  const fake = startFake({ events: [started(), done("Hello from the fake model.")] });
  const result = await run(["--", "What is up?"], fake.url);
  expect(result).toEqual({ code: 0, out: "Hello from the fake model.\n", err: "" });
  expect(turnPosts(fake)[0].body).toContain("What is up?");
});

test("a turn that fails exits 1 with the fixed reason on stderr", async () => {
  const fake = startFake({ events: [started(), failed("model_unavailable", "The model is not there.")] });
  const result = await run(["--", "q"], fake.url);
  expect(result.code).toBe(1);
  expect(result.out).toBe("");
  expect(result.err).toBe("The turn failed (model_unavailable).\nThe model is not there.\n");
});

test("a busy session exits 4 with the fixed text", async () => {
  const fake = startFake({ turn: () => json(409, { ok: false, error: "busy", text: "" }) });
  const result = await run(["--", "q"], fake.url);
  expect(result.code).toBe(4);
  expect(result.out).toBe("");
  expect(result.err).toBe("The server refused the question: the session is busy.\n");
});

test("a bad reference exits 4 with the fixed text", async () => {
  const fake = startFake({ turn: () => json(400, { ok: false, error: "bad_ref", text: "" }) });
  const result = await run(["--", "q"], fake.url);
  expect(result.code).toBe(4);
  expect(result.err).toBe("The server refused the question: a reference in it is not valid.\n");
});

test("no server exits 3 with the fixed start line", async () => {
  const fake = startFake();
  fake.stop();
  const result = await run(["--", "q"], fake.url);
  expect(result).toEqual({ code: 3, out: "", err: `${NO_SERVER_TEXT}\n` });
});

test("a refused token is re-read once and the run is retried once", async () => {
  // The file holds TOKEN at first. The server refuses it, then the file is rewritten with the accepted token.
  const fake = startFake({
    accept: OTHER_TOKEN,
    events: [started(), done("after the retry")],
    onUnauthorized: () => setToken(`${OTHER_TOKEN}\n`),
  });
  const result = await run(["--", "q"], fake.url);
  expect(result).toEqual({ code: 0, out: "after the retry\n", err: "" });
  expect(fake.hits.filter((h) => h.method === "POST" && h.path === "/api/inv/sessions")).toHaveLength(2);
});

test("a token refused twice exits 3 with the refusal line and no turn", async () => {
  const fake = startFake({ accept: OTHER_TOKEN });
  const result = await run(["--", "q"], fake.url);
  expect(result).toEqual({ code: 3, out: "", err: `${TOKEN_REFUSED_TEXT}\n` });
  expect(turnPosts(fake)).toHaveLength(0);
  expect(fake.hits.filter((h) => h.path === "/api/inv/sessions")).toHaveLength(2);
});

test("a bad token file exits 2 and the message names no path", async () => {
  const fake = startFake({ events: [started(), done("x")] });
  const cases: [string, () => void][] = [
    ["mode", () => setToken(`${TOKEN}\n`, 0o644)],
    ["missing", () => rmSync(tokenFile, { force: true })],
    ["large", () => setToken("a".repeat(300))],
    [
      "link",
      () => {
        const target = join(dir, "real.token");
        writeFileSync(target, `${TOKEN}\n`);
        chmodSync(target, 0o600);
        rmSync(tokenFile, { force: true });
        symlinkSync(target, tokenFile);
      },
    ],
  ];
  for (const [, prepare] of cases) {
    prepare();
    const result = await run(["--", "q"], fake.url);
    expect(result.code).toBe(2);
    expect(result.out).toBe("");
    expect(result.err).not.toContain(dir);
    expect(result.err).not.toContain("console.token");
  }
  expect(fake.hits).toHaveLength(0);
});

test("a question of exactly 4096 bytes is sent, and 4097 is refused before any request", async () => {
  const fake = startFake({ events: [started(), done("ok")] });
  expect((await run(["--", "a".repeat(MAX_MESSAGE_BYTES)], fake.url)).code).toBe(0);
  const over = await run(["--", "a".repeat(MAX_MESSAGE_BYTES + 1)], fake.url);
  expect(over).toEqual({ code: 2, out: "", err: `${QUESTION_TEXT}\n` });
  expect(fake.hits.filter((h) => h.path.endsWith("/turns"))).toHaveLength(1);
});

test("an empty question exits 2", async () => {
  const fake = startFake();
  expect((await run(["--", ""], fake.url)).code).toBe(2);
  expect(fake.hits).toHaveLength(0);
});

test("stdin as the question: exactly 4096 bytes is sent, 4097 is refused", async () => {
  const fake = startFake({ events: [started(), done("from stdin")] });
  const ok = await run(["-"], fake.url, "a".repeat(MAX_MESSAGE_BYTES));
  expect(ok.code).toBe(0);
  expect(turnPosts(fake)[0].body).toContain("a".repeat(MAX_MESSAGE_BYTES));
  const over = await run(["-"], fake.url, "a".repeat(MAX_MESSAGE_BYTES + 1));
  expect(over).toEqual({ code: 2, out: "", err: `${QUESTION_TEXT}\n` });
  expect(turnPosts(fake)).toHaveLength(1);
});

test("a path given as the question is never read; it is sent as text", async () => {
  const fake = startFake({ events: [started(), done("ok")] });
  await run(["--", "/etc/passwd"], fake.url);
  expect(turnPosts(fake)[0].body).toContain("/etc/passwd");
});

test("--session with --last is a usage error", async () => {
  const fake = startFake();
  const result = await run(["--session", SID, "--last", "--", "q"], fake.url);
  expect(result).toEqual({ code: 2, out: "", err: `${USAGE_TEXT}\n` });
  expect(fake.hits).toHaveLength(0);
});

test("an unknown flag, a bad timeout, a bad session id and two questions are usage errors", async () => {
  const fake = startFake();
  const cases: string[][] = [
    ["--token", MARK, "--", "q"],
    ["--timeout", "0", "--", "q"],
    ["--timeout", "601", "--", "q"],
    ["--session", "not-a-session", "--", "q"],
    ["--", "a", "b"],
    ["--"],
  ];
  for (const argv of cases) {
    const result = await run(argv, fake.url);
    expect(result.code).toBe(2);
    expect(result.out + result.err).not.toContain(MARK);
  }
  expect((await run(["--session", "bad", "--", "q"], fake.url)).err).toBe(`${SESSION_TEXT}\n`);
  expect(fake.hits).toHaveLength(0);
});

test("--session reuses the session and posts the turn to it", async () => {
  const fake = startFake({ events: [started(), done("again")] });
  const result = await run(["--session", SID2, "--", "q"], fake.url);
  expect(result.code).toBe(0);
  expect(fake.hits.some((h) => h.method === "POST" && h.path === "/api/inv/sessions")).toBe(false);
  expect(turnPosts(fake)[0].path).toBe(`/api/inv/sessions/${SID2}/turns`);
});

test("--last posts to the newest session from the list", async () => {
  const fake = startFake({ sessions: [{ session_id: SID2, busy: false, created: 1, model: "fake", preview: "", title: "t", turns: 0 }], events: [started(), done("last")] });
  const result = await run(["--last", "--", "q"], fake.url);
  expect(result).toEqual({ code: 0, out: "last\n", err: "" });
  expect(turnPosts(fake)[0].path).toBe(`/api/inv/sessions/${SID2}/turns`);
});

test("--last with no stored session exits 4", async () => {
  const fake = startFake({ sessions: [] });
  const result = await run(["--last", "--", "q"], fake.url);
  expect(result.code).toBe(4);
  expect(turnPosts(fake)).toHaveLength(0);
});

test("a fast turn that ends before the createTurn reply is not lost", async () => {
  const fake = startFake({ turnDelayMs: 30, events: [started(), done("fast answer")] });
  const result = await run(["--", "q"], fake.url);
  expect(result).toEqual({ code: 0, out: "fast answer\n", err: "" });
});

test("tool lines go to stderr only with --tools, and only for this turn", async () => {
  const events = [started(), tool("search", true, 2), tool("fetch", false, 3), done("answer", 4)];
  const fake = startFake({ events });
  const withTools = await run(["--tools", "--", "q"], fake.url);
  expect(withTools).toEqual({ code: 0, out: "answer\n", err: "tool search ok\ntool fetch failed\n" });
  const without = await run(["--", "q"], fake.url);
  expect(without.err).toBe("");
});

test("a hostile reply is cleaned: no escape, no bidi control, bad frames counted and skipped", async () => {
  const bidi = "‮";
  const answer = `\u001b[31m${"A".repeat(10 * 1024)}${bidi}end`;
  const huge = `event: tool_result\nid: 2\ndata: ${"x".repeat(200 * 1024)}\n\n`;
  const fake = startFake({
    events: [started(), huge, "event: turn_done\nid: 3\ndata: {not json\n\n", done(answer, 3)],
  });
  const result = await run(["--", "q"], fake.url);
  expect(result.code).toBe(0);
  expect(result.out).toMatch(/^[\x20-\x7e]+\n$/);
  expect(result.out).not.toContain("\u001b");
  expect(result.out).not.toContain(bidi);
  expect(result.out.length).toBeGreaterThan(10 * 1024);
});

test("the stream ends without a terminal event: exit 1", async () => {
  const fake = startFake({ events: [started()] });
  const result = await run(["--", "q"], fake.url);
  expect(result).toEqual({ code: 1, out: "", err: "The stream ended early.\n" });
});

test("more than 50 malformed frames exit 1 with the bad data line", async () => {
  const bad = "event: turn_done\nid: 2\ndata: {\n\n";
  const fake = startFake({ events: [started(), ...Array.from({ length: 51 }, () => bad)] });
  const result = await run(["--", "q"], fake.url);
  expect(result).toEqual({ code: 1, out: "", err: "The server sent bad data.\n" });
});

test("a stream over 4 MiB exits 1 with the too-much line", async () => {
  const block = "\n".repeat(1024 * 1024);
  const fake = startFake({ events: Array.from({ length: Math.ceil(MAX_STREAM_BYTES / (1024 * 1024)) + 1 }, () => block) });
  const result = await run(["--", "q"], fake.url);
  expect(result).toEqual({ code: 1, out: "", err: "The server sent too much data.\n" });
});

test("a turn that runs past --timeout is cancelled once and exits 5", async () => {
  const fake = startFake({ events: [started()], hold: true });
  const result = await run(["--timeout", "1", "--", "q"], fake.url);
  expect(result).toEqual({ code: 5, out: "", err: "The turn did not finish within 1 seconds.\n" });
  expect(fake.hits.filter((h) => h.path.endsWith("/cancel"))).toHaveLength(1);
});

test("the token never appears in any output or exit path", async () => {
  setToken(`${MARK}\n`);
  const results: Result[] = [];
  results.push(await run(["--", "q"], startFake({ accept: MARK, events: [started(), done("fine")] }).url));
  results.push(await run(["--", "q"], startFake({ accept: MARK, events: [started(), failed("internal", "bad")] }).url));
  results.push(await run(["--", "q"], startFake({ accept: MARK, turn: () => json(409, { ok: false, error: "busy", text: "" }) }).url));
  results.push(await run(["--", "q"], startFake({ accept: OTHER_TOKEN }).url));
  const gone = startFake();
  gone.stop();
  results.push(await run(["--", "q"], gone.url));
  setToken(`${MARK}\n`, 0o644);
  results.push(await run(["--", "q"], startFake().url));
  setToken(`${MARK}\n`);
  results.push(await run(["--token", MARK, "--", "q"], startFake().url));
  for (const result of results) {
    expect(result.out + result.err).not.toContain(MARK);
  }
  expect(results.map((r) => r.code)).toEqual([0, 1, 4, 3, 3, 2, 2]);
});
