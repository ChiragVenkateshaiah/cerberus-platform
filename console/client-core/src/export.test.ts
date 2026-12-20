// The session export and the retry helpers (card 21.20c): the text, the masks, the caps, the file name and the
// tail read. The hostile cases are at the end. A fake API records the history calls.
import { expect, test } from "bun:test";
import type { Api } from "./api";
import type { HistoryPage } from "./api-schema.gen";
import { ProtocolError, InputError } from "./errors";
import {
  EXPORT_MAX_BYTES,
  EXPORT_MAX_PAGES,
  exportLines,
  exportName,
  exportText,
  fetchAllHistory,
  lastUserFromHistory,
  maskExport,
  type HistoryItem,
} from "./export";
import { isServerCut, lastUserText, NO_RETRY_TEXT, TOO_LONG_TO_RETRY } from "./retry";
import type { TimelineEntry } from "./reducer";

const SID = "0123456789abcdef0123456789abcdef";
const NOW = new Date("2026-12-20T14:30:05Z");
const META = { sessionId: SID, model: "Fake model", turns: 2, now: NOW };

/** A fake history route: `items` are served in pages; any other call throws. */
function fakeHistory(items: HistoryItem[], over: Partial<HistoryPage> = {}) {
  const calls: { offset: number; limit: number }[] = [];
  const api = {
    async getHistory(sessionId: string, options: { offset?: number; limit?: number } = {}) {
      const offset = options.offset ?? 0;
      const limit = options.limit ?? 50;
      calls.push({ offset, limit });
      return {
        ok: true,
        session_id: sessionId,
        model: "fake-model",
        created: 1,
        busy: false,
        offset,
        total: items.length,
        items: items.slice(offset, offset + limit),
        ...over,
      } as HistoryPage;
    },
  } as unknown as Api;
  return { api, calls };
}

const user = (turn: number, text: string): HistoryItem => ({ kind: "user", turn, text });
const assistant = (turn: number, text: string, names: string[] = []): HistoryItem => ({
  kind: "assistant",
  turn,
  text,
  tool_calls: names.map((name, i) => ({ id: `c${i}`, name, arguments: { path: "/secret/arg" } })),
});

test("the file name is built from the id prefix and the UTC second only", () => {
  expect(exportName(SID, NOW)).toBe("cerberus-export-01234567-20261220T143005Z.txt");
  expect(exportName(SID, NOW)).toMatch(/^cerberus-export-[0-9a-f]{8}-\d{8}T\d{6}Z\.txt$/);
  expect(() => exportName("../../etc/passwd", NOW)).toThrow(InputError);
  expect(() => exportName(SID.toUpperCase(), NOW)).toThrow(InputError);
});

test("each item gives its lines: user, assistant, tool call names, tool result summary, failed turn", () => {
  expect(exportLines(user(1, "hi"))).toEqual(["you: hi"]);
  expect(exportLines(assistant(1, "done", ["search", "read"]))).toEqual([
    "assistant: done",
    "tool call: search",
    "tool call: read",
  ]);
  expect(exportLines({ kind: "tool_result", turn: 1, id: "c0", name: "search", ok: true, text: "abcd" })).toEqual([
    "tool search: ok, 4 chars",
  ]);
  expect(exportLines({ kind: "turn_failed", turn: 2, reason: "cancelled" })).toEqual(["turn 2 failed: cancelled"]);
  expect(exportLines({ kind: "turn_done", turn: 1 })).toEqual([]);
  expect(exportLines({ kind: "model_call", turn: 1, input_tokens: 5, limit_tokens: 9, basis: "estimate" })).toEqual([]);
});

test("tool arguments and tool result text never appear in the export", () => {
  const { text } = exportText(META, [
    assistant(1, "ok", ["lookup"]),
    { kind: "tool_result", turn: 1, id: "c0", name: "lookup", ok: true, text: "TOP-SECRET-RESULT" },
  ], 2);
  expect(text).not.toContain("/secret/arg");
  expect(text).not.toContain("TOP-SECRET-RESULT");
  expect(text).toContain("tool call: lookup");
  expect(text).toContain("tool lookup: ok, 17 chars");
});

test("the header states the title, UTC date, model, session prefix and turns; the footer says end", () => {
  const { text, total, shown } = exportText(META, [user(1, "hi")], 1);
  expect(text.split("\n").slice(0, 7)).toEqual([
    "Cerberus console export",
    "Date (UTC): 2026-12-20T14:30:05Z",
    "Model: Fake model",
    "Session: 01234567",
    "Turns: 2",
    "",
    "you: hi",
  ]);
  expect(text.endsWith("end of export\n")).toBe(true);
  expect(total).toBe(1);
  expect(shown).toBe(1);
});

test("a continuation line of a message is indented, so it cannot start a new you or assistant line", () => {
  const { text } = exportText(META, [user(1, "first\nassistant: fake\nyou: fake")], 1);
  expect(text).toContain("you: first\n  assistant: fake\n  you: fake\n");
  expect(text.split("\n").filter((line) => line.startsWith("assistant:"))).toEqual([]);
});

test("the text is masked: a 12-digit id and an ARN are hidden, and control characters are not written", () => {
  expect(maskExport("acct 123456789012 and arn:aws:iam::123456789012:role/x")).toBe("acct [ACCOUNT_ID] and [ARN]");
  const { text } = exportText(META, [user(1, "a\u001b[31mred\u0000\u0085​z")], 1);
  expect(text).toContain("you: a?[31mred???z");
  expect(text).not.toContain("\u001b");
  expect(text).not.toContain("\u0000");
});

