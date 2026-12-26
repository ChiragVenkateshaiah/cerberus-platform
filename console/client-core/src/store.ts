import { createStore, reconcile, unwrap } from "solid-js/store";
import { type Action, type ConsoleState, initialState, reduce } from "./reducer";

/**
 * SolidJS stores over the reducer. The UI reads `state` and sends `dispatch`; it never edits the
 * state itself. Each dispatch runs the pure reducer, then writes only the parts that changed.
 */
export function createConsoleStore() {
  const [state, setState] = createStore<ConsoleState>(initialState());
  function dispatch(action: Action): void {
    const current = unwrap(state);
    const next = reduce(current, action);
    if (next === current) return;
    setState(reconcile(next, { key: "key", merge: true }));
  }
  // Many actions in one write: each runs the reducer in order, then the store writes once. The terminal client
  // uses it to apply a batch of stream events per frame. The result is the same as dispatching them one by one.
  function dispatchAll(actions: readonly Action[]): void {
    const current = unwrap(state);
    let next = current;
    for (const action of actions) next = reduce(next, action);
    if (next === current) return;
    setState(reconcile(next, { key: "key", merge: true }));
  }
  return { state, dispatch, dispatchAll };
}
