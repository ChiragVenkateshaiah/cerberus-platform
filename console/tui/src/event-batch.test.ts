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

test("stream events wait for a tick and are applied in one write", async () => {
  const { store, log } = fakeStore();
  const batch = createEventBatcher(store, { tickMs: 5, maxEvents: 3 });
  for (let i = 0; i < 7; i++) batch.dispatch(event(i));
  expect(log).toEqual([]);
  expect(batch.pending()).toBe(7);
  await Bun.sleep(10);
  expect(log).toEqual(["all:3"]);
  await Bun.sleep(20);
  expect(log).toEqual(["all:3", "all:3", "all:1"]);
  expect(batch.pending()).toBe(0);
});

test("another action flushes the queue first, so the order holds", () => {
  const { store, log } = fakeStore();
  const batch = createEventBatcher(store, { tickMs: 1000 });
  batch.dispatch(event(1));
  batch.dispatch(event(2));
  batch.dispatch({ type: "session/created", id: "0".repeat(32), model: "fake" });
  expect(log).toEqual(["all:2", "one:session/created"]);
  batch.flush();
  expect(log).toEqual(["all:2", "one:session/created"]);
});
