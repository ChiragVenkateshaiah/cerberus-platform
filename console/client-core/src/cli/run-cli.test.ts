// The headless run client (src/cli/run-cli.ts) against a fake server on 127.0.0.1. No real model, no AWS.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASE_URL_TEXT, MAX_MESSAGE_BYTES } from "../api";
import {
  ANSWER_CAP_BYTES,
  CANCELLED_TEXT,
  MAX_STREAM_BYTES,
  NO_SERVER_TEXT,
  QUESTION_TEXT,
  jsonLine,
  type Report,
  RunControl,
  runCli,
  SESSION_TEXT,
  TOKEN_REFUSED_TEXT,
  timeoutText,
  USAGE_TEXT,
} from "./run-cli";

const CLIENT_ROOT = join(import.meta.dir, "..", "..");
const JSON_KEYS = ["session", "turn", "status", "stop_reason", "answer", "tool_calls", "model_calls", "cost", "error_code", "truncated"];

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
  /** When true, the run view route fails (the cost read then gives null). */
  noRun?: boolean;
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
      if (req.method === "GET" && url.pathname.endsWith("/run") && !options.noRun) {
        const runView = { ok: true, session_id: SID, model: "fake", created: 1, busy: false, turns: 1, total: 0, truncated: false, cost: "none", steps: [] };
        return json(200, runView);
      }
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

async function run(argv: string[], url: string, stdin?: string | Uint8Array, control?: RunControl): Promise<Result> {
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
  }, control);
  expect(exits).toEqual([code]);
  return { code, out: out.join(""), err: err.join("") };
}

function turnPosts(fake: Fake): Hit[] {
  return fake.hits.filter((h) => h.method === "POST" && h.path.endsWith("/turns"));
}

function cancelPosts(fake: Fake): Hit[] {
  return fake.hits.filter((h) => h.path.endsWith("/cancel"));
}

/** Poll until the test condition holds, for at most 5 s. */
async function waitFor(condition: () => boolean): Promise<void> {
  const until = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > until) throw new Error("the condition did not hold in time");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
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

test("a missing token file exits 3 with the start line, and no request is sent", async () => {
  const fake = startFake({ events: [started(), done("x")] });
  rmSync(tokenFile, { force: true });
  const result = await run(["--", "q"], fake.url);
  expect(result).toEqual({ code: 3, out: "", err: `${NO_SERVER_TEXT}\n` });
  expect(fake.hits).toHaveLength(0);
});

test("a bad server URL exits 2 before the token file is read, and no request is sent", async () => {
  const fake = startFake({ events: [started(), done("x")] });
  rmSync(tokenFile, { force: true });
  // The token file is missing here. A URL check after the token read would exit 3 instead of 2.
  const result = await run(["--", "q"], "http://localhost:9");
  expect(result).toEqual({ code: 2, out: "", err: `${BASE_URL_TEXT}\n` });
  expect(fake.hits).toHaveLength(0);
});

