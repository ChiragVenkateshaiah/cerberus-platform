// The sessions panel of the web console (ADR 0040 D2, ADR 0041 D3). A Kobalte Dialog with a filter input
// over the List of the stored sessions. The dialog opens with the focus in the filter. ArrowDown in the
// filter moves the focus to the list. Enter opens the marked session (the screen opens it and closes the
// panel). The first Escape clears a non-empty filter; the next Escape, Close or the overlay closes the panel
// without a request. Rows are data text, shown through the List and SafeText.
// The keyboard cases for the Playwright spec (e2e/keyboard.spec.ts):
// - open: the title shows, the filter has the focus, and the list is one ArrowDown away;
// - ArrowUp, ArrowDown, Home and End move the mark in the list, and stop at both ends;
// - Enter opens the marked session and closes the panel;
// - Escape clears the filter first, then closes; focus returns to the opener;
// - typing and paste do not reach the composer;
// - a hostile session row shows ESC and markup as text.
import * as Dialog from "@kobalte/core/dialog";
import { createSignal, For, Show } from "solid-js";
import { filterSessions, MAX_QUERY, sessionLine, type SessionSummary } from "console-client-core";
import { SafeText } from "./safe";
import { List } from "./list";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";
export const NO_MATCH_TEXT = "No session matches the filter.";

export interface SessionsPanelProps {
  /** True while the panel is shown. The screen owns this value. */
  open: boolean;
  /** The stored sessions, in the order the server sends them (newest first). */
  sessions: SessionSummary[];
  /** Called with the id of the session the marked row shows, when Enter is pressed. */
  onOpen: (sessionId: string) => void;
  /** Called once when the panel closes (Escape, Close or the overlay). */
  onClose: () => void;
}

export function SessionsPanel(props: SessionsPanelProps) {
  // The control that had the focus when the panel opened. Focus goes back there on close.
  let opener: HTMLElement | null = null;
  let filter: HTMLInputElement | undefined;
  const [query, setQuery] = createSignal("");
  // The rows the list shows. Enter maps the marked row back by its session id, not by a position.
  const shown = () => filterSessions(props.sessions, query());

  // Escape in the list (the dialog does not see it there): clear a filter, else close the panel.
  function escapeInList(): void {
    if (query() !== "") {
      setQuery("");
      filter?.focus();
    } else {
      props.onClose();
    }
  }

  // Enter and a click both open the row at this index of the shown rows (the id is read at the time of the call).
  function openIndex(index: number): void {
    const chosen = shown()[index];
    if (chosen !== undefined) props.onOpen(chosen.session_id);
  }

  function focusFirstRow(): void {
    filter?.closest('[role="dialog"]')?.querySelector<HTMLElement>('[role="option"]')?.focus();
  }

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
          // Escape in the filter. In the list, the list calls escapeInList.
          onEscapeKeyDown={(event) => {
            // The first Escape clears a non-empty filter. The dialog stays open.
            if (query() !== "") {
              event.preventDefault();
              setQuery("");
              filter?.focus();
            }
          }}
          onOpenAutoFocus={(event) => {
            // The filter takes the focus, so the keys act on the filter first. Kobalte would pick Close.
            event.preventDefault();
            opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            filter?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener?.focus();
          }}
        >
          <Dialog.Title id="sessions-title" class="text-lg font-semibold">
            Sessions
          </Dialog.Title>
          <Dialog.Description class="text-sm">
            Type to filter. Arrow Down moves to the list. Enter opens the marked session. Escape clears the filter, then closes this list.
          </Dialog.Description>
          <input
            ref={(el) => (filter = el)}
            type="text"
            aria-label="Filter sessions"
            maxLength={MAX_QUERY}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                focusFirstRow();
              }
            }}
            class={`rounded border px-2 py-1 ${FOCUS}`}
          />
          <Show
            when={shown().length > 0 || props.sessions.length === 0}
            fallback={<SafeText value={NO_MATCH_TEXT} />}
          >
            <div class="min-h-0 overflow-y-auto">
              {/* scan-ok: a new filter makes a new list, so the mark starts at its first row; each row goes through SafeText */}
              <For each={[query()]}>
                {/* scan-ok: the child is the list of the filtered rows; every row goes through SafeText in List */}
                {() => (
                  <List
                    rows={shown().map((s) => sessionLine(s))}
                    labelledBy="sessions-title"
                    onSelect={openIndex}
                    // A click opens the row too (B6): a click alone only marks it.
                    onActivate={openIndex}
                    onClose={escapeInList}
                  />
                )}
              </For>
            </div>
          </Show>
          <div class="flex gap-2">
            <Dialog.CloseButton aria-label="Close" class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}>
              Close
            </Dialog.CloseButton>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
