// The chat state of the web client (ADR 0040 D3, card 21.20k). Connect hands its API client here once. The
// tabs are made here, one store and one session each. The store and the session of the shown tab are read
// through getters, so a view or a command always reaches the tab that is shown at the time of the call.
// The API client holds the token. This file never reads, keeps or passes on the token.
import { createSignal, type Accessor, type Setter } from "solid-js";
import { type Api, type TabSet, createConsoleStore, createTabSet } from "console-client-core";
import { createCommands } from "./commands";
import { type ConsoleSession, type ConsoleStore, type SessionOptions, createConsoleSession } from "./session";

export type ChatOptions = Omit<SessionOptions, "api" | "store">;

export interface ChatState {
  /** The open tabs (card 21.20k). The tab bar and the chords use it. */
  readonly tabs: TabSet;
  /** The store of the shown tab. Read at each use. */
  readonly store: ConsoleStore;
  /** The session of the shown tab. A send goes through the tab set, so the running limit applies. */
  readonly session: ConsoleSession;
  /** The toolbar commands: sessions, history, delete and the AWS reads. They read the shown tab at each use. */
  readonly commands: ReturnType<typeof createCommands>;
  /** The id of the running tab that the close confirm asks about, or null. */
  readonly closing: Accessor<number | null>;
  readonly setClosing: Setter<number | null>;
}

/** Make the tabs, the commands and the close state once, after Connect. The api is the only link to the server. */
export function createChatState(api: Api, options: ChatOptions = {}): ChatState {
  const tabs = createTabSet({
    makeTab: () => {
      const store = createConsoleStore();
      return { store, session: createConsoleSession({ ...options, api, store }) };
    },
  });
  const shown = () => tabs.active();
  const session: ConsoleSession = {
    get running() {
      return shown().session.running;
    },
    send: (text, onAccept) => tabs.send(text, onAccept),
    cancel: () => shown().session.cancel(),
    setModel: (model) => shown().session.setModel(model),
  };
  const commands = createCommands({ api, store: () => shown().store, session: () => session });
  const [closing, setClosing] = createSignal<number | null>(null);
  return {
    tabs,
    get store() {
      return shown().store;
    },
    session,
    commands,
    closing,
    setClosing,
  };
}
