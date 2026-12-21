// The tab list as pure state (card 21.20k, slice A). No Solid and no store here: each action is a
// function from (state, arguments) to the next state. Tab ids are local counters and are never reused.
// `active` is an index into `order`.

/** The most tabs one screen holds. */
export const MAX_TABS = 8;
/** The notice for a ninth open. */
export const TAB_LIMIT_TEXT = `Tab limit reached (${MAX_TABS})`;

export interface TabsState {
  /** The tab ids, in screen order. */
  order: number[];
  /** The index of the shown tab in `order`. */
  active: number;
  /** The id the next new tab gets. */
  nextId: number;
}

/**
 * The result of one action. `added` is the id of a tab the action created, or null. `removed` is the
 * id of a tab the action took away, or null. The caller creates or drops the matching handles.
 */
export interface TabsStep {
  state: TabsState;
  notice: string | null;
  added: number | null;
  removed: number | null;
}

/** One empty tab, with id 0. */
export function initialTabs(): TabsState {
  return { order: [0], active: 0, nextId: 1 };
}

function unchanged(state: TabsState): TabsStep {
  return { state, notice: null, added: null, removed: null };
}

function validIndex(state: TabsState, index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < state.order.length;
}

/** A new tab at the end, shown at once. At the limit the state does not change and the notice is set. */
export function open(state: TabsState): TabsStep {
  if (state.order.length >= MAX_TABS) return { ...unchanged(state), notice: TAB_LIMIT_TEXT };
  const order = [...state.order, state.nextId];
  return {
    state: { order, active: order.length - 1, nextId: state.nextId + 1 },
    notice: null,
    added: state.nextId,
    removed: null,
  };
}

/**
 * Close the tab at `index` (the shown tab by default). Closing the last tab leaves one empty tab with
 * a new id. A closed tab's index is never out of range for the next tab shown.
 */
export function close(state: TabsState, index: number = state.active): TabsStep {
  if (!validIndex(state, index)) return unchanged(state);
  const removed = state.order[index];
  if (state.order.length === 1) {
    return {
      state: { order: [state.nextId], active: 0, nextId: state.nextId + 1 },
      notice: null,
      added: state.nextId,
      removed,
    };
  }
  const order = state.order.filter((_, i) => i !== index);
  const active = index < state.active ? state.active - 1 : Math.min(state.active, order.length - 1);
  return { state: { order, active, nextId: state.nextId }, notice: null, added: null, removed };
}

/** Show the tab at index `index`. An index out of range changes nothing. */
export function select(state: TabsState, index: number): TabsStep {
  if (!validIndex(state, index)) return unchanged(state);
  return unchanged({ ...state, active: index });
}

/** Show the next tab. The last tab wraps to the first. */
export function next(state: TabsState): TabsStep {
  return unchanged({ ...state, active: (state.active + 1) % state.order.length });
}

/** Show the previous tab. The first tab wraps to the last. */
export function prev(state: TabsState): TabsStep {
  return unchanged({ ...state, active: (state.active - 1 + state.order.length) % state.order.length });
}
