// The compare panel of the web console (card 21.20j, slice D; ADR 0040 D2, ADR 0040 D6). A read-only Kobalte
// Dialog with the summary, a "Changes only" toggle, the timing and cost lines, and the List of the index-aligned
// rows of two recorded runs. Each row is one line of data text, shown through the List and SafeText.
// The keys: Up, Down, Home and End move the mark (the List). PageUp and PageDown move it PAGE_ROWS rows, and
// stop at both ends. "d" toggles the changes filter, as the button does. Escape closes; focus returns to the opener.
// The keyboard cases for the Playwright spec (e2e/compare.spec.ts):
// - open: the title, the summary and the first row show, and the list has the focus;
// - ArrowUp, ArrowDown, Home and End move the mark, and stop at both ends;
// - PageDown and PageUp move the mark PAGE_ROWS rows, and clamp at both ends;
// - "d" and the button toggle the changes filter, aria-pressed follows, and the mark starts at the first row;
// - Escape closes the panel, and focus returns to the composer;
// - a hostile step name shows ESC and markup as text, and no script runs.
import * as Dialog from "@kobalte/core/dialog";
import { createSignal, For, Show } from "solid-js";
import type { CompareResult } from "console-client-core";
import { SafeText } from "./safe";
import { List } from "./list";

export const CHANGES_TEXT = "Changes only (d)";
export const NO_CHANGES_TEXT = "No row has a change.";
export const EMPTY_COMPARE_TEXT = "Neither run has steps.";
export const CUT_TEXT = "Part of a run is cut. Only the listed steps are compared.";
export const LEFT_ONLY_TEXT = "only in the first run";
export const RIGHT_ONLY_TEXT = "only in the second run";
export const SAME_TEXT = "same";
/** The rows that PageUp and PageDown move the mark by. */
export const PAGE_ROWS = 10;

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";
const BUTTON = `rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`;

type CompareRowView = CompareResult["rows"][number];

/** One row as text: its number, then "same", a one-sided note, or the changed fields with both values. */
export function compareLine(row: CompareRowView): string {
  const number = String(row.index + 1);
  if (row.side === "left_only") return `${number} ${LEFT_ONLY_TEXT}`;
  if (row.side === "right_only") return `${number} ${RIGHT_ONLY_TEXT}`;
  if (row.changes.length === 0) return `${number} ${SAME_TEXT}`;
  return `${number} ${row.changes.map((change) => `${change.field} ${change.left} -> ${change.right}`).join("; ")}`;
}

/** True for a row that is one-sided or has a changed field. */
function hasChange(row: CompareRowView): boolean {
  return row.side !== "both" || row.changes.length > 0;
}

/** The rows of the current filter, in order. */
function shownRows(result: CompareResult, changesOnly: boolean): CompareRowView[] {
  return changesOnly ? result.rows.filter(hasChange) : result.rows;
}

/** Moves the focus PAGE_ROWS rows up or down from the focused row, clamped. Only a focused row is moved. */
function pageMove(event: KeyboardEvent, count: number): void {
  const delta = event.key === "PageDown" ? PAGE_ROWS : -PAGE_ROWS;
  const focused = document.activeElement;
  const current = focused instanceof HTMLElement ? focused.dataset.key : undefined;
  if (current === undefined || count === 0) return;
  event.preventDefault();
  event.stopPropagation();
  const next = Math.min(Math.max(Number(current) + delta, 0), count - 1);
  const target = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-key="${next}"]`);
  // Focus moves the Kobalte focused key. A click selects the row, as a key press of the list does (the list
  // selects on focus only for its own arrow keys).
  target?.focus();
  target?.click();
}

export interface ComparePanelProps {
  /** The compare of two runs, or null while the panel is closed. The screen owns this value. */
  result: CompareResult | null;
  /** Called once when the panel closes (Escape, Close or the overlay). */
  onClose: () => void;
}

export function ComparePanel(props: ComparePanelProps) {
  // The control that had the focus when the panel opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;
  const [changesOnly, setChangesOnly] = createSignal(false);
  const count = () => (props.result === null ? 0 : shownRows(props.result, changesOnly()).length);

  // The "d" key and the PageUp and PageDown keys run in the capture phase, so the list does not see them.
  function onKeyDownCapture(event: KeyboardEvent): void {
    if (event.key === "PageUp" || event.key === "PageDown") {
      pageMove(event, count());
    } else if (event.key === "d" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      setChangesOnly(!changesOnly());
    }
  }

  return (
    <Dialog.Root
      open={props.result !== null}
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
          {/* scan-ok: a wrapper with no text; display: contents keeps the flex layout, and its capture listener runs before the list sees a key */}
          <div class="contents" ref={(el) => el.addEventListener("keydown", onKeyDownCapture, true)}>
            <Show when={props.result}>
              {/* scan-ok: the child is a function of the result; every text in it goes through SafeText or a fixed label */}
              {(result) => {
                // The rows of the current filter. A new filter remounts the list, so the mark starts at its first row.
                const rows = () => shownRows(result(), changesOnly()).map((row) => compareLine(row));
                const key = () => String(changesOnly());
                const emptyText = () => (result().rows.length === 0 ? EMPTY_COMPARE_TEXT : NO_CHANGES_TEXT);
                return (
                  <>
                    <Dialog.Title id="compare-title" class="text-lg font-semibold">
                      Compare
                    </Dialog.Title>
                    <Dialog.Description class="text-sm">
                      Read only. Arrow keys move the mark. Changes only shows the rows with a change. Escape closes this list.
                    </Dialog.Description>
                    <SafeText value={result().summary} />
                    <div class="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-pressed={changesOnly()}
                        class={BUTTON}
                        onClick={() => setChangesOnly(!changesOnly())}
                      >
                        {/* scan-ok: a fixed label */}
                      {CHANGES_TEXT}
                      </button>
                    </div>
                    <p class="text-sm">
                      <SafeText value={result().timing} />
                    </p>
                    <p class="text-sm">
                      <SafeText value={result().cost} />
                    </p>
                    <Show when={result().truncated}>
                      {/* scan-ok: a fixed label */}
                    <p class="text-sm">{CUT_TEXT}</p>
                    </Show>
                    <div class="min-h-0 overflow-y-auto">
                      <For each={[key()]}>
                        {/* scan-ok: a new filter makes a new list; each row goes through SafeText in List */}
                        {() => (
                          <List
                            rows={rows()}
                            labelledBy="compare-title"
                            autoFocus
                            emptyText={emptyText()}
                            onSelect={() => {}}
                            onClose={() => props.onClose()}
                          />
                        )}
                      </For>
                    </div>
                    <div class="flex gap-2">
                      <Dialog.CloseButton
                        aria-label="Close"
                        class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`}
                      >
                        Close
                      </Dialog.CloseButton>
                    </div>
                  </>
                );
              }}
            </Show>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
