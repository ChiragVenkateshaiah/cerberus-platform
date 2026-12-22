// The findings panel (card 21.20r, slice 2): a read-only list of the findings and reviews, each with the status
// as recorded. Up, Down, Home and End move the marked row, and they stop at both ends. Enter opens the detail of
// the marked row. Escape closes the detail first, then the panel. The panel has no action that changes a finding.
import { Accessor, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import {
  FINDINGS_EMPTY_TEXT,
  FINDINGS_FAILED_TEXT,
  FINDINGS_HEADER,
  FINDINGS_LOADING_TEXT,
  findingDetail,
  findingLine,
  skippedText,
  truncatedText,
  type FindingItem,
  type FindingsList,
} from "console-client-core";
import { SafeText } from "./safe";
import { DIM, TEXT } from "./colors";
import { useFocus } from "./ui/focus";
import { DEFAULT_ROWS, fitRow, keepVisible } from "./ui/list";

const SELECTED = "> ";
const UNSELECTED = "  ";
/** The most lines and characters of one detail on screen. The text past them is cut with "...". */
const DETAIL_LINES = 14;
const DETAIL_CHARS = 2048;

/** What the panel shows: the read is pending, it failed, or it is done. */
export type FindingsShown = { state: "loading" } | { state: "failed" } | { state: "ready"; list: FindingsList };

export interface FindingsPanelProps {
  /** The read of the findings. The panel shows it and does not read again. */
  shown: FindingsShown;
  /** Called after Escape or Ctrl+C closes the panel (not the detail). */
  onClose: () => void;
}

export function FindingsPanel(props: FindingsPanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const width = () => dimensions().width;
  const list = (): FindingsList | null => (props.shown.state === "ready" ? props.shown.list : null);
  const items = (): FindingItem[] => list()?.items ?? [];
  const [selected, setSelected] = createSignal(0);
  const [top, setTop] = createSignal(0);
  // The index of the row whose detail is open, or null while the list is shown.
  const [detail, setDetail] = createSignal<number | null>(null);
  const at = () => Math.min(selected(), Math.max(0, items().length - 1));
  const start = () => keepVisible(top(), at(), DEFAULT_ROWS);
  const visible = () =>
    items()
      .slice(start(), start() + DEFAULT_ROWS)
      .map((item, i) => ({ index: start() + i, item }));
  const detailItem = (): FindingItem | undefined => {
    const index = detail();
    return index === null ? undefined : items()[index];
  };

  function moveTo(index: number): void {
    const next = Math.max(0, Math.min(index, items().length - 1));
    setSelected(next);
    setTop(keepVisible(top(), next, DEFAULT_ROWS));
  }

  function close(): void {
    focus.close(layer);
    props.onClose();
  }

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    // The detail takes only Escape and Ctrl+C: they close the detail, and the list stays open.
    if (detail() !== null) {
      if (key.name === "escape" || (key.ctrl && key.name === "c")) setDetail(null);
      return;
    }
    if (key.name === "up") moveTo(at() - 1);
    else if (key.name === "down") moveTo(at() + 1);
    else if (key.name === "home") moveTo(0);
    else if (key.name === "end") moveTo(items().length - 1);
    else if (key.name === "return" || key.name === "kpenter") {
      // With no row (loading, failed or empty), Enter does nothing.
      if (items().length > 0) setDetail(at());
    } else if (key.name === "escape" || (key.ctrl && key.name === "c")) {
      close();
    }
  });

  return (
    <box flexDirection="column" flexShrink={0}>
      <SafeText value={FINDINGS_HEADER} fg={DIM} maxLines={1} />
      <Switch>
        <Match when={props.shown.state === "loading"}>
          <SafeText value={FINDINGS_LOADING_TEXT} fg={DIM} maxLines={1} />
        </Match>
        <Match when={props.shown.state === "failed"}>
          <SafeText value={FINDINGS_FAILED_TEXT} fg={DIM} maxLines={1} />
        </Match>
        <Match when={list() !== null}>
          <Show when={(list()?.skipped ?? 0) > 0}>
            <SafeText value={skippedText(list()?.skipped ?? 0)} fg={DIM} maxLines={1} />
          </Show>
          <Show when={list()?.truncated === true}>
            <SafeText value={truncatedText(items().length, list()?.total ?? 0)} fg={DIM} maxLines={1} />
          </Show>
          <Show when={items().length > 0} fallback={<SafeText value={FINDINGS_EMPTY_TEXT} fg={DIM} maxLines={1} />}>
            <Show
              when={detailItem()}
              fallback={
                <For each={visible()}>
                  {(row) => (
                    <SafeText
                      value={fitRow((row.index === at() ? SELECTED : UNSELECTED) + findingLine(row.item), width())}
                      fg={TEXT}
                      maxLines={1}
                    />
                  )}
                </For>
              }
            >
              {(item: Accessor<FindingItem>) => (
                <SafeText value={findingDetail(item()).join("\n")} fg={TEXT} maxLines={DETAIL_LINES} maxChars={DETAIL_CHARS} />
              )}
            </Show>
          </Show>
        </Match>
      </Switch>
    </box>
  );
}
