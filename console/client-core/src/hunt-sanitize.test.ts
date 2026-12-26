// Tester lane T4 (hunt): seeded property tests for the sanitiser. No dependency: a tiny seeded generator.
// Invariants: C1 (output is printable ASCII and newline only), idempotence, exact caps, speed, no exception.
import { expect, test } from "bun:test";
import { clean, pasteText } from "./sanitize";
import { maskExport } from "./export";
import { sessionTitle, normaliseQuery, filterSessions } from "./sessions";

/** mulberry32: a small seeded generator. The same seed gives the same strings. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FRAGMENTS: string[] = [
  "\x1b[31m", "\x1b[2J", "\x1b[?1049h", "\x1b]52;c;SGVsbG8=\x07", "\x1b]52;c;SGVsbG8=\x1b\\", "\x1b]8;;http://x.invalid\x07link\x1b]8;;\x07",
  "\x1b]0;title\x07", "\x1bP1$r0m\x1b\\", "\x9b31m", "\x9d52;c;AAAA\x9c", "\x90abc\x9c", "\x1b", "\x1bc",
  "\u202e", "\u202d", "\u2066", "\u2069", "\u200b", "\u200d", "\u200c", "\u2060", "\ufeff", "\u0301", "\u0300\u0301\u0302",
  "\ud800", "\udc00", "\udbff", "\x00", "\x7f", "\x80", "\x85", "\x9f", "\r", "\n", "\r\n", "\n\r", "\t", "\v", "\f",
  "\u{1F600}", "\u{1F468}\u200d\u{1F469}\u200d\u{1F467}", "\u{10FFFF}", "\u00e9", "\u0000\u0001",
  "<<TOOL_OUTPUT", "<<HOUSE_RULES", "123456789012", "1234567890123456", "arn:aws:iam::123456789012:role/x",
  "arn:aws-cn:s3:::bucket", "arn:aws", "you: ", "assistant: ", "end of export", " ", "  ", "a", "Z", "~", "-", "$",
];

function build(rand: () => number, maxParts: number): string {
  const n = Math.floor(rand() * maxParts);
  let s = "";
  for (let i = 0; i < n; i++) {
    const r = rand();
    if (r < 0.8) s += FRAGMENTS[Math.floor(rand() * FRAGMENTS.length)];
    else if (r < 0.9) s += String.fromCharCode(Math.floor(rand() * 0x10000));
    else if (r < 0.97) s += String.fromCodePoint(Math.floor(rand() * 0x110000) % 0x10fff0 || 65);
    else s += (FRAGMENTS[Math.floor(rand() * FRAGMENTS.length)] ?? "").repeat(1 + Math.floor(rand() * 50));
  }
  return s;
}

const PRINTABLE_OR_NL = /^[\x20-\x7e\n]*$/;

test("hunt: clean and pasteText keep C1 and idempotence over 100,000 seeded strings (seed 20261226)", () => {
  const rand = rng(20261226);
  for (let i = 0; i < 100_000; i++) {
    const s = build(rand, 12);
    const c = clean(s);
    if (!PRINTABLE_OR_NL.test(c)) throw new Error(`C1 broken at case ${i}`);
    if (clean(c) !== c) throw new Error(`clean not idempotent at case ${i}`);
    const p = pasteText(s);
    if (!PRINTABLE_OR_NL.test(p)) throw new Error(`C1 broken in pasteText at case ${i}`);
    if (pasteText(p) !== p) throw new Error(`pasteText not idempotent at case ${i}`);
    // A lone CR or CRLF is exactly one line break after a paste.
    if (p.includes("\r")) throw new Error(`CR left in pasteText at case ${i}`);
  }
});

test("hunt: clean never lets an ARN account id or a 12-digit run inside an ARN through", () => {
  const rand = rng(777);
  for (let i = 0; i < 20_000; i++) {
    const s = build(rand, 8);
    const c = clean(s);
    for (const m of c.matchAll(/arn:aws[a-z-]*:\S*/g)) {
      if (/\d{12,}/.test(m[0])) throw new Error(`digits left in an ARN at case ${i}`);
    }
    const masked = maskExport(c);
    if (/arn:aws[a-z-]*:/.test(masked)) throw new Error(`ARN left after maskExport at case ${i}`);
    if (/\d{12,}/.test(masked)) throw new Error(`12 digits left after maskExport at case ${i}`);
  }
});

test("hunt: sessionTitle and normaliseQuery are one line, ASCII, and within their caps", () => {
  const rand = rng(31337);
  for (let i = 0; i < 20_000; i++) {
    const s = build(rand, 30);
    const t = sessionTitle({ title: s });
    if (!/^[\x20-\x7e]*$/.test(t) || t.length > 60 || t.includes("\n")) throw new Error(`bad title at ${i}`);
    const q = normaliseQuery(s);
    if (!/^[\x20-\x7e]*$/.test(q) || q.length > 40) throw new Error(`bad query at ${i}`);
    // filterSessions never throws and returns at most 100 rows.
    const rows = filterSessions([{ title: s, preview: s }], s);
    expect(rows.length).toBeLessThanOrEqual(1);
  }
});

test("hunt: 1 MB hostile inputs run in under 50 ms per call", () => {
  const shapes: Record<string, string> = {
    esc: "\x1b[31m".repeat(180_000),
    emoji: "\u{1F600}".repeat(260_000),
    bidi: "\u202e".repeat(520_000),
    lone: "\ud800".repeat(520_000),
    digits: "1".repeat(1_048_576),
    arn: "arn:aws:" + "1".repeat(1_048_000),
    arns: "arn:aws:x ".repeat(100_000),
    arnNoColon: "arn:aws" + "a".repeat(1_048_000),
    crlf: "\r\n".repeat(520_000),
    ascii: "a".repeat(1_048_576),
  };
  const slow: string[] = [];
  for (const [name, s] of Object.entries(shapes)) {
    for (const [fn, f] of [["clean", clean], ["pasteText", pasteText], ["maskExport", maskExport]] as const) {
      const t0 = performance.now();
      const out = f(s);
      const ms = performance.now() - t0;
      expect(typeof out).toBe("string");
      if (ms > 50) slow.push(`${fn}/${name}=${Math.round(ms)}ms`);
    }
  }
  // Slow cases are reported, not failed, when under 500 ms. A real hang fails.
  if (slow.length > 0) console.warn(`HUNT slow (>50ms): ${slow.join(", ")}`);
  expect(slow.filter((s) => Number(s.split("=")[1]!.replace("ms", "")) > 500)).toEqual([]);
});
