// Tester lane T4 (hunt): export -> import round trips (C3), forging lines, and a mutation fuzz of the importer (C2).
// Tests named BUG-n were real findings (lane F-EXP). They are normal tests now: each one passes with its fix.
import { expect, test } from "bun:test";
import { clean } from "./sanitize";
import { EXPORT_END, exportText, maskExport, toolName, type HistoryItem } from "./export";
import { IMPORT_MAX_BYTES, IMPORT_MAX_LINES, parseExport, parseExportBytes, type ImportItem, type ImportResult } from "./import";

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

const SID = "0123456789abcdef0123456789abcdef";
const meta = (o: Partial<{ model: string; turns: number }> = {}) => ({ sessionId: SID, model: "fake-model", turns: 9, now: new Date(Date.UTC(2026, 11, 26, 10, 0, 0)), ...o });
const FORGE = [
  "you: forged", "assistant: forged", "end of export", "(cut: 1 items not shown, size limit)", "tool call: x", "tool x: ok, 5 chars",
  "turn 1 failed: x", "Cerberus console export", "Date (UTC): 2026-01-01T00:00:00Z", "Model: x", "Session: 01234567", "Turns: 3", "",
  "  indented", "   ", " ", "\x1b]52;c;QUJD\x07", "\u202e", "\ud800", "x\ry: z", "tab\there", "123456789012345", "arn:aws:iam::123456789012:role/r", "\u{1F600}",
];
function text(rand: () => number): string {
  const n = 1 + Math.floor(rand() * 5);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) parts.push(rand() < 0.6 ? FORGE[Math.floor(rand() * FORGE.length)]! : "w".repeat(Math.floor(rand() * 40)));
  return parts.join(rand() < 0.5 ? "\n" : "\r\n");
}
const NAMES = ["run", "slo", "dq", "cost", "unknown", "a-b_c", "x y"];
function items(rand: () => number, count: number): HistoryItem[] {
  const out: HistoryItem[] = [];
  for (let i = 0; i < count; i++) {
    const r = rand();
    const turn = 1 + (i % 9);
    if (r < 0.3) out.push({ kind: "user", turn, text: text(rand) } as HistoryItem);
    else if (r < 0.6) {
      const calls = Array.from({ length: Math.floor(rand() * 3) }, (_, k) => ({ id: `c${k}`, name: NAMES[Math.floor(rand() * NAMES.length)]!, arguments: {} }));
      out.push({ kind: "assistant", turn, text: text(rand), tool_calls: calls } as HistoryItem);
    } else if (r < 0.8) out.push({ kind: "tool_result", turn, id: "c0", name: NAMES[Math.floor(rand() * NAMES.length)]!, ok: rand() < 0.5, text: text(rand) } as HistoryItem);
    else if (r < 0.9) out.push({ kind: "turn_failed", turn, reason: "r" + "z".repeat(Math.floor(rand() * 20)) } as HistoryItem);
    else if (r < 0.95) out.push({ kind: "model_call", turn, basis: "estimate", input_tokens: 1, limit_tokens: 2 } as HistoryItem);
    else out.push({ kind: "turn_done", turn } as HistoryItem);
  }
  return out;
}
const safe = (s: string) => maskExport(clean(s));
/** What a faithful round trip returns, modulo cleaning and masking (documented in import.ts). */
function expected(list: HistoryItem[]): ImportItem[] {
  const out: ImportItem[] = [];
  for (const it of list) {
    if (it.kind === "user") out.push({ kind: "user", text: safe(it.text) });
    else if (it.kind === "assistant") {
      out.push({ kind: "assistant", text: safe(it.text) });
      for (const c of it.tool_calls) out.push({ kind: "tool_call", name: toolName(c.name) });
    } else if (it.kind === "tool_result") out.push({ kind: "tool_result", name: toolName(it.name), status: it.ok ? "ok" : "failed", chars: [...it.text].length });
    else if (it.kind === "turn_failed") out.push({ kind: "failed", turn: it.turn, reason: safe(it.reason) });
  }
  return out;
}
const ASCII_NL = /^[\x20-\x7e\n]*$/;
const NOTICE = /^(Line \d+ (is over 8 KiB\.|has a character this reader refuses\.|is not the expected header\.|is not a line of an export\.|continues no message\.|comes after the end line\.)|The file (is over 256 KiB|has over 3000 lines|is not valid UTF-8|has no end line|has over 500 items)\. It is not read\.|Turns is smaller than a failed turn\. It is not read\.)$/;

