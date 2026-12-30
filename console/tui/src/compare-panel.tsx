// The compare panel (card 21.20j, slice C): a read-only list of the rows of two recorded runs. The first
// lines are the summary, the changes filter, the timing and the cost. Up, Down, Home, End, PageUp and PageDown
// move the marked row. "d" shows only the rows with a change, and a changed filter starts at the first row.
// Escape or Ctrl+C closes the panel. It has its own keys, like the run panel, and it is read only.
import { createSignal, For, onCleanup, Show } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import type { CompareResult } from "console-client-core";
import { SafeText } from "./safe";
import { DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { panelRows, EMPTY_TEXT, fitRow, keepVisible } from "./ui/list";

export const CHANGES_LABEL = "Changes only: ";
export const CHANGES_KEY_TEXT = "d to change";
export const NO_CHANGES_TEXT = "No row has a change.";
export const LEFT_ONLY_TEXT = "only in the first run";
export const RIGHT_ONLY_TEXT = "only in the second run";
export const SAME_TEXT = "same";
const SELECTED = "> ";
const UNSELECTED = "  ";

type CompareRowView = CompareResult["rows"][number];

/** One row as text: its number, then "same", a one-sided note, or the changed fields with both values. */
export function compareLine(row: CompareRowView): string {
  const number = String(row.index + 1);
  if (row.side === "left_only") return `${number} ${LEFT_ONLY_TEXT}`;
  if (row.side === "right_only") return `${number} ${RIGHT_ONLY_TEXT}`;
  if (row.changes.length === 0) return `${number} ${SAME_TEXT}`;
  return `${number} ${row.changes.map((change) => `${change.field} ${change.left} -> ${change.right}`).join("; ")}`;
}

/** True for a row that is one-sided or has a changed field. */
function hasChange(row: CompareRowView): boolean {
  return row.side !== "both" || row.changes.length > 0;
}

export interface ComparePanelProps {
  /** The comparison of two runs. It is not changed here. */
  result: CompareResult;
  /** Called after Escape or Ctrl+C closes the panel. */
  onClose: () => void;
}

export function ComparePanel(props: ComparePanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const pageRows = () => panelRows(dimensions().height);
  const width = () => dimensions().width;
  const [changesOnly, setChangesOnly] = createSignal(false);
  const [selected, setSelected] = createSignal(0);
  const [top, setTop] = createSignal(0);
  const rows = () => (changesOnly() ? props.result.rows.filter(hasChange) : props.result.rows);
  const at = () => Math.min(selected(), Math.max(0, rows().length - 1));
  const start = () => keepVisible(top(), at(), pageRows());
  const visible = () =>
    rows()
      .slice(start(), start() + pageRows())
      .map((row, i) => ({ index: start() + i, row }));

  function moveTo(index: number): void {
    const next = Math.max(0, Math.min(index, rows().length - 1));
    setSelected(next);
    setTop(keepVisible(top(), next, pageRows()));
  }

  // A changed filter starts at the first row of the new result.
  function resetMark(): void {
    setSelected(0);
    setTop(0);
  }

  function close(): void {
    focus.close(layer);
    props.onClose();
  }

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    if (key.name === "up") moveTo(at() - 1);
    else if (key.name === "down") moveTo(at() + 1);
    else if (key.name === "home") moveTo(0);
    else if (key.name === "end") moveTo(rows().length - 1);
    else if (key.name === "pageup") moveTo(at() - pageRows());
    else if (key.name === "pagedown") moveTo(at() + pageRows());
    else if (key.name === "escape" || (key.ctrl && key.name === "c")) close();
    else if (!key.ctrl && !key.meta && key.name === "d") {
      setChangesOnly(!changesOnly());
      resetMark();
    }
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0}>
      <SafeText value={props.result.summary} fg={TEXT} maxLines={1} />
      <SafeText value={`${CHANGES_LABEL}${changesOnly() ? "yes" : "no"}  ${CHANGES_KEY_TEXT}`} fg={DIM} maxLines={1} />
      <SafeText value={props.result.timing} fg={DIM} maxLines={1} />
      <SafeText value={props.result.cost} fg={DIM} maxLines={1} />
      <Show
        when={rows().length > 0}
        fallback={<SafeText value={props.result.rows.length === 0 ? EMPTY_TEXT : NO_CHANGES_TEXT} fg={DIM} />}
      >
        <For each={visible()}>
          {(item) => (
            <SafeText
              value={fitRow((item.index === at() ? SELECTED : UNSELECTED) + compareLine(item.row), width())}
              fg={TEXT}
              maxLines={1}
            />
          )}
        </For>
      </Show>
    </box>
  );
}
