// The owner mark dialog of the web console (ADR 0045 D2 and D4; ADR 0040 D2, ADR 0041 D5). A Kobalte AlertDialog
// with a note field and the mark buttons. No is first and has the focus, so Enter at once sends nothing. Escape,
// the overlay and No cancel with no request. A busy flag makes a double Enter send one request. A failure other
// than item_changed keeps the dialog open with its fixed text. Every text goes through SafeText.
// The keyboard cases for the Playwright spec (e2e/marks.spec.ts):
// - open: the title, the fixed line, the note field and the buttons show; No has the focus;
// - Enter on No sends no request; Escape and the overlay send no request, and focus returns to the opener;
// - Tab and Shift+Tab stay inside the dialog; Tab then Enter on the approve button sends one request;
// - a double Enter sends one request; a note of 201 characters cannot be typed (maxLength);
// - a note_refused reply shows its fixed text and keeps the dialog open; item_changed closes it (the screen rereads).
import * as AlertDialog from "@kobalte/core/alert-dialog";
import { createSignal, For, Show } from "solid-js";
import {
  checkNote,
  MARK_APPROVE_LABEL,
  MARK_DIALOG_TITLE,
  MARK_FIXED_LINE,
  MARK_NO_HASH_TEXT,
  MARK_NO_LABEL,
  MARK_NOTE_LABEL,
  MARK_NOTE_MAX,
  MARK_REJECT_LABEL,
  MARK_WITHDRAW_LABEL,
  markChoices,
  markRequest,
  type DecisionRequest,
  type FindingItem,
  type MarkChoice,
  type OwnerMark,
} from "console-client-core";
import type { MarkOutcome } from "./commands";
import { SafeText } from "./safe";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
// The panel colours in light and dark mode. Text inherits the page colour, so the panel sets its own pair.
const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";
const BUTTON = `rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const CHOICE_LABEL: Record<MarkChoice, string> = {
  approved: MARK_APPROVE_LABEL,
  rejected: MARK_REJECT_LABEL,
  withdrawn: MARK_WITHDRAW_LABEL,
};

export interface MarkDialogProps {
  /** The row to mark, or null while the dialog is closed. The screen owns this value. */
  item: FindingItem | null;
  /** Saves one mark. The screen calls commands.saveMark. */
  save: (body: DecisionRequest) => Promise<MarkOutcome>;
  /** Called once with the saved mark. The screen closes this dialog and changes the row. */
  onSaved: (id: string, mark: OwnerMark) => void;
  /** Called once when the server says the item changed. The screen closes this dialog and reads the list again. */
  onChanged: (text: string) => void;
  /** Called once when No, Escape or the overlay closes the dialog. No request was sent. */
  onCancel: () => void;
}

export function MarkDialog(props: MarkDialogProps) {
  let cancel: HTMLButtonElement | undefined;
  // The control that had the focus when the dialog opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;
  const [note, setNote] = createSignal("");
  // The fixed text of a refused note or a failed save. It is shown in the dialog; the dialog stays open.
  const [problem, setProblem] = createSignal("");
  // True while one save is in flight. A second Enter then sends nothing.
  let busy = false;

  const choices = (): MarkChoice[] => (props.item === null ? [] : markChoices(props.item));

  async function send(choice: MarkChoice): Promise<void> {
    const item = props.item;
    if (item === null || busy) return;
    const text = note();
    const refused = checkNote(text);
    if (refused !== null) {
      setProblem(refused);
      return;
    }
    let body: DecisionRequest;
    try {
      body = markRequest(item, choice, text);
    } catch {
      setProblem(MARK_NO_HASH_TEXT);
      return;
    }
    busy = true;
    const outcome = await props.save(body);
    busy = false;
    if (outcome.ok) props.onSaved(item.id, outcome.mark);
    else if (outcome.changed) props.onChanged(outcome.text);
    else setProblem(outcome.text);
  }

  return (
    <AlertDialog.Root
      open={props.item !== null}
      onOpenChange={(next) => {
        if (!next) props.onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay class="fixed inset-0 bg-black/50" />
        <AlertDialog.Content
          class={`fixed left-1/2 top-1/2 flex w-[min(90vw,28rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded border p-4 ${SURFACE}`}
          onOpenAutoFocus={(event) => {
            // The default answer is No, so No gets the focus. The note and the problem start empty.
            opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setNote("");
            setProblem("");
            busy = false;
            event.preventDefault();
            cancel?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener?.focus();
          }}
        >
          <AlertDialog.Title class="text-lg font-semibold">
            <SafeText value={MARK_DIALOG_TITLE} />
          </AlertDialog.Title>
          <AlertDialog.Description class="text-sm">
            <SafeText value={MARK_FIXED_LINE} />
          </AlertDialog.Description>
          <label class="flex flex-col gap-1 text-sm" for="mark-note">
            <SafeText value={MARK_NOTE_LABEL} />
          </label>
          <input
            id="mark-note"
            type="text"
            maxLength={MARK_NOTE_MAX}
            autocomplete="off"
            value={note()}
            onInput={(event) => setNote(event.currentTarget.value)}
            class={`rounded border bg-transparent px-2 py-1 ${FOCUS}`}
          />
          <Show when={problem() !== ""}>
            <SafeText value={problem()} />
          </Show>
          <div class="flex flex-wrap gap-2">
            {/* scan-ok: the accessible name is the fixed "No" as a literal, as in dialog.tsx; Kobalte would name it "Dismiss" */}
            <AlertDialog.CloseButton ref={(el) => (cancel = el)} aria-label="No" class={BUTTON}>
              <SafeText value={MARK_NO_LABEL} />
            </AlertDialog.CloseButton>
            {/* scan-ok: a function of the choices; each label is a fixed text from mark-text.ts */}
            <For each={choices()}>{(choice) => (
              <button type="button" class={BUTTON} onClick={() => void send(choice)}>
                <SafeText value={CHOICE_LABEL[choice]} />
              </button>
            )}</For>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
