// The chat state of the web client (ADR 0040 D3). Connect hands its API client here once. The store
// and the session are made together, so a view reads the store and sends through the session.
// The API client holds the token. This file never reads, keeps or passes on the token.
import { type Api, createConsoleStore } from "console-client-core";
import { type ConsoleSession, type ConsoleStore, type SessionOptions, createConsoleSession } from "./session";

export type ChatOptions = Omit<SessionOptions, "api" | "store">;

export interface ChatState {
  readonly store: ConsoleStore;
  readonly session: ConsoleSession;
}

/** Make the store and the session once, after Connect. The api is the only link to the server. */
export function createChatState(api: Api, options: ChatOptions = {}): ChatState {
  const store = createConsoleStore();
  const session = createConsoleSession({ ...options, api, store });
  return { store, session };
}
