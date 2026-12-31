// A list of data rows with one selected row (ADR 0041 D5). The selected row starts with "> ", so the
// focus shows without colour. The list is a focus layer: it gets keys only while it is the top layer.
import { createSignal, For, onCleanup, Show } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { clean } from "console-client-core";
import { SafeText } from "../safe";
import { DIM, TEXT, SURFACE } from "../colors";
import { useFocus } from "./focus";

export const EMPTY_TEXT = "No items.";
export const DEFAULT_ROWS = 10;
/**
 * The rows a list or a panel shows at a terminal height: DEFAULT_ROWS at most, and the screen less PANEL_RESERVED_ROWS
 * (the status line, the composer, the footer and the panel's own title and border). At 20 rows and more the list keeps
 * DEFAULT_ROWS; below that it shrinks, so the composer stays on the screen (finding F-5). The reserve is measured:
 * the copy panel fits 20 rows with DEFAULT_ROWS, and at 10 rows it fits with one row (whole-client-size test).
 */
export const PANEL_RESERVED_ROWS = 10;
export function panelRows(height: number): number {
  return Math.max(1, Math.min(DEFAULT_ROWS, height - PANEL_RESERVED_ROWS));
}
const SELECTED = "> ";
const UNSELECTED = "  ";
const CUT = "...";

/** The first visible row, so that the selected row is on screen. The top moves only as far as needed. */
export function keepVisible(top: number, selected: number, rows: number): number {
  if (selected < top) return selected;
  if (selected >= top + rows) return selected - rows + 1;
  return top;
}

/** One row cut to one screen line of width characters. A cut row ends with "...". */
export function fitRow(text: string, width: number): string {
  const line = clean(text);
  if (line.length <= width) return line;
  return line.slice(0, Math.max(0, width - CUT.length)) + CUT;
}

/** The key press a list reads: the key name and the modifiers (the terminal's names). */
export interface ListKey {
  readonly name: string;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
}

export interface ListProps {
  /** The rows. Each one is data text, shown through SafeText. */
  items: string[];
  /** Rows shown at once. Default 10. */
  rows?: number;
  /** The text shown when there are no rows. Default EMPTY_TEXT. */
  emptyText?: string;
  /** Called with the index of the selected row when Enter is pressed. */
  onSelect?: (index: number) => void;
  /** Called after Escape closes the list. */
  onClose?: () => void;
  /** Called first with every key. Returning true takes the key: the list does not handle it (ADR 0052 D2, key capture). */
  onKey?: (key: ListKey) => boolean;
}

export function List(props: ListProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const width = () => dimensions().width;
  const rows = () => props.rows ?? panelRows(dimensions().height);
  const [selected, setSelected] = createSignal(0);
  const [top, setTop] = createSignal(0);
  // The selected index, kept inside the list if the items got shorter.
  const at = () => Math.min(selected(), Math.max(0, props.items.length - 1));
  const start = () => keepVisible(top(), at(), rows());
  const visible = () =>
    props.items.slice(start(), start() + rows()).map((text, i) => ({ index: start() + i, text }));

  function moveTo(index: number): void {
    const next = Math.max(0, Math.min(index, props.items.length - 1));
    setSelected(next);
    setTop(keepVisible(top(), next, rows()));
  }

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    if (props.onKey?.(key) === true) return;
    if (key.name === "up") moveTo(at() - 1);
    else if (key.name === "down") moveTo(at() + 1);
    else if (key.name === "home") moveTo(0);
    else if (key.name === "end") moveTo(props.items.length - 1);
    else if (key.name === "return" || key.name === "kpenter") {
      if (props.items.length > 0) props.onSelect?.(at());
    } else if (key.name === "escape" || (key.ctrl && key.name === "c")) {
      // Ctrl+C closes the top layer and does not quit (the screen ignores it while a layer is open).
      focus.close(layer);
      props.onClose?.();
    }
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0}>
      <Show when={props.items.length > 0} fallback={<SafeText value={props.emptyText ?? EMPTY_TEXT} fg={DIM} />}>
        <For each={visible()}>
          {(row) => (
            <SafeText
              value={fitRow((row.index === at() ? SELECTED : UNSELECTED) + row.text, width())}
              fg={TEXT}
              maxLines={1}
            />
          )}
        </For>
      </Show>
    </box>
  );
}
