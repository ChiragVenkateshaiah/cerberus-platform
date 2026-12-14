import { expect, test } from "bun:test";
import { decodeFrame } from "./events";
import { MAX_BYTES, SseParser, type SseItem } from "./sse";

const enc = new TextEncoder();

function parseAll(chunks: (string | Uint8Array)[]): SseItem[] {
  const parser = new SseParser();
  const out: SseItem[] = [];
  for (const chunk of chunks) out.push(...parser.push(chunk));
  out.push(...parser.end());
  return out;
}

const FRAME = `id: 101\nevent: turn_started\ndata: {"seq":101}\n\n`;

test("the same frame parses the same whatever the split point", () => {
  const whole = parseAll([FRAME + FRAME]);
  expect(whole).toHaveLength(2);
  const bytes = enc.encode(FRAME + FRAME);
  for (let cut = 0; cut <= bytes.length; cut++) {
    expect(parseAll([bytes.slice(0, cut), bytes.slice(cut)])).toEqual(whole);
  }
});

test("a CRLF split across two chunks is one line ending", () => {
  const items = parseAll(["id: 1\r", "\nevent: a\r\ndata: x\r\n\r", "\n"]);
  expect(items).toEqual([{ kind: "frame", id: "1", event: "a", data: "x" }]);
});

test("multi-line data joins with LF; comments and unknown fields are ignored", () => {
  const items = parseAll([": keep-alive\nretry: 5\nfoo: bar\nevent: e\ndata: one\ndata: two\n\n"]);
  expect(items).toEqual([{ kind: "frame", id: null, event: "e", data: "one\ntwo" }]);
});

test("a frame with no data is not dispatched; a frame with no name is named message", () => {
  expect(parseAll(["event: e\n\n"])).toEqual([]);
  expect(parseAll(["data: d\n\n"])).toEqual([{ kind: "frame", id: null, event: "message", data: "d" }]);
});

test("an event with no blank line at the end is dropped", () => {
  expect(parseAll(["data: d\n"])).toEqual([]);
});

test("an over-long data event is dropped whole, and the next event still parses", () => {
  const big = "x".repeat(MAX_BYTES + 10);
  const items = parseAll([`event: a\ndata: ${big}\n\n${FRAME}`]);
  expect(items).toEqual([{ kind: "oversize" }, { kind: "frame", id: "101", event: "turn_started", data: '{"seq":101}' }]);
});

test("an over-long line split across chunks is dropped without growing memory", () => {
  const parser = new SseParser();
  const out: SseItem[] = [];
  const line = "y".repeat(MAX_BYTES / 4);
  for (let i = 0; i < 10; i++) out.push(...parser.push(`data: ${line}`));
  out.push(...parser.push("\n\n"));
  out.push(...parser.push(FRAME));
  expect(out).toEqual([{ kind: "oversize" }, { kind: "frame", id: "101", event: "turn_started", data: '{"seq":101}' }]);
});

test("bytes that are not UTF-8 give an encoding item, and the parser recovers", () => {
  const parser = new SseParser();
  expect(parser.push(new Uint8Array([0xff, 0xfe]))).toEqual([{ kind: "encoding" }]);
  expect(parser.push(FRAME)).toEqual([{ kind: "frame", id: "101", event: "turn_started", data: '{"seq":101}' }]);
});

test("decodeFrame accepts a matching frame and rejects every malformed one", () => {
  const frame = (event: string, id: string | null, data: string) => ({ kind: "frame" as const, id, event, data });
  const good = {
    seq: 102, turn: 1, type: "turn_done", text: "ok", model_calls: 2,
  };
  expect(decodeFrame(frame("turn_done", "102", JSON.stringify(good)))).toEqual({ kind: "event", event: good as never });
  const cases: [string, string | null, string][] = [
    ["unknown_thing", "102", JSON.stringify(good)],
    ["turn_done", "102", "{not json"],
    ["turn_done", "102", JSON.stringify({ ...good, extra: 1 })],
    ["turn_done", "102", JSON.stringify({ ...good, seq: "102" })],
    ["turn_done", "102", JSON.stringify({ ...good, type: "turn_started" })],
    ["turn_done", "999", JSON.stringify(good)],
    ["turn_done", null, JSON.stringify(good)],
    ["turn_done", "102", "[]"],
  ];
  for (const [event, id, data] of cases) {
    const result = decodeFrame(frame(event, id, data));
    expect(result.kind).toBe("malformed");
  }
});
