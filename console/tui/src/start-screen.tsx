// The start screen (ADR 0050 D2 and D4, slice 21.22e T4). It shows at the top of the transcript while the shown tab
// has no turn. It holds the version line, the fake-model notice, a start line or the connection problem, up to five
// recent sessions with the leader digit numbers, and the key hints. The key hints are built from the keymap data of
// client-core, so they cannot drift. Every text goes through SafeText, and each row is clipped to the width.
import { Show, For } from "solid-js";
import { useTerminalDimensions } from "@opentui/solid";
import {
  chordText,
  clean,
  FOOTER_VERSION,
  KEY_ACTION_TEXT,
  LEADER_KEYS,
  LEADER_ONLY_TEXT,
  sessionTitle,
  type Chord,
  type Keymap,
  type SessionSummary,
} from "console-client-core";
import { SafeText } from "./safe";
import { ACCENT, DIM, ERROR, TEXT } from "./colors";
import { fitRow } from "./ui/list";
import { oneLine } from "./sidebar";

/** The recent sessions the start screen lists. The sidebar numbers the same sessions, so the digits match. */
export const START_RECENT = 5;
/** Below this many rows the recent list is cut, so the screen fits 80 by 24 (ADR 0050 D4). */
export const RECENT_MIN_ROWS = 30;
/** The start line of an empty tab. */
export const START_TEXT = "Type a question and press Enter";
/** The error codes of the connection path (client-core api errors and the event stream). The start screen shows them. "models" is a failed model list (finding F-3). */
export const CONNECTION_CODES: readonly string[] = ["network", "stream", "unauthorized", "models"];
/** The label of the recent list. */
export const RECENT_HEAD = "Recent";
/** The label of the key hints. */
export const KEYS_HEAD = "Keys";

/** The key hints (seven rows), built from the keymap and the leader key. Plain words only. */
export function startKeyLines(keys: Keymap, leader: Chord): string[] {
  return [
    `${chordText(keys.palette)}  ${KEY_ACTION_TEXT.palette}`,
    `${chordText(keys.sessions)}  ${KEY_ACTION_TEXT.sessions}`,
    `${chordText(keys.new)}  ${KEY_ACTION_TEXT.new}`,
    `${chordText(keys.help)}  ${KEY_ACTION_TEXT.help}`,
    `${chordText(leader)}, then ${LEADER_KEYS.sidebar}  ${LEADER_ONLY_TEXT.sidebar}`,
    `${chordText(leader)}, then ${LEADER_KEYS.fold}  ${LEADER_ONLY_TEXT.fold}`,
    `${chordText(leader)}, then a key  the hint lists the rest`,
  ];
}

/** The hint under the recent list: the leader and a digit opens a session. */
export function recentHint(leader: Chord): string {
  return `${chordText(leader)} then N opens it`;
}

/** The cells of one recent row: the number and the title. A longer title is cut with "...", as in the sidebar. */
export const START_TITLE_COLUMNS = 40;

/** The text of a recent row: the number, then the title, one line, cut to START_TITLE_COLUMNS. The title goes through client-core. */
export function recentLine(session: SessionSummary, index: number): string {
  return fitRow(oneLine(`${index + 1}  ${sessionTitle(session)}`), START_TITLE_COLUMNS);
}

export interface StartScreenProps {
  /** The fake-model notice. The screen reuses the top line of the screen (app.tsx). */
  notice: string;
  /** The keys of the actions and the leader chord, as the screen uses them. */
  keys: Keymap;
  leader: Chord;
  /** The sessions of the shown tab's last list. Only the first START_RECENT are shown. */
  sessions: readonly SessionSummary[];
  /** The last connection problem of the shown tab, or null. */
  problem: string | null;
  /** One line about the settings file (card 21.23c). The line shows only when this is set. */
  settingsNotice?: string;
}

export function StartScreen(props: StartScreenProps) {
  const dimensions = useTerminalDimensions();
  const width = () => dimensions().width;
  // The recent list is cut first when the screen is short (ADR 0050 D4).
  const recentCount = () => (dimensions().height >= RECENT_MIN_ROWS ? Math.min(START_RECENT, props.sessions.length) : 0);
  const recent = () => props.sessions.slice(0, recentCount());
  const keyLines = () => startKeyLines(props.keys, props.leader);
  return (
    <box flexDirection="column" flexShrink={0} paddingLeft={1}>
      <SafeText value={FOOTER_VERSION} fg={ACCENT} maxLines={1} />
      <SafeText value={fitRow(props.notice, width())} fg={DIM} maxLines={1} />
      <Show when={props.settingsNotice !== undefined}>
        <SafeText value={fitRow(clean(props.settingsNotice ?? ""), width())} fg={DIM} maxLines={1} />
      </Show>
      <Show
        when={props.problem === null}
        fallback={
          <>
            <SafeText value={fitRow(clean(props.problem ?? ""), width())} fg={ERROR} maxLines={1} />
            <SafeText value={fitRow(`${chordText(props.keys.new)}  ${KEY_ACTION_TEXT.new}`, width())} fg={TEXT} maxLines={1} />
          </>
        }
      >
        <SafeText value={fitRow(START_TEXT, width())} fg={TEXT} maxLines={1} />
      </Show>
      <Show when={recent().length > 0}>
        <box flexDirection="column" marginTop={1}>
          <SafeText value={RECENT_HEAD} fg={ACCENT} maxLines={1} />
          <For each={recent()}>{(session, index) => <SafeText value={fitRow(recentLine(session, index()), width())} fg={TEXT} maxLines={1} />}</For>
          <SafeText value={fitRow(recentHint(props.leader), width())} fg={DIM} maxLines={1} />
        </box>
      </Show>
      <box flexDirection="column" marginTop={1}>
        <SafeText value={KEYS_HEAD} fg={ACCENT} maxLines={1} />
        <For each={keyLines()}>{(line) => <SafeText value={fitRow(line, width())} fg={TEXT} maxLines={1} />}</For>
      </box>
    </box>
  );
}
