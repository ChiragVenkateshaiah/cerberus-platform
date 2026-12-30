// The house rules panel (ADR 0046 D7, slice S3): a read-only view of the owner's rules file, its state, reason, hash,
// the session label and the text. Up, Down, Home, End, PageUp and PageDown move the marked line, and they stop at both
// ends. Escape or Ctrl+C closes the panel. The panel has no key that changes the file or the rules: the owner edits
// the file in an editor of their own. The lines come from client-core rules-view.ts.
import { createSignal, For, onCleanup, Show, Switch, Match } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import {
  RULES_FAILED_TEXT,
  RULES_HEADER,
  RULES_LOADING_TEXT,
  RULES_OFF_TEXT,
  RULES_TITLE,
  rulesLines,
  type RulesView,
} from "console-client-core";
import { SafeText } from "./safe";
import { DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { panelRows, fitRow, keepVisible } from "./ui/list";

const SELECTED = "> ";
const UNSELECTED = "  ";

/** What the panel shows: the read is pending, the route is off, it failed, or it is done. */
export type RulesShown = { state: "loading" } | { state: "off" } | { state: "failed" } | { state: "ready"; view: RulesView };

export interface RulesPanelProps {
  /** The read of the rules. The panel shows it and does not read again. */
  shown: RulesShown;
  /** Called after Escape or Ctrl+C closes the panel. */
  onClose: () => void;
}

export function RulesPanel(props: RulesPanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const pageRows = () => panelRows(dimensions().height);
  const width = () => dimensions().width;
  const lines = (): string[] => {
    const shown = props.shown;
    return shown.state === "ready" ? rulesLines(shown.view) : [];
  };
  const [selected, setSelected] = createSignal(0);
  const [top, setTop] = createSignal(0);
  const at = () => Math.min(selected(), Math.max(0, lines().length - 1));
  const start = () => keepVisible(top(), at(), pageRows());
  const visible = () =>
    lines()
      .slice(start(), start() + pageRows())
      .map((text, i) => ({ index: start() + i, text }));

  function moveTo(index: number): void {
    const next = Math.max(0, Math.min(index, lines().length - 1));
    setSelected(next);
    setTop(keepVisible(top(), next, pageRows()));
  }

  function close(): void {
    focus.close(layer);
    props.onClose();
  }

  useKeyboard((key) => {
    if (!focus.isTop(layer)) return;
    if (key.name === "up") moveTo(at() - 1);
    else if (key.name === "down") moveTo(at() + 1);
    else if (key.name === "home") moveTo(0);
    else if (key.name === "end") moveTo(lines().length - 1);
    else if (key.name === "pageup") moveTo(at() - pageRows());
    else if (key.name === "pagedown") moveTo(at() + pageRows());
    else if (key.name === "escape" || (key.ctrl && key.name === "c")) close();
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0}>
      <SafeText value={RULES_TITLE} fg={TEXT} maxLines={1} />
      <SafeText value={RULES_HEADER} fg={DIM} maxLines={1} />
      <Switch>
        <Match when={props.shown.state === "loading"}>
          <SafeText value={RULES_LOADING_TEXT} fg={DIM} maxLines={1} />
        </Match>
        <Match when={props.shown.state === "off"}>
          <SafeText value={RULES_OFF_TEXT} fg={DIM} maxLines={1} />
        </Match>
        <Match when={props.shown.state === "failed"}>
          <SafeText value={RULES_FAILED_TEXT} fg={DIM} maxLines={1} />
        </Match>
        <Match when={props.shown.state === "ready"}>
          <Show when={lines().length > 0}>
            <For each={visible()}>
              {(item) => (
                <SafeText value={fitRow((item.index === at() ? SELECTED : UNSELECTED) + item.text, width())} fg={TEXT} maxLines={1} />
              )}
            </For>
          </Show>
        </Match>
      </Switch>
    </box>
  );
}
