// The run list of one group (ADR 0040 D2; ported from the React run list). One button per run or window. Keyboard:
// Down and Up move to the next or the previous row, Home and End to the first or the last, Enter opens the row
// (the button's own click). The open row has aria-current and an Open word. Each text goes through SafeText. The list is hand-rolled, as in replay/library.tsx.
// Browser cases: e2e/runs.spec.ts and e2e/keyboard.spec.ts.
import { For, Show } from "solid-js";

import { fmtText, outcomeInfo } from "../lib/replay";
import { listLines, statusInfo, type Group, type Run } from "../lib/runs";
import { SafeText } from "../safe";
import { Badge, StateCard } from "../ui";
import { RunId } from "./run-id";
import { StatusBadge } from "./status-badge";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const ROW = `flex w-full min-w-0 flex-col gap-1 rounded-xl px-3 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`;
const ROW_ON = "border-2 border-gray-900 dark:border-gray-100";
const ROW_OFF = "border border-gray-300 bg-white dark:border-gray-700 dark:bg-gray-900";
const EMPTY_HEAD = "No runs in this group.";
const EMPTY_BODY = "Nothing was recorded for this group.";

type RowProps = {
  group: Group;
  row: Run;
  selected: () => string | null;
  stop: () => string | null;
  onOpen: (id: string) => void;
};

function Row(props: RowProps) {
  const id = fmtText(props.row.id);
  const info = () => (props.group === "e1" ? outcomeInfo(props.row) : statusInfo(props.row.status));
  const lines = () => listLines(props.group, props.row);
  const isOpen = () => props.selected() === id;
  return (
    <li>
      <button
        type="button"
        tabIndex={props.stop() === id ? 0 : -1}
        aria-current={isOpen() ? "true" : undefined}
        onClick={() => props.onOpen(id)}
        class={`${ROW} ${isOpen() ? ROW_ON : ROW_OFF}`}
      >
        <span class="flex items-start justify-between gap-2">
          <span class="min-w-0 font-mono font-semibold break-words">
            <RunId id={id} />
          </span>
          <span class="flex shrink-0 items-center gap-2">
            <Show when={isOpen()}>
              <Badge tone="neutral">Open</Badge>
            </Show>
            <StatusBadge info={info()} />
          </span>
        </span>
        <span class="break-words text-gray-700 dark:text-gray-300">
          <SafeText value={lines()[0]} />
        </span>
        <span class="break-words text-gray-700 dark:text-gray-300">
          <SafeText value={lines()[1]} />
        </span>
      </button>
    </li>
  );
}

export function RunList(props: {
  group: Group;
  rows: Run[];
  selected: () => string | null;
  onOpen: (id: string) => void;
}) {
  let list: HTMLUListElement | undefined;
  const firstId = () => {
    const first = props.rows[0];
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
    <Show
      when={props.rows.length > 0}
      fallback={<StateCard tone="empty" heading={EMPTY_HEAD} body={EMPTY_BODY} />}
    >
      <ul
        ref={list}
        aria-label="Run list"
        onKeyDown={onKey}
        class="max-h-[50vh] space-y-2.5 overflow-y-auto p-1"
      >
        {/* scan-ok: the child is a function of one row; its text goes through SafeText */}
        <For each={props.rows}>{(row) => <Row group={props.group} row={row} selected={props.selected} stop={stop} onOpen={props.onOpen} />}</For>
      </ul>
    </Show>
  );
}
