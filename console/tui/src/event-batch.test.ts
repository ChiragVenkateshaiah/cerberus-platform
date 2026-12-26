import { expect, test } from "bun:test";
import type { Action } from "console-client-core";
import { createEventBatcher } from "./event-batch";

function fakeStore() {
  const log: string[] = [];
  return {
    log,
    store: {
      dispatch(action: Action) {
        log.push(`one:${action.type}`);
      },
      dispatchAll(actions: readonly Action[]) {
        log.push(`all:${actions.length}`);
      },
    },
  };
}

const event = (seq: number): Action => ({ type: "stream/event", event: { type: "turn_done", turn: 1, seq, text: "", model_calls: 0 } } as Action);

test("the first event of a quiet time is applied at once; a flood in the window waits for ticks, at most maxEvents per tick", async () => {
  const { store, log } = fakeStore();
  const batch = createEventBatcher(store, { tickMs: 5, maxEvents: 3 });
  for (let i = 0; i < 7; i++) batch.dispatch(event(i));
  expect(log).toEqual(["one:stream/event"]);
  expect(batch.pending()).toBe(6);
  await Bun.sleep(60);
  const sizes = log.filter((l) => l.startsWith("all:")).map((l) => Number(l.slice(4)));
  expect(sizes.reduce((a, b) => a + b, 0)).toBe(6);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(3);
  expect(batch.pending()).toBe(0);
});

test("a slow write halves the next batch, so one tick stays near its budget", async () => {
  const sizes: number[] = [];
  let clock = 0;
  const store = {
    dispatch() {},
    dispatchAll(actions: readonly Action[]) {
      sizes.push(actions.length);
      clock += 50; // every write takes 50 ms on the fake clock
    },
  };
  const batch = createEventBatcher(store, { tickMs: 1, maxEvents: 64, budgetMs: 10, now: () => clock });
  for (let i = 0; i < 200; i++) batch.dispatch(event(i));
  await Bun.sleep(30);
  expect(sizes.length).toBeGreaterThan(1);
  expect(sizes[1]).toBe(1);
  batch.flush();
});

test("another action flushes the queue first, so the order holds", () => {
  const { store, log } = fakeStore();
  const batch = createEventBatcher(store, { tickMs: 1000 });
  batch.dispatch(event(1));
  batch.dispatch(event(2));
  batch.dispatch(event(3));
  batch.dispatch({ type: "session/created", id: "0".repeat(32), model: "fake" });
  expect(log).toEqual(["one:stream/event", "all:2", "one:session/created"]);
  batch.flush();
  expect(log).toEqual(["one:stream/event", "all:2", "one:session/created"]);
});
