// The open or folded state of the tool blocks (card 21.20d). No JSX here, so bun test can import it.
// The timeline shows the blocks; the /tools command opens or folds them all.
import { createSignal } from "solid-js";

/** The open or folded state of the tool blocks. A block is keyed by the entry key of its call (or of its result). */
export interface ToolView {
  isOpen(key: string, failed: boolean): boolean;
  /** Open or fold one block. Its choice wins over /tools until /tools runs again. */
  toggle(key: string, failed: boolean): void;
  /** /tools: open every block when any is folded, else fold every block. It clears the single choices. */
  toggleAll(): void;
}

/** A new tool view. Its signals are per screen; the timeline and the /tools command share one. */
export function createToolView(): ToolView {
  const [all, setAll] = createSignal<boolean | null>(null);
  const [own, setOwn] = createSignal<ReadonlyMap<string, boolean>>(new Map());
  const isOpen = (key: string, failed: boolean): boolean => own().get(key) ?? all() ?? failed;
  return {
    isOpen,
    toggle(key, failed) {
      setOwn(new Map(own()).set(key, !isOpen(key, failed)));
    },
    toggleAll() {
      setAll(all() !== true);
      setOwn(new Map());
    },
  };
}
