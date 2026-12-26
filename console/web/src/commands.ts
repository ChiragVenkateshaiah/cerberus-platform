// The commands of the web console (ADR 0041 D3 and D5, ADR 0040 D2). A port of the terminal client's
// command logic (console/tui/src/commands.ts) for the browser. No JSX and no DOM, so bun test runs it with
// fakes. The screen opens the dialogs, the list and the select, and calls these functions.
// Fixed texts only. Server text is returned as data and is shown through SafeText, never as a fixed text.
import {
  ApiError,
  commandSpec,
  compareRuns,
  exportName,
  exportText,
  type DecisionRequest,
  type FindingsList,
  fetchAllHistory,
  markFailureText,
  type OwnerMark,
  type PolicyView,
  isServerCut,
  lastUserFromHistory,
  lastUserText,
  liveReadPolicy,
  MAX_RUN_STEPS,
  NO_RETRY_TEXT,
  parseCompareArgs,
  replyMismatch,
  chordText,
  DEFAULT_KEYMAP,
  expandTemplate,
  findTemplate,
  keymapSummary,
  NO_SESSION_EXPORT_TEXT,
  QUIT_WEB_TEXT,
  SENT_STORED_TEXT,
  sessionLine,
  TOO_LONG_TO_RETRY,
  type Api,
  type AwsView,
  type CompareResult,
  type ConsoleState,
  type HistoryPage,
  type Model,
  type RulesView,
  type RunView,
  type SessionSummary,
  type ThemeName,
} from "console-client-core";
import { themeArgument } from "./theme";
import { failureOf, type ConsoleSession, type ConsoleStore } from "./session";

export const BUSY_TEXT = "A turn is running. Wait for it to end, or press Escape to cancel it.";
export const NO_SESSION_TEXT = "There is no session to delete.";
/** The findings read (card 21.20r). A failure carries no server text: the dialog shows its fixed text. */
export type FindingsOutcome = { ok: true; list: FindingsList } | { ok: false };
/** The tool policy read (card 21.20s, PR 2). A failure carries no server text: the dialog shows its fixed text. */
export type PolicyOutcome = { ok: true; view: PolicyView } | { ok: false };
/** The notice of /policy with extra text. The command takes no argument (card 21.20s, PR 2). */
export const POLICY_ARGUMENT_TEXT = "/policy takes no argument.";
/** The house rules read (ADR 0046 D7). `session` is true when a session is open and was sent. `off` is true on a 404 (the flag is off). */
export type RulesOutcome = { ok: true; view: RulesView; session: boolean } | { ok: false; off: boolean };
/** The notice of /rules with extra text. The command takes no argument (ADR 0046 D7). */
export const RULES_ARGUMENT_TEXT = "/rules takes no argument.";
/** One mark save (ADR 0045 D4). A failure carries the fixed text; `changed` is true for item_changed (the list is read again). */
export type MarkOutcome = { ok: true; mark: OwnerMark } | { ok: false; text: string; changed: boolean };

/** The notice of /run with no session open (card 21.20n). */
export const NO_RUN_TEXT = "No session is open. Open a session to see its run.";
export const DELETE_TITLE = "Delete this session?";
export const DELETE_BODY = "The server deletes the session file.";
export const AWS_BUSY_TEXT = "A read is already running. Press Escape to discard it.";
export type AwsCommand = AwsView["command"];
export const AWS_TITLE: Record<AwsCommand, string> = { status: "Status", runs: "Runs", cost: "Cost" };
/** The source each command reads. The reply carries the same value. */
export const AWS_SOURCE: Record<AwsCommand, AwsView["source"]> = { status: "live", runs: "recorded", cost: "recorded" };
/** The last row of a history list when the server has more items. */
export const MORE_ROW = "more";
/** ADR 0039 D2: one history page holds 1 to 50 items (MAX_PAGE in client-core api.ts). */
const PAGE_LIMIT = 50;

/** The outcome of one AWS read. Only "done" carries a reply, and its text is data for SafeText. */
export type AwsOutcome =
  /** A live read was not confirmed. No read was sent; the caller shows the live dialog with No focused. */
  | { kind: "ask" }
  /** Another read is pending. The notice is set and no read was sent. */
  | { kind: "busy" }
  /** The server replied. The view is shown as it is, also when available is false. */
  | { kind: "done"; view: AwsView }
  /** The read failed. The notice is set with the fixed text of the error. */
  | { kind: "failed" }
  /** Escape discarded the read. Its reply, if it comes, is dropped. */
  | { kind: "discarded" };

