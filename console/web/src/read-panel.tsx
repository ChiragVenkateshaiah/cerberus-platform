// The read-only dialog of the web console (card 21.20s, PR 2). A Kobalte Dialog with a title, a fixed header, fixed or
// data lines, and the rows of a List. The tool policy (policy-panel.tsx) and the house rules (rules-panel.tsx) use it.
// Each row is data text, through the List and SafeText. Up, Down, Home and End move the mark (the List). PageUp and
// PageDown move it PAGE_ROWS rows, and stop at both ends. Enter does nothing. Escape closes the dialog, and focus returns
// to the opener. The dialog has no action that changes anything: its only button is Close.
// The keyboard cases for the Playwright specs (e2e/policy.spec.ts, e2e/rules.spec.ts):
// - open: the title, the header and the first row show, and the list has the focus;
// - ArrowUp, ArrowDown, Home, End, PageUp and PageDown move the mark, and stop at both ends;
// - Escape closes the dialog, and focus returns to the opener;
// - Tab stays inside the dialog.
import * as Dialog from "@kobalte/core/dialog";
import { createSignal, For, Show } from "solid-js";
import { SafeText } from "./safe";
import { List } from "./list";
import { PAGE_ROWS, pageTarget } from "./findings-logic";
import type { ReadShown } from "./read-logic";

const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

export interface ReadPanelProps {
  /** What the dialog shows, or null while it is closed. The screen owns this value. */
  shown: ReadShown | null;
  /** The fixed title, and the id that the title and the list name use. */
  heading: string;
  titleId: string;
  /** The fixed line under the title. It shows in every state. */
  header: string;
  /** Called once when the dialog closes (Escape, Close or the overlay). */
  onClose: () => void;
}

export function ReadPanel(props: ReadPanelProps) {
  // The control that had the focus when the dialog opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;
  let contentEl: HTMLElement | undefined;
  // The marked row. It starts at the first row each time the dialog opens.
  const [mark, setMark] = createSignal(0);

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
          ref={(el) => {
            contentEl = el;
          }}
          onOpenAutoFocus={(event) => {
            opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setMark(0);
            event.preventDefault();
            // The list takes the focus on mount (autoFocus). While the read is pending or failed there is no list,
            // so the dialog takes it, and the keys reach the dialog: a focus outside it does not close it with Escape.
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
              const ready = (): boolean => shown().state === "ready";
              const rows = (): string[] => {
                const current = shown();
                return current.state === "ready" ? current.rows : [];
              };
              const lines = (): string[] => {
                const current = shown();
                return current.state === "ready" ? current.lines : [];
              };
              // The loading or the failed text. It is empty when the read is done.
              const text = (): string => {
                const current = shown();
                return current.state === "ready" ? "" : current.text;
              };
              return (
                <div
                  class="contents"
                  ref={(el) => {
                    el.addEventListener("keydown", (event) => onKeyDownCapture(event, rows().length), true);
                  }}
                >
                  <Dialog.Title id={props.titleId} class="text-lg font-semibold">
                    <SafeText value={props.heading} />
                  </Dialog.Title>
                  <Dialog.Description class="text-sm">Read only. Arrow keys move the mark. Escape closes this list.</Dialog.Description>
                  <SafeText value={props.header} />
                  <Show when={!ready()}>
                    <SafeText value={text()} />
                  </Show>
                  <Show when={ready()}>
                    {/* scan-ok: each line is data text, shown through SafeText */}
                    <For each={lines()}>{(line) => <SafeText value={line} />}</For>
                    <div class="min-h-0 overflow-y-auto">
                      <List
                        rows={rows()}
                        labelledBy={props.titleId}
                        autoFocus
                        mark={mark()}
                        onMark={setMark}
                        onSelect={() => undefined}
                        onClose={() => props.onClose()}
                      />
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
