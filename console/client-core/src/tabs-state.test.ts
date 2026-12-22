// The pure tab list (card 21.20k, slice A): the limit of 8, the last tab, select, next and prev.
import { expect, test } from "bun:test";
import { close, initialTabs, MAX_TABS, next, open, prev, select, TAB_LIMIT_TEXT, type TabsState } from "./tabs-state";

/** A state with `count` tabs, shown at `active`. Ids are 0..count-1. */
function tabsOf(count: number, active = 0): TabsState {
  return { order: Array.from({ length: count }, (_, i) => i), active, nextId: count };
}

test("the first state is one empty tab with id 0", () => {
  expect(initialTabs()).toEqual({ order: [0], active: 0, nextId: 1 });
});

test("the limit is 8 tabs, and the ninth open returns the notice", () => {
  expect(MAX_TABS).toBe(8);
  const full = open(tabsOf(7));
  expect(full.state.order).toHaveLength(8);
  expect(full.notice).toBeNull();
  const ninth = open(full.state);
  expect(ninth.notice).toBe("Tab limit reached (8)");
  expect(ninth.notice).toBe(TAB_LIMIT_TEXT);
  expect(ninth.state).toEqual(full.state);
  expect(ninth.added).toBeNull();
});

test("open adds a tab with the next counter id and shows it", () => {
  const step = open({ order: [0, 1], active: 0, nextId: 5 });
  expect(step.state).toEqual({ order: [0, 1, 5], active: 2, nextId: 6 });
  expect(step.added).toBe(5);
  expect(step.removed).toBeNull();
});

test("closing the last tab leaves one empty tab with a new id", () => {
  const step = close(initialTabs());
  expect(step.state).toEqual({ order: [1], active: 0, nextId: 2 });
  expect(step.removed).toBe(0);
  expect(step.added).toBe(1);
});

test("closing a tab before the shown tab keeps the same tab shown", () => {
  const step = close({ order: [0, 1, 2], active: 2, nextId: 3 }, 0);
  expect(step.state).toEqual({ order: [1, 2], active: 1, nextId: 3 });
  expect(step.removed).toBe(0);
});

test("closing the shown tab shows the tab that takes its place, or the last one", () => {
  expect(close({ order: [0, 1, 2], active: 1, nextId: 3 }).state).toEqual({ order: [0, 2], active: 1, nextId: 3 });
  expect(close({ order: [0, 1, 2], active: 2, nextId: 3 }).state).toEqual({ order: [0, 1], active: 1, nextId: 3 });
});

test("close with a bad index changes nothing", () => {
  const state = tabsOf(2);
  expect(close(state, 5).state).toBe(state);
  expect(close(state, -1).removed).toBeNull();
});

test("select shows the index, and a bad index changes nothing", () => {
  const state = tabsOf(3);
  expect(select(state, 2).state.active).toBe(2);
  expect(select(state, 3).state).toBe(state);
  expect(select(state, 1.5).state).toBe(state);
});

test("next and prev wrap around the ends", () => {
  const state = tabsOf(3, 2);
  expect(next(state).state.active).toBe(0);
  expect(prev(tabsOf(3, 0)).state.active).toBe(2);
  expect(prev(tabsOf(3, 1)).state.active).toBe(0);
  expect(next(tabsOf(1)).state.active).toBe(0);
});
