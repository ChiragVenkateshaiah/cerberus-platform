// The owner mark dialog (ADR 0045 D2, D4): a focus layer over the findings panel. It copies the pattern of
// ui/dialog.tsx and adds a one-line note field. The first button is No, so Enter on a new dialog saves nothing.
// Escape closes it with no save. Every mark string comes from mark-text.ts.
import { createSignal, For, onCleanup } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import {
  checkNote,
  markChoices,
  markRequest,
  MARK_APPROVE_LABEL,
  MARK_DIALOG_TITLE,
  MARK_FIXED_LINE,
  MARK_INVALID_TEXT,
  MARK_NO_LABEL,
  MARK_NOTE_LABEL,
  MARK_NOTE_MAX,
  MARK_REJECT_LABEL,
  MARK_WITHDRAW_LABEL,
  type DecisionRequest,
  type FindingItem,
  type MarkChoice,
} from "console-client-core";
import type { MarkOutcome } from "./commands";
import { SafeText } from "./safe";
import { ACCENT, DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { cycle } from "./ui/dialog";

const FOCUSED = "> ";
const UNFOCUSED = "  ";
const HINT = "Tab moves. Enter presses. Escape closes.";
/** A typed key is text when it has no control or format character (an arrow key or Enter is not). */
const TYPED = /^[^\p{C}]+$/u;

/** The buttons in Tab order: No first, then the marks the item allows. "none" is No. */
type Option = "none" | MarkChoice;
const LABEL: Record<Option, string> = {
  none: MARK_NO_LABEL,
  approved: MARK_APPROVE_LABEL,
  rejected: MARK_REJECT_LABEL,
  withdrawn: MARK_WITHDRAW_LABEL,
};

export interface MarkDialogProps {
  /** The item the mark is for. It has an item hash (the panel checks this before it opens the dialog). */
  item: FindingItem;
  /** Save one mark. The reply goes to onDone. */
  onMark: (body: DecisionRequest) => Promise<MarkOutcome>;
  /** Called with the reply of a save. The panel then closes the dialog and shows the reply. */
  onDone: (outcome: MarkOutcome) => void;
  /** Called after Escape closes the dialog. Nothing is saved. */
  onClose: () => void;
}

export function MarkDialog(props: MarkDialogProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const options = (): Option[] => ["none", ...markChoices(props.item)];
  const [focused, setFocused] = createSignal(0);
  const [note, setNote] = createSignal("");
  const [error, setError] = createSignal("");
  // A plain flag, not a signal: a second Enter before the reply must not send a second call.
  let sending = false;

  function close(): void {
    focus.close(layer);
    props.onClose();
  }

  async function press(index: number): Promise<void> {
    const option = options()[index];
    if (option === undefined) return;
    if (option === "none") {
      close();
      return;
    }
    if (sending) return;
    const refused = checkNote(note());
    if (refused !== null) {
      setError(refused);
      return;
    }
    let body: DecisionRequest;
    try {
      body = markRequest(props.item, option, note());
    } catch {
      setError(MARK_INVALID_TEXT);
      return;
    }
    sending = true;
    const outcome = await props.onMark(body);
    sending = false;
    props.onDone(outcome);
  }

  function addNote(text: string): void {
    const next = note() + text;
    // The key that would make the 201st character is dropped (ADR 0045 D4).
    if ([...next].length > MARK_NOTE_MAX) return;
    setNote(next);
  }

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    if (key.name === "tab") {
      setFocused(cycle(focused(), key.shift ? -1 : 1, options().length));
    } else if (key.name === "return" || key.name === "kpenter") {
      void press(focused());
    } else if (key.name === "escape" || (key.ctrl && key.name === "c")) {
      close();
    } else if (key.name === "backspace") {
      setNote([...note()].slice(0, -1).join(""));
    } else if (!key.ctrl && !key.meta && TYPED.test(key.sequence)) {
      addNote(key.sequence);
    }
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0} border borderColor={ACCENT} paddingLeft={1} paddingRight={1}>
      <SafeText value={MARK_DIALOG_TITLE} fg={TEXT} />
      <SafeText value={MARK_FIXED_LINE} fg={TEXT} />
      <SafeText value={`${MARK_NOTE_LABEL}: ${note()}`} fg={TEXT} maxLines={1} />
      <SafeText value={error()} fg={TEXT} maxLines={1} />
      <For each={options()}>
        {(option, index) => (
          <SafeText value={(index() === focused() ? FOCUSED : UNFOCUSED) + LABEL[option]} fg={TEXT} maxLines={1} />
        )}
      </For>
      <SafeText value={HINT} fg={DIM} />
    </box>
  );
}
