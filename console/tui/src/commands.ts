// The slash commands of the terminal client. Input that starts with "/" is a command and is never
// sent as a message. This file holds the names, the fixed texts, the rows of the menus and the async
// steps. The screen (app.tsx) opens the menus and runs the commands through these functions.
import {
  ApiError,
  chordText,
  COMMAND_SPECS,
  commandLine,
  DEFAULT_LEADER,
  exportName,
  exportText,
  fetchAllHistory,
  isBlockedWhileRunning as isBlockedWhileRunningCommand,
  isKnownCommand,
  isServerCut,
  lastUserFromHistory,
  lastUserText,
  liveReadPolicy,
  markFailureText,
  menuEntries,
  NO_RETRY_TEXT,
  parseExportBytes,
  NO_SESSION_EXPORT_TEXT,
  SENT_STORED_TEXT,
  sessionLine,
  TOO_LONG_TO_RETRY,
  slashName as clientSlashName,
  type Api,
  type AwsView,
  type Chord,
  type CommandSpec,
  type CompareResult,
  type DecisionRequest,
  type OwnerMark,
  type PolicyView,
  type RulesView,
  compareRuns,
  type FindingsList,
  type ConsoleState,
  type MenuEntry,
  replyMismatch,
  templateRows,
  type HistoryPage,
  type ImportView,
  type Model,
  type RunView,
  type SessionSummary,
  type TemplateRow,
} from "console-client-core";
import { ExportFolderError } from "./export-file";
import { readExportFile } from "./import-file";
import { readDraftFile, type DraftFileRead } from "./draft-file";
import { failureOf, type ConsoleSession, type ConsoleStore } from "./session";

/** The draft read of /draft. The default is readDraftFile; a test may pass one that is slow or fails. */
export type DraftReader = (name: string, dir?: string) => Promise<DraftFileRead>;

export const UNKNOWN_TEXT = "Unknown command. Type / and press Enter to see the commands.";
export const BUSY_TEXT = "A turn is running. Wait for it to end, or press Escape to cancel it.";
export const NO_SESSION_TEXT = "There is no session to delete.";
/** The notice of /import with no file name (card 21.20r, slice B). */
export const IMPORT_USAGE_TEXT = "Use /import <file name> (a file in ~/.cerberus/exports).";
/** The name of the terminal-only draft command (ADR 0047 D3). It is not in the shared registry, so the web has no /draft. */
export const DRAFT_COMMAND = "draft";
/** The name of the terminal-only settings command (ADR 0052 D2). It is not in the shared registry, so the web has no /settings. */
export const SETTINGS_COMMAND = "settings";
/** The summary of /settings in the menu and the help. The panel says that nothing is saved (ADR 0052 D3). */
export const SETTINGS_SUMMARY = "client settings: look, layout and Save";
/** The help line of /settings. It sits after the shared commands, as its menu row does. */
export const SETTINGS_HELP_LINE = `/${SETTINGS_COMMAND}  ${SETTINGS_SUMMARY}`;
/** The notice of /draft with no name. The folder is shown by its label, never by the home folder. */
export const DRAFT_USAGE_TEXT = "Use /draft <name> (a file <name>.txt in ~/.cerberus/drafts). Nothing was read.";
/** The notice of /draft when the draft is not empty. The draft is kept. */
export const DRAFT_NOT_EMPTY_TEXT = "The draft is not empty. Clear it first.";
/** The notice of /draft while a dialog or list is open. Nothing is read. */
export const DRAFT_DIALOG_TEXT = "Close the open dialog first. Nothing was read.";
/** The hint of the leader key d. It shows how to load a draft; the leader key has no file name to read. */
export const DRAFT_HINT_TEXT = "Type /draft <name>";
/** The notice when an export cannot be saved. Nothing is written in that case. */
export const EXPORT_FAILED_TEXT = "Export failed. Nothing was saved.";
/** The export writer: it saves the text under the name and resolves to the saved path (card 21.20c). */
export type ExportWriter = (name: string, text: string) => Promise<string>;
/** The text when --last finds no session, or the list call fails (card 21.20a). */
export const NO_SESSION_TO_RESUME = "No session to resume.";
/** The notice of /run with no session open (card 21.20n). */
export const NO_RUN_TEXT = "No session is open. Open a session to see its run.";
/** The notice of /policy with extra text. The command takes no argument (card 21.20s, PR 2). */
export const POLICY_ARGUMENT_TEXT = "/policy takes no argument.";
/** The notice of /rules with extra text. The command takes no argument (ADR 0046 D7). */
export const RULES_ARGUMENT_TEXT = "/rules takes no argument.";
/** ADR 0041 D3: the AWS views. Status is live and asks first; runs and cost are recorded. */
export type AwsCommand = AwsView["command"];
export const AWS_BUSY_TEXT = "A read is already running. Press Escape to discard it.";
export const AWS_TITLE: Record<AwsCommand, string> = { status: "Status", runs: "Runs", cost: "Cost" };
/** The source each command reads. The reply carries the same value. */
export const AWS_SOURCE: Record<AwsCommand, AwsView["source"]> = { status: "live", runs: "recorded", cost: "recorded" };
/** The last row of a history list when the server has more items. */
export const MORE_ROW = "more";
/** ADR 0039 D2: one history page holds 1 to 50 items (MAX_PAGE in client-core api.ts). */
const PAGE_LIMIT = 50;
/** The registry of the commands (client-core, card 21.20b). The terminal and the web console share it. */
export type CommandInfo = CommandSpec;

