// The session filter and the row title (card 21.20a, step 2).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { filterSessions, MAX_QUERY, MAX_RESULTS, NO_MESSAGE, normaliseQuery, sessionLine, sessionTitle, TITLE_CHARS, turnsText } from "./sessions";

const row = (title: string, preview = "", id = "0".repeat(32)) => ({ session_id: id, title, preview });
const rows = [
  row("Why was the last run slow?", "the cache missed", "a".repeat(32)),
  row("Check the bronze load", "all green", "b".repeat(32)),
  row("(no message yet)", "", "c".repeat(32)),
];

test("an empty or blank query returns every row in the server order", () => {
  expect(filterSessions(rows, "").map((r) => r.title)).toEqual(rows.map((r) => r.title));
  expect(filterSessions(rows, "   ")).toHaveLength(3);
});

test("the filter is case-insensitive and matches the title or the preview", () => {
  expect(filterSessions(rows, "RUN").map((r) => r.session_id)).toEqual(["a".repeat(32)]);
  expect(filterSessions(rows, "cache").map((r) => r.session_id)).toEqual(["a".repeat(32)]);
  expect(filterSessions(rows, "GREEN").map((r) => r.session_id)).toEqual(["b".repeat(32)]);
});

test("a query with no match returns no rows", () => {
  expect(filterSessions(rows, "zebra")).toEqual([]);
});

test("the query is trimmed and cut to 40 characters", () => {
  expect(normaliseQuery("  Run  ")).toBe("run");
  expect(normaliseQuery("x".repeat(100))).toBe("x".repeat(MAX_QUERY));
  const long = [row("q".repeat(40) + "w", "", "d".repeat(32))];
  expect(filterSessions(long, "q".repeat(40) + "zzz")).toHaveLength(1);
  expect(filterSessions(long, "q".repeat(39) + "zzz")).toHaveLength(0);
});

test("the result is capped at 100 rows and keeps the input order", () => {
  const many = Array.from({ length: 150 }, (_, i) => row(`run ${i}`, "", String(i).padStart(32, "0")));
  const out = filterSessions(many, "run");
  expect(out).toHaveLength(MAX_RESULTS);
  expect(out[0]?.title).toBe("run 0");
  expect(out.at(-1)?.title).toBe("run 99");
});

test("hidden characters do not match: a zero-width or bidi mark cannot hide or make a match", () => {
  const hidden = [row("ab​c‮ def", "", "e".repeat(32))];
  expect(filterSessions(hidden, "abc")).toHaveLength(0);
  expect(filterSessions(hidden, "ab?c")).toHaveLength(1);
  expect(filterSessions(hidden, "​ab")).toHaveLength(0);
});

test("the title is one line, cleaned and cut to 60 characters", () => {
  expect(sessionTitle(row("a\n\nb\tc"))).toBe("a b c");
  expect(sessionTitle(row("\u001b[31mred\u0000"))).toBe("?[31mred?");
  const long = sessionTitle(row("q".repeat(10_000)));
  expect([...long]).toHaveLength(TITLE_CHARS);
  expect(long).not.toContain("\n");
});

test("an empty title shows the fixed text", () => {
  expect(sessionTitle(row(""))).toBe(NO_MESSAGE);
  expect(sessionTitle(row("   "))).toBe(NO_MESSAGE);
  expect(sessionTitle(row("​‮"))).toBe("??");
});

test("the filter never calls the API: its source has no network or client call", () => {
  const source = readFileSync(join(import.meta.dir, "sessions.ts"), "utf8");
  for (const word of ["fetch", "createApi", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon", "api."]) {
    expect(source).not.toContain(word);
  }
});

test("a session row is the title, the model, the turns, busy and the id prefix", () => {
  const id = "0123456789abcdef0123456789abcdef";
  expect(sessionLine({ session_id: id, title: "Why", preview: "", model: "m-a", created: 1, turns: 2, busy: false })).toBe("Why  m-a  2 turns  01234567");
  expect(sessionLine({ session_id: id, title: "Why", preview: "", model: "m-a", created: 1, turns: 2, busy: true })).toBe("Why  m-a  2 turns  busy  01234567");
  // The noun is singular for one turn only (card 21.20e). Zero and more are plural.
  expect(sessionLine({ session_id: id, title: "Why", preview: "", model: "m-a", created: 1, turns: 1, busy: false })).toBe("Why  m-a  1 turn  01234567");
  expect(turnsText(0)).toBe("0 turns");
  expect(turnsText(12)).toBe("12 turns");
});
