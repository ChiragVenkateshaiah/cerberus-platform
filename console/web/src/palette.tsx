// The command palette of the web console (card 21.20b). A Kobalte Dialog with a filter input over the List of
// the commands, built like the sessions panel. The dialog opens with the focus in the filter. ArrowDown in the
// filter moves the focus to the list. Enter runs the marked command (the first one when the filter has the
// focus). The screen runs it, or puts "/name " in the composer for a command that takes an argument.
// Escape clears a non-empty filter first, then closes. The screen puts the focus back when the palette closes.
// The templates (card 21.20p) are a second group, after the built-in commands, under a heading that is not a row.
// Idea source: https://opencode.ai/docs (commands, command palette). Code: ours (ADR 0043 D2).
// The keyboard cases for the Playwright spec (e2e/palette.spec.ts):
// - open: the title shows, the filter has the focus, and the list is one ArrowDown away;
// - ArrowUp, ArrowDown, Home and End move the mark and stop at both ends;
// - Enter runs the marked command; typing filters the rows by name;
// - Escape clears the filter first, then closes; focus returns to the opener;
// - a hostile filter text stays text and matches nothing.
import * as Dialog from "@kobalte/core/dialog";
import { createSignal, For, Show } from "solid-js";
import { commandLine, type MenuEntry, MAX_COMMAND_QUERY, menuEntries } from "console-client-core";
import { SafeText } from "./safe";
import { List } from "./list";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const SURFACE = "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100";
export const NO_COMMAND_TEXT = "No command matches the filter.";
/** The heading of the template group in the palette (card 21.20p). */
export const TEMPLATES_TEXT = "Templates";

/** The text of one row. A template shows its argument hint, as a command does (card 21.20p). */
function rowText(entry: MenuEntry): string {
  if (entry.kind === "command") return commandLine(entry);
  const hint = entry.hint === "" ? "" : ` ${entry.hint}`;
  return `/${entry.name}${hint}  ${entry.summary}`;
}

export interface CommandPaletteProps {
  /** True while the palette is shown. The screen owns this value. */
  open: boolean;
  /** Called with the name of the command to run (Enter on a row). The screen closes the palette and runs it. */
  onRun: (name: string) => void;
  /** Called once when the palette closes without a command (Escape, Close or the overlay). */
  onClose: () => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  let filter: HTMLInputElement | undefined;
  const [query, setQuery] = createSignal("");
  // The commands and the templates the list shows. A new filter makes a new list, so the mark starts at the first row.
  const shown = (): MenuEntry[] => menuEntries(query());

  function run(index: number): void {
    const entry = shown()[index];
    if (entry !== undefined) props.onRun(entry.name);
  }

  // The first template row starts the template group. No group is shown when no template matches.
  const headings = () => {
    const first = shown().findIndex((entry) => entry.kind === "template");
    return first < 0 ? [] : [{ label: TEMPLATES_TEXT, index: first }];
  };

  // Escape in the list (the dialog does not see it there): clear a filter, else close the palette.
  function escapeInList(): void {
    if (query() !== "") {
      setQuery("");
      filter?.focus();
    } else {
      props.onClose();
    }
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
            if (query() !== "") {
              event.preventDefault();
              setQuery("");
              filter?.focus();
            }
          }}
          onOpenAutoFocus={(event) => {
            // The filter takes the focus, so the keys act on the filter first. Kobalte would pick Close.
            event.preventDefault();
            setQuery("");
            filter?.focus();
          }}
          onCloseAutoFocus={(event) => {
            // The screen puts the focus back (it knows the opener and the composer). Kobalte must not move it.
            event.preventDefault();
          }}
        >
          <Dialog.Title id="palette-title" class="text-lg font-semibold">
            Commands
          </Dialog.Title>
          <Dialog.Description class="text-sm">
            Type to filter. Arrow Down moves to the list. Enter runs the marked command. Escape clears the filter, then closes.
          </Dialog.Description>
          <input
            ref={(el) => (filter = el)}
            type="text"
            aria-label="Filter commands"
            maxLength={MAX_COMMAND_QUERY}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                focusFirstRow();
              } else if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                run(0);
              }
            }}
            class={`rounded border px-2 py-1 ${FOCUS}`}
          />
          <Show when={shown().length > 0} fallback={<SafeText value={NO_COMMAND_TEXT} />}>
            <div class="min-h-0 overflow-y-auto">
              {/* scan-ok: a new filter makes a new list, so the mark starts at its first row; each row goes through SafeText in List */}
              <For each={[query()]}>
                {/* scan-ok: the child is the list of the filtered rows; every row goes through SafeText in List */}
                {() => (
                  <List
                    rows={shown().map((entry) => rowText(entry))}
                    headings={headings()}
                    labelledBy="palette-title"
                    onSelect={run}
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
