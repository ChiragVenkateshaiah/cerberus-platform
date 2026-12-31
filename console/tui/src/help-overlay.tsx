// The help overlay (ADR 0050 D5, slice 21.22e T4). F1 and leader h open it. It is read only: it lists the chords, the
// leader keys and the slash commands. Every line is built from client-core (keymapLines, leaderLines, the command
// registry), so a new key or command shows here without a text change. PageUp and PageDown, or j and k, scroll it
// when it is longer than the pane. Escape or Ctrl+C closes it, and focus goes back to the composer (ADR 0041 D5).
import { createSignal, For, onCleanup } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { chordText, COMMAND_SPECS, commandLine, DEFAULT_LEADER, keymapLines, leaderLines, type Chord, type Keymap } from "console-client-core";
import { SETTINGS_HELP_LINE } from "./commands";
import { SafeText } from "./safe";
import { ACCENT, DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { fitRow } from "./ui/list";

/** The most lines the overlay shows at once. Longer text scrolls. */
export const HELP_ROWS = 14;
/** The rows the overlay takes besides its lines: the title, the footer and the border. */
const HELP_CHROME = 4;
export const HELP_TITLE = "Help";
export const HELP_CLOSE_TEXT = "Escape closes.";

/** The section headings of the overlay. Plain words only. */
export const HELP_CHORDS_HEAD = "Chords";
export const HELP_COMMANDS_HEAD = "Commands";

/** The leader heading for the leader chord in use: "Leader keys: Ctrl+L, then a key" by default (ADR 0052 D10, F15). */
export function helpLeaderHead(leader: Chord = DEFAULT_LEADER): string {
  return `Leader keys: ${chordText(leader)}, then a key`;
}
export const HELP_LEADER_HEAD = helpLeaderHead();

/** Every line of the overlay, in order: the chords, the leader keys, then the commands. */
export function helpOverlayLines(keys: Keymap, leader: Chord): string[] {
  return [
    HELP_CHORDS_HEAD,
    ...keymapLines(keys, leader),
    "",
    helpLeaderHead(leader),
    ...leaderLines(),
    "",
    HELP_COMMANDS_HEAD,
    ...COMMAND_SPECS.map((spec) => commandLine(spec)),
    SETTINGS_HELP_LINE,
  ];
}

/**
 * One row cut to the width and padded with spaces to it. The overlay has no background colour, so a short row would
 * leave the cells of the rows under it on screen. The padding overwrites them.
 */
export function padRow(text: string, width: number): string {
  return fitRow(text, width).padEnd(width, " ");
}

/** The footer text of the overlay: how many lines are below and above the shown window. */
export function helpFooter(total: number, top: number, rows: number): string {
  const below = Math.max(0, total - (top + rows));
  if (below > 0) return `${below} more lines. PageDown or j shows them. ${HELP_CLOSE_TEXT}`;
  if (top > 0) return `PageUp or k goes back. ${HELP_CLOSE_TEXT}`;
  return HELP_CLOSE_TEXT;
}

export interface HelpOverlayProps {
  /** The keys of the actions and the leader chord, as the screen uses them. */
  keys: Keymap;
  leader: Chord;
  /** Called after Escape or Ctrl+C closes the overlay. */
  onClose: () => void;
}

export function HelpOverlay(props: HelpOverlayProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const width = () => Math.max(1, dimensions().width - 4);
  // Half the screen at most, so the transcript keeps some rows above the overlay.
  const rows = () => Math.max(1, Math.min(HELP_ROWS, Math.floor(dimensions().height / 2) - HELP_CHROME));
  const lines = () => helpOverlayLines(props.keys, props.leader);
  const headings = () => [HELP_CHORDS_HEAD, helpLeaderHead(props.leader), HELP_COMMANDS_HEAD];
  const [top, setTop] = createSignal(0);
  const at = () => Math.max(0, Math.min(top(), Math.max(0, lines().length - rows())));
  const visible = () => lines().slice(at(), at() + rows());

  function scrollBy(step: number): void {
    setTop(Math.max(0, Math.min(at() + step, Math.max(0, lines().length - rows()))));
  }

  function close(): void {
    focus.close(layer);
    props.onClose();
  }

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    // j and k move one line; PageDown and PageUp move one window.
    if (key.name === "j") scrollBy(1);
    else if (key.name === "k") scrollBy(-1);
    else if (key.name === "pagedown") scrollBy(rows());
    else if (key.name === "pageup") scrollBy(-rows());
    else if (key.name === "escape" || (key.ctrl && key.name === "c")) close();
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0} border borderColor={ACCENT} paddingLeft={1} paddingRight={1}>
      <SafeText value={padRow(HELP_TITLE, width())} fg={TEXT} maxLines={1} />
      <For each={visible()}>{(line) => <SafeText value={padRow(line, width())} fg={headings().includes(line) ? ACCENT : TEXT} maxLines={1} />}</For>
      <SafeText value={padRow(helpFooter(lines().length, at(), rows()), width())} fg={DIM} maxLines={1} />
    </box>
  );
}
