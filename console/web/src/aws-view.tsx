// The AWS view panel of the web console (ADR 0040 D2, ADR 0041 D3). A read-only Kobalte Dialog with the text
// of one AWS read. The source word, recorded or live, is shown as text. The text is data: it goes through
// SafeText and is bounded. Close has the focus when the panel opens. Escape and the overlay close it.
// The keyboard cases for the Playwright spec (e2e/keyboard.spec.ts):
// - open: the title, the source word and the text show, and Close has the focus;
// - focus trap: Tab and Shift+Tab stay inside the panel;
// - ArrowUp and ArrowDown scroll the text one step; PageUp and PageDown scroll one page;
// - Home and End jump to the top and the bottom of the text;
// - Escape closes the panel, and focus returns to the opener;
// - typing and paste do not reach the composer.
import { Show } from "solid-js";
import * as Dialog from "@kobalte/core/dialog";
import { type AwsView, shownSource } from "console-client-core";
import { AWS_TITLE } from "./commands";
import { SafeText } from "./safe";

// Source: MAX_TOOL_CHARS = 16 * 1024 in console/cerberus_investigator/loop.py. The same bound as a tool result.
const VIEW_CHARS = 16 * 1024;
// A text of n characters has at most n + 1 lines, so this line limit never cuts a full text.
const VIEW_LINES = VIEW_CHARS + 1;
// The scroll step of one arrow key, in pixels. A layout choice, not a server limit.
const STEP_PX = 40;

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";

export interface AwsPanelProps {
  /** The view to show, or null while the panel is closed. The screen owns this value. */
  view: AwsView | null;
  /** Called once when the panel closes (Close, Escape or the overlay). */
  onClose: () => void;
}

export function AwsPanel(props: AwsPanelProps) {
  let region: HTMLDivElement | undefined;
  let close: HTMLButtonElement | undefined;
  // The control that had the focus when the panel opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;

  // Moves the text of the region. Each key scrolls, and the default page scroll does not run.
  function onKeyDown(event: KeyboardEvent): void {
    const el = region;
    if (!el) return;
    switch (event.key) {
      case "ArrowUp":
        el.scrollTop -= STEP_PX;
        break;
      case "ArrowDown":
        el.scrollTop += STEP_PX;
        break;
      case "PageUp":
        el.scrollTop -= el.clientHeight;
        break;
      case "PageDown":
        el.scrollTop += el.clientHeight;
        break;
      case "Home":
        el.scrollTop = 0;
        break;
      case "End":
        el.scrollTop = el.scrollHeight;
        break;
      default:
        return;
    }
    event.preventDefault();
  }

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
          class={`fixed left-1/2 top-1/2 flex max-h-[85dvh] w-[min(90vw,40rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded border p-4 ${SURFACE}`}
          onOpenAutoFocus={(event) => {
            // Close gets the focus first, so Enter or Escape at once leaves the panel.
            opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            event.preventDefault();
            close?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener?.focus();
          }}
        >
          <Show when={props.view}>
            {/* scan-ok: the child is a function of the view; every text in it goes through SafeText */}
            {(view) => (
              <>
                <Dialog.Title class="text-lg font-semibold">
                  <SafeText value={AWS_TITLE[view().command]} />
                </Dialog.Title>
                <Dialog.Description class="text-sm">
                  Read-only. Source: <SafeText value={shownSource(view())} />.
                </Dialog.Description>
                <div
                  ref={(el) => (region = el)}
                  role="region"
                  aria-label="Result text"
                  tabIndex={0}
                  onKeyDown={onKeyDown}
                  class={`min-h-0 overflow-y-auto rounded border p-2 ${FOCUS}`}
                >
                  <SafeText value={view().text} maxLines={VIEW_LINES} maxChars={VIEW_CHARS} />
                </div>
                <div class="flex gap-2">
                  <Dialog.CloseButton
                    ref={(el) => (close = el)}
                    aria-label="Close"
                    class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
                  >
                    Close
                  </Dialog.CloseButton>
                </div>
              </>
            )}
          </Show>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
