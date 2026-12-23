// The which-key hint of the leader key (card 21.20t). The screen shows it only while the leader is armed. Every row
// is a fixed text from the tables of client-core, shown through SafeText.
import { For } from "solid-js";
import { leaderLines } from "console-client-core";
import { SafeText } from "./safe";
import { DIM } from "./colors";

const ROWS = leaderLines();

export function LeaderHint() {
  return (
    <box flexDirection="column" flexShrink={0}>
      <For each={ROWS}>{(row) => <SafeText value={row} fg={DIM} />}</For>
    </box>
  );
}
