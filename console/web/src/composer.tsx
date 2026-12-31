// The composer (ADR 0040 D2): a labelled textarea, Send and Cancel. The text is cleaned on submit and
// kept when the server refuses the turn. Enter sends, Shift+Enter adds a line, Escape cancels.
import { createSignal, onMount } from "solid-js";
import { clean, MAX_MESSAGE_BYTES, slashName } from "console-client-core";
import { clampBytes } from "./draft";
import type { ConsoleSession } from "./session";
import { createRefCompletion, RefMenu, type RefSource } from "./refs-menu";
import { LIST_ID } from "./refs-menu-logic";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

/** What the screen gets from the composer: a way to put a text in the draft and focus it (the palette uses it). */
export interface ComposerHandle {
  /** Puts the text in the draft when the draft is empty or a command. Returns false and keeps a message. */
  insert(text: string): boolean;
}

export interface ComposerProps {
  session: ConsoleSession;
  locked?: boolean;
  /**
   * Called with a draft that starts with "/": the cleaned, capped text, and the same line not cleaned (capped).
   * The draft clears unless this returns false.
   */
  onCommand?: (text: string, raw: string) => boolean;
  /** Called once, when the composer is made, with its handle. */
  expose?: (handle: ComposerHandle) => void;
  /** The sessions the `@` completion list offers (card 21.20f). Without it the list never opens. */
  refs?: RefSource;
}

export function Composer(props: ComposerProps) {
  let area: HTMLTextAreaElement | undefined;
  // True from the send until the turn ends. The textarea is read-only then, so it keeps its focus.
  const [busy, setBusy] = createSignal(false);
  // True between compositionstart and compositionend (an IME is open). Writing el.value then breaks the IME.
  let inComposition = false;
  // The `@` completion list. It takes its keys before the send and the cancel below.
  const completion = createRefCompletion(() => area, props.refs);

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
    // Input that starts with "/" is a command. It is never sent as a message (card 21.20b, as in the terminal client).
    if (slashName(text) !== null) {
      // An unknown command returns false: its text stays in the draft, so it is not lost.
      // The second value is the same line, not cleaned. Only /compare reads it (see app.tsx onCommand).
      if (props.onCommand?.(text, clampBytes(sent, MAX_MESSAGE_BYTES)) !== false) area.value = "";
      return;
    }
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
    // An open completion list uses Escape, Enter, Tab and the arrows first. Its Escape never cancels a turn.
    if (completion.key(event)) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      void props.session.cancel();
    }
  }

  props.expose?.({
    insert(text: string) {
      if (!area) return false;
      // A typed message is never replaced by a command (card 21.20b review).
      const current = area.value.trim();
      if (current !== "" && !current.startsWith("/")) return false;
      area.value = text;
      area.focus();
      area.setSelectionRange(text.length, text.length);
      return true;
    },
  });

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
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={completion.listed()}
        aria-controls={completion.listed() ? LIST_ID : undefined}
        aria-activedescendant={completion.activeId()}
        class={`w-full resize-y rounded border px-2 py-1 font-mono text-sm ${FOCUS}`}
        ref={(el) => (area = el)}
        onInput={(event) => {
          clampDraft(event.currentTarget);
          if (!inComposition) completion.sync();
        }}
        onClick={() => completion.sync()}
        onKeyUp={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") completion.sync();
        }}
        onBlur={() => completion.close()}
        onCompositionStart={() => (inComposition = true)}
        onCompositionEnd={(event) => {
          inComposition = false;
          clampDraft(event.currentTarget);
        }}
        onKeyDown={onKeyDown}
      />
      <RefMenu completion={completion} />
      <p id="draft-help" class="text-sm opacity-75">
        Enter sends. Shift+Enter adds a line. Escape cancels a running turn. Start with / for a command. Type @ to reference a session.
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
