// Batches the stream events of the terminal client. A flood of events would otherwise write the store once per
// event, and each write re-renders the timeline. Stream events wait in a queue. A timer applies at most
// BATCH_MAX_EVENTS of them per tick, in one store write, so the input loop stays free between ticks.
import type { Action } from "console-client-core";

/** The time between two ticks, in milliseconds. */
export const BATCH_TICK_MS = 30;
/** The most stream events one tick applies. The rest stay queued for the next tick. */
export const BATCH_MAX_EVENTS = 200;

export interface BatchStore {
  dispatch(action: Action): void;
  dispatchAll(actions: readonly Action[]): void;
}

export interface EventBatcher {
  /** A stream event waits for the next tick. Any other action is applied now, after the queued events. */
  dispatch(action: Action): void;
  /** Apply every queued event now. */
  flush(): void;
  /** The number of queued events. */
  pending(): number;
}

export function createEventBatcher(
  store: BatchStore,
  options: { tickMs?: number; maxEvents?: number } = {},
): EventBatcher {
  const tickMs = options.tickMs ?? BATCH_TICK_MS;
  const maxEvents = options.maxEvents ?? BATCH_MAX_EVENTS;
  const queue: Action[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  function arm(): void {
    if (timer === null) timer = setTimeout(tick, tickMs);
  }

  function tick(): void {
    timer = null;
    const batch = queue.splice(0, maxEvents);
    if (batch.length > 0) store.dispatchAll(batch);
    if (queue.length > 0) arm();
  }

  function flush(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (queue.length > 0) store.dispatchAll(queue.splice(0));
  }

  return {
    dispatch(action) {
      if (action.type === "stream/event") {
        queue.push(action);
        arm();
        return;
      }
      flush();
      store.dispatch(action);
    },
    flush,
    pending: () => queue.length,
  };
}
