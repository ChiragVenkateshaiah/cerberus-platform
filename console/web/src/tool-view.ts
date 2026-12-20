// The open or folded state of the tool blocks (card 21.20d). No JSX here, so bun test can import it.
// The timeline shows the blocks; the /tools command opens or folds them all.
import { createSignal } from "solid-js";

/** The open or folded state of the tool blocks. A block is keyed by the entry key of its call (or of its result). */
export interface ToolView {
  isOpen(key: string, failed: boolean): boolean;
  /** Open or fold one block. Its choice wins over /tools until /tools runs again or the session changes. */
  toggle(key: string, failed: boolean): void;
  /** /tools: open every block when any block is folded (or none is shown), else fold every block. It clears the single choices. */
  toggleAll(): void;
  /** Clear every choice and the /tools state. Called when the session changes, so no toggle reaches the next session. */
  reset(): void;
}

/** A new tool view. Its signals are per screen; the timeline and the /tools command share one. */
export function createToolView(): ToolView {
  const [all, setAll] = createSignal<boolean | null>(null);
  const [own, setOwn] = createSignal<ReadonlyMap<string, boolean>>(new Map());
  // The blocks the timeline has shown since the last reset, with their failed flag. /tools reads this list.
  const shown = new Map<string, boolean>();
  const stateOf = (key: string, failed: boolean): boolean => own().get(key) ?? all() ?? failed;
  return {
    isOpen(key, failed) {
      shown.set(key, failed);
      return stateOf(key, failed);
    },
    toggle(key, failed) {
      setOwn(new Map(own()).set(key, !stateOf(key, failed)));
    },
    toggleAll() {
      const everyOpen = shown.size > 0 && [...shown].every(([key, failed]) => stateOf(key, failed));
      setAll(!everyOpen);
      setOwn(new Map());
    },
    reset() {
      shown.clear();
      setAll(null);
      setOwn(new Map());
    },
  };
}