export function modelRows(models: Model[]): string[] {
  return models.map((model) => `${model.label}  ${model.eval_status}`);
}

export function sessionRows(sessions: SessionSummary[]): string[] {
  return sessions.map((s) => sessionLine(s));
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

/** The body of the delete confirm. The session id is data; the rest is fixed. */
export function deleteBody(sessionId: string): string {
  return `Session ${sessionId}. ${DELETE_BODY}`;
}

/** A run cut to MAX_RUN_STEPS steps, marked truncated when it had more (card 21.20j). The input is not changed. */
function bounded(view: RunView): RunView {
  if (!Array.isArray(view.steps) || view.steps.length <= MAX_RUN_STEPS) return view;
  return { ...view, steps: view.steps.slice(0, MAX_RUN_STEPS), truncated: true };
}

export interface CommandDeps {
  api: Api;
  /** The shown tab's store and session, read at each use, so a tab switch reaches the next call (card 21.20k). */
  store: () => ConsoleStore;
  session: () => ConsoleSession;
}

export function createCommands(deps: CommandDeps) {
  const { api } = deps;
  const store = () => deps.store();
  const session = () => deps.session();

  /** The history request in progress. Each open or load takes a new id; a reply of an older id is dropped. */
  let historyRequest = 0;
  let historyPendingNow = false;
  /** The AWS read in progress, or null. Only one runs at a time. */
  let pendingAws: AbortController | null = null;

  /** Show a fixed text in the footer as an error: a refusal or a notice of a failed command. */
  function notice(text: string): void {
    store().dispatch({ type: "api/error", code: "command", text });
  }

  /** Show a fixed text in the footer that is not an error (a success or a plain note). It has no "error:" label (B2). */
  function note(text: string): void {
    store().dispatch({ type: "api/error", code: "ui-note", text });
  }

  function failed(error: unknown): void {
    store().dispatch({ type: "api/error", ...failureOf(error) });
  }

  /** True when no turn runs. Otherwise the busy text is set and the caller stops. */
  function idleOrNotice(): boolean {
    if (session().running) {
      notice(BUSY_TEXT);
      return false;
    }
    return true;
  }

  /** Escape before the history reply: the request in progress is dropped, and its reply opens nothing. */
  function discardHistory(): void {
    historyRequest += 1;
    historyPendingNow = false;
  }

  async function loadModels(): Promise<void> {
    try {
      const list = await api.listModels();
      store().dispatch({ type: "models/loaded", models: list.models });
    } catch (error) {
      failed(error);
    }
  }

  /** Set the model for the next session and the next turn. A turn already sent keeps its model. */
  function chooseModel(index: number): boolean {
    const model = store().state.session.models[index];
    if (model === undefined) return false;
    session().setModel(model.id);
    return true;
  }

  /** The findings and reviews, read only (card 21.20r). Resolves to the list, or to a failure with no server text. */
  async function loadFindings(): Promise<FindingsOutcome> {
    try {
      return { ok: true, list: await api.getFindings() };
    } catch {
      return { ok: false };
    }
  }

  /** The tool policy, read only (card 21.20s, PR 2). Resolves to the view, or to a failure with no server text. */
  async function loadPolicy(): Promise<PolicyOutcome> {
    try {
      return { ok: true, view: await api.getPolicy() };
    } catch {
      return { ok: false };
    }
  }

  /** The house rules, read only (ADR 0046 D7). The open session is sent when there is one. A 404 means the flag is off. */
  async function loadRules(): Promise<RulesOutcome> {
    const sessionId = store().state.session.id;
    try {
      return { ok: true, view: await api.getRules(sessionId ?? undefined), session: sessionId !== null };
    } catch (error) {
      return { ok: false, off: error instanceof ApiError && error.status === 404 };
    }
  }

  /** One owner mark (ADR 0045 D4). Resolves to the new mark, or to the fixed text of the failure. */
  async function saveMark(body: DecisionRequest): Promise<MarkOutcome> {
    try {
      const accepted = await api.createDecision(body);
      return { ok: true, mark: accepted.owner_mark };
    } catch (error) {
      return { ok: false, text: markFailureText(error), changed: error instanceof ApiError && error.code === "item_changed" };
    }
  }

  /** One run for the compare. A 404 shows the fixed sentence; another failure shows its usual text. Null after a notice. */
  async function fetchCompareRun(sessionId: string): Promise<RunView | null> {
    try {
      return await api.getRun(sessionId);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) notice(COMPARE_MISSING_TEXT);
      else failed(error);
      return null;
    }
  }

  /**
   * The compare of two runs (card 21.20j). Two GETs, left then right, and no other call. A reply for another
   * session is refused. Each run is cut to MAX_RUN_STEPS steps before the compare.
   */
  async function loadCompare(leftId: string, rightId: string): Promise<CompareResult | null> {
    const left = await fetchCompareRun(leftId);
    if (left === null) return null;
    const right = await fetchCompareRun(rightId);
    if (right === null) return null;
    const mismatch = replyMismatch(leftId, left) ?? replyMismatch(rightId, right);
    if (mismatch !== null) {
      notice(mismatch);
      return null;
    }
    return compareRuns(bounded(left), bounded(right));
  }

  /** /compare <id> [id]: parse the argument, then fetch and compare. A bad argument gives its notice and no fetch. */
  async function compare(arg: string): Promise<CompareResult | null> {
    const parsed = parseCompareArgs(`/compare ${arg}`, store().state.session.id);
    if (parsed.kind === "notice") {
      notice(parsed.text);
      return null;
    }
    return loadCompare(parsed.left, parsed.right);
  }

  /** Load the stored sessions. Returns true when the list is loaded; a failed load shows its notice and returns false. */
  async function loadSessions(): Promise<boolean> {
    try {
      const list = await api.listSessions();
      store().dispatch({ type: "sessions/loaded", sessions: list.sessions });
      return true;
    } catch (error) {
      failed(error);
      return false;
    }
  }

  /** The run of the open session (card 21.20n). Returns the view, or null with the notice or failure shown. */
  async function loadRun(): Promise<RunView | null> {
    const id = store().state.session.id;
    if (id === null) {
      notice(NO_RUN_TEXT);
      return null;
    }
    try {
      const view = await api.getRun(id);
      // A view of a session that is no longer open is dropped (N2).
      return store().state.session.id === id ? view : null;
    } catch (error) {
      failed(error);
      return null;
    }
  }

  /**
   * Open a stored session and load its first history page. Returns true when the page is shown.
   * A reply of an older request, or of a discarded one, is dropped.
   */
  async function openSession(summary: SessionSummary): Promise<boolean> {
    if (!idleOrNotice()) return false;
    const id = ++historyRequest;
    historyPendingNow = true;
    store().dispatch({ type: "session/opened", id: summary.session_id, model: summary.model, turn: summary.turns });
    let page: HistoryPage;
    try {
      page = await api.getHistory(summary.session_id, { limit: PAGE_LIMIT });
    } catch (error) {
      if (id === historyRequest) {
        historyPendingNow = false;
        failed(error);
      }
      return false;
    }
    if (id !== historyRequest) return false;
    historyPendingNow = false;
    // A page of a session that is no longer open is dropped.
    if (store().state.session.id !== page.session_id) return false;
    store().dispatch({ type: "history/loaded", page });
    return true;
  }

  /** Load the next history page. The reducer keeps only the newest page. Returns true when it is shown. */
  async function loadMore(): Promise<boolean> {
    const view = store().state.history;
    if (view === null) return false;
    const id = ++historyRequest;
    historyPendingNow = true;
    let page: HistoryPage;
    try {
      page = await api.getHistory(view.sessionId, {
        offset: view.offset + view.items.length,
        limit: PAGE_LIMIT,
      });
    } catch (error) {
      if (id === historyRequest) {
        historyPendingNow = false;
        failed(error);
      }
      return false;
    }
    if (id !== historyRequest) return false;
    historyPendingNow = false;
    if (store().state.session.id !== page.session_id) return false;
    store().dispatch({ type: "history/loaded", page });
    return true;
  }

  /** True while a history reply is awaited. */
  function historyPending(): boolean {
    return historyPendingNow;
  }

  /** Start a new session. Refused while a turn runs. */
  function newSession(): boolean {
    if (!idleOrNotice()) return false;
    discardHistory();
    store().dispatch({ type: "session/cleared" });
    return true;
  }

  /**
   * The id of the session to delete, for the confirm. Null after a notice: a turn runs, or no session is open.
   * Nothing is deleted here; the screen asks, and confirmDelete does the work.
   */
  function startDelete(): string | null {
    if (!idleOrNotice()) return null;
    const current = store().state.session.id;
    if (current === null) {
      notice(NO_SESSION_TEXT);
      return null;
    }
    return current;
  }

  /**
   * Delete the session after the confirm. Only an explicit true deletes: the default answer is No.
   * A turn that runs now, or a session that is no longer the open one, deletes nothing.
   */
  async function confirmDelete(sessionId: string, yes: boolean): Promise<boolean> {
    if (yes !== true) return false;
    if (!idleOrNotice()) return false;
    if (store().state.session.id !== sessionId) return false;
    try {
      await api.deleteSession(sessionId);
      store().dispatch({ type: "session/deleted", id: sessionId });
      return true;
    } catch (error) {
      failed(error);
      return false;
    }
  }

  /** True while an AWS read is pending. */
  function awsPending(): boolean {
    return pendingAws !== null;
  }

  /** Discard the AWS read in progress, if any. Its reply is then dropped. */
  function discardAws(): void {
    pendingAws?.abort();
    pendingAws = null;
  }

  /**
   * Read one AWS view. A view whose policy needs confirm is sent only when confirmed is true (ADR 0039 D4).
   * Without it the result is "ask" and no read is sent. Recorded views take no confirm.
   */
  async function readAws(command: AwsCommand, confirmed: boolean): Promise<AwsOutcome> {
    const policy = liveReadPolicy(command);
    if (policy.needsConfirm && confirmed !== true) return { kind: "ask" };
    if (pendingAws !== null) {
      notice(AWS_BUSY_TEXT);
      return { kind: "busy" };
    }
    const controller = new AbortController();
    pendingAws = controller;
    try {
      // The confirm is sent only for a view that needs it; the gate above has already seen the yes.
      const view = await api.aws(command, policy.needsConfirm, controller.signal);
      if (controller.signal.aborted) return { kind: "discarded" };
      return { kind: "done", view };
    } catch (error) {
      if (controller.signal.aborted) return { kind: "discarded" };
      failed(error);
      return { kind: "failed" };
    } finally {
      if (pendingAws === controller) pendingAws = null;
    }
  }

  /**
   * Build the export of the open session: the file name and the text. Refused while a turn runs. Nothing is
   * saved here; the screen starts the download. Resolves to null after a notice or a failed read.
   */
  async function exportSession(): Promise<{ name: string; text: string } | null> {
    if (!idleOrNotice()) return null;
    const sessionId = store().state.session.id;
    if (sessionId === null) {
      notice(NO_SESSION_EXPORT_TEXT);
      return null;
    }
    try {
      const read = await fetchAllHistory(api, sessionId);
      // A session that is no longer open is not exported.
      if (store().state.session.id !== sessionId) return null;
      const now = new Date();
      const model = store().state.session.models.find((m) => m.id === read.model)?.label ?? read.model;
      const built = exportText({ sessionId, model, turns: store().state.session.turn, now }, read.items, read.total);
      return { name: exportName(sessionId, now), text: built.text };
    } catch (error) {
      failed(error);
      return null;
    }
  }

  /**
   * Send the last user message again as a new turn. The text is the timeline's copy, or for an opened session
   * the tail of its stored messages. A cut text is never sent. Refused while a turn runs or a read is pending.
   */
  async function retryLast(): Promise<void> {
    if (session().running) {
      notice(BUSY_TEXT);
      return;
    }
    if (historyPendingNow) {
      notice(HISTORY_WAIT_TEXT);
      return;
    }
    const sessionId = store().state.session.id;
    if (sessionId === null) {
      notice(NO_RETRY_TEXT);
      return;
    }
    let text = lastUserText(store().state.timeline);
    const fromHistory = text === null;
    if (text === null) {
      try {
        text = await lastUserFromHistory(api, sessionId);
      } catch (error) {
        failed(error);
        return;
      }
      if (store().state.session.id !== sessionId) return;
      if (text === null) {
        notice(NO_RETRY_TEXT);
        return;
      }
      if (isServerCut(text)) {
        notice(TOO_LONG_TO_RETRY);
        return;
      }
    }
    if (session().running) {
      notice(BUSY_TEXT);
      return;
    }
    // The stored text is the server's masked copy, so the user is told (the timeline text is the exact one).
    if (fromHistory) note(SENT_STORED_TEXT);
    await session().send(text);
  }

  return {
    notice,
    note,
    idleOrNotice,
    exportSession,
    retryLast,
    loadModels,
    chooseModel,
    loadSessions,
    loadRun,
    loadFindings,
    loadPolicy,
    loadRules,
    saveMark,
    compare,
    openSession,
    loadMore,
    historyPending,
    discardHistory,
    newSession,
    startDelete,
    confirmDelete,
    awsPending,
    discardAws,
    readAws,
  };
}

