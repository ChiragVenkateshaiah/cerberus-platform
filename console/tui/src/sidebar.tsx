// The left sidebar of the terminal (ADR 0050 D2, slice 21.22c T2). Three sections: the recent sessions (1 to 9),
// the open tabs, and the recorded-data rows. It is read only. The leader keys act on it (leader b hides it, leader 1
// to 9 jump to a session). Every title goes through SafeText, and each row is clipped to the pane width.
import { For, Show } from "solid-js";
import { chordText, clean, DEFAULT_KEYMAP, GLYPHS, sessionTitle, type SessionSummary, type TabHandle } from "console-client-core";
import { SafeText } from "./safe";
import { ACCENT, DIM, TEXT, SURFACE } from "./colors";
import { fitRow } from "./ui/list";
import { tabRow } from "./tabs-bar";

/** The width of the sidebar in cells (ADR 0050 D2: a fixed width, no drag resize). */
export const SIDEBAR_COLUMNS = 28;
/** The cells of text in the pane: the right border and one padding cell take two. */
export const SIDEBAR_TEXT_COLUMNS = SIDEBAR_COLUMNS - 2;
/** The sessions the sidebar numbers. The leader digits 1 to 9 jump to them. */
export const SIDEBAR_SESSIONS = 9;
/** The empty state of the session section: what is wrong, and the next key, in one row (ADR 0050 D4). */
export const NO_SESSIONS_TEXT = `No sessions. ${chordText(DEFAULT_KEYMAP.new)}: new.`;
/** The marker of the current session and the shown tab: the shared focus glyph (ADR 0050 D4). */
const MARK = `${GLYPHS.focused} `;
const NO_MARK = "  ";

/**
 * The recorded-data rows. The web showcase is not in the terminal, so Replay and Security show as inert text.
 * Runs has no key here: the /run command opens its panel.
 */
export const RECORDED_ROWS = ["[--] Replay (web only)", "Runs (use /run)", "[--] Security (web only)"];

export interface SidebarProps {
  /** The sessions of the last list request, newest first. Only the first SIDEBAR_SESSIONS are numbered. */
  sessions: readonly SessionSummary[];
  /** The id of the open session, or null. Its row shows the marker. */
  current: string | null;
  /** The open tabs, in screen order. */
  tabs: readonly TabHandle[];
  /** The index of the shown tab. */
  active: number;
}

/** One cleaned line: a newline becomes a space, so a row is one row (ADR 0050 D2). */
export function oneLine(text: string): string {
  return clean(text).replace(/\n/g, " ");
}

/** One session row: "> 1 Why was the run slow", clipped to the pane. The title is cleaned to one line first. */
export function sessionCell(session: SessionSummary, index: number, current: string | null): string {
  return fitRow(oneLine(`${session.session_id === current ? MARK : NO_MARK}${index + 1} ${sessionTitle(session)}`), SIDEBAR_TEXT_COLUMNS);
}

export function Sidebar(props: SidebarProps) {
  const numbered = () => props.sessions.slice(0, SIDEBAR_SESSIONS).map((session, index) => ({ session, index }));
  const tabRows = () =>
    props.tabs.map((tab, index) => ({
      index,
      text: fitRow(oneLine(`${index === props.active ? MARK : NO_MARK}${tabRow(tab, index, props.active)}`), SIDEBAR_TEXT_COLUMNS),
    }));
  return (
    <box backgroundColor={SURFACE} flexDirection="column" width={SIDEBAR_COLUMNS} flexShrink={0} border={["right"]} borderColor={ACCENT} paddingLeft={1}>
      <SafeText value="Sessions" fg={ACCENT} maxLines={1} />
      <Show when={numbered().length > 0} fallback={<SafeText value={NO_SESSIONS_TEXT} fg={DIM} />}>
        <For each={numbered()}>
          {(row) => <SafeText value={sessionCell(row.session, row.index, props.current)} fg={TEXT} maxLines={1} />}
        </For>
      </Show>
      <SafeText value="Tabs" fg={ACCENT} maxLines={1} />
      <For each={tabRows()}>{(row) => <SafeText value={row.text} fg={TEXT} maxLines={1} />}</For>
      <SafeText value="Recorded data" fg={ACCENT} maxLines={1} />
      <For each={RECORDED_ROWS}>{(text) => <SafeText value={fitRow(text, SIDEBAR_TEXT_COLUMNS)} fg={DIM} maxLines={1} />}</For>
    </box>
  );
}
