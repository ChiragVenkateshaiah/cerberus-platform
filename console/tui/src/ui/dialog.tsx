// A dialog: a title, a body and optional buttons (ADR 0041 D5). The dialog is a focus layer, so it gets
// keys only while it is the top layer. Tab and Shift+Tab move between the buttons and stay inside.
// Escape closes it, and focus goes back to the layer below.
import { createSignal, For, onCleanup } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { SafeText } from "../safe";
import { ACCENT, DIM, TEXT, SURFACE } from "../colors";
import { useFocus } from "./focus";
import { panelRows } from "./list";

const FOCUSED = "> ";
const UNFOCUSED = "  ";
const HINT = "Tab moves. Enter presses. Escape closes.";
/** The body lines a dialog shows when the caller does not say. The body is cut further on a short screen (finding F-5). */
const DEFAULT_BODY_LINES = 8;

export interface DialogButton {
  label: string;
  onPress: () => void;
}

export interface DialogProps {
  /** The title. Data text, shown through SafeText. */
  title: string;
  /** The body. Data text, shown through SafeText. */
  body: string;
  /** The lines the body shows. Default 8 (SafeText). */
  bodyLines?: number;
  /** The buttons in Tab order. The first button has focus when the dialog opens. */
  buttons?: DialogButton[];
  /** Called after Escape closes the dialog. */
  onClose: () => void;
}

/** The index after a step, wrapped inside count items. Zero items give zero. */
export function cycle(index: number, step: number, count: number): number {
  if (count === 0) return 0;
  return (((index + step) % count) + count) % count;
}

export function Dialog(props: DialogProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const buttons = () => props.buttons ?? [];
  // A caller's bodyLines is kept as the caller set it. The default body takes at most the rows a list takes at this
  // height, so the composer stays on a short screen (finding F-5).
  const bodyLines = () => props.bodyLines ?? Math.min(DEFAULT_BODY_LINES, panelRows(dimensions().height));
  const [focused, setFocused] = createSignal(0);

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    if (key.name === "tab") {
      setFocused(cycle(focused(), key.shift ? -1 : 1, buttons().length));
    } else if (key.name === "return" || key.name === "kpenter") {
      buttons()[focused()]?.onPress();
    } else if (key.name === "escape" || (key.ctrl && key.name === "c")) {
      // Ctrl+C closes the top layer and does not quit (the screen ignores it while a layer is open).
      focus.close(layer);
      props.onClose();
    }
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0} border borderColor={ACCENT} paddingLeft={1} paddingRight={1}>
      <SafeText value={props.title} fg={TEXT} />
      <SafeText value={props.body} fg={TEXT} maxLines={bodyLines()} />
      <For each={buttons()}>
        {(button, index) => (
          <SafeText value={(index() === focused() ? FOCUSED : UNFOCUSED) + button.label} fg={TEXT} maxLines={1} />
        )}
      </For>
      <SafeText value={HINT} fg={DIM} />
    </box>
  );
}
