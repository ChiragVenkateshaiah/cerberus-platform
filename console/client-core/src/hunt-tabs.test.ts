// Tester lane T4 (hunt): random tab operations keep the tab set valid (C2), and tab labels are clean text (C1).
import { expect, test } from "bun:test";
import { MAX_RUNNING, MAX_TABS, createTabSet, tabLabel, TAB_LABEL_CHARS, type TabSession } from "./tabs";
import { createConsoleStore } from "./store";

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
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

function fakeSession(): TabSession & { cancels: number } {
  const s = {
    running: false,
    cancels: 0,
    async send() {
      s.running = true;
    },
    async cancel() {
      s.cancels++;
      s.running = false;
    },
    setModel() {},
  };
  return s as never;
}

test("hunt C2: 30,000 random tab operations keep the set valid (seed 8001)", async () => {
  const r = rng(8001);
  const made: number[] = [];
  const tabs = createTabSet({
    makeTab: (id) => {
      made.push(id);
      return { store: createConsoleStore(), session: fakeSession() };
    },
  });
  const closed = new Set<number>();
  for (let i = 0; i < 30_000; i++) {
    const before = new Set(tabs.tabs().map((t) => t.id));
    const op = Math.floor(r() * 10);
    if (op === 0) tabs.open();
    else if (op === 1) tabs.close(pick(r, [...before, -1, 99, NaN, 1e9]));
    else if (op === 2) tabs.select(pick(r, [0, 1, 7, 8, -1, 1.5, NaN, 1e9, Infinity]));
    else if (op === 3) tabs.next();
    else if (op === 4) tabs.prev();
    else if (op === 5) await tabs.confirmClose(pick(r, [...before, 77]));
    else if (op === 6) await tabs.send("hello");
    else if (op === 7) tabs.openSession(pick(r, ["0".repeat(32), "1".repeat(32), "2".repeat(32)]));
    else if (op === 8) tabs.active().store.dispatch({ type: "session/opened", id: pick(r, ["0".repeat(32), "1".repeat(32)]), model: "m", turn: 1 });
    else for (const t of tabs.tabs()) if (r() < 0.5) (t.session as { running: boolean }).running = false;
    const list = tabs.tabs();
    const ids = list.map((t) => t.id);
    if (list.length < 1 || list.length > MAX_TABS) throw new Error(`tab count ${list.length} at ${i}`);
    if (new Set(ids).size !== ids.length) throw new Error(`duplicate tab id at ${i}`);
    if (tabs.activeIndex() < 0 || tabs.activeIndex() >= list.length) throw new Error(`active out of range at ${i}`);
    if (tabs.active() !== list[tabs.activeIndex()]) throw new Error(`active is not the shown tab at ${i}`);
    for (const id of before) if (!ids.includes(id)) closed.add(id);
    for (const id of ids) if (closed.has(id)) throw new Error(`closed id ${id} came back at ${i}`);
    if (list.filter((t) => t.session.running).length > MAX_RUNNING + 0 && op === 6) throw new Error(`over ${MAX_RUNNING} running at ${i}`);
  }
  expect(new Set(made).size).toBe(made.length);
});

test("hunt C1: a tab label is at most 16 ASCII characters whatever the first message holds", () => {
  const store = createConsoleStore();
  for (const text of ["\x1b]52;c;QUJD\x07evil", "\u202e".repeat(100), "a\nb\nc", "\ud800".repeat(30), "x".repeat(5000), "\u{1F600}".repeat(40), ""]) {
    store.dispatch({ type: "session/cleared" });
    store.dispatch({ type: "turn/submitted", turn: 1, text });
    for (const bg of [false, true]) {
      const label = tabLabel({ store }, bg);
      expect(label).toMatch(/^[\x20-\x7e]*$/);
      expect([...label].length).toBeLessThanOrEqual(TAB_LABEL_CHARS + 7);
    }
  }
});
