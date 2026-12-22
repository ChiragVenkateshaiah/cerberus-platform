// The tab bar (card 21.20k, slice B): one line with every open tab. It is read only. The chords and the
// /tab commands change the tabs. The shown tab has "> " before its number, so the shown tab is marked by
// text and not by colour. A background tab shows its status as text too (tabLabel adds [run], [err] or [done]).
import { useTerminalDimensions } from "@opentui/solid";
import { tabLabel, type TabHandle } from "console-client-core";
import { SafeText } from "./safe";
import { TEXT } from "./colors";
import { fitRow } from "./ui/list";

const SHOWN = "> ";
const HIDDEN = "  ";
const SEPARATOR = " | ";

export interface TabsBarProps {
  /** The open tabs, in screen order. */
  tabs: readonly TabHandle[];
  /** The index of the shown tab. */
  active: number;
}

/** One tab on the bar: "> 1 New" for the shown tab, "  2 [run] Hello" for a background tab. */
export function tabCell(tab: TabHandle, index: number, active: number): string {
  const shown = index === active;
  return `${shown ? SHOWN : HIDDEN}${index + 1} ${tabLabel(tab, !shown)}`;
}

/** One row of the /tabs list: "1 New" or "2 [run] Hello". The list adds its own "> " for the selected row. */
export function tabRow(tab: TabHandle, index: number, active: number): string {
  return `${index + 1} ${tabLabel(tab, index !== active)}`;
}

/**
 * The bar text for a width. When the bar is too wide, the first cells are dropped until the shown tab
 * is in view. A cut bar ends with "...".
 */
export function barLine(cells: string[], active: number, width: number): string {
  let first = 0;
  while (first < active && cells.slice(first).join(SEPARATOR).length > width) first += 1;
  return fitRow(cells.slice(first).join(SEPARATOR), width);
}

export function TabsBar(props: TabsBarProps) {
  const dimensions = useTerminalDimensions();
  const line = () => barLine(props.tabs.map((tab, index) => tabCell(tab, index, props.active)), props.active, dimensions().width);
  return (
    <box flexShrink={0}>
      <SafeText value={line()} fg={TEXT} maxLines={1} />
    </box>
  );
}