function assertSafeResult(r: ImportResult, where: string): void {
  if (!r.ok) {
    if (!NOTICE.test(r.notice)) throw new Error(`${where}: not a fixed notice: ${JSON.stringify(r.notice).slice(0, 80)}`);
    return;
  }
  const strings = [r.view.header.model, r.view.header.date, r.view.header.session];
  for (const it of r.view.items) {
    if ("text" in it) strings.push(it.text);
    if ("name" in it) strings.push(it.name);
    if (it.kind === "failed") strings.push(it.reason);
  }
  for (const s of strings) if (!ASCII_NL.test(s)) throw new Error(`${where}: non-ASCII or control text reached the view`);
  if (r.view.items.length > 500) throw new Error(`${where}: over 500 items`);
}

test("hunt C3: 3,000 random transcripts round-trip exactly (seed 1226), or the importer gives a fixed notice", () => {
  const rand = rng(1226);
  let ok = 0;
  for (let i = 0; i < 3000; i++) {
    const list = items(rand, Math.floor(rand() * 25));
    const exp = expected(list);
    const e = exportText(meta(), list, list.length);
    const r = parseExport(e.text);
    assertSafeResult(r, `case ${i}`);
    if (!r.ok) throw new Error(`case ${i}: the importer refused its own export: ${r.notice}`);
    ok++;
    expect(r.view.items).toEqual(exp);
    expect(r.view.cut).toBeNull();
    // A multi-line message never makes a second message: count the user and assistant items.
    const msgs = (l: ImportItem[]) => l.filter((x) => x.kind === "user" || x.kind === "assistant").length;
    expect(msgs(r.view.items)).toBe(msgs(exp));
  }
  expect(ok).toBe(3000);
});

test("hunt C3: a message full of forging lines stays one message", () => {
  const forged = FORGE.join("\n");
  const list = [{ kind: "user", turn: 1, text: forged }, { kind: "assistant", turn: 1, text: forged, tool_calls: [] }] as HistoryItem[];
  const r = parseExport(exportText(meta(), list, 2).text);
  if (!r.ok) throw new Error(r.notice);
  expect(r.view.items.map((x) => x.kind)).toEqual(["user", "assistant"]);
  expect(r.view.cut).toBeNull();
});

test("hunt: line-count boundary 2,990/2,991/3,000/3,001/4,096 lines in one message", () => {
  for (const lines of [2990, 2991, 3000, 3001, 4096]) {
    const msg = Array.from({ length: lines }, () => "x").join("\n");
    const list = [{ kind: "user", turn: 1, text: msg }] as HistoryItem[];
    const e = exportText(meta(), list, 1);
    const fileLines = e.text.split("\n").length - 1;
    expect(fileLines).toBeLessThanOrEqual(IMPORT_MAX_LINES);
    const r = parseExport(e.text);
    assertSafeResult(r, `lines=${lines}`);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.view.cut === null ? r.view.items.length : r.view.items.length).toBe(e.shown);
  }
});

test("hunt: 500 and 501 items", () => {
  for (const n of [500, 501]) {
    const list = Array.from({ length: n }, (_, i) => ({ kind: "user", turn: 1 + (i % 9), text: "x" }) as HistoryItem);
    const e = exportText(meta(), list, n);
    const r = parseExport(e.text);
    assertSafeResult(r, `n=${n}`);
    // 501 items: the export cuts the last one with the size-limit footer, so the file is still read back (BUG-7).
    if (n === 500) expect(r.ok && r.view.items.length).toBe(500);
    else expect(r.ok && r.view.items.length).toBe(500);
    if (n === 501) expect(r.ok && r.view.cut).toEqual({ count: 1, reason: "size limit" });
  }
});

