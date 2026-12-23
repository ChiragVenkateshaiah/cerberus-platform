// The findings dialog of the web console (card 21.20r; ADR 0040 D2 and D6, ADR 0041 D5; ADR 0045 D5 for the marks).
// A read-only Kobalte Dialog with the list of the findings and reviews. Each row is the status AS RECORDED, as text, through
// the List and SafeText. Up, Down, Home and End move the mark (the List). PageUp and PageDown move it PAGE_ROWS rows, and
// stop at both ends. Enter, or a click on a row, opens the detail of the row inside the dialog. Escape closes the detail
// first, then the dialog. Focus returns to the opener.
// With the decision log on (ADR 0045), the key m on a row, or the "Mark..." button of the detail, opens the mark dialog.
// A saved mark changes only its row (applyMark), with no reread. A mark that the server refuses as changed reads the list again.
// The keyboard cases for the Playwright spec (e2e/findings.spec.ts):
// - open: the title, the header and the first row show, and the list has the focus;
// - ArrowUp, ArrowDown, Home, End, PageUp and PageDown move the mark, and stop at both ends;
// - Enter and a click open the detail; Escape closes the detail, the list comes back on the same row;
// - Escape with no detail closes the dialog, and focus returns to the opener;
// - a hostile title shows ESC and markup as text, and no script runs.
// The mark cases are in e2e/marks.spec.ts.
import * as Dialog from "@kobalte/core/dialog";
import { createEffect, createSignal, on, Show } from "solid-js";
import {
  FINDINGS_EMPTY_TEXT,
  FINDINGS_FAILED_TEXT,
  FINDINGS_HEADER,
  FINDINGS_LOADING_TEXT,
  findingDetail,
  findingLine,
  markScopeLabel,
  MARK_IGNORED_TEXT,
  MARK_NO_HASH_TEXT,
  MARK_OPEN_LABEL,
  MARK_SAVED_TEXT,
  marksEnabled,
  marksIgnored,
  skippedText,
  truncatedText,
  type DecisionRequest,
  type FindingItem,
  type OwnerMark,
} from "console-client-core";
import type { MarkOutcome } from "./commands";
import { MarkDialog } from "./mark-dialog";
import { SafeText } from "./safe";
import { List } from "./list";
import { PAGE_ROWS, pageTarget, type FindingsShown } from "./findings-logic";

const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const BUTTON = `rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
/** The most lines and characters of one detail on screen. The text past them is cut with "...". */
const DETAIL_LINES = 14;
const DETAIL_CHARS = 2048;

export interface FindingsPanelProps {
  /** What the dialog shows, or null while it is closed. The screen owns this value. */
  shown: FindingsShown | null;
  /** Called once when the dialog closes (Escape with no detail open, Close or the overlay). */
  onClose: () => void;
  /** Saves one owner mark (commands.saveMark). */
  save: (body: DecisionRequest) => Promise<MarkOutcome>;
  /** Called with the saved mark of one row. The screen replaces that row (applyMark); no reread. */
  onMarked: (id: string, mark: OwnerMark) => void;
  /** Called when the server says the item changed. The screen reads the list again. */
  onReread: () => void;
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
  // The row whose mark dialog is open, or null while it is closed.
  const [target, setTarget] = createSignal<FindingItem | null>(null);
  // The fixed text of the last mark result: saved, changed or failed.
  const [notice, setNotice] = createSignal("");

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

  function openMark(item: FindingItem): void {
    setNotice("");
    setTarget(item);
  }

  // After a save the row or the detail may be drawn again, so the focus goes back to the marked place on the next frame.
  function focusAfterMark(): void {
    requestAnimationFrame(() => {
      if (detail() !== null) {
        detailBox?.focus();
        return;
      }
      const row = contentEl?.querySelector<HTMLElement>(`[data-key="${mark()}"]`);
      if (row !== null && row !== undefined) row.focus();
      else contentEl?.focus();
    });
  }

  function saved(id: string, owner: OwnerMark): void {
    setTarget(null);
    props.onMarked(id, owner);
    setNotice(MARK_SAVED_TEXT);
    focusAfterMark();
  }

  // The server said the item changed: the fixed text is shown, and the list is read again.
  function changed(text: string): void {
    setTarget(null);
    setNotice(text);
    setDetail(null);
    props.onReread();
  }

  return (
    <>
    <Dialog.Root
      open={props.shown !== null}
      // While the mark dialog is open, this dialog does not trap the focus, and an outside focus or click does not close it.
      modal={target() === null}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="fixed inset-0 bg-black/50" />
        <Dialog.Content
          class={`fixed left-1/2 top-1/2 flex max-h-[85dvh] w-[min(90vw,48rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded border p-4 ${SURFACE}`}
          // Escape with a detail open closes the detail only. With no detail, Kobalte closes the dialog.
          onFocusOutside={(event) => {
            if (target() !== null) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (target() !== null) event.preventDefault();
          }}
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
            setNotice("");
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
              // The marks are on: the decision log is in use and usable (ADR 0045 D5).
              const marking = (): boolean => {
                const current = list();
                return current !== null && marksEnabled(current);
              };
              const ignored = (): boolean => {
                const current = list();
                return current !== null && marksIgnored(current);
              };
              // A row can be marked when the marks are on and the row has its hash (ADR 0045 D3).
              const markable = (item: FindingItem | undefined): FindingItem | undefined =>
                marking() && item?.item_sha256 !== undefined ? item : undefined;
              // The key m opens the mark dialog of the marked row. The key is taken here, so the list does not run its typeahead.
              const onMarkKey = (event: KeyboardEvent): void => {
                if (event.key !== "m" || document.activeElement?.getAttribute("role") !== "option") return;
                const row = markable(items()[mark()]);
                if (row === undefined) return;
                event.preventDefault();
                event.stopPropagation();
                openMark(row);
              };
              return (
                <div
                  class="contents"
                  ref={(el) => {
                    el.addEventListener("keydown", (event) => onKeyDownCapture(event, items().length), true);
                    el.addEventListener("keydown", onMarkKey, true);
                  }}
                >
                  <Dialog.Title id="findings-title" class="text-lg font-semibold">
                    Findings and reviews
                  </Dialog.Title>
                  <Dialog.Description class="text-sm">
                    Read only. Arrow keys move the mark. Enter opens the detail. Escape closes the detail, then this list.
                  </Dialog.Description>
                  <SafeText value={FINDINGS_HEADER} />
                  <Show when={list()?.decisions === true}>
                    <SafeText value={markScopeLabel(list()?.scope ?? "cerberus")} />
                  </Show>
                  <Show when={notice() !== ""}>
                    <SafeText value={notice()} />
                  </Show>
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
                    <Show when={ignored()}>
                      <SafeText value={MARK_IGNORED_TEXT} />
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
                            <Show when={marking() && item().item_sha256 === undefined}>
                              <SafeText value={MARK_NO_HASH_TEXT} />
                            </Show>
                            <Show when={markable(item())}>
                              <div class="pt-2">
                                <button type="button" class={BUTTON} onClick={() => openMark(item())}>
                                  <SafeText value={MARK_OPEN_LABEL} />
                                </button>
                              </div>
                            </Show>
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
    {/* scan-ok: the mark dialog is a sibling of the findings dialog, so the two focus traps do not nest */}
    <MarkDialog
      item={target()}
      save={props.save}
      onSaved={saved}
      onChanged={changed}
      onCancel={() => setTarget(null)}
    />
    </>
  );
}
