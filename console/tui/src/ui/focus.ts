// The focus stack (ADR 0041 D5). Each open dialog or list is a layer on the stack. Only the top
// layer gets keys. While any layer is open, the composer gets no keys and no paste. Closing a layer
// returns focus to the layer below it, so focus goes back to where it was before the layer opened.
import { createContext, createSignal, useContext } from "solid-js";

export interface FocusStack {
  /** Open a layer on top. Returns its id. */
  open(): number;
  /** Remove a layer, wherever it is in the stack. Closing an unknown or closed id does nothing. */
  close(id: number): void;
  /** True while at least one layer is open. */
  isOpen(): boolean;
  /** True only when the layer with this id is the top layer. */
  isTop(id: number): boolean;
}

/** Make a new, empty focus stack. Each app screen makes one. */
export function createFocusStack(): FocusStack {
  const [layers, setLayers] = createSignal<number[]>([]);
  let nextId = 1;
  return {
    open() {
      const id = nextId;
      nextId += 1;
      setLayers([...layers(), id]);
      return id;
    },
    close(id) {
      setLayers(layers().filter((layer) => layer !== id));
    },
    isOpen() {
      return layers().length > 0;
    },
    isTop(id) {
      const all = layers();
      return all.length > 0 && all[all.length - 1] === id;
    },
  };
}

/** The focus stack of the screen. The screen provides it; dialogs and lists read it. */
export const FocusContext = createContext<FocusStack>();

/** Read the focus stack from the nearest screen. Throws if no screen provides one. */
export function useFocus(): FocusStack {
  const stack = useContext(FocusContext);
  if (!stack) throw new Error("useFocus needs a FocusContext.Provider above it");
  return stack;
}
