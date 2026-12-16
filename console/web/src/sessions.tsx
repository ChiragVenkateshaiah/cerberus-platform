// The sessions panel of the web console (ADR 0040 D2, ADR 0041 D3). A Kobalte Dialog with the List of the
// stored sessions. Enter opens the marked session (the screen opens it and closes the panel). Escape and
// Close close the panel without a request. The rows are data text, shown through the List and SafeText.
// The keyboard cases for the Playwright spec (e2e/keyboard.spec.ts):
// - open: the title shows, the first row is marked, and the list has the focus;
// - ArrowUp, ArrowDown, Home and End move the mark, and stop at both ends;
// - Enter opens the marked session and closes the panel;
// - Escape closes the panel, and focus returns to the opener;
// - typing and paste do not reach the composer;
// - a hostile session row shows ESC and markup as text.
import * as Dialog from "@kobalte/core/dialog";
import { List } from "./list";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";

export interface SessionsPanelProps {
  /** True while the panel is shown. The screen owns this value. */
  open: boolean;
  /** One row per stored session, in the order the server sends them. */
  rows: string[];
  /** Called with the index of the marked row when Enter is pressed. */
  onOpen: (index: number) => void;
  /** Called once when the panel closes (Escape, Close or the overlay). */
  onClose: () => void;
}

export function SessionsPanel(props: SessionsPanelProps) {
  // The control that had the focus when the panel opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;
  let close: HTMLButtonElement | undefined;
  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="fixed inset-0 bg-black/50" />
        <Dialog.Content
          class={`fixed left-1/2 top-1/2 flex max-h-[85dvh] w-[min(90vw,40rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded border p-4 ${SURFACE}`}
          onOpenAutoFocus={(event) => {
            // The list takes the focus (autoFocus), so the keys act on its rows. Kobalte would pick Close.
            event.preventDefault();
            opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            if (props.rows.length === 0) close?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener?.focus();
          }}
        >
          <Dialog.Title id="sessions-title" class="text-lg font-semibold">
            Sessions
          </Dialog.Title>
          <Dialog.Description class="text-sm">Enter opens the marked session. Escape closes this list.</Dialog.Description>
          <div class="min-h-0 overflow-y-auto">
            <List
              rows={props.rows}
              labelledBy="sessions-title"
              autoFocus
              onSelect={props.onOpen}
              onClose={props.onClose}
            />
          </div>
          <div class="flex gap-2">
            <Dialog.CloseButton ref={(el) => (close = el)} aria-label="Close" class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}>
              Close
            </Dialog.CloseButton>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
