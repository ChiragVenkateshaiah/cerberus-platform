// The AWS view (ADR 0041 D3): one reply of the owner's AWS views, shown in a scrollable panel. The panel
// is a focus layer (ADR 0041 D5), so it gets keys only while it is the top layer. Up and Down move one
// row, PageUp and PageDown move a page, Home and End go to the ends. Enter or Escape closes it. The text
// is cut into rows of ROW_CHARS, so no row wraps and the panel keeps the same height at 80x24.
import { createMemo, createSignal, For, onCleanup } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { clean } from "console-client-core";
import { SafeText } from "../safe";
import { ACCENT, DIM, TEXT, SURFACE } from "../colors";
import { useFocus } from "./focus";
import { panelRows } from "./list";

/** Characters in one row. A row is shorter than the panel, so it never wraps. */
export const ROW_CHARS = 70;
export const PENDING_TEXT = "Reading. Escape discards it.";
export const EMPTY_TEXT = "The reply has no text.";
const FOCUSED = "> ";

/** The reply text as rows of ROW_CHARS characters. The text is cleaned first, so each row is printable ASCII. */
export function wrapRows(text: string): string[] {
  const rows: string[] = [];
  if (text === "") return rows;
  for (const line of clean(text).split("\n")) {
    if (line.length === 0) rows.push("");
    for (let at = 0; at < line.length; at += ROW_CHARS) rows.push(line.slice(at, at + ROW_CHARS));
  }
  return rows;
}

export interface AwsShown {
  /** The fixed title: Status, Runs or Cost. */
  title: string;
  /** The source of the reply: recorded, live, or the not-read text (shownSource). While the read is pending, the source the command reads. */
  source: string;
  /** True until the reply comes. */
  pending: boolean;
  /** The reply text. Data text, shown through SafeText. */
  text: string;
}

export interface AwsPanelProps {
  shown: AwsShown;
  /** Called after Escape or Enter closes the panel. A read still pending is discarded by the caller. */
  onClose: () => void;
}

export function AwsPanel(props: AwsPanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const viewRows = () => panelRows(dimensions().height);
  const [top, setTop] = createSignal(0);
  const rows = createMemo(() => wrapRows(props.shown.text));
  const maxTop = () => Math.max(0, rows().length - viewRows());

  function scrollTo(index: number): void {
    setTop(Math.max(0, Math.min(index, maxTop())));
  }

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    if (key.name === "up") scrollTo(top() - 1);
    else if (key.name === "down") scrollTo(top() + 1);
    else if (key.name === "pageup") scrollTo(top() - viewRows());
    else if (key.name === "pagedown") scrollTo(top() + viewRows());
    else if (key.name === "home") scrollTo(0);
    else if (key.name === "end") scrollTo(maxTop());
    else if (key.name === "return" || key.name === "kpenter" || key.name === "escape" || (key.ctrl && key.name === "c")) {
      // Ctrl+C closes the top layer and does not quit (the screen ignores it while a layer is open).
      focus.close(layer);
      props.onClose();
    }
  });

  const body = (): string[] => {
    if (props.shown.pending) return [PENDING_TEXT];
    if (rows().length === 0) return [EMPTY_TEXT];
    return rows().slice(top(), top() + viewRows());
  };
  const hint = () => {
    if (props.shown.pending) return "Escape discards the read.";
    const first = rows().length === 0 ? 0 : top() + 1;
    const last = Math.min(top() + viewRows(), rows().length);
    return `rows ${first}-${last} of ${rows().length}. Up and Down scroll. Escape closes.`;
  };

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0} border borderColor={ACCENT} paddingLeft={1} paddingRight={1}>
      <SafeText value={props.shown.title} fg={TEXT} maxLines={1} />
      <SafeText value={`source: ${props.shown.source}`} fg={TEXT} maxLines={1} />
      <For each={body()}>{(line) => <SafeText value={line} fg={TEXT} maxLines={1} maxChars={ROW_CHARS} />}</For>
      <SafeText value={hint()} fg={DIM} maxLines={1} />
      <SafeText value={`${FOCUSED}Close`} fg={TEXT} maxLines={1} />
    </box>
  );
}
