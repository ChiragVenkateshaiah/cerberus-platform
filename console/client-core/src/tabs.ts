// The tabs of the console (card 21.20k, slice A). Each tab owns one store and one session, so a
// stream event dispatches only into the store of its own tab. The list order comes from tabs-state.ts.
import { createSignal } from "solid-js";
import { createConsoleStore } from "./store";
import { NO_MESSAGE, sessionTitle } from "./sessions";
import type { Status } from "./reducer";
import * as tabsState from "./tabs-state";
import type { TabsState } from "./tabs-state";

export { MAX_TABS, TAB_LIMIT_TEXT } from "./tabs-state";

type ConsoleStore = ReturnType<typeof createConsoleStore>;

/** The most turns that may run at once over all tabs. A caller may pass a lower value. */
export const MAX_RUNNING = 3;
/** The notice for a send that would exceed the running limit. It has no number, so a lower limit needs no change. */
export const RUNNING_LIMIT_TEXT = "Too many turns are running. Wait for one to end.";
/** The longest title a tab label shows, in characters. */
export const TAB_LABEL_CHARS = 16;
/** The label of a tab with no message yet. */
export const NEW_TAB_TEXT = "New";

/** The part of a session controller that the tabs use. The TUI controller has this shape. */
export interface TabSession {
  readonly running: boolean;
  send(text: string, onAccept?: () => void): Promise<void>;
  cancel(): Promise<void>;
  /** Set the model of the next turn of this tab. The terminal client's session has it. */
  setModel(model: string): void;
}

/** What `makeTab` returns for one tab. */
export interface TabParts {
  store: ConsoleStore;
  session: TabSession;
}

/** One open tab. */
export interface TabHandle extends TabParts {
  id: number;
}

export interface TabSetOptions {
  /** Builds the store and session of a tab. The id is the tab's local counter. */
  makeTab: (id: number) => TabParts;
  /** The most turns that may run at once. Default MAX_RUNNING. */
  maxRunning?: number;
}

export interface OpenSessionResult {
  tab: TabHandle;
  /** True when a new tab was made. The caller then loads the session into `tab.store`. */
  created: boolean;
}

export type CloseResult = "closed" | "confirm" | "none";

export interface TabSet {
  /** The open tabs, in screen order. */
  tabs(): readonly TabHandle[];
  /** The shown tab. */
  active(): TabHandle;
  /** The index of the shown tab. */
  activeIndex(): number;
  /** Open an empty tab and show it. Returns the notice, or null. */
  open(): string | null;
  /**
   * Show the tab that already holds the session, or make a new tab for it. The caller loads the new
   * session into the returned store. Returns null with a notice when the tab limit is reached.
   */
  openSession(sessionId: string): OpenSessionResult | { notice: string };
  /** Show the tab at an index. An index out of range changes nothing. */
  select(index: number): void;
  next(): void;
  prev(): void;
  /**
   * Close a tab by id. A running tab is not closed: the result is "confirm", and the caller asks the
   * user, then calls confirmClose. "none" means no tab has that id.
   */
  close(id: number): CloseResult;
  /** Cancel the running turn of a tab, then close it. */
  confirmClose(id: number): Promise<void>;
  /**
   * Send a message from the shown tab. A send past the running limit is refused with a notice in that tab.
   * onAccept runs once the server accepts the turn, as in the session controller.
   */
  send(text: string, onAccept?: () => void): Promise<void>;
}

interface View {
  state: TabsState;
  tabs: TabHandle[];
}

/** The text marker of a background tab, so that the status does not rely on colour. */
function statusMark(status: Status): string {
  if (status === "running") return "[run] ";
  if (status === "failed") return "[err] ";
  if (status === "done") return "[done] ";
  return "";
}

