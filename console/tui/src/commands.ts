// The slash commands of the terminal client. Input that starts with "/" is a command and is never
// sent as a message. This file holds the names, the fixed texts, the rows of the menus and the async
// steps. The screen (app.tsx) opens the menus and runs the commands through these functions.
import { sessionLine, type Api, type AwsView, type ConsoleState, type HistoryPage, type Model, type SessionSummary } from "console-client-core";
import { failureOf, type ConsoleSession, type ConsoleStore } from "./session";

export const UNKNOWN_TEXT = "Unknown command. Type / and press Enter to see the commands.";
export const BUSY_TEXT = "A turn is running. Wait for it to end, or press Escape to cancel it.";
export const NO_SESSION_TEXT = "There is no session to delete.";
/** The text when --last finds no session, or the list call fails (card 21.20a). */
export const NO_SESSION_TO_RESUME = "No session to resume.";
/** ADR 0041 D3: the AWS views. Status is live and asks first; runs and cost are recorded. */
export type AwsCommand = AwsView["command"];
export const CONFIRM_TEXT = "Live read, costs cents. Run?";
export const AWS_BUSY_TEXT = "A read is already running. Press Escape to discard it.";
export const AWS_TITLE: Record<AwsCommand, string> = { status: "Status", runs: "Runs", cost: "Cost" };
/** The source each command reads. The reply carries the same value. */
export const AWS_SOURCE: Record<AwsCommand, AwsView["source"]> = { status: "live", runs: "recorded", cost: "recorded" };
/** The last row of a history list when the server has more items. */
export const MORE_ROW = "more";
/** ADR 0039 D2: one history page holds 1 to 50 items (MAX_PAGE in client-core api.ts). */
const PAGE_LIMIT = 50;
/** These commands change the session, so a running turn refuses them. */
const SESSION_COMMANDS = ["sessions", "new", "delete"];

export interface CommandInfo {
  name: string;
  summary: string;
}

/** The commands in menu order. */
export const COMMANDS: readonly CommandInfo[] = [
  { name: "model", summary: "choose the model for the next turn" },
  { name: "sessions", summary: "open a stored session" },
  { name: "new", summary: "start a new session" },
  { name: "delete", summary: "delete this session" },
  { name: "cancel", summary: "cancel the running turn" },
  { name: "help", summary: "show the keys and the commands" },
  { name: "quit", summary: "quit the terminal client" },
  { name: "status", summary: "live AWS status, asks first" },
  { name: "runs", summary: "recorded AWS runs" },
  { name: "cost", summary: "recorded AWS cost" },
];

export const HELP_BODY = [
  "Enter sends. Escape cancels a running turn. Ctrl+C clears the draft or quits.",
  "Type / and press Enter to open the command menu.",
  "/model  choose the model for the next turn",
  "/sessions  open a stored session",
  "/new  start a new session",
  "/delete  delete this session",
  "/cancel  cancel the running turn",
  "/help  show this help",
  "/quit  quit the terminal client",
  "/status, /runs, /cost  AWS views. Status is live and asks first.",
].join("\n");

/**
 * The command name of input that starts with "/" (after leading spaces), or null for other input.
 * A lone "/" gives "". Words after the name are not used.
 */
export function slashName(text: string): string | null {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("/")) return null;
  return trimmed.slice(1).split(/\s+/)[0] ?? "";
}

export function isKnown(name: string): boolean {
  return COMMANDS.some((command) => command.name === name);
}

export function isBlockedWhileRunning(name: string): boolean {
  return SESSION_COMMANDS.includes(name);
}

export function slashRows(): string[] {
  return COMMANDS.map((command) => `/${command.name}  ${command.summary}`);
}

export function modelRows(models: Model[]): string[] {
  return models.map((model) => `${model.label}  ${model.eval_status}`);
}

/** One session row (the shared row text of client-core: title, model, turns, busy, id prefix). */
export function sessionRow(s: SessionSummary): string {
  return sessionLine(s);
}

export function sessionRows(sessions: SessionSummary[]): string[] {
  return sessions.map((s) => sessionRow(s));
}

