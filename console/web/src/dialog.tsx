// The confirm dialog of the web console (ADR 0040 D2, ADR 0041 D5). It wraps Kobalte AlertDialog.
// The title and the body are data and go through SafeText. The buttons are fixed: No, then Yes.
// No has focus when the dialog opens, so the default answer is No. Escape, the overlay and No all
// count as a cancel. Focus returns to the opener when the dialog closes (Kobalte restores it).
// The keyboard cases for the Playwright spec (next task):
// - open: the dialog shows the title, the body and both buttons;
// - initial focus: No has focus, and Enter at once picks No and calls onCancel;
// - focus trap: Tab and Shift+Tab stay inside the dialog;
// - Escape: calls onCancel once and returns focus to the opener;
// - Enter on Yes (after Tab): calls onConfirm once; Enter on No calls onCancel only;
// - Yes calls onConfirm and does not call onCancel; the screen then closes the dialog;
// - the focus ring is visible on the focused button;
// - a hostile title and body show ESC and markup as text, and no script runs.
import * as AlertDialog from "@kobalte/core/alert-dialog";
import { SafeText } from "./safe";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
// The panel colours in light and dark mode. Text inherits the page colour, so the panel sets its own pair.
const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";

export interface ConfirmDialogProps {
  /** True while the dialog is shown. The screen owns this value. */
  open: boolean;
  /** The title. Data text, shown through SafeText. */
  heading: string;
  /** The body. Data text, shown through SafeText. */
  body: string;
  /** Called once when Yes is pressed. The screen closes the dialog. */
  onConfirm: () => void;
  /** Called once when No, Escape or the overlay closes the dialog. */
  onCancel: () => void;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  let cancel: HTMLButtonElement | undefined;
  // The control that had the focus when the dialog opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;
  return (
    <AlertDialog.Root
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay class="fixed inset-0 bg-black/50" />
        <AlertDialog.Content
          class={`fixed left-1/2 top-1/2 flex w-[min(90vw,28rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded border p-4 ${SURFACE}`}
          onOpenAutoFocus={(event) => {
            // The default focus is the first control. The default answer is No, so No gets the focus.
            opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            event.preventDefault();
            cancel?.focus();
          }}
          onCloseAutoFocus={(event) => {
            // Kobalte has no trigger here, so focus goes back to the control that opened the dialog.
            event.preventDefault();
            opener?.focus();
          }}
        >
          <AlertDialog.Title class="text-lg font-semibold">
            <SafeText value={props.heading} />
          </AlertDialog.Title>
          <AlertDialog.Description class="text-sm">
            <SafeText value={props.body} />
          </AlertDialog.Description>
          <div class="flex gap-2">
            <AlertDialog.CloseButton
              ref={(el) => (cancel = el)}
              aria-label="No"
              class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
            >
              No
            </AlertDialog.CloseButton>
            <button type="button" class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`} onClick={() => props.onConfirm()}>
              Yes
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
