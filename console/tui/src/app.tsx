// The terminal screen. It owns the draft and the keys. It sends turns through the session
// controller, which the caller passes in, so a test can use a fake one.
import { createSignal, Show } from "solid-js";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import type { ScrollBoxRenderable } from "@opentui/core";
import { clean, MAX_MESSAGE_BYTES } from "console-client-core";
import { SafeText } from "./safe";
import { clampBytes, byteLength, Composer } from "./composer";
import { Timeline } from "./timeline";
import { Footer, SidePanel } from "./status";
import type { ConsoleSession, ConsoleStore } from "./session";
import { DIM } from "./colors";

/** The width from which the right panel shows. */
export const WIDE_COLUMNS = 120;
const TOP_LINE = "FAKE MODEL - synthetic text only";
const NEWLINES = /\r\n|\r|\n/g;
// A key that types a character has no control character in it.
const TYPED = /^[^\x00-\x1f\x7f]+$/;

export interface AppProps {
  session: ConsoleSession;
  store: ConsoleStore;
  /** Called by Ctrl+C when the draft is empty. The caller restores the terminal. */
  onQuit: () => void;
}

export function App(props: AppProps) {
  const [draft, setDraft] = createSignal("");
  const [cursor, setCursor] = createSignal(0);
  let scroller: ScrollBoxRenderable | undefined;
  const dimensions = useTerminalDimensions();
  const wide = () => dimensions().width >= WIDE_COLUMNS;

  // Insert cleaned text at the caret. The draft stays within MAX_MESSAGE_BYTES.
  function insert(text: string): void {
    const room = MAX_MESSAGE_BYTES - byteLength(draft());
    const add = clampBytes(text, room);
    if (add === "") return;
    const at = cursor();
    setDraft(draft().slice(0, at) + add + draft().slice(at));
    setCursor(at + add.length);
  }

  function clearDraft(): void {
    setDraft("");
    setCursor(0);
  }

  function submit(): void {
    const sent = draft();
    const text = clampBytes(clean(sent), MAX_MESSAGE_BYTES);
    if (text.trim() === "") return;
    // The draft clears only after the server accepts the turn. A refused send leaves the draft as it is.
    // If the user typed more meanwhile, the draft is not cleared, so that typing is kept.
    void props.session.send(text, () => {
      if (draft() === sent) clearDraft();
    });
  }

  function pageBy(rows: number): void {
    scroller?.scrollBy(rows);
  }

  useKeyboard((key) => {
    if (key.ctrl && key.name === "c") {
      if (draft() !== "") clearDraft();
      else props.onQuit();
      return;
    }
    if (key.name === "return" || key.name === "kpenter") {
      submit();
      return;
    }
    if (key.name === "escape") {
      void props.session.cancel();
      return;
    }
    if (key.name === "pageup") {
      pageBy(-(scroller?.height ?? 0));
      return;
    }
    if (key.name === "pagedown") {
      pageBy(scroller?.height ?? 0);
      return;
    }
    if (key.ctrl || key.meta) return;
    if (key.name === "backspace") {
      const at = cursor();
      if (at === 0) return;
      setDraft(draft().slice(0, at - 1) + draft().slice(at));
      setCursor(at - 1);
      return;
    }
    if (key.name === "left") {
      setCursor(Math.max(0, cursor() - 1));
      return;
    }
    if (key.name === "right") {
      setCursor(Math.min(draft().length, cursor() + 1));
      return;
    }
    if (TYPED.test(key.sequence)) insert(clean(key.sequence));
  });

  usePaste((event) => {
    event.preventDefault();
    // A line break in a paste is one space: the composer holds one line.
    insert(clean(new TextDecoder().decode(event.bytes).replace(NEWLINES, " ")));
  });

  return (
    <box flexDirection="column" width="100%" height="100%">
      <box flexShrink={0}>
        <SafeText value={TOP_LINE} fg={DIM} />
      </box>
      <box flexDirection="row" flexGrow={1}>
        <box flexDirection="column" flexGrow={1}>
          <Timeline entries={props.store.state.timeline} scrollRef={(el) => (scroller = el)} />
        </box>
        <Show when={wide()}>
          <SidePanel state={props.store.state} />
        </Show>
      </box>
      <Composer draft={draft()} cursor={cursor()} columns={dimensions().width} />
      <Footer state={props.store.state} />
    </box>
  );
}