export function historyRow(item: HistoryPage["items"][number]): string {
  switch (item.kind) {
    case "user":
      return `you: ${item.text}`;
    case "assistant":
      return `assistant: ${item.text}`;
    case "tool_result":
      return `tool ${item.name}: ${item.text}`;
    case "model_call":
      return `estimate: ${item.input_tokens} input tokens`;
    case "turn_done":
      return `turn ${item.turn} done`;
    case "turn_failed":
      return `turn ${item.turn} failed: ${item.reason}`;
  }
}

/** The rows of the history list: the items of the page, then MORE_ROW when the server has more. */
export function historyRows(view: ConsoleState["history"]): string[] {
  if (view === null) return [];
  const rows = view.items.map((item) => historyRow(item));
  if (view.offset + view.items.length < view.total) rows.push(MORE_ROW);
  return rows;
}

export interface CommandDeps {
  api: Api;
  store: ConsoleStore;
  session: ConsoleSession;
}

export function createCommands(deps: CommandDeps) {
  const { api, store, session } = deps;

  /** Show a fixed text in the footer. */
  function notice(text: string): void {
    store.dispatch({ type: "api/error", code: "command", text });
  }

  function failed(error: unknown): void {
    store.dispatch({ type: "api/error", ...failureOf(error) });
  }

  async function loadSessions(): Promise<void> {
    try {
      const list = await api.listSessions();
      store.dispatch({ type: "sessions/loaded", sessions: list.sessions });
    } catch (error) {
      failed(error);
    }
  }

  /** --last: open the newest session. With none, or on a failed call, the notice shows and no session opens. */
  async function resumeLast(): Promise<void> {
    try {
      const list = await api.listSessions(1);
      const newest = list.sessions[0];
      if (newest === undefined) notice(NO_SESSION_TO_RESUME);
      else await openSession(newest);
    } catch {
      notice(NO_SESSION_TO_RESUME);
    }
  }

  /** Open a stored session and load its first history page. Returns true when the page is shown. */
  async function openSession(summary: SessionSummary): Promise<boolean> {
    if (session.running) {
      notice(BUSY_TEXT);
      return false;
    }
    store.dispatch({ type: "session/opened", id: summary.session_id, model: summary.model, turn: summary.turns });
    try {
      const page = await api.getHistory(summary.session_id, { limit: PAGE_LIMIT });
      // A page of a session that is no longer open is dropped.
      if (store.state.session.id !== page.session_id) return false;
      store.dispatch({ type: "history/loaded", page });
      return true;
    } catch (error) {
      failed(error);
      return false;
    }
  }

  /** Load the next history page. The reducer keeps only the newest page. */
  async function loadMore(): Promise<void> {
    const view = store.state.history;
    if (view === null) return;
    try {
      const page = await api.getHistory(view.sessionId, {
        offset: view.offset + view.items.length,
        limit: PAGE_LIMIT,
      });
      if (store.state.session.id !== page.session_id) return;
      store.dispatch({ type: "history/loaded", page });
    } catch (error) {
      failed(error);
    }
  }

  async function deleteSession(id: string): Promise<void> {
    if (session.running) {
      notice(BUSY_TEXT);
      return;
    }
    try {
      await api.deleteSession(id);
      store.dispatch({ type: "session/deleted", id });
    } catch (error) {
      failed(error);
    }
  }

  /** The AWS read in progress, or null. Only one runs at a time. */
  let pendingAws: AbortController | null = null;

  function awsPending(): boolean {
    return pendingAws !== null;
  }

  /** Discard the read in progress, if any. Its reply is then dropped. */
  function discardAws(): void {
    pendingAws?.abort();
    pendingAws = null;
  }

  /**
   * Read one AWS view. Resolves to the reply, or to null when the read failed, was discarded, or
   * another read is running (that read is not sent again). A failure shows its fixed text in the footer.
   */
  async function readAws(command: AwsCommand, confirm: boolean): Promise<AwsView | null> {
    if (pendingAws !== null) {
      notice(AWS_BUSY_TEXT);
      return null;
    }
    const controller = new AbortController();
    pendingAws = controller;
    try {
      const view = await api.aws(command, confirm, controller.signal);
      return controller.signal.aborted ? null : view;
    } catch (error) {
      if (!controller.signal.aborted) failed(error);
      return null;
    } finally {
      if (pendingAws === controller) pendingAws = null;
    }
  }

  return { notice, loadSessions, resumeLast, openSession, loadMore, deleteSession, awsPending, discardAws, readAws };
}
