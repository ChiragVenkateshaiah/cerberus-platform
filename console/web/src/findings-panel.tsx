// The findings dialog of the web console (card 21.20r; ADR 0040 D2 and D6, ADR 0041 D5). A read-only Kobalte
// Dialog with the list of the findings and reviews. Each row is the status AS RECORDED, as text, through the List
// and SafeText. The dialog has no action that changes a finding. Up, Down, Home and End move the mark (the List).
// PageUp and PageDown move it PAGE_ROWS rows, and stop at both ends. Enter, or a click on a row, opens the detail
// of the row inside the dialog. Escape closes the detail first, then the dialog. Focus returns to the opener.
// The keyboard cases for the Playwright spec (e2e/findings.spec.ts):
// - open: the title, the header and the first row show, and the list has the focus;
// - ArrowUp, ArrowDown, Home, End, PageUp and PageDown move the mark, and stop at both ends;
// - Enter and a click open the detail; Escape closes the detail, the list comes back on the same row;
// - Escape with no detail closes the dialog, and focus returns to the opener;
// - a hostile title shows ESC and markup as text, and no script runs.
import * as Dialog from "@kobalte/core/dialog";
import { createEffect, createSignal, on, Show } from "solid-js";
import {
  FINDINGS_EMPTY_TEXT,
  FINDINGS_FAILED_TEXT,
  FINDINGS_HEADER,
  FINDINGS_LOADING_TEXT,
  findingDetail,
  findingLine,
  skippedText,
  truncatedText,
  type FindingItem,
} from "console-client-core";
import { SafeText } from "./safe";
import { List } from "./list";
import { PAGE_ROWS, pageTarget, type FindingsShown } from "./findings-logic";

const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
/** The most lines and characters of one detail on screen. The text past them is cut with "...". */
const DETAIL_LINES = 14;
const DETAIL_CHARS = 2048;

export interface FindingsPanelProps {
  /** What the dialog shows, or null while it is closed. The screen owns this value. */
  shown: FindingsShown | null;
  /** Called once when the dialog closes (Escape with no detail open, Close or the overlay). */
  onClose: () => void;
}

export function FindingsPanel(props: FindingsPanelProps) {
  // The control that had the focus when the dialog opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;
  let detailBox: HTMLDivElement | undefined;
  let contentEl: HTMLElement | undefined;
  // The marked row. It is kept across a detail, so the list comes back on the same row.
  const [mark, setMark] = createSignal(0);
  // The index of the row whose detail is open, or null while the list is shown.
  const [detail, setDetail] = createSignal<number | null>(null);

  // The detail takes the focus when it opens, so Escape and the keys reach the dialog from it. When it closes, the focus
  // goes back to the marked row, so the next Escape reaches the dialog (a focus outside the dialog does not close it).
  createEffect(
    on(detail, (index) => {
      if (index !== null) {
        detailBox?.focus();
        return;
      }
      requestAnimationFrame(() => {
        const row = contentEl?.querySelector<HTMLElement>(`[data-key="${mark()}"]`);
        if (row !== null && row !== undefined) row.focus();
        else contentEl?.focus();
      });
    }, { defer: true }),
  );

  // PageUp and PageDown run in the capture phase, so the list does not scroll or move on its own.
  function onKeyDownCapture(event: KeyboardEvent, count: number): void {
    if (event.key !== "PageUp" && event.key !== "PageDown") return;
    if (count === 0 || document.activeElement?.getAttribute("role") !== "option") return;
    event.preventDefault();
    event.stopPropagation();
    const next = pageTarget(mark(), event.key === "PageDown" ? PAGE_ROWS : -PAGE_ROWS, count);
    setMark(next);
    const target = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-key="${next}"]`);
    target?.focus();
  }

  return (
    <Dialog.Root
      open={props.shown !== null}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="fixed inset-0 bg-black/50" />
        <Dialog.Content
          class={`fixed left-1/2 top-1/2 flex max-h-[85dvh] w-[min(90vw,48rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded border p-4 ${SURFACE}`}
          // Escape with a detail open closes the detail only. With no detail, Kobalte closes the dialog.
          onEscapeKeyDown={(event) => {
            if (detail() !== null) {
              event.preventDefault();
              setDetail(null);
            }
          }}
          ref={(el) => {
            contentEl = el;
          }}
          onOpenAutoFocus={(event) => {
            opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setDetail(null);
            setMark(0);
            event.preventDefault();
            // The list takes the focus on mount (autoFocus). With no list (loading, failed or empty) the dialog takes it,
            // so the keys reach the dialog: a focus outside it does not close it with Escape.
            if (contentEl !== undefined && contentEl.querySelector('[role="listbox"]') === null) contentEl.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener?.focus();
          }}
        >
          <Show when={props.shown}>
            {/* scan-ok: the child is a function of the state; every text in it goes through SafeText or a fixed label */}
            {(shown) => {
              const list = () => {
                const state = shown();
                return state.state === "ready" ? state.list : null;
              };
              const items = (): FindingItem[] => list()?.items ?? [];
              const rows = () => items().map((item) => findingLine(item));
              const detailItem = (): FindingItem | undefined => {
                const index = detail();
                return index === null ? undefined : items()[index];
              };
              // Enter and a click open the detail of the row. With no row, nothing opens.
              const openDetail = (index: number): void => {
                if (index < 0 || index >= items().length) return;
                setMark(index);
                setDetail(index);
              };
              return (
                <div class="contents" ref={(el) => el.addEventListener("keydown", (event) => onKeyDownCapture(event, items().length), true)}>
                  <Dialog.Title id="findings-title" class="text-lg font-semibold">
                    Findings and reviews
                  </Dialog.Title>
                  <Dialog.Description class="text-sm">
                    Read only. Arrow keys move the mark. Enter opens the detail. Escape closes the detail, then this list.
                  </Dialog.Description>
                  <SafeText value={FINDINGS_HEADER} />
                  <Show when={shown().state === "loading"}>
                    <SafeText value={FINDINGS_LOADING_TEXT} />
                  </Show>
                  <Show when={shown().state === "failed"}>
                    <SafeText value={FINDINGS_FAILED_TEXT} />
                  </Show>
                  <Show when={list()}>
                    <Show when={(list()?.skipped ?? 0) > 0}>
                      <SafeText value={skippedText(list()?.skipped ?? 0)} />
                    </Show>
                    <Show when={list()?.truncated === true}>
                      <SafeText value={truncatedText(items().length, list()?.total ?? 0)} />
                    </Show>
                    <div class="min-h-0 overflow-y-auto">
                      <Show
                        when={detailItem()}
                        fallback={
                          <List
                            rows={rows()}
                            labelledBy="findings-title"
                            autoFocus
                            emptyText={FINDINGS_EMPTY_TEXT}
                            mark={mark()}
                            onMark={setMark}
                            onActivate={openDetail}
                            onSelect={openDetail}
                            onClose={() => props.onClose()}
                          />
                        }
                      >
                        {/* scan-ok: the child is a function of the item; its text goes through SafeText */}
                        {(item) => (
                          <div ref={detailBox} tabIndex={-1} class={`min-h-0 overflow-y-auto rounded ${FOCUS}`}>
                            <SafeText value={findingDetail(item()).join("\n")} maxLines={DETAIL_LINES} maxChars={DETAIL_CHARS} />
                          </div>
                        )}
                      </Show>
                    </div>
                  </Show>
                  <div class="flex gap-2">
                    <Dialog.CloseButton
                      aria-label="Close"
                      class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`}
                    >
                      Close
                    </Dialog.CloseButton>
                  </div>
                </div>
              );
            }}
          </Show>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
