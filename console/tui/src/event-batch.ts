// Batches the stream events of the terminal client. A flood of events would otherwise write the store once per
// event, and each write re-renders the timeline. The first event after a quiet time is applied at once. Events that
// come in the next BATCH_TICK_MS wait in a queue; a timer applies at most BATCH_MAX_EVENTS of them per tick, in one
// store write. The batch is sized from the last write, so one tick takes about BATCH_BUDGET_MS. A single event shows at
// once, and a flood costs one write per tick, and the input loop stays free between ticks.
import type { Action } from "console-client-core";

/** The time between two ticks, in milliseconds. */
export const BATCH_TICK_MS = 30;
/** The work one tick may take, in milliseconds. A tick applies at least one event, even when that is longer. */
export const BATCH_BUDGET_MS = 10;
/** The most stream events one tick applies. The rest stay queued for the next tick. */
export const BATCH_MAX_EVENTS = 200;

export interface BatchStore {
  dispatch(action: Action): void;
  dispatchAll(actions: readonly Action[]): void;
}

export interface EventBatcher {
  /** A stream event is applied at once, or waits for the next tick when its window is open. Any other action is applied now, after the queued events. */
  dispatch(action: Action): void;
  /** Apply every queued event now. */
  flush(): void;
  /** The number of queued events. */
  pending(): number;
}

export function createEventBatcher(
  store: BatchStore,
  options: { tickMs?: number; maxEvents?: number; budgetMs?: number; now?: () => number } = {},
): EventBatcher {
  const tickMs = options.tickMs ?? BATCH_TICK_MS;
  const maxEvents = options.maxEvents ?? BATCH_MAX_EVENTS;
  const budgetMs = options.budgetMs ?? BATCH_BUDGET_MS;
  const now = options.now ?? (() => performance.now());
  const queue: Action[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  // The batch size of the next tick. It doubles while a tick is well inside the budget, and halves when a tick goes over it.
  let size = 1;

  // The window is open while the timer is set. An event in an open window waits in the queue.
  function tick(): void {
    timer = null;
    const batch = queue.splice(0, size);
    if (batch.length > 0) {
      const t0 = now();
      store.dispatchAll(batch);
      const spent = now() - t0;
      if (spent > budgetMs) size = Math.max(1, Math.floor(size / 2));
      else if (spent < budgetMs / 2) size = Math.min(maxEvents, size * 2);
    }
    // With events still queued, the window stays open. With none left, the next event applies at once.
    if (queue.length > 0) timer = setTimeout(tick, tickMs);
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
        if (timer === null) {
          store.dispatch(action);
          timer = setTimeout(tick, tickMs);
        } else {
          queue.push(action);
        }
        return;
      }
      flush();
      store.dispatch(action);
    },
    flush,
    pending: () => queue.length,
  };
}
