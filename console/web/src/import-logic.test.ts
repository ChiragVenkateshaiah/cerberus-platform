// The web import read (card 21.20r, web side): the file is read in the page, the shared parser checks it, and the
// view becomes timeline entries. The hostile cases are the client-core refusals, each with its fixed notice. No fetch
// is made while a file is read (the spy below). The parser itself is tested in client-core (import.test.ts).
import { expect, test } from "bun:test";
import {
  exportText,
  IMPORT_MAX_BYTES,
  IMPORT_NOT_UTF8_TEXT,
  IMPORT_NO_END_TEXT,
  IMPORT_TOO_LARGE_TEXT,
  toolPairs,
  type HistoryPage,
  type ImportView,
} from "console-client-core";
import { importCutText, importEntries, importHeaderLines, importState, readImportFile, IMPORT_READ_FAILED_TEXT } from "./import-logic";

const SID = "0123456789abcdef0123456789abcdef";
const META = { sessionId: SID, model: "Fake model", turns: 2, now: new Date("2026-12-20T14:30:05Z") };
// The export head, as exportText writes it (the same text the client-core import tests use).
const HEAD = "Cerberus console export\nDate (UTC): 2026-12-20T14:30:05Z\nModel: Fake model\nSession: 01234567\nTurns: 2\n\n";
const FOOT = "end of export\n";
const HEAD_NOTICE = "Line 1 is not the expected header.";

function exportOf(items: HistoryPage["items"]): string {
  return exportText(META, items, items.length).text;
}

function fileOf(text: string): Blob {
  return new Blob([text]);
}

test("a picked export file is read to a view with its items", async () => {
  const text = exportOf([
    { kind: "user", turn: 1, text: "hello there" },
    { kind: "assistant", turn: 1, text: "a reply", tool_calls: [] },
  ]);
  const result = await readImportFile(fileOf(text));
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.view.header.session).toBe("01234567");
  expect(result.view.items).toEqual([
    { kind: "user", text: "hello there" },
    { kind: "assistant", text: "a reply" },
  ]);
  expect(result.view.cut).toBeNull();
});

// The refusals of the file. Each one shows its fixed notice; a line refusal names its line and no file text.
test("hostile files are refused with a fixed notice and nothing is shown", async () => {
  const valid = `${HEAD}you: hi\n${FOOT}`;
  const cases: [string, Blob, string][] = [
    ["oversize", new Blob([new Uint8Array(IMPORT_MAX_BYTES + 1)]), IMPORT_TOO_LARGE_TEXT],
    ["bad JSON", fileOf('{"title": "Cerberus console export"}'), HEAD_NOTICE],
    ["wrong version", fileOf(valid.replace("Cerberus console export", "Cerberus console export v2")), HEAD_NOTICE],
    ["control character", fileOf(valid.replace("you: hi", "you: h\u001b[31mi")), "Line 7 has a character this reader refuses."],
    ["byte order mark", fileOf(`\uFEFF${valid}`), "Line 1 has a character this reader refuses."],
    ["forged session id", fileOf(valid.replace("Session: 01234567", "Session: ABCDEF01")), "Line 4 is not the expected header."],
    ["extra header key", fileOf(valid.replace("Turns: 2\n\n", "Turns: 2\nExtra: x\n\n")), "Line 6 is not the expected header."],
    ["no end line", fileOf(`${HEAD}you: hi\n`), IMPORT_NO_END_TEXT],
    ["not UTF-8", new Blob([new Uint8Array([0xff, 0xfe, 0x00])]), IMPORT_NOT_UTF8_TEXT],
  ];
  for (const [name, file, notice] of cases) {
    const result = await readImportFile(file);
    expect({ name, ok: result.ok, notice: result.ok ? "" : result.notice }).toEqual({ name, ok: false, notice });
  }
});

// Markup in a message is text, not markup: the file is accepted and the renderer shows it as text.
test("markup in a message is kept as text", async () => {
  const text = exportOf([{ kind: "user", turn: 1, text: "<img src=x onerror=alert(1)>" }]);
  const result = await readImportFile(fileOf(text));
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(importEntries(result.view)[0]).toMatchObject({ kind: "user", text: "<img src=x onerror=alert(1)>" });
});

// The file is read in the page only: no request is made. A fetch that is called fails the case.
test("reading a file makes no fetch call", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (() => {
    calls += 1;
    return Promise.reject(new Error("no request is allowed while a file is read"));
  }) as unknown as typeof fetch;
  try {
    const ok = await readImportFile(fileOf(exportOf([{ kind: "user", turn: 1, text: "local only" }])));
    const bad = await readImportFile(fileOf("not an export"));
    expect(ok.ok).toBe(true);
    expect(bad.ok).toBe(false);
  } finally {
    globalThis.fetch = realFetch;
  }
  expect(calls).toBe(0);
});

test("a file that cannot be read gives the fixed read notice", async () => {
  const broken = { size: 10, arrayBuffer: () => Promise.reject(new Error("browser detail")) } as unknown as Blob;
  expect(await readImportFile(broken)).toEqual({ ok: false, notice: IMPORT_READ_FAILED_TEXT });
});

const VIEW: ImportView = {
  header: { title: "Cerberus console export", date: "2026-12-20T14:30:05Z", model: "Fake model", session: "01234567", turns: 2 },
  items: [
    { kind: "user", text: "hi" },
    { kind: "tool_call", name: "status" },
    { kind: "tool_result", name: "status", status: "ok", chars: 12 },
    { kind: "tool_call", name: "runs" },
    { kind: "tool_result", name: "cost", status: "failed", chars: 3 },
    { kind: "assistant", text: "done" },
    { kind: "failed", turn: 1, reason: "stopped" },
  ],
  cut: { count: 4, reason: "size limit" },
};

test("the items map to timeline entries of the live kinds, in file order, with the cut note last", () => {
  const entries = importEntries(VIEW);
  expect(entries.map((e) => e.kind)).toEqual(["user", "tool_call", "tool_result", "tool_call", "tool_result", "answer", "failed", "context"]);
  expect(entries[2]).toMatchObject({ text: "12 chars", name: "status", ok: true });
  expect(entries[4]).toMatchObject({ text: "3 chars", name: "cost", ok: false });
  expect(entries[6]?.text).toBe("turn 1 failed: stopped");
  expect(entries[7]?.text).toBe("The file is cut: 4 items not shown, size limit.");
  expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
});

test("a call pairs with the next result of its name; a result with no call stands alone", () => {
  const entries = importEntries(VIEW);
  const pairs = toolPairs(entries);
  const [, call, result, secondCall, standalone] = entries;
  if (call === undefined || result === undefined || secondCall === undefined || standalone === undefined) throw new Error("entries");
  expect(pairs.resultFor(call)).toBe(result);
  expect(pairs.resultFor(secondCall)).toBeUndefined();
  expect(pairs.isStandalone(standalone)).toBe(true);
  expect(pairs.isStandalone(result)).toBe(false);
});

test("the imported state has an idle session and the entries as its timeline", () => {
  const state = importState(VIEW);
  expect(state.session.status).toBe("idle");
  expect(state.timeline).toEqual(importEntries(VIEW));
});

test("the header lines and the cut note are the fixed wording", () => {
  expect(importHeaderLines(VIEW)).toEqual(["Date (UTC): 2026-12-20T14:30:05Z", "Model: Fake model", "Session: 01234567", "Turns: 2"]);
  expect(importCutText({ count: 1, reason: "page limit" })).toBe("The file is cut: 1 items not shown, page limit.");
});
