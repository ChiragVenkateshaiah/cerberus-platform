// The tool policy panel (card 21.20s, PR 2): a read-only list of what the model may call, the gated functions and
// the limits. The title, the header and the limits line come from client-core policy.ts. Up, Down, Home, End, PageUp
// and PageDown move the marked row, and they stop at both ends. Escape or Ctrl+C closes the panel. The panel has no
// key that changes the policy: no row can be approved, edited or marked here.
import { createSignal, For, onCleanup, Show, Switch, Match } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import {
  POLICY_FAILED_TEXT,
  POLICY_HEADER,
  POLICY_LOADING_TEXT,
  POLICY_TITLE,
  policyLimitsText,
  policyLine,
  policyRows,
  type PolicyView,
} from "console-client-core";
import { SafeText } from "./safe";
import { DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { panelRows, fitRow, keepVisible } from "./ui/list";

const SELECTED = "> ";
const UNSELECTED = "  ";

/** What the panel shows: the read is pending, it failed, or it is done. */
export type PolicyShown = { state: "loading" } | { state: "failed" } | { state: "ready"; view: PolicyView };

export interface PolicyPanelProps {
  /** The read of the policy. The panel shows it and does not read again. */
  shown: PolicyShown;
  /** Called after Escape or Ctrl+C closes the panel. */
  onClose: () => void;
}

export function PolicyPanel(props: PolicyPanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const pageRows = () => panelRows(dimensions().height);
  const width = () => dimensions().width;
  const view = (): PolicyView | null => (props.shown.state === "ready" ? props.shown.view : null);
  const lines = (): string[] => {
    const current = view();
    return current === null ? [] : policyRows(current).map((row) => policyLine(row));
  };
  const limits = (): string => {
    const current = view();
    return current === null ? "" : policyLimitsText(current.limits);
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
      <SafeText value={POLICY_TITLE} fg={TEXT} maxLines={1} />
      <SafeText value={POLICY_HEADER} fg={DIM} maxLines={1} />
      <Switch>
        <Match when={props.shown.state === "loading"}>
          <SafeText value={POLICY_LOADING_TEXT} fg={DIM} maxLines={1} />
        </Match>
        <Match when={props.shown.state === "failed"}>
          <SafeText value={POLICY_FAILED_TEXT} fg={DIM} maxLines={1} />
        </Match>
        <Match when={view() !== null}>
          <SafeText value={limits()} fg={DIM} maxLines={1} />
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