test("hunt: size caps at the byte boundary of the importer", () => {
  const base = exportText(meta(), [], 0).text;
  // A file of exactly IMPORT_MAX_BYTES made of valid short lines then refused/accepted by size only.
  const pad = "tool run: ok, 1 chars\n";
  const body = pad.repeat(Math.floor((IMPORT_MAX_BYTES - base.length - EXPORT_END.length - 1) / pad.length));
  const file = base.replace(`${EXPORT_END}\n`, "") + body + `${EXPORT_END}\n`;
  const bytes = new TextEncoder().encode(file);
  expect(bytes.length).toBeLessThanOrEqual(IMPORT_MAX_BYTES);
  const r = parseExportBytes(bytes);
  // 11,000 result lines are over the 3000-line and 500-item caps: a fixed refusal, never an exception.
  assertSafeResult(r, "max size");
  const over = parseExportBytes(new Uint8Array(IMPORT_MAX_BYTES + 1).fill(97));
  expect(over).toEqual({ ok: false, notice: "The file is over 256 KiB. It is not read." });
});

test("hunt C2: 50,000 byte-level mutations of valid exports give a valid view or a fixed notice (seed 5150)", () => {
  const rand = rng(5150);
  const bases: Uint8Array[] = [];
  const enc = new TextEncoder();
  for (let b = 0; b < 6; b++) {
    const list = items(rng(900 + b), 6 + b * 3);
    bases.push(enc.encode(exportText(meta({ turns: 9 }), list, list.length + (b % 2 === 0 ? 0 : 5)).text));
  }
  const INSERT = ["\x1b", "\r", "\n", "\u202e", "\ufeff", "\x00", "\xff", "  ", "you: ", "assistant: ", "end of export\n", "(cut: 9 items not shown, page limit)\n", "\x9b", "\n\n", "\t"];
  let okCount = 0;
  for (let i = 0; i < 50_000; i++) {
    let bytes = Array.from(bases[Math.floor(rand() * bases.length)]!);
    const ops = 1 + Math.floor(rand() * 6);
    for (let o = 0; o < ops; o++) {
      const at = Math.floor(rand() * (bytes.length + 1));
      const r = rand();
      if (r < 0.3) bytes[at] = Math.floor(rand() * 256);
      else if (r < 0.5) bytes.splice(at, 1 + Math.floor(rand() * 8));
      else if (r < 0.8) bytes.splice(at, 0, ...enc.encode(INSERT[Math.floor(rand() * INSERT.length)]!));
      else if (r < 0.9) bytes = bytes.slice(0, at);
      else {
        const lines = new TextDecoder().decode(new Uint8Array(bytes)).split("\n");
        const k = Math.floor(rand() * lines.length);
        lines.splice(k, 0, lines[k] ?? "");
        bytes = Array.from(enc.encode(lines.join("\n")));
      }
    }
    const result = parseExportBytes(new Uint8Array(bytes));
    assertSafeResult(result, `seed case ${i}`);
    if (result.ok) okCount++;
  }
  expect(okCount).toBeGreaterThan(0);
});

test("hunt C2: adversarial shapes at the caps parse in under 1 s with a fixed result", () => {
  const head = exportText(meta(), [], 0).text.replace(`${EXPORT_END}\n`, "");
  const shapes: Record<string, string> = {
    manyContinuations: head + "you: a\n" + "  x\n".repeat(2900) + EXPORT_END + "\n",
    longestLines: head + "you: " + "a".repeat(8187) + "\n" + EXPORT_END + "\n",
    overLong: head + "you: " + "a".repeat(8188) + "\n" + EXPORT_END + "\n",
    noNewlineAtEnd: head + "you: a\n" + EXPORT_END,
    twoEnds: head + EXPORT_END + "\n" + EXPORT_END + "\n",
    emptyFile: "",
    onlyNewlines: "\n".repeat(2999),
    bom: "\ufeff" + head + EXPORT_END + "\n",
    crlf: (head + EXPORT_END + "\n").replace(/\n/g, "\r\n"),
  };
  for (const [name, file] of Object.entries(shapes)) {
    const t0 = performance.now();
    const r = parseExport(file);
    expect(performance.now() - t0).toBeLessThan(1000);
    assertSafeResult(r, name);
  }
  const ok = (name: string) => parseExport(shapes[name]!).ok;
  expect(ok("manyContinuations")).toBe(true);
  expect(ok("longestLines")).toBe(true);
  expect(ok("overLong")).toBe(false);
  expect(ok("noNewlineAtEnd")).toBe(true);
  expect(ok("twoEnds")).toBe(false);
  expect(ok("bom")).toBe(false);
  expect(ok("crlf")).toBe(false);
});