/** The commands in menu order (client-core COMMAND_SPECS). */
export const COMMANDS: readonly CommandInfo[] = COMMAND_SPECS;

/** The header of the template group in the `/` menu. It is shown, but Enter on it does nothing. */
export const MENU_TEMPLATE_HEADER = "Templates";
/** The help line above the template rows (card 21.20p, S2). */
export const HELP_TEMPLATE_HEADER = "Templates. A template fills the draft. Press Enter to send it.";

/** The help text for the leader chord in use: the keys, one line per command from the registry, then the templates (F15). */
export function helpBody(leader: Chord = DEFAULT_LEADER): string {
  return [
    "Enter sends. Escape cancels a running turn. Ctrl+C clears the draft or quits.",
    "Alt+Enter adds a line break to the draft. A paste keeps its line breaks.",
    "Type / and press Enter to open the command menu.",
    `${chordText(leader)}, then a key: the leader key. The hint lists b and 1 to 9 too.`,
    ...COMMAND_SPECS.map((spec) => commandLine(spec)),
    SETTINGS_HELP_LINE,
    HELP_TEMPLATE_HEADER,
    ...templateRows("").map((row) => templateLine(row)),
  ].join("\n");
}

/** The help text with the default leader (Ctrl+L). */
export const HELP_BODY = helpBody();

/** The command name of input that starts with "/" (client-core slashName). Words after the name are not used. */
export function slashName(text: string): string | null {
  return clientSlashName(text);
}

export function isKnown(name: string): boolean {
  return isKnownCommand(name);
}

export function isBlockedWhileRunning(name: string): boolean {
  return isBlockedWhileRunningCommand(name);
}

/** One template line: "/name <hint>  summary". The hint is left out when the template takes no argument. */
export function templateLine(row: TemplateRow): string {
  const hint = row.hint === "" ? "" : ` ${row.hint}`;
  return `/${row.name}${hint}  ${row.summary}`;
}

/**
 * The rows of the `/` menu, with the entry under each row. The built-in commands come first, then a header row
 * (entry null), then the templates. The rows and the entries have the same length, so a row index maps to its entry.
 */
export interface MenuRows {
  rows: string[];
  entries: (MenuEntry | null)[];
}

