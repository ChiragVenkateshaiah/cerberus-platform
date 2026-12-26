// The which-key hint of the leader key on the web (card 21.20t). The screen shows it only while the leader is armed.
// The hint takes the focus when it opens, and the screen returns the focus when the leader ends (app.tsx). Every row
// is a fixed text from the shared tables, shown through SafeText.
import { For, onMount } from "solid-js";
import { SafeText } from "./safe";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

export interface LeaderHintProps {
  rows: readonly string[];
  /** Called once with the hint element, so the screen can tell whether the focus is in it. */
  expose: (el: HTMLElement) => void;
}

export function LeaderHint(props: LeaderHintProps) {
  let box: HTMLElement | undefined;
  onMount(() => {
    if (box === undefined) return;
    props.expose(box);
    box.focus();
  });
  return (
    <div role="dialog" aria-label="Leader keys" tabIndex={-1} ref={(el) => (box = el)} class={`rounded border px-3 py-2 text-sm bg-white dark:bg-neutral-900 ${FOCUS}`}>
      {/* scan-ok: the child is the list of fixed rows; each row goes through SafeText */}
      <For each={props.rows}>{(row) => <p><SafeText value={row} /></p>}</For>
    </div>
  );
}
