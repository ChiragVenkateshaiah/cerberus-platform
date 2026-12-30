// The run panel (card 21.20n, slice 2): a read-only timeline of the steps of the open session. The first
// line is the count, the second the two filters, then the rows. Up, Down, Home and End move the marked row.
// "s" cycles the status filter and "r" cycles the stop reason filter; a new filter starts at the first row.
// Escape or Ctrl+C closes the panel. It has its own keys, like the sessions panel, and it is read only.
import { createSignal, For, onCleanup, Show } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import {
  nextFilterValue,
  RUN_ANY_TEXT,
  RUN_EMPTY_TEXT,
  RUN_NO_MATCH_TEXT,
  RUN_STATUSES,
  RUN_STOP_REASONS,
  runHeader,
  runLine,
  runTimeline,
  type RunStatus,
  type RunStopReason,
  type RunView,
} from "console-client-core";
import { SafeText } from "./safe";
import { DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { panelRows, fitRow, keepVisible } from "./ui/list";

export const STATUS_LABEL = "Status: ";
export const STOP_LABEL = "Stop reason: ";
export const FILTER_KEYS_TEXT = "s or r to change";
const SELECTED = "> ";
const UNSELECTED = "  ";

export interface RunPanelProps {
  /** The run of the open session, from the last run request. It is not changed here. */
  view: RunView;
  /** Called after Escape or Ctrl+C closes the panel. */
  onClose: () => void;
}

export function RunPanel(props: RunPanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const pageRows = () => panelRows(dimensions().height);
  const width = () => dimensions().width;
  const [status, setStatus] = createSignal<RunStatus | undefined>(undefined);
  const [stopReason, setStopReason] = createSignal<RunStopReason | undefined>(undefined);
  const [selected, setSelected] = createSignal(0);
  const [top, setTop] = createSignal(0);
  const rows = () => runTimeline(props.view.steps, { status: status(), stopReason: stopReason() });
  const at = () => Math.min(selected(), Math.max(0, rows().length - 1));
  const start = () => keepVisible(top(), at(), pageRows());
  const visible = () =>
    rows()
      .slice(start(), start() + pageRows())
      .map((step, i) => ({ index: start() + i, step }));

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
    else if (key.name === "escape" || (key.ctrl && key.name === "c")) close();
    else if (!key.ctrl && !key.meta && key.name === "s") {
      setStatus(nextFilterValue(RUN_STATUSES, status()));
      resetMark();
    } else if (!key.ctrl && !key.meta && key.name === "r") {
      setStopReason(nextFilterValue(RUN_STOP_REASONS, stopReason()));
      resetMark();
    }
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0}>
      <SafeText value={runHeader(props.view)} fg={TEXT} maxLines={1} />
      <SafeText
        value={`${STATUS_LABEL}${status() ?? RUN_ANY_TEXT}  ${STOP_LABEL}${stopReason() ?? RUN_ANY_TEXT}  ${FILTER_KEYS_TEXT}`}
        fg={DIM}
        maxLines={1}
      />
      <Show when={props.view.steps.length > 0} fallback={<SafeText value={RUN_EMPTY_TEXT} fg={DIM} />}>
        <Show when={rows().length > 0} fallback={<SafeText value={RUN_NO_MATCH_TEXT} fg={DIM} />}>
          <For each={visible()}>
            {(row) => (
              <SafeText
                value={fitRow((row.index === at() ? SELECTED : UNSELECTED) + runLine(row.step), width())}
                fg={TEXT}
                maxLines={1}
              />
            )}
          </For>
        </Show>
      </Show>
    </box>
  );
}
