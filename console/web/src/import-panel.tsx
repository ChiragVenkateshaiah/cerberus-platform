// The import dialog of the web console (card 21.20r, web side). A read-only Kobalte Dialog: the user picks one export
// file, the browser reads it, and the shared parser checks it. A parsed file shows the banner, the header facts and
// its transcript through the same Timeline the live session uses. A refused file shows its fixed notice. The dialog
// has no composer, no retry, no send and no request to the server. Escape closes it, and focus returns to the opener.
// The keyboard cases for the Playwright spec (e2e/import.spec.ts):
// - open: the title shows and the file input has the focus;
// - Tab and Shift+Tab stay inside the dialog;
// - Escape closes the dialog, and focus returns to the opener;
// - typing and paste do not reach the composer while the dialog is open;
// - a valid file shows the banner and its transcript; a hostile file shows its fixed notice only.
import * as Dialog from "@kobalte/core/dialog";
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import { IMPORT_BANNER } from "console-client-core";
import { SafeText } from "./safe";
import { Timeline } from "./timeline";
import { createToolView } from "./tool-view";
import {
  IMPORT_EMPTY_TEXT,
  IMPORT_PICK_TEXT,
  IMPORT_READING_TEXT,
  importCutText,
  importHeaderLines,
  importState,
  readImportFile,
  type ImportShown,
} from "./import-logic";

const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

export interface ImportPanelProps {
  /** True while the dialog is shown. The screen owns this value. */
  open: boolean;
  /** Called once when the dialog closes (Escape, Close or the overlay). */
  onClose: () => void;
}

export function ImportPanel(props: ImportPanelProps) {
  // The control that had the focus when the dialog opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;
  let picker: HTMLInputElement | undefined;
  const [shown, setShown] = createSignal<ImportShown>({ state: "empty" });
  // True while the picked file is read and parsed. The loading text shows then.
  const [reading, setReading] = createSignal(false);
  // The tool blocks of the file: each one opens or folds like a live block.
  const tools = createToolView();
  // Each pick takes a new id, and so does a close. A read that ends after either is dropped.
  let pick = 0;

  // A closed dialog starts again with nothing picked, so the file of one open is never shown at the next.
  createEffect(on(() => props.open, (open) => resetOnClose(open), { defer: true }));

  function resetOnClose(open: boolean): void {
    if (open) return;
    pick += 1;
    setShown({ state: "empty" });
    setReading(false);
    if (picker !== undefined) picker.value = "";
  }

  async function onPick(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (file === undefined) return;
    const id = ++pick;
    setReading(true);
    const result = await readImportFile(file);
    if (id !== pick) return;
    setReading(false);
    setShown(result.ok ? { state: "ready", view: result.view } : { state: "refused", notice: result.notice });
  }

  const view = () => {
    const current = shown();
    return current.state === "ready" ? current.view : null;
  };
  const refusal = () => {
    const current = shown();
    return current.state === "refused" ? current.notice : "";
  };
  const state = createMemo(() => {
    const current = view();
    return current === null ? null : importState(current);
  });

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
          class={`fixed left-1/2 top-1/2 flex max-h-[85dvh] w-[min(90vw,48rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded border p-4 ${SURFACE}`}
          onOpenAutoFocus={(event) => {
            // The file input takes the focus, so the keys act on the picker first.
            opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            event.preventDefault();
            picker?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener?.focus();
          }}
        >
          <Dialog.Title class="text-lg font-semibold">Import a session file</Dialog.Title>
          <Dialog.Description class="text-sm">Read only. The file stays in this page and is not sent. Escape closes this dialog.</Dialog.Description>
          <label class="flex flex-col gap-1 text-sm">
            <span>Export file</span>
            <input
              ref={(el) => (picker = el)}
              type="file"
              accept=".txt,text/plain"
              onChange={(event) => void onPick(event.currentTarget)}
              class={`rounded border px-2 py-1 ${FOCUS}`}
            />
          </label>
          <Show when={reading()}>
            <p role="status" class="text-sm">
              <SafeText value={IMPORT_READING_TEXT} />
            </p>
          </Show>
          <Show when={shown().state === "empty" && !reading()}>
            <SafeText value={IMPORT_PICK_TEXT} />
          </Show>
          <Show when={shown().state === "refused"}>
            <p role="status" class="text-sm font-medium text-red-700 dark:text-red-400">
              <SafeText value={refusal()} />
            </p>
          </Show>
          <Show when={view()}>
            {/* scan-ok: the child is the parsed view of the picked file; every text in it goes through SafeText */}
            {(current) => (
              <div class="flex min-h-0 flex-1 flex-col gap-2">
                <p role="note" class="rounded border-2 border-amber-600 px-3 py-2 text-center font-bold text-amber-800 dark:text-amber-300">
                  <SafeText value={IMPORT_BANNER} />
                </p>
                {/* scan-ok: each header line is a fixed label or a file fact; it goes through SafeText */}
                <For each={importHeaderLines(current())}>{(line) => <SafeText value={line} />}</For>
                <Show when={current().items.length > 0} fallback={<SafeText value={IMPORT_EMPTY_TEXT} />}>
                  <div class="flex h-[50dvh] min-h-0 flex-col">
                    {/* scan-ok: the child is the timeline of the file; every text in it goes through SafeText in Timeline */}
                    <Show when={state()}>{(entries) => <Timeline state={entries()} tools={tools} />}</Show>
                  </div>
                </Show>
                <Show when={current().cut}>
                  {/* scan-ok: the child is the cut note of this file; its text is built in import-logic and goes through SafeText */}
                  {(cut) => <SafeText value={importCutText(cut())} />}
                </Show>
              </div>
            )}
          </Show>
          <div class="flex gap-2">
            <Dialog.CloseButton aria-label="Close" class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`}>
              Close
            </Dialog.CloseButton>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