/** The web notice of an unknown command. The web console has no "/" menu; Ctrl+K opens the command list. */
export const UNKNOWN_WEB_TEXT = "Unknown command. Press Ctrl+K to see the commands.";
/** The notice of /help on the web console (card 21.20b). */
// The web console reads no settings file, so its help shows the default keys (card 21.20i).
export const HELP_WEB_TEXT = `Press ${chordText(DEFAULT_KEYMAP.palette)} for the command list. Keys: ${keymapSummary(DEFAULT_KEYMAP)}.`;
/** The notice when a palette command with an argument finds a typed message in the draft (review fix). */
export const CLEAR_FIRST_TEXT = "Clear the message first, then choose /model";
/** The notice when a template cannot fill the draft because a typed message is in it (card 21.20p). */
export const TEMPLATE_CLEAR_TEXT = "Clear the message first.";
/** The notice of /model with a name that no model has. The typed text is never shown. */
export const NO_MODEL_TEXT = "No such model.";
/** The notice of /theme with a name that is not dark or light. The typed text is never shown. */
export const THEME_BAD_TEXT = "Choose dark or light.";
/** The notice of /compare when one of the two sessions is not found. The ids are never shown. */
export const COMPARE_MISSING_TEXT = "One of the sessions was not found. Nothing is compared.";
/** The notice of /retry and Export while a history read is pending (the read is waited for, not sent again). */
export const HISTORY_WAIT_TEXT = "Wait for the stored messages to load first.";