test("a bad token file exits 2 and the message names no path", async () => {
  const fake = startFake({ events: [started(), done("x")] });
  const cases: [string, () => void][] = [
    ["mode", () => setToken(`${TOKEN}\n`, 0o644)],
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
  expect(result).toEqual({ code: 5, out: "", err: "The turn did not finish within 1 second.\n" });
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

/** Let the client take its turn reply before a press, so the turn is known to the run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 200));

test("stdin: one trailing LF or CRLF is stripped before the limit; the text may be 4096 bytes", async () => {
  const fake = startFake({ events: [started(), done("ok")] });
  const text = "a".repeat(MAX_MESSAGE_BYTES);
  expect((await run(["-"], fake.url, `${text}\n`)).code).toBe(0);
  expect((await run(["-"], fake.url, `${text}\r\n`)).code).toBe(0);
  expect((await run(["-"], fake.url, text)).code).toBe(0);
  expect(turnPosts(fake).map((h) => JSON.parse(h.body).message)).toEqual([text, text, text]);
});

test("stdin: only one newline is stripped, and an over-limit text is refused before any request", async () => {
  const fake = startFake({ events: [started(), done("ok")] });
  const text = "a".repeat(MAX_MESSAGE_BYTES);
  expect(await run(["-"], fake.url, `${text}a\n`)).toEqual({ code: 2, out: "", err: `${QUESTION_TEXT}\n` });
  expect((await run(["-"], fake.url, `${text}\n\n`)).code).toBe(2);
  expect((await run(["-"], fake.url, `${text}\r\n\n`)).code).toBe(2);
  expect((await run(["-"], fake.url, `${text}\n${"b".repeat(10)}`)).code).toBe(2);
  expect(turnPosts(fake)).toHaveLength(0);
});

test("stdin: inner newlines stay in the question", async () => {
  const fake = startFake({ events: [started(), done("ok")] });
  expect((await run(["-"], fake.url, "first\nsecond\n")).code).toBe(0);
  expect(JSON.parse(turnPosts(fake)[0].body).message).toBe("first\nsecond");
});

test("50 refs in the question go through, and the server refuses them with exit 4", async () => {
  const question = Array.from({ length: 50 }, () => `@run:${SID}#1`).join(" ");
  const fake = startFake({ turn: () => json(400, { ok: false, error: "bad_ref", text: "" }) });
  const result = await run(["--", question], fake.url);
  expect(result).toEqual({ code: 4, out: "", err: "The server refused the question: a reference in it is not valid.\n" });
  expect(turnPosts(fake)[0].body).toContain(`@run:${SID}#1`);
});

test("100 malformed frames exit 1 with the bad data line", async () => {
  const bad = "event: turn_done\nid: 2\ndata: {\n\n";
  const fake = startFake({ events: [started(), ...Array.from({ length: 100 }, () => bad)] });
  expect(await run(["--", "q"], fake.url)).toEqual({ code: 1, out: "", err: "The server sent bad data.\n" });
});

test("a 200 KB SSE line is one frame: a bad one is counted and the turn still ends", async () => {
  const long = `event: tool_result\nid: 2\ndata: ${"x".repeat(200 * 1024)}\n\n`;
  const fake = startFake({ events: [started(), long, done("after the long line", 3)] });
  expect(await run(["--", "q"], fake.url)).toEqual({ code: 0, out: "after the long line\n", err: "" });
});

test("a stream that keeps sending tool lines and never ends: the timeout wins, exit 5, cancel once", async () => {
  const fake = startFake({ events: [started(), tool("search", true, 2), tool("fetch", true, 3)], hold: true });
  const result = await run(["--timeout", "1", "--", "q"], fake.url);
  expect(result).toEqual({ code: 5, out: "", err: "The turn did not finish within 1 second.\n" });
  expect(cancelPosts(fake)).toHaveLength(1);
});

test("the control: a press cancels the turn once, prints Cancelled. and exits 1", async () => {
  const fake = startFake({ events: [started()], hold: true });
  const control = new RunControl();
  const pending = run(["--", "q"], fake.url, undefined, control);
  await waitFor(() => turnPosts(fake).length > 0);
  await settle();
  expect(control.press()).toBe("first");
  expect(await pending).toEqual({ code: 1, out: "", err: `${CANCELLED_TEXT}\n` });
  expect(cancelPosts(fake)).toHaveLength(1);
});

test("the first press aborts the run; a later press says again", () => {
  const control = new RunControl();
  expect(control.interrupted).toBe(false);
  expect(control.press()).toBe("first");
  expect(control.controller.signal.aborted).toBe(true);
  expect(control.interrupted).toBe(true);
  expect(control.press()).toBe("again");
});

test("a press before any turn exists sends no cancel and still exits 1", async () => {
  const fake = startFake({ events: [started()], hold: true });
  const control = new RunControl();
  control.press();
  expect(await run(["--", "q"], fake.url, undefined, control)).toEqual({ code: 1, out: "", err: `${CANCELLED_TEXT}\n` });
  expect(cancelPosts(fake)).toHaveLength(0);
});

/** An io for a stdin read that never ends. It records the stdout and stderr text and the exit code. */
function hangingStdinIo(url: string, err: string[], exits: number[]) {
  return {
    env: { CERBERUS_INV_URL: url, CERBERUS_INV_TOKEN_FILE: tokenFile },
    home: dir,
    stdout: () => {},
    stderr: (text: string) => {
      err.push(text);
    },
    readStdin: () => new Promise<Uint8Array>(() => {}),
    exit: (c: number) => {
      exits.push(c);
    },
    setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimer: (handle: unknown) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
  };
}

test("a stdin read that never ends is cut by --timeout: exit 5, no request", async () => {
  const fake = startFake();
  const err: string[] = [];
  const exits: number[] = [];
  const code = await runCli(["--timeout", "1", "-"], hangingStdinIo(fake.url, err, exits));
  expect(code).toBe(5);
  expect(exits).toEqual([5]);
  expect(err.join("")).toBe("The turn did not finish within 1 second.\n");
  expect(fake.hits).toHaveLength(0);
});

test("the timeout text uses the singular only for 1 second", () => {
  expect(timeoutText(1)).toBe("The turn did not finish within 1 second.");
  expect(timeoutText(2)).toBe("The turn did not finish within 2 seconds.");
  expect(timeoutText(30)).toBe("The turn did not finish within 30 seconds.");
  expect(timeoutText(600)).toBe("The turn did not finish within 600 seconds.");
});

test("a stdin read that never ends is stopped by a press: exit 1 with Cancelled.", async () => {
  const fake = startFake();
  const err: string[] = [];
  const exits: number[] = [];
  const control = new RunControl();
  const pending = runCli(["-"], hangingStdinIo(fake.url, err, exits), control);
  await settle();
  control.press();
  expect(await pending).toBe(1);
  expect(err.join("")).toBe(`${CANCELLED_TEXT}\n`);
  expect(fake.hits).toHaveLength(0);
});

test("SIGINT to the real entry cancels the turn once and exits 1 (child process)", async () => {
  const fake = startFake({ events: [started()], hold: true });
  const proc = Bun.spawn([process.execPath, "--conditions=browser", "bin/cerberus-run.ts", "--", "q"], {
    cwd: CLIENT_ROOT,
    env: { CERBERUS_INV_URL: fake.url, CERBERUS_INV_TOKEN_FILE: tokenFile },
    stdout: "pipe",
    stderr: "pipe",
  });
  await waitFor(() => turnPosts(fake).length > 0);
  await settle();
  proc.kill("SIGINT");
  const code = await proc.exited;
  expect(code).toBe(1);
  expect(await new Response(proc.stderr).text()).toContain(`${CANCELLED_TEXT}\n`);
  expect(cancelPosts(fake)).toHaveLength(1);
});

test("--json prints one line with the exact key set on a good turn", async () => {
  const fake = startFake({ events: [started(), tool("search", true, 2), done("Hello json.", 3)] });
  const result = await run(["--json", "--", "q"], fake.url);
  expect(result.code).toBe(0);
  expect(result.err).toBe("");
  expect(result.out.split("\n")).toHaveLength(2);
  const object = JSON.parse(result.out);
  expect(Object.keys(object)).toEqual(JSON_KEYS);
  expect(object).toEqual({
    session: SID,
    turn: 1,
    status: "ok",
    stop_reason: null,
    answer: "Hello json.",
    tool_calls: [{ name: "search", ok: true }],
    model_calls: 1,
    cost: "none",
    error_code: null,
    truncated: false,
  });
});

test("--json on a failed turn, a refusal and a usage error: the same keys, and the exit code", async () => {
  const failing = startFake({ events: [started(), failed("model_unavailable", "The model is not there.")] });
  const bad = await run(["--json", "--", "q"], failing.url);
  expect(bad.code).toBe(1);
  expect(JSON.parse(bad.out)).toEqual({
    session: SID,
    turn: 1,
    status: "failed",
    stop_reason: "model_unavailable",
    answer: "",
    tool_calls: [],
    model_calls: null,
    cost: "none",
    error_code: "turn_failed",
    truncated: false,
  });
  const busy = startFake({ turn: () => json(409, { ok: false, error: "busy", text: "" }) });
  const refused = await run(["--json", "--", "q"], busy.url);
  expect(refused.code).toBe(4);
  expect(JSON.parse(refused.out)).toEqual({
    session: SID,
    turn: null,
    status: "refused",
    stop_reason: null,
    answer: "",
    tool_calls: [],
    model_calls: null,
    cost: "none",
    error_code: "busy",
    truncated: false,
  });
  const usage = await run(["--json", "--timeout", "0", "--", "q"], busy.url);
  expect(usage.code).toBe(2);
  expect(usage.err).toContain("The timeout is not valid");
  expect(JSON.parse(usage.out)).toEqual({
    session: null,
    turn: null,
    status: "failed",
    stop_reason: null,
    answer: "",
    tool_calls: [],
    model_calls: null,
    cost: null,
    error_code: "usage",
    truncated: false,
  });
});

test("--json cost is null when the run view read fails", async () => {
  const fake = startFake({ noRun: true, events: [started(), done("x")] });
  const result = await run(["--json", "--", "q"], fake.url);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.out).cost).toBeNull();
});

test("--json caps the answer at 64 KiB and sets truncated (the cap is checked on the line builder)", () => {
  const report: Report = {
    session: SID,
    turn: 1,
    status: "ok",
    stop_reason: null,
    answer: "A".repeat(ANSWER_CAP_BYTES + 500),
    tool_calls: [],
    model_calls: 1,
    cost: "none",
    error_code: null,
    truncated: false,
  };
  const object = JSON.parse(jsonLine(report));
  expect(object.answer).toBe("A".repeat(ANSWER_CAP_BYTES));
  expect(object.truncated).toBe(true);
  report.answer = "A".repeat(ANSWER_CAP_BYTES);
  expect(JSON.parse(jsonLine(report)).truncated).toBe(false);
});

test("--json keeps a valid session id whole, even with a 12-digit run inside it", () => {
  // 32 hex characters: the run of 12 digits sits between letters, so a bare-run mask would change it.
  const withRun = "abcdef123456789012abcdefabcdefab";
  const report: Report = {
    session: withRun,
    turn: 1,
    status: "ok",
    stop_reason: null,
    answer: "a",
    tool_calls: [],
    model_calls: 1,
    cost: "none",
    error_code: null,
    truncated: false,
  };
  expect(JSON.parse(jsonLine(report)).session).toBe(withRun);
  // Text that is not a valid id is still cleaned.
  report.session = "not-an-id 123456789012";
  expect(JSON.parse(jsonLine(report)).session).toBe("not-an-id <ACCOUNT_ID>");
});

test("--json sends a 60 KiB answer whole (the stream bound is 64 KiB per event)", async () => {
  const text = "B".repeat(60 * 1024);
  const fake = startFake({ events: [started(), done(text)] });
  const object = JSON.parse((await run(["--json", "--", "q"], fake.url)).out);
  expect(object.answer).toBe(text);
  expect(object.truncated).toBe(false);
});

test("--json on a timeout: status timeout, error_code timeout, exit 5, one cancel", async () => {
  const fake = startFake({ events: [started()], hold: true });
  const result = await run(["--json", "--timeout", "1", "--", "q"], fake.url);
  expect(result.code).toBe(5);
  expect(JSON.parse(result.out)).toEqual({
    session: SID,
    turn: 1,
    status: "timeout",
    stop_reason: null,
    answer: "",
    tool_calls: [],
    model_calls: null,
    cost: "none",
    error_code: "timeout",
    truncated: false,
  });
  expect(cancelPosts(fake)).toHaveLength(1);
});

test("--json on a press: status failed, error_code cancelled, exit 1", async () => {
  const fake = startFake({ events: [started()], hold: true });
  const control = new RunControl();
  const pending = run(["--json", "--", "q"], fake.url, undefined, control);
  await waitFor(() => turnPosts(fake).length > 0);
  await settle();
  control.press();
  const result = await pending;
  expect(result.code).toBe(1);
  expect(result.err).toBe(`${CANCELLED_TEXT}\n`);
  const object = JSON.parse(result.out);
  expect(object.status).toBe("failed");
  expect(object.error_code).toBe("cancelled");
});

test("the token never appears in --json output on any exit path", async () => {
  setToken(`${MARK}\n`);
  const results: Result[] = [];
  results.push(await run(["--json", "--", "q"], startFake({ accept: MARK, events: [started(), done("fine")] }).url));
  results.push(await run(["--json", "--", "q"], startFake({ accept: MARK, events: [started(), failed("internal", "bad")] }).url));
  results.push(await run(["--json", "--", "q"], startFake({ accept: MARK, turn: () => json(409, { ok: false, error: "busy", text: "" }) }).url));
  results.push(await run(["--json", "--", "q"], startFake({ accept: OTHER_TOKEN }).url));
  const gone = startFake();
  gone.stop();
  results.push(await run(["--json", "--", "q"], gone.url));
  setToken(`${MARK}\n`, 0o644);
  results.push(await run(["--json", "--", "q"], startFake().url));
  setToken(`${MARK}\n`);
  results.push(await run(["--json", "--token", MARK, "--", "q"], startFake().url));
  for (const result of results) {
    expect(result.out + result.err).not.toContain(MARK);
    expect(result.out.split("\n")).toHaveLength(2);
    expect(Object.keys(JSON.parse(result.out))).toEqual(JSON_KEYS);
  }
  expect(results.map((r) => r.code)).toEqual([0, 1, 4, 3, 3, 2, 2]);
});
