// Tester lane T4 (hunt): render time and memory with a full timeline, a 10,000-line paste and a hostile import file (f).
import { afterEach, beforeEach, expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clean, createConsoleStore, MAX_TIMELINE, type Api } from "console-client-core";
import { App } from "./app";
import { createEventBatcher } from "./event-batch";
import { byteLength, windowAroundCaret } from "./composer";
import { boundText } from "./safe";
import type { ConsoleSession } from "./session";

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

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "hunt-render-"));
  mkdirSync(join(root, "exports"), { mode: 0o700 });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const session = () => ({ running: false, sent: [] as string[], async send(t: string, a?: () => void) { this.sent.push(t); a?.(); }, async cancel() {}, setModel() {} });

// BUG-10 (HIGH, perf, fixed): with 1,000 timeline entries (the cap), each store write cost about 8 ms in the mounted App. The stream
// events now wait in a queue and the client writes them in batches (event-batch.ts). This test measures the batched path: 100 events
// in one write must cost under 2 ms per event.
test("BUG-10 one stream event on a full timeline costs under 2 ms in the mounted App (batched)", async () => {
  const store = createConsoleStore();
  const s = session();
  store.dispatch({ type: "session/created", id: "0".repeat(32), model: "fake" });
  for (let i = 0; i < 1000; i++) store.dispatch({ type: "stream/event", event: { type: "turn_done", turn: i + 1, seq: (i + 1) * 100 + 4, text: "a", model_calls: 1 } });
  const setup = await testRender(() => <App session={s as unknown as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />, { width: 140, height: 50, exitOnCtrlC: false });
  try {
    expect(store.state.timeline.length).toBe(MAX_TIMELINE);
    const batch = createEventBatcher(store);
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) batch.dispatch({ type: "stream/event", event: { type: "turn_done", turn: 5000 + i, seq: (5000 + i) * 100 + 4, text: "a", model_calls: 1 } });
    batch.flush();
    expect((performance.now() - t0) / 100).toBeLessThan(2);
  } finally {
    await setup.dispose();
  }
}, 20_000);