/** What a command does. The screen gives these; runSlash decides which one runs. Each is the button's action. */
export interface SlashDeps {
  /** True while a turn runs. Commands that change the session are refused then. */
  running(): boolean;
  /** True when a session is open. Delete is refused without one. */
  sessionOpen(): boolean;
  /** The models of the session list, in order. A name matches a model id or label, exactly. */
  models(): readonly Model[];
  /** Show a fixed text in the footer. */
  notice(text: string): void;
  /** Choose the model with this id. */
  chooseModel(id: string): void;
  /** Move the focus to the model select. */
  focusModel(): void;
  /** Open the palette. A lone "/" does this, and so does /templates (the palette lists the templates). */
  openPalette(): void;
  /** Put a filled template in the draft. The composer keeps the focus; nothing is sent (card 21.20p). */
  fillDraft(text: string): void;
  openSessions(): void;
  newSession(): void;
  askDelete(): void;
  cancel(): void;
  /** Run one AWS view from the palette or a slash command. The screen asks first when its policy needs confirm. */
  askLive(command: AwsCommand): void;
  /** Start the download of the open session (card 21.20c). */
  exportSession(): void;
  /** Send the last user message again. */
  retry(): void;
  /** Open every tool block, or fold them all when any is open (card 21.20d). */
  toggleTools(): void;
  /** Open the run view of the open session (card 21.20n). */
  openRun(): void;
  /** Compare two runs, given as the text after "/compare" (card 21.20j). */
  openCompare(arg: string): void;
  /** Open the read-only list of the findings and reviews (card 21.20r). */
  openFindings(): void;
  /** Open the read-only tool policy (card 21.20s, PR 2). */
  openPolicy(): void;
  /** Open the read-only house rules view (ADR 0046 D7). */
  openRules(): void;
  /** Open the read-only import screen: a file the user picks, read in the browser (card 21.20r, web side). */
  openImport(): void;
  /** Show a fixed text in the footer that is not an error (help, quit, a success). */
  note(text: string): void;
  /** Show a built-in theme on this page only (card 21.20e). */
  setTheme(name: ThemeName): void;
  /** The /tab command: new, close or a tab number, as the argument after the name (card 21.20k). */
  tab(arg: string): void;
  /** Move the focus to the shown tab in the tab bar (card 21.20k). */
  openTabs(): void;
}

