// The composer (ADR 0040 D2): a labelled textarea, Send and Cancel. The text is cleaned on submit and
// kept when the server refuses the turn. Enter sends, Shift+Enter adds a line, Escape cancels.
import { createSignal, onMount } from "solid-js";
import { clean, MAX_MESSAGE_BYTES } from "console-client-core";
import { clampBytes } from "./draft";
import type { ConsoleSession } from "./session";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

export function Composer(props: { session: ConsoleSession; locked?: boolean }) {
  let area: HTMLTextAreaElement | undefined;
  // True from the send until the turn ends. The textarea is read-only then, so it keeps its focus.
  const [busy, setBusy] = createSignal(false);
  // True between compositionstart and compositionend (an IME is open). Writing el.value then breaks the IME.
  let inComposition = false;

  // Keep the draft within MAX_MESSAGE_BYTES bytes. The browser counts UTF-16 units, so this clamps.
  // It does nothing during an IME composition; compositionend clamps the final text.
  function clampDraft(el: HTMLTextAreaElement): void {
    if (inComposition) return;
    const clamped = clampBytes(el.value, MAX_MESSAGE_BYTES);
    if (clamped !== el.value) el.value = clamped;
  }

  async function submit(): Promise<void> {
    if (!area || busy() || props.session.running) return;
    const sent = area.value;
    const text = clampBytes(clean(sent), MAX_MESSAGE_BYTES);
    if (text.trim() === "") return;
    setBusy(true);
    // The draft clears only after the server accepts the turn. If the user typed more meanwhile, it stays.
    await props.session.send(text, () => {
      if (area && !inComposition && area.value === sent) area.value = "";
    });
    setBusy(false);
  }

  function onKeyDown(event: KeyboardEvent) {
    // keyCode 229 is the IME key of a composition, also when a browser does not set isComposing.
    // A key press during a composition is never a send and never a cancel.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      void props.session.cancel();
    }
  }

  onMount(() => area?.focus());

  return (
    <div class="flex flex-col gap-2">
      <label for="draft" class="font-medium">
        Message
      </label>
      <textarea
        id="draft"
        rows={3}
        maxLength={MAX_MESSAGE_BYTES}
        readOnly={busy() || props.locked === true}
        aria-busy={busy()}
        aria-describedby="draft-help"
        class={`w-full resize-y rounded border px-2 py-1 font-mono text-sm ${FOCUS}`}
        ref={(el) => (area = el)}
        onInput={(event) => clampDraft(event.currentTarget)}
        onCompositionStart={() => (inComposition = true)}
        onCompositionEnd={(event) => {
          inComposition = false;
          clampDraft(event.currentTarget);
        }}
        onKeyDown={onKeyDown}
      />
      <p id="draft-help" class="text-sm opacity-75">
        Enter sends. Shift+Enter adds a line. Escape cancels a running turn.
      </p>
      <div class="flex gap-2">
        <button
          type="button"
          class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
          disabled={busy()}
          onClick={() => void submit()}
        >
          Send
        </button>
        <button type="button" class={`rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`} onClick={() => void props.session.cancel()}>
          Cancel
        </button>
      </div>
    </div>
  );
}