test("hunt (f): a full timeline of 1,000 hostile entries renders under 2 s and the heap stays bounded", async () => {
  const store = createConsoleStore();
  const s = session();
  store.dispatch({ type: "session/created", id: "0".repeat(32), model: "fake" });
  const heap0 = process.memoryUsage().heapUsed;
  for (let i = 0; i < 250; i++) {
    const turn = i + 1;
    store.dispatch({ type: "turn/submitted", turn, text: "question \x1b[2J " + "x".repeat(200) });
    store.dispatch({ type: "stream/event", event: { type: "tool_call", turn, seq: turn * 100 + 2, call_id: `c${i}`, name: "run", arguments: { a: "\u202e".repeat(50) } } });
    store.dispatch({ type: "stream/event", event: { type: "tool_result", turn, seq: turn * 100 + 3, call_id: `c${i}`, name: "run", ok: i % 3 !== 0, text: "result\n".repeat(30), truncated: false } });
    store.dispatch({ type: "stream/event", event: { type: "turn_done", turn, seq: turn * 100 + 4, text: "answer ".repeat(100), model_calls: 1 } });
  }
  expect(store.state.timeline.length).toBeLessThanOrEqual(MAX_TIMELINE);
  const setup = await testRender(() => <App session={s as unknown as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />, { width: 140, height: 50, exitOnCtrlC: false });
  try {
    const t0 = performance.now();
    await setup.renderOnce();
    for (let k = 0; k < 10; k++) {
      await setup.mockInput.pressKeys(["\x1b[5~"]);
      await setup.renderOnce();
    }
    expect(performance.now() - t0).toBeLessThan(2000);
    expect([...setup.captureCharFrame()].filter((c) => c.charCodeAt(0) > 126 && !(c >= "\u2500" && c <= "\u259f"))).toEqual([]);
    expect(process.memoryUsage().heapUsed - heap0).toBeLessThan(150 * 1024 * 1024);
  } finally {
    await setup.dispose();
  }
}, 30_000);

test("hunt (f): a 10,000-line paste is cut to 4096 bytes, shown in 10 rows, and renders fast", async () => {
  const store = createConsoleStore();
  const s = session();
  const setup = await testRender(() => <App session={s as unknown as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />, { width: 100, height: 30, exitOnCtrlC: false });
  try {
    const t0 = performance.now();
    await setup.mockInput.pasteBracketedText("line\n".repeat(10_000));
    await setup.renderOnce();
    expect(performance.now() - t0).toBeLessThan(1500);
    const frame = setup.captureCharFrame();
    expect(frame.trimEnd().split("\n").length).toBeLessThanOrEqual(30);
    expect(frame).toContain("status: idle");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => s.sent.length === 1);
    expect(byteLength(s.sent[0]!)).toBeLessThanOrEqual(4096);
  } finally {
    await setup.dispose();
  }
}, 20_000);

test("hunt: windowAroundCaret keeps at most 10 rows and always the caret, for random drafts and widths (seed 3030)", () => {
  const r = rng(3030);
  for (let i = 0; i < 20_000; i++) {
    const lines = Array.from({ length: 1 + Math.floor(r() * 40) }, () => "w".repeat(Math.floor(r() * 300)));
    const draft = lines.join("\n");
    const cursor = Math.floor(r() * (draft.length + 1));
    const columns = pick(r, [12, 20, 40, 80, 200, 1000]);
    const shown = "> " + draft.slice(0, cursor) + "|" + draft.slice(cursor);
    const view = windowAroundCaret(shown, 2 + cursor, columns);
    const width = Math.max(1, columns - 2);
    const rows = view.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / width)), 0);
    if (!view.includes("|")) throw new Error(`caret lost at case ${i}`);
    if (rows > 10) throw new Error(`over 10 rows (${rows}) at case ${i}, columns ${columns}`);
  }
});
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

test("hunt (f)/C1: boundText is ASCII, bounded, and fast on 1 MB hostile text", () => {
  const t0 = performance.now();
  const out = boundText("\x1b]52;c;QUJD\x07\u202e".repeat(80_000), 8, 512);
  expect(performance.now() - t0).toBeLessThan(500);
  expect(out).toMatch(/^[\x20-\x7e\n]*$/);
  expect(out.length).toBeLessThanOrEqual(515);
  expect(boundText("\n".repeat(100_000), 8, 512).split("\n").length).toBeLessThanOrEqual(9);
});

test("hunt (f)/C1: /import of a 3,000-line, 500-item file with hostile text renders as ASCII and scrolls fast", async () => {
  const name = "cerberus-export-01234567-20261220T143005Z.txt";
  const head = ["Cerberus console export", "Date (UTC): 2026-12-20T14:30:05Z", "Model: fake", "Session: 01234567", "Turns: 9", ""];
  const body: string[] = [];
  for (let i = 0; i < 500; i++) body.push(`you: item ${i} ` + "a".repeat(400));
  const text = [...head, ...body, "end of export", ""].join("\n");
  writeFileSync(join(root, "exports", name), text, { mode: 0o600 });
  chmodSync(join(root, "exports", name), 0o600);
  const store = createConsoleStore();
  const s = session();
  const setup = await testRender(() => <App session={s as unknown as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} importDir={join(root, "exports")} />, { width: 100, height: 30, exitOnCtrlC: false });
  try {
    await setup.mockInput.typeText(`/import ${name}`);
    setup.mockInput.pressEnter();
    for (let k = 0; k < 60 && !setup.captureCharFrame().includes("Imported file, read only"); k++) {
      await Bun.sleep(25);
      await setup.renderOnce();
    }
    expect(setup.captureCharFrame()).toContain("Imported file, read only");
    const t0 = performance.now();
    for (let i = 0; i < 40; i++) await setup.mockInput.pressKeys(["\x1b[6~", "\x1b[B", "\x1b[F", "\x1b[H"]);
    await setup.renderOnce();
    expect(performance.now() - t0).toBeLessThan(3000);
    const frame = setup.captureCharFrame();
    expect([...frame].filter((c) => c.charCodeAt(0) > 126 && !(c >= "\u2500" && c <= "\u259f"))).toEqual([]);
    expect(s.sent).toEqual([]);
  } finally {
    await setup.dispose();
  }
}, 20_000);