export function menuRows(): MenuRows {
  const rows: string[] = [];
  const entries: (MenuEntry | null)[] = [];
  let headed = false;
  // The terminal-only /settings row sits after the shared commands and before the templates (ADR 0052 D2).
  const shared = menuEntries("");
  const settingsRow: MenuEntry = { kind: "command", name: SETTINGS_COMMAND, summary: SETTINGS_SUMMARY };
  const ordered = [...shared.filter((entry) => entry.kind === "command"), settingsRow, ...shared.filter((entry) => entry.kind !== "command")];
  for (const entry of ordered) {
    if (entry.kind === "template" && !headed) {
      headed = true;
      rows.push(MENU_TEMPLATE_HEADER);
      entries.push(null);
    }
    rows.push(entry.kind === "command" ? commandLine(entry) : templateLine(entry));
    entries.push(entry);
  }
  return { rows, entries };
}

export function slashRows(): string[] {
  return menuRows().rows;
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

/**
 * The store and the session of the shown tab (card 21.20k). They are read at each use, because the shown tab
 * changes: a command runs in the tab that is shown when it runs.
 */
export interface CommandDeps {
  api: Api;
  store: () => ConsoleStore;
  session: () => ConsoleSession;
  /** The draft read (ADR 0047 D3). Without one, readDraftFile reads the draft folder. */
  readDraft?: DraftReader;
}

/** The findings read (card 21.20r slice 2). A failure carries no server text: the panel shows its fixed text. */
export type FindingsOutcome = { ok: true; list: FindingsList } | { ok: false };

/** The tool policy read (card 21.20s, PR 2). A failure carries no server text: the panel shows its fixed text. */
export type PolicyOutcome = { ok: true; view: PolicyView } | { ok: false };

/** The house rules read (ADR 0046 D7). `off` is true when the server has no route (404): the flag is off. No server text. */
export type RulesOutcome = { ok: true; view: RulesView } | { ok: false; off: boolean };

/** The result of one owner mark save (ADR 0045 D4). A failure carries the fixed text only; `changed` is true for item_changed. */
export type MarkOutcome = { ok: true; mark: OwnerMark } | { ok: false; text: string; changed: boolean };

export function createCommands(deps: CommandDeps) {
  const { api, store, session, readDraft: readFile = readDraftFile } = deps;

  /** Show a fixed text in the footer as an error: a refusal or a notice of a failed command. */
  function notice(text: string): void {
    store().dispatch({ type: "api/error", code: "command", text });
  }

  /** Show a fixed text in the footer that is not an error (a success or a plain note). It has no "error:" label. */
  function note(text: string): void {
    store().dispatch({ type: "api/error", code: "note", text });
  }

  function failed(error: unknown): void {
    store().dispatch({ type: "api/error", ...failureOf(error) });
  }

  async function loadSessions(): Promise<void> {
    const current = store();
    try {
      const list = await api.listSessions();
      current.dispatch({ type: "sessions/loaded", sessions: list.sessions });
      // The list worked, so an old connection problem of this tab is no longer current (ADR 0050 D4).
      current.dispatch({ type: "errors/cleared" });
    } catch (error) {
      failed(error);
    }
  }

  /**
   * The background reload of the sidebar list (ADR 0050 D2). It reads only. A failed call keeps the list shown and
   * shows nothing, so a reload never shows an error line the user did not ask for.
   */
  async function reloadSessions(): Promise<void> {
    try {
      const list = await api.listSessions();
      store().dispatch({ type: "sessions/loaded", sessions: list.sessions });
    } catch {
      // The old list stays on screen.
    }
  }

  /** The run of one session (card 21.20n). Returns the view, or null with the failure shown in the footer. */
  async function loadRun(sessionId: string): Promise<RunView | null> {
    try {
      return await api.getRun(sessionId);
    } catch (error) {
      failed(error);
      return null;
    }
  }

  /** The findings and reviews, read only. Resolves to the list, or to a failure that shows no server text. */
  async function loadFindings(): Promise<FindingsOutcome> {
    try {
      return { ok: true, list: await api.getFindings() };
    } catch {
      return { ok: false };
    }
  }

  /** The tool policy, read only (card 21.20s, PR 2). Resolves to the view, or to a failure that shows no server text. */
  async function loadPolicy(): Promise<PolicyOutcome> {
    try {
      return { ok: true, view: await api.getPolicy() };
    } catch {
      return { ok: false };
    }
  }

  /** The house rules, read only (ADR 0046 D7). The session of the shown tab is asked about when one is open. */
  async function loadRules(sessionId: string | null): Promise<RulesOutcome> {
    try {
      return { ok: true, view: await api.getRules(sessionId === null ? undefined : sessionId) };
    } catch (error) {
      return { ok: false, off: error instanceof ApiError && error.status === 404 };
    }
  }

  /** Save one owner mark (ADR 0045 D4). A failure gives the fixed text of its code, never the server's text. */
  async function saveMark(body: DecisionRequest): Promise<MarkOutcome> {
    try {
      const accepted = await api.createDecision(body);
      return { ok: true, mark: accepted.owner_mark };
    } catch (error) {
      return { ok: false, text: markFailureText(error), changed: error instanceof ApiError && error.code === "item_changed" };
    }
  }

  /**
   * The compare of two runs (card 21.20j). Two GETs, left then right, and no other call. A failed read or a reply
   * for another session shows its text in the footer and gives null. Otherwise the result is returned.
   */
  async function loadCompare(leftId: string, rightId: string): Promise<CompareResult | null> {
    const left = await loadRun(leftId);
    if (left === null) return null;
    const right = await loadRun(rightId);
    if (right === null) return null;
    const mismatch = replyMismatch(leftId, left) ?? replyMismatch(rightId, right);
    if (mismatch !== null) {
      notice(mismatch);
      return null;
    }
    return compareRuns(left, right);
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
    const current = store();
    if (session().running) {
      notice(BUSY_TEXT);
      return false;
    }
    current.dispatch({ type: "session/opened", id: summary.session_id, model: summary.model, turn: summary.turns });
    // The open worked, so an old connection problem of this tab is no longer current (ADR 0050 D4).
    current.dispatch({ type: "errors/cleared" });
    try {
      const page = await api.getHistory(summary.session_id, { limit: PAGE_LIMIT });
      // A page of a session that is no longer open is dropped.
      if (current.state.session.id !== page.session_id) return false;
      current.dispatch({ type: "history/loaded", page });
      return true;
    } catch (error) {
      failed(error);
      return false;
    }
  }

  /** Load the next history page. The reducer keeps only the newest page. */
  async function loadMore(): Promise<void> {
    const current = store();
    const view = current.state.history;
    if (view === null) return;
    try {
      const page = await api.getHistory(view.sessionId, {
        offset: view.offset + view.items.length,
        limit: PAGE_LIMIT,
      });
      if (current.state.session.id !== page.session_id) return;
      current.dispatch({ type: "history/loaded", page });
    } catch (error) {
      failed(error);
    }
  }

  async function deleteSession(id: string): Promise<void> {
    const current = store();
    if (session().running) {
      notice(BUSY_TEXT);
      return;
    }
    try {
      await api.deleteSession(id);
      current.dispatch({ type: "session/deleted", id });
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
   * Read one AWS view. A view whose policy needs confirm is not sent without confirm true: the result is "ask"
   * and no read is sent (ADR 0039 D4). Resolves to the reply, or to null when the read failed, was discarded, or
   * another read is running (that read is not sent again). A failure shows its fixed text in the footer.
   */
  async function readAws(command: AwsCommand, confirm: boolean): Promise<AwsView | "ask" | null> {
    const policy = liveReadPolicy(command);
    if (policy.needsConfirm && confirm !== true) return "ask";
    if (pendingAws !== null) {
      notice(AWS_BUSY_TEXT);
      return null;
    }
    const controller = new AbortController();
    pendingAws = controller;
    try {
      // The confirm is sent only for a view that needs it; a recorded view never takes one.
      const view = await api.aws(command, policy.needsConfirm, controller.signal);
      return controller.signal.aborted ? null : view;
    } catch (error) {
      if (!controller.signal.aborted) failed(error);
      return null;
    } finally {
      if (pendingAws === controller) pendingAws = null;
    }
  }

  /**
   * Export the open session. Refused while a turn runs. The text comes from the history route only. With no
   * writer, or when the write fails, the failed notice shows and nothing is saved. Resolves to the saved path.
   */
  async function exportSession(write: ExportWriter | undefined): Promise<string | null> {
    const current = store();
    if (session().running) {
      notice(BUSY_TEXT);
      return null;
    }
    const sessionId = current.state.session.id;
    if (sessionId === null) {
      notice(NO_SESSION_EXPORT_TEXT);
      return null;
    }
    if (write === undefined) {
      notice(EXPORT_FAILED_TEXT);
      return null;
    }
    try {
      const read = await fetchAllHistory(api, sessionId);
      // A session that is no longer open is not exported.
      if (current.state.session.id !== sessionId) return null;
      const now = new Date();
      const model = current.state.session.models.find((m) => m.id === read.model)?.label ?? read.model;
      const built = exportText({ sessionId, model, turns: current.state.session.turn, now }, read.items, read.total);
      const saved = await write(exportName(sessionId, now), built.text);
      note(`Exported ${saved}`);
      return saved;
    } catch (error) {
      notice(error instanceof ExportFolderError ? error.notice : EXPORT_FAILED_TEXT);
      return null;
    }
  }

  /**
   * Read one export file by its bare name and parse it (card 21.20r, slice B). With no name, a bad name, a refused
   * file or a parse refusal, the notice shows and null comes back. Only a parsed view is returned. Nothing is sent.
   */
  async function readImport(name: string, dir?: string): Promise<ImportView | null> {
    if (name === "") {
      notice(IMPORT_USAGE_TEXT);
      return null;
    }
    const read = await readExportFile(name, dir);
    if (!read.ok) {
      notice(read.notice);
      return null;
    }
    const parsed = parseExportBytes(read.bytes);
    if (!parsed.ok) {
      notice(parsed.notice);
      return null;
    }
    return parsed.view;
  }

  /**
   * Read one draft file by its name (ADR 0047 D3). A refusal shows its notice and gives null. Nothing is written,
   * made or removed. The result is the cleaned text, which the screen puts in the draft.
   */
  async function readDraft(name: string, dir?: string): Promise<string | null> {
    if (name === "") {
      notice(DRAFT_USAGE_TEXT);
      return null;
    }
    const read = await readFile(name, dir);
    if (!read.ok) {
      notice(read.notice);
      return null;
    }
    return read.text;
  }

  /**
   * Send the last user message again as a new turn. The text is the timeline's copy of the message, or for an
   * opened session the tail of its stored messages. A cut text is never sent. One send runs at a time (session.send).
   */
  async function retryLast(): Promise<void> {
    const current = store();
    const run = session();
    if (run.running) {
      notice(BUSY_TEXT);
      return;
    }
    const sessionId = current.state.session.id;
    if (sessionId === null) {
      notice(NO_RETRY_TEXT);
      return;
    }
    let text = lastUserText(current.state.timeline);
    const fromHistory = text === null;
    if (text === null) {
      try {
        text = await lastUserFromHistory(api, sessionId);
      } catch (error) {
        failed(error);
        return;
      }
      if (current.state.session.id !== sessionId) return;
      if (text === null) {
        notice(NO_RETRY_TEXT);
        return;
      }
      if (isServerCut(text)) {
        notice(TOO_LONG_TO_RETRY);
        return;
      }
    }
    if (run.running) {
      notice(BUSY_TEXT);
      return;
    }
    // The stored text is the server's masked copy, so the user is told (the timeline text is the exact one).
    if (fromHistory) note(SENT_STORED_TEXT);
    await run.send(text);
  }

  return {
    notice,
    note,
    loadSessions,
    reloadSessions,
    loadRun,
    loadFindings,
    loadPolicy,
    loadRules,
    saveMark,
    loadCompare,
    resumeLast,
    openSession,
    loadMore,
    deleteSession,
    awsPending,
    discardAws,
    readAws,
    exportSession,
    readDraft,
    readImport,
    retryLast,
  };
}
