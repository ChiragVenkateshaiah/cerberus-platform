// The import panel (card 21.20r, slice B): a read-only view of one export file. It shows the banner, the header
// facts and the items as plain text lines, and the cut note of a cut file. Up, Down, PageUp, PageDown, Home and
// End scroll the items. Escape or Ctrl+C closes the panel and gives the focus back to the composer. It has no
// input, no send, no resume and no copy to the composer. It calls no api, store or send function.
import { createMemo, createSignal, For, onCleanup, Show, type Accessor } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { IMPORT_BANNER, type ImportItem, type ImportView } from "console-client-core";
import { SafeText } from "./safe";
import { DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { panelRows, fitRow } from "./ui/list";

export const IMPORT_EMPTY_TEXT = "The file has no items.";
/** The text shown while the file is read and parsed. The screen shows it only during the read. */
export const IMPORT_READING_TEXT = "Reading the file...";
const SCROLL_HINT = "Up and Down scroll. Escape closes.";
const CONTINUATION = "  ";

/** The text lines of one message: the first line after the prefix, then each further line indented. */
function textRows(prefix: string, text: string): string[] {
  const [first = "", ...rest] = text.split("\n");
  return [`${prefix}${first}`, ...rest.map((line) => `${CONTINUATION}${line}`)];
}

/** The rows of the items, in order: a message, a tool call, a tool result or a failed turn. Text only. */
export function importRows(items: ImportItem[]): string[] {
  const rows: string[] = [];
  for (const item of items) {
    switch (item.kind) {
      case "user":
        rows.push(...textRows("you: ", item.text));
        break;
      case "assistant":
        rows.push(...textRows("assistant: ", item.text));
        break;
      case "tool_call":
        rows.push(`tool call: ${item.name}`);
        break;
      case "tool_result":
        rows.push(`tool ${item.name}: ${item.status}, ${item.chars} chars`);
        break;
      case "failed":
        rows.push(...textRows(`turn ${item.turn} failed: `, item.reason));
        break;
    }
  }
  return rows;
}

/** The header facts as text lines: the date, the model, the eight-character session id and the turns. */
export function importHeaderRows(view: ImportView): string[] {
  const { date, model, session, turns } = view.header;
  return [`Date (UTC): ${date}`, `Model: ${model}`, `Session: ${session}`, `Turns: ${turns}`];
}

/** The cut note of a cut file: how many items are not shown, and the plain reason. */
export function importCutText(cut: { count: number; reason: "size limit" | "page limit" }): string {
  return `The file is cut: ${cut.count} items not shown, ${cut.reason}.`;
}

export interface ImportPanelProps {
  /** The parsed file. It is not changed here. */
  view: ImportView;
  /** Called after Escape or Ctrl+C closes the panel. */
  onClose: () => void;
}

export function ImportPanel(props: ImportPanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const pageRows = () => panelRows(dimensions().height);
  const width = () => dimensions().width;
  const rows = createMemo(() => importRows(props.view.items));
  const [top, setTop] = createSignal(0);
  const last = () => Math.max(0, rows().length - pageRows());
  const at = () => Math.min(top(), last());
  const visible = () => rows().slice(at(), at() + pageRows());
  const position = () => {
    const end = Math.min(at() + pageRows(), rows().length);
    return `Lines ${at() + 1}-${end} of ${rows().length}. ${SCROLL_HINT}`;
  };

  function scrollTo(index: number): void {
    setTop(Math.max(0, Math.min(index, last())));
  }

  function close(): void {
    focus.close(layer);
    props.onClose();
  }

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    if (key.name === "up") scrollTo(at() - 1);
    else if (key.name === "down") scrollTo(at() + 1);
    else if (key.name === "pageup") scrollTo(at() - pageRows());
    else if (key.name === "pagedown") scrollTo(at() + pageRows());
    else if (key.name === "home") scrollTo(0);
    else if (key.name === "end") scrollTo(last());
    else if (key.name === "escape" || (key.ctrl && key.name === "c")) close();
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0}>
      <SafeText value={IMPORT_BANNER} fg={TEXT} maxLines={1} />
      <SafeText value={props.view.header.title} fg={DIM} maxLines={1} />
      <For each={importHeaderRows(props.view)}>
        {(line) => <SafeText value={fitRow(line, width())} fg={DIM} maxLines={1} />}
      </For>
      <Show
        when={rows().length > 0}
        fallback={<SafeText value={IMPORT_EMPTY_TEXT} fg={DIM} maxLines={1} />}
      >
        <For each={visible()}>{(row) => <SafeText value={fitRow(row, width())} fg={TEXT} maxLines={1} />}</For>
        <SafeText value={position()} fg={DIM} maxLines={1} />
      </Show>
      <Show when={props.view.cut}>
        {(cut: Accessor<NonNullable<ImportView["cut"]>>) => <SafeText value={importCutText(cut())} fg={DIM} maxLines={1} />}
      </Show>
    </box>
  );
}
