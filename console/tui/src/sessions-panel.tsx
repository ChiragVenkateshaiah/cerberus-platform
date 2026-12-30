// The sessions panel (card 21.20a): a filter line over the session rows. Typed keys edit the filter.
// Up, Down, Home, End and Enter act on the filtered rows. The first Escape clears a filter; the second
// closes the panel. It has its own keys: ui/list.tsx has no input mode, and the list is not changed.
import { createSignal, For, onCleanup, Show } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { clean, filterSessions, MAX_QUERY, type SessionSummary } from "console-client-core";
import { SafeText } from "./safe";
import { DIM, TEXT, SURFACE } from "./colors";
import { useFocus } from "./ui/focus";
import { panelRows, EMPTY_TEXT, fitRow, keepVisible } from "./ui/list";
import { sessionRow } from "./commands";

export const FILTER_LABEL = "Filter: ";
export const NO_MATCH_TEXT = "No session matches the filter.";
const TYPED = /^[^\x00-\x1f\x7f]+$/;
const SELECTED = "> ";
const UNSELECTED = "  ";

export interface SessionsPanelProps {
  /** The sessions of the last list request, newest first. */
  sessions: SessionSummary[];
  /** Called with the row Enter chose. */
  onOpen: (session: SessionSummary) => void;
  /** Called after the second Escape, or Ctrl+C, closes the panel. */
  onClose: () => void;
}

export function SessionsPanel(props: SessionsPanelProps) {
  const focus = useFocus();
  const layer = focus.open();
  onCleanup(() => focus.close(layer));
  const dimensions = useTerminalDimensions();
  const pageRows = () => panelRows(dimensions().height);
  const width = () => dimensions().width;
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal(0);
  const [top, setTop] = createSignal(0);
  const rows = () => filterSessions(props.sessions, query());
  const at = () => Math.min(selected(), Math.max(0, rows().length - 1));
  const start = () => keepVisible(top(), at(), pageRows());
  const visible = () =>
    rows()
      .slice(start(), start() + pageRows())
      .map((session, i) => ({ index: start() + i, session }));

  function moveTo(index: number): void {
    const next = Math.max(0, Math.min(index, rows().length - 1));
    setSelected(next);
    setTop(keepVisible(top(), next, pageRows()));
  }

  // A new filter starts at the first row of the result.
  function setFilter(next: string): void {
    setQuery(next);
    setSelected(0);
    setTop(0);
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
    else if (key.name === "end") moveTo(rows().length - 1);
    else if (key.name === "return" || key.name === "kpenter") {
      const chosen = rows()[at()];
      // An empty result selects nothing.
      if (chosen !== undefined) props.onOpen(chosen);
    } else if (key.name === "escape") {
      if (query() !== "") setFilter("");
      else close();
    } else if (key.ctrl && key.name === "c") {
      close();
    } else if (key.name === "backspace") {
      if (query() !== "") setFilter(Array.from(query()).slice(0, -1).join(""));
    } else if (!key.ctrl && !key.meta && TYPED.test(key.sequence)) {
      const add = clean(key.sequence);
      if (Array.from(query() + add).length <= MAX_QUERY) setFilter(query() + add);
    }
  });

  return (
    <box backgroundColor={SURFACE} flexDirection="column" flexShrink={0}>
      <SafeText value={`${FILTER_LABEL}${query()}`} fg={TEXT} maxLines={1} />
      <Show when={props.sessions.length > 0} fallback={<SafeText value={EMPTY_TEXT} fg={DIM} />}>
        <Show when={rows().length > 0} fallback={<SafeText value={NO_MATCH_TEXT} fg={DIM} />}>
          <For each={visible()}>
            {(row) => (
              <SafeText
                value={fitRow((row.index === at() ? SELECTED : UNSELECTED) + sessionRow(row.session), width())}
                fg={TEXT}
                maxLines={1}
              />
            )}
          </For>
        </Show>
      </Show>
    </box>
  );
}