/** The notice of a command that needs a session and has none. */
function noSessionText(name: string): string {
  if (name === "export") return NO_SESSION_EXPORT_TEXT;
  if (name === "retry") return NO_RETRY_TEXT;
  return NO_SESSION_TEXT;
}

/**
 * A name that is not a built-in command. A known template is filled with the argument text into the draft, and a
 * refusal shows its fixed notice and leaves the draft as it was (card 21.20p). Nothing is sent, and the expanded text
 * never goes back into runSlash. A template is refused while a turn runs, as the commands are.
 */
function runTemplate(name: string, arg: string, deps: SlashDeps): void {
  if (findTemplate(name) === undefined) {
    deps.notice(UNKNOWN_WEB_TEXT);
    return;
  }
  const result = expandTemplate(name, arg);
  if (result.ok) deps.fillDraft(result.text);
  else deps.notice(result.notice);
}

/**
 * Run one command by its name (client-core COMMAND_SPECS). The palette, the toolbar and a typed "/" line share
 * this path. A command that changes the session is refused while a turn runs, and delete is refused with no
 * session open. The argument is the text after the name, already cleaned and capped by the caller.
 */
export function runSlash(name: string, arg: string, deps: SlashDeps): void {
  if (name === "") {
    deps.openPalette();
    return;
  }
  const spec = commandSpec(name);
  if (spec === undefined) {
    runTemplate(name, arg, deps);
    return;
  }
  if (spec.blockedWhileRunning === true && deps.running()) {
    deps.notice(BUSY_TEXT);
    return;
  }
  if (spec.needsSession === true && !deps.sessionOpen()) {
    deps.notice(noSessionText(name));
    return;
  }
  switch (name) {
    case "model": {
      if (arg === "") {
        deps.focusModel();
        return;
      }
      const model = deps.models().find((m) => m.id === arg || m.label === arg);
      if (model === undefined) deps.notice(NO_MODEL_TEXT);
      else deps.chooseModel(model.id);
      return;
    }
    case "sessions":
      deps.openSessions();
      return;
    case "new":
      deps.newSession();
      return;
    case "delete":
      deps.askDelete();
      return;
    case "cancel":
      deps.cancel();
      return;
    case "help":
      deps.note(HELP_WEB_TEXT);
      return;
    case "quit":
      deps.note(QUIT_WEB_TEXT);
      return;
    case "status":
    case "runs":
    case "cost":
      deps.askLive(name);
      return;
    case "tools":
      deps.toggleTools();
      return;
    case "run":
      deps.openRun();
      return;
    case "compare":
      deps.openCompare(arg);
      return;
    case "findings":
      deps.openFindings();
      return;
    case "policy":
      // The policy takes no argument: extra text is refused and nothing opens.
      if (arg !== "") deps.notice(POLICY_ARGUMENT_TEXT);
      else deps.openPolicy();
      return;
    case "rules":
      // The house rules take no argument: extra text is refused and nothing opens.
      if (arg !== "") deps.notice(RULES_ARGUMENT_TEXT);
      else deps.openRules();
      return;
    case "export":
      deps.exportSession();
      return;
    case "retry":
      deps.retry();
      return;
    case "tab":
      deps.tab(arg);
      return;
    case "tabs":
      deps.openTabs();
      return;
    case "templates":
      deps.openPalette();
      return;
    case "theme": {
      const theme = themeArgument(arg);
      if (theme === null) deps.notice(THEME_BAD_TEXT);
      else deps.setTheme(theme);
      return;
    }
    case "import":
      deps.openImport();
      return;
    default:
      deps.notice(UNKNOWN_WEB_TEXT);
  }
}
