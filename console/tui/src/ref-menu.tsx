// The `@` completion menu of the composer (card 21.20f, slice S3). It only draws the rows. app.tsx owns the keys,
// the mark and the insert, because the composer keeps the keys while this menu is open. Every row goes through SafeText.
import { For, Show } from "solid-js";
import { CHIP_ID_CHARS, type RefRow } from "console-client-core";
import { SafeText } from "./safe";
import { DIM, TEXT, SURFACE } from "./colors";

export const REF_LOADING_TEXT = "Loading sessions.";
export const REF_NO_SESSION_TEXT = "No session to reference.";
export const REF_NO_MATCH_TEXT = "No session matches.";
const SELECTED = "> ";
const UNSELECTED = "  ";
/** One row shows at most this many characters. A cut row ends with "...". */
const ROW_CHARS = 120;

export interface RefMenuProps {
  rows: RefRow[];
  /** The marked row. The caller keeps it inside the rows. */
  mark: number;
  /** True while the session list loads. */
  loading: boolean;
  /** True when the loaded session list has no session at all. */
  noSessions: boolean;
}

export function RefMenu(props: RefMenuProps) {
  const emptyText = () => (props.loading ? REF_LOADING_TEXT : props.noSessions ? REF_NO_SESSION_TEXT : REF_NO_MATCH_TEXT);
  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0}>
      <Show when={props.rows.length > 0} fallback={<SafeText value={emptyText()} fg={DIM} maxLines={1} />}>
        <For each={props.rows}>
          {(row, index) => (
            <SafeText
              value={`${index() === props.mark ? SELECTED : UNSELECTED}${row.label}  ${row.id.slice(0, CHIP_ID_CHARS)}`}
              fg={TEXT}
              maxLines={1}
              maxChars={ROW_CHARS}
            />
          )}
        </For>
      </Show>
    </box>
  );
}