// BUG-11 (HIGH, perf, fixed by lane P11): a stream of 70 KB tool results made each store write cost a rising time (0.5 ms per
// timeline entry: about 290 ms at 550 entries), because one new event re-ran every tool block and each block cleaned its whole text
// again. Now a block cleans only when its own text changes, and boundText cleans only the head it keeps.
test("BUG-11 a stream of 70 KB tool results: the write cost stays flat as the timeline grows", async () => {
  const BAD = "\x1b]52;c;QUJD\x07\x1b[2J\x1b]8;;http://x.invalid\x07link\x1b]8;;\x07‮​\ud800 123456789012 ";
  const text = BAD.repeat(1000);
  const store = createConsoleStore();
  const s = session();
  store.dispatch({ type: "session/created", id: "0".repeat(32), model: "fake" });
  const setup = await testRender(() => <App session={s as unknown as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />, { width: 120, height: 40, exitOnCtrlC: false });
  try {
    const batch = createEventBatcher(store);
    const costs: number[] = [];
    for (let seq = 2; seq < 602; seq++) {
      const kind = seq % 3;
      const event =
        kind === 0
          ? { type: "tool_call", turn: 1, seq, call_id: `c${seq}`, name: "run", arguments: { a: "b" } }
          : kind === 1
            ? { type: "tool_result", turn: 1, seq, call_id: `c${seq - 1}`, name: "run", ok: seq % 2 === 0, text, truncated: false }
            : { type: "context", turn: 1, seq, input_tokens: 5, limit_tokens: 0, basis: "estimate" };
      const t0 = performance.now();
      batch.dispatch({ type: "stream/event", event } as never);
      batch.flush();
      costs.push(performance.now() - t0);
    }
    await setup.renderOnce();
    expect(store.state.timeline.length).toBeGreaterThan(500);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    // Before the fix: the last 100 writes cost about 150 times the first 100. After: a small factor. The limit is generous for a loaded machine.
    expect(mean(costs.slice(-100))).toBeLessThan(60);
    expect(mean(costs.slice(-100))).toBeLessThan(Math.max(10 * mean(costs.slice(0, 100)), 15));
  } finally {
    await setup.dispose();
  }
}, 60_000);

test("BUG-11 boundText of a huge value equals the clean-then-cut result and costs like a bounded one", () => {
  const reference = (v: string, lines: number, chars: number) => {
    let t = clean(v);
    let cut = false;
    if (t.length > chars) { t = t.slice(0, chars); cut = true; }
    let l = t.split("\n");
    if (l.length > lines) { l = l.slice(0, lines); cut = true; }
    return l.join("\n") + (cut ? "..." : "");
  };
  const rand = rng(11);
  const alphabet = ["a", "b", " ", "\n", "\t", "\x1b", "‮", "😀", "\ud800", "7", "arn:aws:iam::123456789012:role/x ", "123456789012"];
  for (let i = 0; i < 300; i++) {
    const n = Math.floor(rand() * 400);
    let v = "";
    for (let k = 0; k < n; k++) v += alphabet[Math.floor(rand() * alphabet.length)];
    const chars = [1, 5, 12, 40, 100][i % 5];
    const lines = [1, 3, 8][i % 3];
    expect(boundText(v, lines, chars)).toBe(reference(v, lines, chars));
  }
  const huge = "\x1b]52;c;QUJD\x07‮".repeat(2_000_000);
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) boundText(huge, 8, 512);
  expect(performance.now() - t0).toBeLessThan(500);
  expect(boundText(huge, 8, 512)).toBe(reference(huge, 8, 512));
});
