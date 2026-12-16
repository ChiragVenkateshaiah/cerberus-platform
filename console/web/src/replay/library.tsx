// The window library of the Replay screen (ADR 0040 D2; ported from the React library). One row per window of the
// loaded list. Keyboard: Down and Up move to the next or the previous row, Home and End to the first or the last.
// Enter opens the row (the button's own click). The open row has aria-current and the word "Open", so the state
// does not rest on colour. Each row's text goes through SafeText.
// Browser cases: e2e/replay.spec.ts.
import { For, Show } from "solid-js";

import { fmtText, outcomeInfo, truthText, type Win } from "../lib/replay";
import { SafeText } from "../safe";
import { Badge, StateCard, type Tone as BadgeTone } from "../ui";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const EMPTY_WINDOWS = "No replay windows are recorded in this snapshot.";
const OPEN_WORD = "Open";

/** The badge tone of an outcome. The outcome word is the text, so the colour is not the only signal. */
export function outcomeTone(tone: "ok" | "warn" | "neutral"): BadgeTone {
  return tone === "warn" ? "warn" : "neutral";
}

type RowProps = {
  win: Win;
  selected: () => string | null;
  stop: () => string | null;
  onOpen: (id: string) => void;
};

function Row(props: RowProps) {
  const id = fmtText(props.win.id);
  const info = outcomeInfo(props.win);
  const isOpen = () => props.selected() === id;
  return (
    <li>
      <button
        type="button"
        tabIndex={props.stop() === id ? 0 : -1}
        aria-current={isOpen() ? "true" : undefined}
        onClick={() => props.onOpen(id)}
        class={`flex w-full min-w-0 flex-col gap-1 rounded-xl px-3 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS} ${
          isOpen()
            ? "border-2 border-gray-900 dark:border-gray-100"
            : "border border-gray-300 bg-white dark:border-gray-700 dark:bg-gray-900"
        }`}
      >
        <span class="flex items-center justify-between gap-2">
          <span class="min-w-0 font-mono font-semibold">
            <SafeText value={id} maxLines={1} />
          </span>
          <Badge tone={outcomeTone(info.tone)}>
            <SafeText value={info.text} />
          </Badge>
        </span>
        <span class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
          <span class="min-w-0 flex-1">
            <SafeText value={truthText(props.win)} maxLines={1} />
          </span>
          <Show when={isOpen()}>
            <span class="text-xs font-semibold">
              <SafeText value={OPEN_WORD} />
            </span>
          </Show>
        </span>
      </button>
    </li>
  );
}

// The incident library: the frozen synthetic windows of the loaded list. The parent passes only ids that the
// list holds (the list is already filtered by ID_RE).
// The list is hand-rolled on purpose. ADR 0040 D2 names Kobalte for dialogs, menus and lists. Here the roving tab
// stop mirrors the terminal client, and a few lines do it. Kobalte Tabs were dropped for 2.7 KB of bundle size.
export function Library(props: {
  windows: Win[];
  selected: () => string | null;
  onOpen: (id: string) => void;
}) {
  let list: HTMLUListElement | undefined;
  const firstId = () => {
    const first = props.windows[0];
    return first === undefined ? null : fmtText(first.id);
  };
  // Roving focus: the open row, or the first row, is the one row in the tab order.
  const stop = () => props.selected() ?? firstId();

  function onKey(event: KeyboardEvent) {
    const rows = Array.from(list?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const at = rows.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const last = rows.length - 1;
    let next = -1;
    switch (event.key) {
      case "ArrowDown":
        next = Math.min(at + 1, last);
        break;
      case "ArrowUp":
        next = Math.max(at - 1, 0);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    rows[next].focus();
  }

  return (
    <section aria-labelledby="library-title" class="flex min-w-0 flex-col gap-3">
      <h2 id="library-title" class="text-base font-semibold">
        Incident library (synthetic)
      </h2>
      <p class="text-sm text-gray-700 dark:text-gray-300">Choose a frozen window to replay. No model is called.</p>
      <Show when={props.windows.length > 0} fallback={<StateCard tone="empty" heading={EMPTY_WINDOWS} />}>
        <ul ref={list} onKeyDown={onKey} class="space-y-2">
          {/* scan-ok: the child is a function of one window; its text goes through SafeText */}
          <For each={props.windows}>{(win) => <Row win={win} selected={props.selected} stop={stop} onOpen={props.onOpen} />}</For>
        </ul>
      </Show>
    </section>
  );
}