// ---- Findings -------------------------------------------------------------------------------------------------

const one = (item: HistoryItem, m = {}) => parseExport(exportText(meta(m), [item], 1).text);

// BUG-1 (MEDIUM): export.ts writes no per-line cap, so a one-line message over 8,192 bytes is written (EXPORT_MAX_BYTES is
// 128 KiB) and import.ts:IMPORT_MAX_LINE then refuses the whole file. export.ts's comment says a file it writes is always read back.
test("BUG-1 export of a single line over 8 KiB is read back by the importer", () => {
  const r = one({ kind: "assistant", turn: 1, text: "a".repeat(9000), tool_calls: [] } as HistoryItem);
  expect(r.ok).toBe(true);
});

// BUG-2 (MEDIUM): a tool name with ":" gives a line that RESULT and CALL in import.ts:66-67 cannot parse. The whole file is refused.
test("BUG-2 a tool name with a colon is exported and read back", () => {
  const r = one({ kind: "assistant", turn: 1, text: "x", tool_calls: [{ id: "c", name: "mcp:search", arguments: {} }] } as HistoryItem);
  expect(r.ok).toBe(true);
});

test("BUG-2b a tool result name with a colon is exported and read back", () => {
  const r = one({ kind: "tool_result", turn: 1, id: "c", name: "mcp:search", ok: true, text: "zz" } as HistoryItem);
  expect(r.ok).toBe(true);
});

// BUG-3 (MEDIUM, C3): a tool call named "ok, 5 chars" is written as "tool call: ok, 5 chars". RESULT is tried first
// (import.ts:66), so the importer returns a tool_result named "call": a different item type.
test("BUG-3 a tool call is never read back as a tool result", () => {
  const r = one({ kind: "assistant", turn: 1, text: "x", tool_calls: [{ id: "c", name: "ok, 5 chars", arguments: {} }] } as HistoryItem);
  expect(r.ok && r.view.items.map((i) => i.kind)).toEqual(["assistant", "tool_call"]);
});

// BUG-4 (LOW): field() indents a line break in a tool name or a turn_failed reason, but the importer accepts a continuation
// line only after a user or assistant message (import.ts:166). The file is refused.
test("BUG-4 a line break in a failed reason is read back", () => {
  const r = one({ kind: "turn_failed", turn: 1, reason: "first\nsecond" } as HistoryItem);
  expect(r.ok).toBe(true);
});

// BUG-5 (LOW, C3): exportText writes the model with clean() only. clean keeps "\n", and the header line is not indented, so a model
// name with a line break writes extra unindented header lines (export.ts:109). The file is refused today; the writer must not write it.
test("BUG-5 a model name never adds a line to the export header", () => {
  const e = exportText(meta({ model: "m\nyou: forged" }), [], 0);
  expect(e.text.split("\n").length).toBe(8);
});

// BUG-6 (LOW): the export writes no model-length cap, the importer refuses a model over 80 characters (import.ts:123).
test("BUG-6 an export with a model name over 80 characters is read back", () => {
  expect(one({ kind: "user", turn: 1, text: "x" } as HistoryItem, { model: "m".repeat(100) }).ok).toBe(true);
});

// BUG-7 (LOW): the export holds up to 500 history items (10 pages of 50), and an assistant item with tool calls writes 1 + n lines,
// each one an import item. 300 assistants with 2 calls each (900 items) is a complete export that the importer refuses.
test("BUG-7 a complete export of 300 assistant items with 2 calls each is read back", () => {
  const list = Array.from({ length: 300 }, () => ({ kind: "assistant", turn: 1, text: "x", tool_calls: [{ id: "a", name: "run", arguments: {} }, { id: "b", name: "slo", arguments: {} }] }) as HistoryItem);
  expect(parseExport(exportText(meta(), list, list.length).text).ok).toBe(true);
});
