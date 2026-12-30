// The tool block panel (ADR 0050 D5, leader c): a read-only view of the focused block as text, so the owner can
// copy it by hand. The terminal has no clipboard and writes no OSC 52 (ADR 0041 D5). Up, Down, Home, End, PageUp and
// PageDown move through the lines, and they stop at both ends. Escape or Ctrl+C closes the panel. The lines come from
// client-core blocks.ts, and each line is shown through SafeText.
import { createSignal, For, onCleanup } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { COPY_BY_HAND_TEXT, LINE_CHARS } from "console-client-core";
import { SafeText } from "./safe";
import { DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { panelRows, fitRow, keepVisible } from "./ui/list";

export interface BlockPanelProps {
  /** The lines of the block text. The panel shows them and does not read again. */
  lines: string[];
  /** Called after Escape or Ctrl+C closes the panel. */
  onClose: () => void;
}

export function BlockPanel(props: BlockPanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const pageRows = () => panelRows(dimensions().height);
  const width = () => dimensions().width;
  const [selected, setSelected] = createSignal(0);
  const [top, setTop] = createSignal(0);
  const at = () => Math.min(selected(), Math.max(0, props.lines.length - 1));
  const start = () => keepVisible(top(), at(), pageRows());
  const visible = () =>
    props.lines
      .slice(start(), start() + pageRows())
      .map((text, i) => ({ index: start() + i, text }));

  function moveTo(index: number): void {
    const next = Math.max(0, Math.min(index, props.lines.length - 1));
    setSelected(next);
    setTop(keepVisible(top(), next, pageRows()));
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
    else if (key.name === "end") moveTo(props.lines.length - 1);
    else if (key.name === "pageup") moveTo(at() - pageRows());
    else if (key.name === "pagedown") moveTo(at() + pageRows());
    else if (key.name === "escape" || (key.ctrl && key.name === "c")) close();
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0}>
      <SafeText value="Tool block" fg={TEXT} maxLines={1} />
      <SafeText value={COPY_BY_HAND_TEXT} fg={DIM} maxLines={1} maxChars={LINE_CHARS} />
      <For each={visible()}>
        {(item) => (
          <SafeText
            value={fitRow(item.text, width())}
            fg={item.index === at() ? TEXT : DIM}
            maxLines={1}
            maxChars={LINE_CHARS}
          />
        )}
      </For>
    </box>
  );
}
