// The `@` completion list of the composer (card 21.20f, slice S4). It opens when the caret is in an open `@` token,
// lists up to MAX_REF_ROWS sessions, and filters as the user types. The composer keeps the focus: the textarea
// names the marked row in aria-activedescendant. Up, Down, Home and End move the mark. Enter and Tab insert the
// marked session through completeRef. A click on a row does the same. Escape closes the list and keeps the draft.
// A new open loads the sessions again, so the rows are the list of the shown tab now. A row is session text: it goes
// through SafeText. The list never inserts an id that is not one of its rows.
// Idea source: OpenCode `@` references (https://github.com/anomalyco/opencode), ideas only; the code is ours (ADR 0043 D2).
// The keyboard cases for the Playwright spec (e2e/refs.spec.ts): open on `@`, filter, the mark (live reads), Enter,
// Tab, Escape (the draft and the focus stay), a click inserts, and the fixed texts of the loading and empty states.
import { createSignal, For, Show } from "solid-js";
import { completeRef, refAtCaret, refRows, type RefRow } from "console-client-core";
import { ROW_CHARS } from "./list";
import { SafeText } from "./safe";
import { EMPTY_TEXT, isMoveKey, LIST_ID, LOADING_TEXT, LOAD_FAILED_TEXT, markAfter, rowId } from "./refs-menu-logic";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

/** The sessions the list shows. The same type as the list of the store. */
type RefSessions = Parameters<typeof refRows>[0];

/** Where the list gets its sessions: the list of the shown tab, and the call that loads it. */
export interface RefSource {
  sessions: () => RefSessions;
  /** Loads the sessions with the existing call. Returns true when the list is loaded. */
  load: () => Promise<boolean>;
}

/** The state of the list and the actions of the composer. */
export interface RefCompletion {
  /** True while the list is open: the caret is in an open `@` token. */
  open: () => boolean;
  /** True while the list shows rows. Only then the textarea names the listbox. */
  listed: () => boolean;
  /** The rows the list shows now. */
  rows: () => RefRow[];
  /** The index of the marked row. */
  index: () => number;
  /** The DOM id of the marked row, or undefined when the list shows no rows. */
  activeId: () => string | undefined;
  /** The fixed text of the loading, failed or empty state. */
  status: () => string;
  /** Opens or refreshes the list for the caret. Called after an input, a click or a sideways caret key. */
  sync: () => void;
  /** Handles a key while the list is open. Returns true when the key is used, so the composer does nothing else. */
  key: (event: KeyboardEvent) => boolean;
  /** Closes the list. The draft and the focus do not change. */
  close: () => void;
  /** Inserts the row at an index. A row that does not exist inserts nothing. */
  pick: (index: number) => void;
}

/**
 * The completion state of one composer. `area` gives the textarea; `source` gives the sessions. With no source the
 * list never opens.
 */
export function createRefCompletion(area: () => HTMLTextAreaElement | undefined, source?: RefSource): RefCompletion {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [marked, setMarked] = createSignal(0);
  const [loading, setLoading] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  // The id of the newest load. Closing the list makes a load in progress stale, so its reply changes nothing.
  let request = 0;

  const rows = (): RefRow[] => (open() && !loading() && !failed() && source ? refRows(source.sessions(), query()) : []);
  const listed = () => open() && rows().length > 0;
  // A mark past the last row (after a shorter filter) is the last row.
  const at = () => Math.min(marked(), Math.max(rows().length - 1, 0));
  const status = () => (loading() ? LOADING_TEXT : failed() ? LOAD_FAILED_TEXT : EMPTY_TEXT);
  const activeId = () => (listed() ? rowId(at()) : undefined);

  function close(): void {
    request += 1;
    setOpen(false);
    setLoading(false);
  }

  async function refresh(): Promise<void> {
    if (!source) return;
    const id = ++request;
    setLoading(true);
    setFailed(false);
    const loaded = await source.load();
    if (id !== request) return;
    setLoading(false);
    setFailed(!loaded);
  }

  function sync(): void {
    const el = area();
    if (!el || !source) return;
    const token = refAtCaret(el.value, el.selectionStart ?? el.value.length);
    if (token === null) {
      close();
      return;
    }
    if (!open()) {
      setQuery(token.query);
      setMarked(0);
      setOpen(true);
      void refresh();
      return;
    }
    if (token.query !== query()) {
      setQuery(token.query);
      setMarked(0);
    }
  }

  function pick(index: number): void {
    const row = rows()[index];
    const el = area();
    if (row === undefined || !el) return;
    const done = completeRef(el.value, el.selectionStart ?? el.value.length, row.id);
    close();
    // A result over the message limit is not inserted: the draft stays as it was.
    if (done === null) return;
    el.value = done.text;
    el.setSelectionRange(done.caret, done.caret);
    el.focus();
  }

  function key(event: KeyboardEvent): boolean {
    if (!open()) return false;
    // Escape closes the list even when it shows no rows. The composer does not cancel a turn then.
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return true;
    }
    const count = rows().length;
    if (count === 0) return false;
    if (isMoveKey(event.key)) {
      event.preventDefault();
      setMarked(markAfter(event.key, at(), count));
      return true;
    }
    if ((event.key === "Enter" && !event.shiftKey) || (event.key === "Tab" && !event.shiftKey)) {
      event.preventDefault();
      pick(at());
      return true;
    }
    return false;
  }

  return { open, listed, rows, index: at, activeId, status, sync, key, close, pick };
}

/** The list under the textarea. Shown only while the completion is open. The fixed text shows when there are no rows. */
export function RefMenu(props: { completion: RefCompletion }) {
  return (
    <Show when={props.completion.open()}>
      <Show
        when={props.completion.rows().length > 0}
        fallback={
          <p id="refs-status" class="text-sm opacity-75">
            <SafeText value={props.completion.status()} />
          </p>
        }
      >
        <ul
          id={LIST_ID}
          role="listbox"
          aria-label="Sessions to reference"
          class={`max-h-48 overflow-y-auto rounded border ${FOCUS}`}
        >
          <For each={props.completion.rows()}>
            {/* scan-ok: the child is the function of one row; the row text goes through SafeText */}
            {(row, index) => (
              <li
                id={rowId(index())}
                role="option"
                aria-selected={index() === props.completion.index()}
                class="flex cursor-default gap-2 px-2 py-1"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => props.completion.pick(index())}
              >
                <span aria-hidden="true" class="w-3 shrink-0">
                  <SafeText value={index() === props.completion.index() ? ">" : ""} />
                </span>
                <span class="min-w-0">
                  <SafeText value={row.label} maxLines={1} maxChars={ROW_CHARS} />
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </Show>
  );
}