/** The title of a tab: the first message, or the listed title of an opened session. */
function tabTitle(store: ConsoleStore): string {
  const user = store.state.timeline.find((entry) => entry.kind === "user");
  const listed = store.state.sessions.find((s) => s.session_id === store.state.session.id);
  const source = user?.text ?? listed?.title;
  if (source === undefined) return NEW_TAB_TEXT;
  const title = sessionTitle({ title: source });
  if (title === NO_MESSAGE) return NEW_TAB_TEXT;
  // "|" joins the cells of the bar and ">" marks a shown tab. Both become "?" so a title cannot make a second cell or mark (finding F-2).
  return [...title].slice(0, TAB_LABEL_CHARS).join("").replace(/[|>]/g, "?");
}

/**
 * The label of a tab: the title cut to 16 characters, with "New" before the first message. A background
 * tab adds a text marker for its status: [run], [err] or [done]. The title is cleaned, as sessionTitle does.
 */
export function tabLabel(tab: Pick<TabHandle, "store">, background = false): string {
  const mark = background ? statusMark(tab.store.state.session.status) : "";
  return `${mark}${tabTitle(tab.store)}`;
}

export function createTabSet(options: TabSetOptions): TabSet {
  const maxRunning = options.maxRunning ?? MAX_RUNNING;
  const first: TabHandle = { id: 0, ...options.makeTab(0) };
  // Every later tab copies the model list of the first store, so the picker is the same in each tab.
  const origin = first.store;
  const [view, setView] = createSignal<View>({ state: tabsState.initialTabs(), tabs: [first] });

  function newHandle(id: number): TabHandle {
    const handle: TabHandle = { id, ...options.makeTab(id) };
    handle.store.dispatch({ type: "models/loaded", models: origin.state.session.models });
    return handle;
  }

  /** Make the view match a step: handles for new ids, the old handles for the rest, in the step order. */
  function sync(step: tabsState.TabsStep): void {
    const known = new Map(view().tabs.map((tab) => [tab.id, tab] as const));
    if (step.added !== null) known.set(step.added, newHandle(step.added));
    const tabs = step.state.order.map((id) => {
      const tab = known.get(id);
      if (tab === undefined) throw new Error(`tab ${id} has no handle`);
      return tab;
    });
    setView({ state: step.state, tabs });
  }

  function runningCount(): number {
    return view().tabs.filter((tab) => tab.session.running).length;
  }

  function indexOf(id: number): number {
    return view().state.order.indexOf(id);
  }

  return {
    tabs: () => view().tabs,
    active: () => view().tabs[view().state.active],
    activeIndex: () => view().state.active,
    open() {
      const step = tabsState.open(view().state);
      if (step.notice !== null) return step.notice;
      sync(step);
      return null;
    },
    openSession(sessionId: string) {
      const existing = view().tabs.find((tab) => tab.store.state.session.id === sessionId);
      if (existing !== undefined) {
        sync(tabsState.select(view().state, indexOf(existing.id)));
        return { tab: existing, created: false };
      }
      const step = tabsState.open(view().state);
      if (step.notice !== null) return { notice: step.notice };
      sync(step);
      return { tab: view().tabs[view().state.active], created: true };
    },
    select(index: number) {
      sync(tabsState.select(view().state, index));
    },
    next() {
      sync(tabsState.next(view().state));
    },
    prev() {
      sync(tabsState.prev(view().state));
    },
    close(id: number): CloseResult {
      const index = indexOf(id);
      if (index < 0) return "none";
      if (view().tabs[index].session.running) return "confirm";
      sync(tabsState.close(view().state, index));
      return "closed";
    },
    async confirmClose(id: number): Promise<void> {
      const tab = view().tabs.find((t) => t.id === id);
      if (tab === undefined) return;
      await tab.session.cancel();
      // The list may have changed while the cancel was sent, so the index is read again.
      const index = indexOf(id);
      if (index < 0) return;
      sync(tabsState.close(view().state, index));
    },
    async send(text: string, onAccept?: () => void): Promise<void> {
      const tab = view().tabs[view().state.active];
      if (!tab.session.running && runningCount() >= maxRunning) {
        tab.store.dispatch({ type: "api/error", code: "running_limit", text: RUNNING_LIMIT_TEXT });
        return;
      }
      await tab.session.send(text, onAccept);
    },
  };
}
