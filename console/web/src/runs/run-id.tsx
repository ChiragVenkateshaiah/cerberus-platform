// A run or window id, shown as text. A long id may wrap only after a hyphen: a <wbr> follows each one. The wbr is
// aria-hidden, so the accessible name has no space in it. Each part goes through SafeText (ADR 0040 D6).
import { For, Show } from "solid-js";

import { SafeText } from "../safe";

export function RunId(props: { id: string }) {
  return (
    // scan-ok: the child is a function of one part; its text goes through SafeText
    <For each={props.id.split("-")}>{(part, i) => (
      <>
        <Show when={i() > 0}>
          -<wbr aria-hidden="true" />
        </Show>
        <SafeText value={part} />
      </>
    )}</For>
  );
}
