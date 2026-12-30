// The findings panel (card 21.20r, slice 2): a read-only list of the findings and reviews, each with the status
// as recorded. Up, Down, Home and End move the marked row, and they stop at both ends. Enter opens the detail of
// the marked row. Escape closes the detail first, then the panel. The panel has no action that changes a finding.
// With the decision log on (ADR 0045), the key m opens the owner mark dialog for the shown row. A mark is a record.
import { Accessor, createEffect, createSignal, For, Match, on, onCleanup, Show, Switch } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import {
  FINDINGS_EMPTY_TEXT,
  FINDINGS_FAILED_TEXT,
  FINDINGS_HEADER,
  FINDINGS_LOADING_TEXT,
  MARK_IGNORED_TEXT,
  MARK_NO_HASH_TEXT,
  MARK_SAVED_TEXT,
  findingDetail,
  findingLine,
  marksEnabled,
  marksIgnored,
  markScopeLabel,
  skippedText,
  truncatedText,
  type DecisionRequest,
  type FindingItem,
  type FindingsList,
  type OwnerMark,
} from "console-client-core";
import type { MarkOutcome } from "./commands";
import { MarkDialog } from "./mark-dialog";
import { SafeText } from "./safe";
import { DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { panelRows, fitRow, keepVisible } from "./ui/list";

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
  /** Save one owner mark (ADR 0045 D4). The reply shows in the panel. */
  onMark: (body: DecisionRequest) => Promise<MarkOutcome>;
  /** Read the list again. Called after a save says the item changed. */
  onReread: () => void;
}

export function FindingsPanel(props: FindingsPanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const pageRows = () => panelRows(dimensions().height);
  const width = () => dimensions().width;
  const list = (): FindingsList | null => (props.shown.state === "ready" ? props.shown.list : null);
  const items = (): FindingItem[] => list()?.items ?? [];
  const [selected, setSelected] = createSignal(0);
  const [top, setTop] = createSignal(0);
  // The index of the row whose detail is open, or null while the list is shown.
  const [detail, setDetail] = createSignal<number | null>(null);
  // The marks saved in this panel, by item id. They are cleared when the shown list changes.
  const [marks, setMarks] = createSignal<Record<string, OwnerMark>>({});
  // The line about the last mark: saved, refused or changed. Null when there is none.
  const [notice, setNotice] = createSignal<string | null>(null);
  // The item whose mark dialog is open, or null. It is kept as it was when the dialog opened.
  const [marking, setMarking] = createSignal<FindingItem | null>(null);
  const at = () => Math.min(selected(), Math.max(0, items().length - 1));
  const start = () => keepVisible(top(), at(), pageRows());
  const visible = () =>
    items()
      .slice(start(), start() + pageRows())
      .map((item, i) => ({ index: start() + i, item }));
  // The item as shown: the list item, with a mark saved in this panel put in its place.
  const shownItem = (item: FindingItem): FindingItem => {
    const mark = marks()[item.id];
    return mark === undefined ? item : { ...item, owner_mark: mark };
  };
  const detailItem = (): FindingItem | undefined => {
    const index = detail();
    const item = index === null ? undefined : items()[index];
    return item === undefined ? undefined : shownItem(item);
  };
  const decisionsOn = (): boolean => list()?.decisions === true;
  const enabled = (): boolean => {
    const current = list();
    return current !== null && marksEnabled(current);
  };
  const ignored = (): boolean => {
    const current = list();
    return current !== null && marksIgnored(current);
  };
  const scopeLine = (): string => {
    const current = list();
    return current === null ? "" : markScopeLabel(current.scope);
  };

  // A new list (a new read, or a reread after a changed item) clears the marks saved in this panel.
  createEffect(
    on(
      () => props.shown,
      () => setMarks({}),
      { defer: true },
    ),
  );

  function moveTo(index: number): void {
    const next = Math.max(0, Math.min(index, items().length - 1));
    setSelected(next);
    setTop(keepVisible(top(), next, pageRows()));
    setNotice(null);
  }

  function close(): void {
    focus.close(layer);
    props.onClose();
  }

  /** Open the mark dialog for the shown row. It opens only when the marks are on, and only for an item with a hash. */
  function openMark(): void {
    if (!enabled() || items().length === 0) return;
    const item = items()[at()];
    if (item === undefined) return;
    setNotice(null);
    if (item.item_sha256 === undefined) {
      setNotice(MARK_NO_HASH_TEXT);
      return;
    }
    setMarking(shownItem(item));
  }

  /** The reply of a save: a saved mark stays in the panel; a changed item rereads the list. */
  function finishMark(item: FindingItem, outcome: MarkOutcome): void {
    setMarking(null);
    if (outcome.ok) {
      setMarks({ ...marks(), [item.id]: outcome.mark });
      setNotice(MARK_SAVED_TEXT);
      return;
    }
    setNotice(outcome.text);
    if (outcome.changed) props.onReread();
  }

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    // The mark key works in the list and in the detail, and only when the marks are on.
    if (key.name === "m" && !key.ctrl && !key.meta) {
      if (decisionsOn()) openMark();
      return;
    }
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
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0}>
      <SafeText value={FINDINGS_HEADER} fg={DIM} maxLines={1} />
      <Switch>
        <Match when={props.shown.state === "loading"}>
          <SafeText value={FINDINGS_LOADING_TEXT} fg={DIM} maxLines={1} />
        </Match>
        <Match when={props.shown.state === "failed"}>
          <SafeText value={FINDINGS_FAILED_TEXT} fg={DIM} maxLines={1} />
        </Match>
        <Match when={list() !== null}>
          <Show when={decisionsOn()}>
            <SafeText value={scopeLine()} fg={DIM} maxLines={1} />
          </Show>
          <Show when={ignored()}>
            <SafeText value={MARK_IGNORED_TEXT} fg={DIM} maxLines={1} />
          </Show>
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
          <Show when={notice()}>
            {(text: Accessor<string>) => <SafeText value={text()} fg={DIM} maxLines={1} />}
          </Show>
          <Show when={marking()}>
            {(item: Accessor<FindingItem>) => (
              <MarkDialog
                item={item()}
                onMark={props.onMark}
                onDone={(outcome) => finishMark(item(), outcome)}
                onClose={() => setMarking(null)}
              />
            )}
          </Show>
        </Match>
      </Switch>
    </box>
  );
}
