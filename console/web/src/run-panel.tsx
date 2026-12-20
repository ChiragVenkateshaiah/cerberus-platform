// The run panel of the web console (card 21.20n, slice 2; ADR 0040 D2, ADR 0041 D5). A read-only Kobalte
// Dialog with the step count, two filters (status and stop reason, the same as the terminal client) and the
// List of the steps. Each row is one line of data text, shown through the List and SafeText. The list has
// the focus when the panel opens. Up, Down, Home and End move the mark; Escape closes the panel.
// The keyboard cases for the Playwright spec (e2e/run-view.spec.ts):
// - open: the title, the count and the first step show, and the list has the focus;
// - ArrowUp, ArrowDown, Home and End move the mark in the list, and stop at both ends;
// - a status or stop reason filter narrows the rows, and a filter with no match shows the fixed text;
// - Escape closes the panel, and focus returns to the opener;
// - a hostile step name shows ESC and markup as text, and no script runs.
import * as Dialog from "@kobalte/core/dialog";
import { createSignal, For, Show } from "solid-js";
import {
  RUN_ANY_TEXT,
  RUN_EMPTY_TEXT,
  RUN_NO_MATCH_TEXT,
  RUN_STATUSES,
  RUN_STOP_REASONS,
  runHeader,
  runLine,
  runTimeline,
  type RunStatus,
  type RunStopReason,
  type RunView,
} from "console-client-core";
import { SafeText } from "./safe";
import { List } from "./list";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";
const SELECT = `rounded border px-2 py-1 ${FOCUS}`;

export interface RunPanelProps {
  /** The run of the open session, or null while the panel is closed. The screen owns this value. */
  view: RunView | null;
  /** Called once when the panel closes (Escape, Close or the overlay). */
  onClose: () => void;
}

export function RunPanel(props: RunPanelProps) {
  // The control that had the focus when the panel opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;
  const [status, setStatus] = createSignal<RunStatus | undefined>(undefined);
  const [stopReason, setStopReason] = createSignal<RunStopReason | undefined>(undefined);

  return (
    <Dialog.Root
      open={props.view !== null}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="fixed inset-0 bg-black/50" />
        <Dialog.Content
          class={`fixed left-1/2 top-1/2 flex max-h-[85dvh] w-[min(90vw,44rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded border p-4 ${SURFACE}`}
          onOpenAutoFocus={(event) => {
            // The list takes the focus on mount (autoFocus), so the arrow keys move the mark at once.
            opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener?.focus();
          }}
        >
          <Show when={props.view}>
            {/* scan-ok: the child is a function of the view; every text in it goes through SafeText or a fixed label */}
            {(view) => {
              // The rows of the current filters. A new filter remounts the list, so the mark starts at its first row.
              const rows = () => runTimeline(view().steps, { status: status(), stopReason: stopReason() }).map((s) => runLine(s));
              const key = () => `${status() ?? ""}|${stopReason() ?? ""}`;
              return (
                <>
                  <Dialog.Title id="run-title" class="text-lg font-semibold">
                    Run
                  </Dialog.Title>
                  <Dialog.Description class="text-sm">
                    Read only. Arrow keys move the mark. The filters narrow the steps. Escape closes this list.
                  </Dialog.Description>
                  <SafeText value={runHeader(view())} />
                  <div class="flex flex-wrap gap-2">
                    <label class="flex items-center gap-1 text-sm">
                      Status
                      {/* scan-ok: a fixed label */}
                      <select
                        aria-label="Status filter"
                        value={status() ?? ""}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setStatus(RUN_STATUSES.find((item) => item === value));
                        }}
                        class={SELECT}
                      >
                        {/* scan-ok: the text of the unset filter is a fixed label */}
                        <option value="">{RUN_ANY_TEXT}</option>
                        {/* scan-ok: each option is a fixed value of the registry */}
                        <For each={RUN_STATUSES}>{(value) => <option value={value}>{value}</option>}</For>
                      </select>
                    </label>
                    <label class="flex items-center gap-1 text-sm">
                      Stop reason
                      <select
                        aria-label="Stop reason filter"
                        value={stopReason() ?? ""}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setStopReason(RUN_STOP_REASONS.find((item) => item === value));
                        }}
                        class={SELECT}
                      >
                        {/* scan-ok: the text of the unset filter is a fixed label */}
                        <option value="">{RUN_ANY_TEXT}</option>
                        {/* scan-ok: each option is a fixed value of the registry */}
                        <For each={RUN_STOP_REASONS}>{(value) => <option value={value}>{value}</option>}</For>
                      </select>
                    </label>
                  </div>
                  <div class="min-h-0 overflow-y-auto">
                    <For each={[key()]}>
                      {/* scan-ok: a new filter makes a new list; each row goes through SafeText in List */}
                      {() => (
                        <List
                          rows={rows()}
                          labelledBy="run-title"
                          autoFocus
                          emptyText={view().steps.length === 0 ? RUN_EMPTY_TEXT : RUN_NO_MATCH_TEXT}
                          onSelect={() => {}}
                          onClose={() => props.onClose()}
                        />
                      )}
                    </For>
                  </div>
                  <div class="flex gap-2">
                    <Dialog.CloseButton
                      aria-label="Close"
                      class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
                    >
                      Close
                    </Dialog.CloseButton>
                  </div>
                </>
              );
            }}
          </Show>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
