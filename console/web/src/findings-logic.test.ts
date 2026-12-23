import { expect, test } from "bun:test";
import type { FindingsList } from "console-client-core";
import type { FindingsOutcome } from "./commands";
import { applyMark, createFindingsRead, type FindingsShown, pageTarget, PAGE_ROWS } from "./findings-logic";

// The findings dialog logic (card 21.20r, web slice): the stale reply drop and the page step clamp.

const LIST: FindingsList = {
  ok: true,
  items: [],
  total: 0,
  truncated: false,
  skipped: 0,
  decisions: false,
  scope: "cerberus",
  marks_ignored: false,
  marks_ignored_lines: 0,
};

/** A load that waits for the test to resolve it. */
function deferred(): { load: () => Promise<FindingsOutcome>; resolve: (outcome: FindingsOutcome) => void } {
  let resolve: (outcome: FindingsOutcome) => void = () => {};
  const promise = new Promise<FindingsOutcome>((done) => {
    resolve = done;
  });
  return { load: () => promise, resolve };
}

test("open shows the loading state at once, and the reply fills it", async () => {
  const shown: (FindingsShown | null)[] = [];
  const reply = deferred();
  const read = createFindingsRead(reply.load, (next) => shown.push(next));
  read.open();
  expect(shown).toEqual([{ state: "loading" }]);
  reply.resolve({ ok: true, list: LIST });
  await Promise.resolve();
  await Promise.resolve();
  expect(shown.at(-1)).toEqual({ state: "ready", list: LIST });
});

test("a failed read shows the failed state, with no server text", async () => {
  const shown: (FindingsShown | null)[] = [];
  const reply = deferred();
  const read = createFindingsRead(reply.load, (next) => shown.push(next));
  read.open();
  reply.resolve({ ok: false });
  await Promise.resolve();
  await Promise.resolve();
  expect(shown.at(-1)).toEqual({ state: "failed" });
});

test("a reply that comes after the dialog closed is dropped", async () => {
  const shown: (FindingsShown | null)[] = [];
  const reply = deferred();
  const read = createFindingsRead(reply.load, (next) => shown.push(next));
  read.open();
  read.close();
  reply.resolve({ ok: true, list: LIST });
  await Promise.resolve();
  await Promise.resolve();
  expect(shown).toEqual([{ state: "loading" }, null]);
});

test("a reply of an old open is dropped after a close and a new open", async () => {
  const shown: (FindingsShown | null)[] = [];
  const first = deferred();
  const second = deferred();
  const pending = [first, second];
  const read = createFindingsRead(() => (pending.shift() ?? second).load(), (next) => shown.push(next));
  read.open();
  read.close();
  read.open();
  first.resolve({ ok: false });
  await Promise.resolve();
  await Promise.resolve();
  expect(shown.at(-1)).toEqual({ state: "loading" });
  second.resolve({ ok: true, list: LIST });
  await Promise.resolve();
  await Promise.resolve();
  expect(shown.at(-1)).toEqual({ state: "ready", list: LIST });
});

test("the page step moves PAGE_ROWS rows and stops at both ends", () => {
  expect(PAGE_ROWS).toBe(10);
  expect(pageTarget(0, PAGE_ROWS, 25)).toBe(10);
  expect(pageTarget(20, PAGE_ROWS, 25)).toBe(24);
  expect(pageTarget(24, PAGE_ROWS, 25)).toBe(24);
  expect(pageTarget(5, -PAGE_ROWS, 25)).toBe(0);
  expect(pageTarget(0, -PAGE_ROWS, 25)).toBe(0);
});

test("the page step with no rows stays at the first row", () => {
  expect(pageTarget(0, PAGE_ROWS, 0)).toBe(0);
  expect(pageTarget(0, -PAGE_ROWS, 0)).toBe(0);
});

test("applyMark replaces the owner mark of one row, and keeps the other rows and the input", () => {
  const hash = "a".repeat(64);
  const row = (id: string) => ({ id, kind: "triage" as const, title: id, status: "finding" as const, cited: "", subject: "alpha", numbers: [], note: "", item_sha256: hash });
  const before: FindingsList = { ...LIST, items: [row("triage:a1"), row("triage:a2")] };
  const mark = { at: "2026-12-23T10:00:00Z", mark: "approved" as const, note: "", state: "current" as const };
  const after = applyMark(before, "triage:a2", mark);
  expect(after.items[1]?.owner_mark).toEqual(mark);
  expect(after.items[0]?.owner_mark).toBeUndefined();
  expect(after.items).not.toBe(before.items);
  expect(before.items[1]?.owner_mark).toBeUndefined();
  expect(applyMark(before, "triage:none", mark).items).toEqual(before.items);
});