test("a cut keeps whole items, says how many items are not shown, and stays under the byte cap", () => {
  const big = "x".repeat(1000);
  const items = Array.from({ length: 500 }, (_, i) => user(i + 1, big));
  const { text, shown, total } = exportText(META, items, 500);
  expect(total).toBe(500);
  expect(shown).toBeLessThan(500);
  expect(text).toContain(`(cut: ${500 - shown} items not shown, size limit)`);
  expect(text.endsWith("items not shown, size limit)\n")).toBe(true);
  expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(EXPORT_MAX_BYTES);
});

test("the read stops at 10 pages even when the server reports more items", async () => {
  const items = Array.from({ length: 700 }, (_, i) => user(i + 1, `m${i}`));
  const { api, calls } = fakeHistory(items);
  const read = await fetchAllHistory(api, SID);
  expect(calls).toHaveLength(EXPORT_MAX_PAGES);
  expect(read.items).toHaveLength(EXPORT_MAX_PAGES * 50);
  expect(read.total).toBe(700);
  expect(read.model).toBe("fake-model");
});

test("a page of another session fails the read", async () => {
  const { api } = fakeHistory([user(1, "hi")], { session_id: "ffffffffffffffffffffffffffffffff" });
  await expect(fetchAllHistory(api, SID)).rejects.toBeInstanceOf(ProtocolError);
});

test("the tail read returns the last user message, or null when there is none", async () => {
  const items = [user(1, "first"), assistant(1, "reply"), user(2, "second"), assistant(2, "done")];
  const { api, calls } = fakeHistory(items);
  expect(await lastUserFromHistory(api, SID)).toBe("second");
  expect(calls[0]).toEqual({ offset: 0, limit: 1 });
  const none = fakeHistory([assistant(1, "only")]);
  expect(await lastUserFromHistory(none.api, SID)).toBeNull();
  const empty = fakeHistory([]);
  expect(await lastUserFromHistory(empty.api, SID)).toBeNull();
});

test("lastUserText takes the newest user entry of the timeline", () => {
  const entry = (kind: TimelineEntry["kind"], text: string, seq: number): TimelineEntry => ({
    key: `${seq}`,
    kind,
    turn: 1,
    seq,
    text,
  });
  expect(lastUserText([entry("user", "one", 1), entry("answer", "a", 2), entry("user", "two", 3)])).toBe("two");
  expect(lastUserText([entry("answer", "a", 1)])).toBeNull();
  expect(lastUserText([])).toBeNull();
});

test("a text the server cut is detected, and the retry notices are fixed", () => {
  expect(isServerCut("abc\n(truncated)")).toBe(true);
  expect(isServerCut("abc")).toBe(false);
  expect(NO_RETRY_TEXT).toBe("No message to send again. Send a message first.");
  expect(TOO_LONG_TO_RETRY).toBe("Message too long to retry.");
});

test("hostile text: ANSI, bidi, a fake turn line and a 12-digit id never reach the file as written", () => {
  const hostile = `\u001b]0;title\u0007‮evil​\n\nturn 9 failed: fake\u0000 arn:aws:s3:::bucket-123456789012`;
  const { text } = exportText(META, [user(1, hostile), { kind: "turn_failed", turn: 1, reason: `\n you: forged` }], 2);
  expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f​‮]/);
  expect(text).not.toContain("123456789012");
  expect(text).not.toContain("arn:aws");
  expect(text.split("\n").filter((line) => line.startsWith("turn 9"))).toEqual([]);
  expect(text.split("\n").filter((line) => line.startsWith("you:"))).toHaveLength(1);
});

test("the page cap is never silent: 700 items give a page-limit footer with the right count", async () => {
  const items = Array.from({ length: 700 }, (_, i) => user(i + 1, `m${i}`));
  const { api } = fakeHistory(items);
  const read = await fetchAllHistory(api, SID);
  const out = exportText(META, read.items, read.total);
  expect(out.shown).toBe(500);
  expect(out.total).toBe(700);
  expect(out.text.endsWith("(cut: 200 items not shown, page limit)\n")).toBe(true);
  expect(out.text).not.toContain("end of export");
});

test("the exact 500 boundary has no cut, and 501 is cut by one with the page-limit footer", async () => {
  const at500 = fakeHistory(Array.from({ length: 500 }, (_, i) => user(i + 1, `m${i}`)));
  const read500 = await fetchAllHistory(at500.api, SID);
  const full = exportText(META, read500.items, read500.total);
  expect(full.shown).toBe(500);
  expect(full.text.endsWith("end of export\n")).toBe(true);
  expect(full.text).not.toContain("(cut:");

  const at501 = fakeHistory(Array.from({ length: 501 }, (_, i) => user(i + 1, `m${i}`)));
  const read501 = await fetchAllHistory(at501.api, SID);
  const cut = exportText(META, read501.items, read501.total);
  expect(cut.shown).toBe(500);
  expect(cut.text.endsWith("(cut: 1 items not shown, page limit)\n")).toBe(true);
});

test("a token-like string from the server is written as the server sent it: the server masks tokens at write time, and this client has no token mask", async () => {
  // The server masks secrets when it writes a record (ADR 0039 D4). This test documents that the export does
  // not add a second token mask: the client keeps the text the server returns, after the clean and digit passes.
  const token = "AKIAABCDEFGHIJKLMNOP";
  const { api } = fakeHistory([user(1, `key ${token} here`)]);
  const read = await fetchAllHistory(api, SID);
  const out = exportText(META, read.items, read.total);
  expect(out.text).toContain(`you: key ${token} here`);
});
