// The terminal screen. It owns the draft and the keys. It sends turns through the session
// controller, which the caller passes in, so a test can use a fake one.
import { createEffect, createMemo, createSignal, Match, on, onCleanup, Show, Switch, type Accessor } from "solid-js";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import type { ScrollBoxRenderable } from "@opentui/core";
import { clean, completeRef, createTabSet, DEFAULT_KEYMAP, DEFAULT_LEADER, DEFAULT_THEME, DEFAULT_TOOL_BLOCKS, type ThemeName, expandTemplate, findTemplate, LEADER_DIGIT_ACTION, LEADER_IDLE, LEADER_TIMEOUT_MS, leaderStep, liveReadPolicy, matchAction, MAX_MESSAGE_BYTES, parseCompareArgs, pasteText, refAtCaret, refRows, shownSource, rawSlashArgument, slashArgument, templateRows, blockRows, blockText, focusedRow, moveFocus, NO_BLOCK_TEXT, pruneBlockUi, startBlockUi, toggleAll, toggleFocused, type Api, type BlockUi, type Chord, type CompareResult, type ImportView, type KeyAction, type Keymap, type LeaderState, type RunView, type SessionSummary, type TabSet, type ToolBlocksStart } from "console-client-core";
import { SafeText } from "./safe";
import { clampBytes, byteLength, Composer } from "./composer";
import { RefMenu } from "./ref-menu";
import { Timeline } from "./timeline";
import { Footer, SIDE_PANEL_COLUMNS, SidePanel } from "./status";
import { SessionsPanel } from "./sessions-panel";
import { RunPanel } from "./run-panel";
import { ComparePanel } from "./compare-panel";
import { IMPORT_READING_TEXT, ImportPanel } from "./import-panel";
import { FindingsPanel, type FindingsShown } from "./findings-panel";
import { PolicyPanel, type PolicyShown } from "./policy-panel";
import { RulesPanel, type RulesShown } from "./rules-panel";
import { BlockPanel } from "./block-panel";
import { TabsBar, tabRow } from "./tabs-bar";
import { Sidebar, SIDEBAR_COLUMNS, SIDEBAR_SESSIONS } from "./sidebar";
import { LeaderHint } from "./leader-hint";
import { CONNECTION_CODES, StartScreen } from "./start-screen";
import { HelpOverlay } from "./help-overlay";
import type { ConsoleSession, ConsoleStore } from "./session";
import {
  AWS_BUSY_TEXT,
  AWS_SOURCE,
  AWS_TITLE,
  BUSY_TEXT,
  DRAFT_COMMAND,
  DRAFT_DIALOG_TEXT,
  DRAFT_HINT_TEXT,
  DRAFT_NOT_EMPTY_TEXT,
  HELP_BODY,
  helpBody,
  NO_RUN_TEXT,
  NO_SESSION_TEXT,
  POLICY_ARGUMENT_TEXT,
  RULES_ARGUMENT_TEXT,
  SETTINGS_COMMAND,
  UNKNOWN_TEXT,
  createCommands,
  historyRows,
  isBlockedWhileRunning,
  isKnown,
  menuRows,
  modelRows,
  slashName,
  slashRows,
  templateLine,
  type AwsCommand,
  type DraftReader,
  type ExportWriter,
} from "./commands";
import { BG, DIM, WARN } from "./colors";
import { DRAFT_UNREADABLE_TEXT } from "./draft-file";
import { createFocusStack, FocusContext, type FocusStack } from "./ui/focus";
import { EMPTY_TEXT, List } from "./ui/list";
import { Dialog } from "./ui/dialog";
import { AwsPanel, type AwsShown } from "./ui/aws";
import { PANEL_ROWS, SettingsPanel, UNDO_TEXT, type SettingValues } from "./settings-panel";
// The key rows of the panel (ADR 0052 D2, slice ST4): the capture rules and the row values. Pure, no file import.
import { captureKey, keyValues, type CaptureInput, type KeyState } from "./settings-keys";
// The settings writer (ADR 0052 D4). app.tsx and settings-panel.tsx are the only files that may import it, and only the Save row calls it.
import { liveSettingsFiles, RELOADED_TEXT, type FileBaseline, type SettingsFiles } from "./settings-file";
import { FAILED_TEXT } from "console-client-core";

/** The width from which the right panel shows. */
export const WIDE_COLUMNS = 120;
const TOP_LINE = "FAKE MODEL - synthetic text only";
const HISTORY_PENDING_TEXT = "Reading the history. Escape discards it.";
// A key that types a character has no control character in it.
const TYPED = /^[^\x00-\x1f\x7f]+$/;
const HELP_LINES = HELP_BODY.split("\n").length;
/** Alt+1 to Alt+8 show a tab (card 21.20k). The digit is the tab number. */
const JUMP_KEY = /^[1-8]$/;
export const TAB_USAGE_TEXT = "Use /tab new, /tab close or /tab <n>.";
export const NO_SUCH_TAB_TEXT = "No tab has that number.";
/** The notice of a sidebar jump to a session the server no longer has. Its new tab is closed (ADR 0050 D5). */
export const SESSION_GONE_TEXT = "That session is gone. Its tab is closed.";
/** The wait before the sidebar list reloads, in milliseconds. A burst of turn ends makes one call (ADR 0050 D2). */
export const RELOAD_DELAY_MS = 250;
export const CLOSE_TAB_BODY = "The turn in this tab is running. Closing the tab cancels it.";

/** The menus and dialogs. Only one is open at a time. */
type Panel = "slash" | "models" | "sessions" | "history" | "delete" | "help" | "keys" | "status" | "aws" | "run" | "compare" | "import" | "tabs" | "closeTab" | "templates" | "findings" | "policy" | "rules" | "block" | "settings";

export interface AppProps {
  session: ConsoleSession;
  store: ConsoleStore;
  /** The API client. The slash commands use it for sessions, history and delete. */
  api: Api;
  /** Called by Ctrl+C when the draft is empty. The caller restores the terminal. */
  onQuit: () => void;
  /** The key chords of the actions (card 21.20i). The defaults when the caller passes none. */
  keys?: Keymap;
  /** The chord that arms the leader key (card 21.20t). Ctrl+L when the caller passes none. */
  leader?: Chord;
  /** One line about the settings file (card 21.23c). The start screen shows it; none when the caller passes none. */
  settingsNotice?: string;
  /** The settings files of the panel: open, Save and Reload (ADR 0052 D4). The files of this user by default; a test passes its own. */
  settingsFiles?: SettingsFiles;
  /** The focus stack of the screen. The app makes its own when the caller passes none. */
  focus?: FocusStack;
  /** The --last option: open the newest session once, at start (card 21.20a). */
  resumeLast?: boolean;
  /** Ask for the session list once, at start, for the sidebar (ADR 0050 D2). The start-up path sets it; a test does not. */
  sidebarList?: boolean;
  /** Saves an export (card 21.20c). Without one, /export shows the failed notice. */
  writeExport?: ExportWriter;
  /**
   * The open tabs (card 21.20k). The store and session props are the shown tab's. Without a tab set, the screen
   * has one tab, and a new tab is an error.
   */
  tabs?: TabSet;
  /** The folder /import reads (card 21.20r, slice B). Without one, the export folder of the home folder. */
  importDir?: string;
  /** The folder /draft reads (ADR 0047 D3). Without one, the draft folder of the home folder. */
  draftDir?: string;
  /** The draft read of /draft. Without one, the draft folder is read. A test passes its own (a slow or failing read). */
  readDraft?: DraftReader;
  /** The sidebar at start, at 120 columns or more (ADR 0052 D1). Shown without a value. Leader b still hides it for the run. */
  startSidebar?: boolean;
  /** The start value of the tool blocks in each session (ADR 0052 D1). auto without a value. */
  startToolBlocks?: ToolBlocksStart;
  /** The theme the client started with (ADR 0052 D2). dark without a value. The panel shows it; the colours do not change live. */
  startTheme?: ThemeName;
  /** The scope of the server (ADR 0051 D1). The status line shows it only when it is generic. None in a test. */
  serverScope?: string;
}

/** The one tab of a screen without a tab set. A second tab needs a tab set (card 21.20k). */
function singleTab(id: number, props: AppProps) {
  if (id !== 0) throw new Error("A screen without a tab set has one tab.");
  return { store: props.store, session: props.session };
}

export function App(props: AppProps) {
  const focus = props.focus ?? createFocusStack();
  const tabs = props.tabs ?? createTabSet({ makeTab: (id) => singleTab(id, props) });
  const [draft, setDraft] = createSignal("");
  const [cursor, setCursor] = createSignal(0);
  const [panel, setPanel] = createSignal<Panel | null>(null);
  // The AWS view the "status" dialog asks about. The dialog title and text come from the policy (ADR 0039 D4).
  const [liveAsk, setLiveAsk] = createSignal<AwsCommand>("status");
  // The tool blocks (ADR 0050 D5): the open choices, /tools and the focus. In memory only; a new session resets them.
  const startBlocks = props.startToolBlocks ?? DEFAULT_TOOL_BLOCKS;
  const [blockUi, setBlockUi] = createSignal<BlockUi>(startBlockUi(startBlocks));
  // The lines of the block that leader c shows (ADR 0050 D5). Read once when the panel opens.
  const [shownBlock, setShownBlock] = createSignal<string[]>([]);
  // The sidebar is shown (leader b hides it). In memory only: pane state is never saved (ADR 0050 D8).
  const [sidebarOpen, setSidebarOpen] = createSignal(props.startSidebar ?? true);
  // The client settings panel (ADR 0052 D2, slices ST2 and ST3b). The values start at the start-up values and change for
  // this run. The start values are the baseline of "(changed)"; Save and Reload move them. Leader b is not a setting (ADR 0052 D1).
  // The keys and the leader key at start-up. Undo and Reload return to them (ADR 0052 D2, D5).
  const startKeys: KeyState = { keys: props.keys ?? DEFAULT_KEYMAP, leader: props.leader ?? DEFAULT_LEADER };
  const [startValues, setStartValues] = createSignal<SettingValues>({
    theme: props.startTheme ?? DEFAULT_THEME,
    startSidebar: (props.startSidebar ?? true) ? "shown" : "hidden",
    startToolBlocks: props.startToolBlocks ?? DEFAULT_TOOL_BLOCKS,
    ...keyValues(startKeys),
  });
  const [settingValues, setSettingValues] = createSignal<SettingValues>({ ...startValues() });
  // The file calls of the panel (ADR 0052 D4). The file is read only when the panel opens, or when Save or Reload is pressed.
  const files = props.settingsFiles ?? liveSettingsFiles();
  const [fileState, setFileState] = createSignal<{ baseline: FileBaseline; note: string | null; present?: readonly string[] }>({ baseline: { kind: "absent" }, note: null });
  const [panelNotice, setPanelNotice] = createSignal<string | null>(null);
  // The keys and the leader key in use. They start at the start-up values, and Save, Undo and Reload move them (ADR 0052 D5).
  const [liveKeys, setLiveKeys] = createSignal<Keymap>(startKeys.keys);
  const [liveLeader, setLiveLeader] = createSignal<Chord>(startKeys.leader);
  const [startKeyState, setStartKeyState] = createSignal<KeyState>(startKeys);
  /** A key row took the next key press, or Escape or Ctrl+C ended the capture (ADR 0052 D2). The change lasts for this run. */
  function chordSetting(rowKey: string, input: CaptureInput | null): void {
    const outcome = captureKey({ keys: liveKeys(), leader: liveLeader() }, rowKey, input);
    setLiveKeys(outcome.state.keys);
    setLiveLeader(outcome.state.leader);
    setSettingValues({ ...settingValues(), ...keyValues(outcome.state) });
    setPanelNotice(outcome.notice);
  }
  /** A row was chosen in the panel. A layout value also applies to the shown screen now (ADR 0052 D1). The theme is not live. */
  function chooseSetting(key: string, next: string): void {
    setSettingValues({ ...settingValues(), [key]: next });
    if (key === "startSidebar") setSidebarOpen(next === "shown");
    if (key === "startToolBlocks") setBlockUi(startBlockUi(next as ToolBlocksStart));
  }
  /** Open the panel. The file baseline and the carry-over note are read now (ADR 0052 D4, step 2). Nothing is written. */
  function openSettings(): void {
    setFileState(files.open());
    setPanelNotice(null);
    setPanel("settings");
  }
  /** The rows whose value differs from the start values. Only these are written by Save (ADR 0052 D3). */
  function changedSettings(): { key: string; value: string }[] {
    const values = settingValues();
    const start = startValues();
    return PANEL_ROWS.flatMap((row) => {
      const value = values[row.key] ?? row.defaultText;
      return value === (start[row.key] ?? row.defaultText) ? [] : [{ key: row.key, value }];
    });
  }
  /** The Save row. The writer is called only from here, after Enter on that row (ADR 0052 D4). A refusal keeps the run changes. */
  function saveSettingsRow(): void {
    const result = files.save(changedSettings(), fileState().baseline);
    setPanelNotice(result.notice);
    if (result.saved) {
      setStartValues({ ...settingValues() });
      setStartKeyState({ keys: liveKeys(), leader: liveLeader() });
      setFileState(files.open());
    }
  }
  /** The Undo row (ADR 0052 D2). It drops the run changes. It reads no file and writes nothing. */
  function undoSettingsRow(): void {
    const start = startValues();
    const values = settingValues();
    // A layout row changes the shown screen, so it is put back only when the row itself changed (leader b is not a setting).
    if (values.startSidebar !== start.startSidebar) setSidebarOpen(start.startSidebar === "shown");
    if (values.startToolBlocks !== start.startToolBlocks) setBlockUi(startBlockUi(start.startToolBlocks as ToolBlocksStart));
    setLiveKeys(startKeyState().keys);
    setLiveLeader(startKeyState().leader);
    setSettingValues({ ...start });
    setPanelNotice(UNDO_TEXT);
  }
  /** The Reload row (ADR 0052 D5). It drops the run changes. A file that is not valid changes nothing and shows its line. */
  function reloadSettingsRow(): void {
    const loaded = files.reload();
    // A refused file is not used: the loader sets refused for both files, a bad, secret or failed read (ADR 0052 D5).
    if (loaded.refused === true) {
      setPanelNotice(loaded.notice ?? FAILED_TEXT);
      return;
    }
    const config = loaded.config;
    const keys: KeyState = { keys: config.keys, leader: config.leader };
    const values: SettingValues = {
      theme: config.theme,
      startSidebar: config.startSidebar ? "shown" : "hidden",
      startToolBlocks: config.startToolBlocks,
      ...keyValues(keys),
    };
    setStartValues({ ...values });
    setSettingValues({ ...values });
    setSidebarOpen(config.startSidebar);
    setBlockUi(startBlockUi(config.startToolBlocks));
    setLiveKeys(config.keys);
    setLiveLeader(config.leader);
    setStartKeyState(keys);
    setFileState(files.open());
    setPanelNotice(loaded.notice ?? RELOADED_TEXT);
  }
  // The commands read the shown tab's store and session at each use (card 21.20k).
  const commands = createCommands({ api: props.api, store: () => props.store, session: () => props.session, readDraft: props.readDraft });
  if (props.resumeLast) void commands.resumeLast();
  if (props.sidebarList) void commands.loadSessions();
  // The sidebar list reloads after a turn ends in any tab and after a jump to a new session (ADR 0050 D2). One timer
  // holds the reload, so a burst of requests makes one call. Only the start-up path (sidebarList) reloads.
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleReload(): void {
    if (!props.sidebarList) return;
    if (reloadTimer !== null) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      void commands.reloadSessions();
    }, RELOAD_DELAY_MS);
  }
  onCleanup(() => {
    if (reloadTimer !== null) clearTimeout(reloadTimer);
  });
  // A tab whose turn goes from running to done or failed is a turn end. The map keeps the last status of each tab.
  const lastStatus = new Map<number, string>();
  createEffect(() => {
    for (const tab of tabs.tabs()) {
      const status = tab.store.state.session.status;
      const before = lastStatus.get(tab.id);
      lastStatus.set(tab.id, status);
      if (before === "running" && (status === "done" || status === "failed")) scheduleReload();
    }
  });
  const closePanel = () => setPanel(null);
  const [aws, setAws] = createSignal<AwsShown | null>(null);
  // The id of the newest AWS read. The reply of an older or discarded read is dropped.
  let awsRequest = 0;
  // The id of the newest history open. The reply of an older or discarded open is dropped.
  let historyRequest = 0;
  const [historyPending, setHistoryPending] = createSignal(false);
  // The tab that the close dialog asks about (card 21.20k).
  const [closing, setClosing] = createSignal<number | null>(null);
  // The leader key (card 21.20t). Armed after the leader chord; the hint shows while it is armed. The timer ends an
  // armed leader after LEADER_TIMEOUT_MS. Each change clears the timer, and the timer ends with the screen.
  const [leader, setLeader] = createSignal<LeaderState>(LEADER_IDLE);
  let leaderTimer: ReturnType<typeof setTimeout> | undefined;
  function setLeaderState(next: LeaderState): void {
    clearTimeout(leaderTimer);
    leaderTimer = undefined;
    setLeader(next);
    if (next.armedAt !== null) leaderTimer = setTimeout(() => setLeader(LEADER_IDLE), LEADER_TIMEOUT_MS);
  }
  onCleanup(() => clearTimeout(leaderTimer));
  let scroller: ScrollBoxRenderable | undefined;
  const dimensions = useTerminalDimensions();
  const wide = () => dimensions().width >= WIDE_COLUMNS;
  // The sidebar shows at the side panel's width rule, and when it is not hidden (ADR 0050 D2).
  const sidebarShown = () => wide() && sidebarOpen();
  // The columns the timeline pane has: the screen less the sidebar and the side panel when each one shows (finding F-7).
  const paneColumns = () => dimensions().width - (sidebarShown() ? SIDEBAR_COLUMNS : 0) - (wide() ? SIDE_PANEL_COLUMNS : 0);
  // The start screen shows only on an empty tab with nothing else on the screen: no turn, no dialog, no list, no armed
  // leader, no `@` menu and an empty draft. Otherwise its rows would push the layers out of the frame (ADR 0050 D4).
  const startShown = () =>
    props.store.state.timeline.length === 0 && !focus.isOpen() && panel() === null && leader().armedAt === null && !refOpen() && !importReading() && draft() === "";
  // The last connection problem of the shown tab, for the start screen (ADR 0050 D4). Null when there is none.
  const startProblem = (): string | null => {
    const last = props.store.state.errors.at(-1);
    return last !== undefined && CONNECTION_CODES.includes(last.code) ? last.text : null;
  };

  // Insert cleaned text at the caret. The draft stays within MAX_MESSAGE_BYTES.
  function insert(text: string): void {
    const room = MAX_MESSAGE_BYTES - byteLength(draft());
    const add = clampBytes(text, room);
    if (add === "") return;
    const at = cursor();
    setDraft(draft().slice(0, at) + add + draft().slice(at));
    setCursor(at + add.length);
  }

  function clearDraft(): void {
    setDraft("");
    setCursor(0);
  }

  /** Read one AWS view and show it. The panel opens at once, pending; the reply fills it in. */
  function openAws(command: AwsCommand, confirm: boolean): void {
    // No second read while one is pending: the composer and the dialogs get no keys, so this is a guard.
    if (commands.awsPending()) {
      commands.notice(AWS_BUSY_TEXT);
      return;
    }
    const id = ++awsRequest;
    setAws({ title: AWS_TITLE[command], source: AWS_SOURCE[command], pending: true, text: "" });
    setPanel("aws");
    void commands.readAws(command, confirm).then((view) => {
      if (id !== awsRequest) return;
      // A failed read shows its text in the footer, and no panel stays open. An "ask" sends nothing and opens no panel.
      if (view === null || view === "ask") closeAws();
      else setAws({ title: AWS_TITLE[command], source: shownSource(view), pending: false, text: view.text });
    });
  }

  /** The one door to an AWS read (ADR 0039 D4). A view whose policy needs confirm opens its dialog, and sends nothing. */
  function askLive(command: AwsCommand): void {
    if (liveReadPolicy(command).needsConfirm) {
      setLiveAsk(command);
      setPanel("status");
      return;
    }
    openAws(command, false);
  }

  /** Open a stored session and its history. The panel opens at once, pending; only the newest request may close it. */
  function openHistory(summary: SessionSummary): void {
    // A session that is open in a tab selects that tab, and is not loaded again (card 21.20k).
    const opened = tabs.openSession(summary.session_id);
    if ("notice" in opened) {
      commands.notice(opened.notice);
      closePanel();
      return;
    }
    if (!opened.created) {
      closePanel();
      return;
    }
    const id = ++historyRequest;
    setHistoryPending(true);
    setPanel("history");
    void commands.openSession(summary).then((shown) => {
      // The reply of an older or discarded request opens nothing and closes nothing.
      if (id !== historyRequest) return;
      setHistoryPending(false);
      if (!shown && panel() === "history") closePanel();
    });
  }

  /** Close the history panel. A reply still pending is discarded, so it opens nothing. */
  function closeHistory(): void {
    historyRequest += 1;
    setHistoryPending(false);
    closePanel();
  }

  /** Close the AWS panel. A read still pending is discarded, so its reply opens nothing. */
  function closeAws(): void {
    awsRequest += 1;
    commands.discardAws();
    setAws(null);
    closePanel();
  }

  // The blocks now shown, and the focused one (ADR 0050 D5). With no focus set, the focus is the newest block.
  const blockRowsNow = createMemo(() => blockRows(props.store.state.timeline));
  const focusedKey = createMemo(() => focusedRow(blockUi(), blockRowsNow())?.key);

  // A new, opened or deleted session changes the id. The block choices of the old session are not carried over.
  // The start value is the one the panel holds now, so a change in the panel lasts for the run (ADR 0052 D1).
  createEffect(on(() => props.store.state.session.id, () => setBlockUi(startBlockUi(settingValues().startToolBlocks as ToolBlocksStart)), { defer: true }));
  // The open choices of blocks that are gone are dropped when the blocks change (ADR 0050 D5).
  createEffect(on(blockRowsNow, (rows) => setBlockUi(pruneBlockUi(blockUi(), rows)), { defer: true }));

  /** Fold or unfold the focused block (leader f). With no block, nothing changes. */
  function foldFocused(): void {
    setBlockUi(toggleFocused(blockUi(), blockRowsNow()));
  }

  /** Move the focus to the previous block (leader [, step -1) or the next block (leader ], step 1). With no block, nothing changes. */
  function moveBlockFocus(step: 1 | -1): void {
    setBlockUi(moveFocus(blockUi(), blockRowsNow(), step));
  }

  /** Show the focused block as text, for a copy by hand (leader c). The terminal has no clipboard (ADR 0041 D5). */
  function showFocused(): void {
    const row = focusedRow(blockUi(), blockRowsNow());
    if (row === undefined) {
      commands.notice(NO_BLOCK_TEXT);
      return;
    }
    // The panel is the full screen width, so a table row is cut to it (finding F-7).
    setShownBlock(blockText(row, dimensions().width).split("\n"));
    setPanel("block");
  }

  // The run of the open session (card 21.20n). It is read once when the panel opens; the panel never refreshes it.
  const [run, setRun] = createSignal<RunView | null>(null);

  /** Load the run of the open session, then show it. It opens only when the load worked and no other panel is open. */
  async function openRun(): Promise<void> {
    const id = props.store.state.session.id;
    if (id === null) {
      commands.notice(NO_RUN_TEXT);
      return;
    }
    const view = await commands.loadRun(id);
    // A view of a session that is no longer open is dropped (N2).
    if (view === null || panel() !== null || props.store.state.session.id !== id) return;
    setRun(view);
    setPanel("run");
  }

  // The result of the last /compare (card 21.20j). It is read once when the panel opens, as the run is.
  const [compare, setCompare] = createSignal<CompareResult | null>(null);

  // The file read by /import (card 21.20r, slice B). It is read once when the panel opens; the panel never reads again.
  const [importView, setImportView] = createSignal<ImportView | null>(null);
  // True while /import reads and parses the file. The loading line shows then; a refusal clears it with its notice.
  const [importReading, setImportReading] = createSignal(false);

  /** Read one export file by its bare name, then show it. A refusal shows its notice and opens nothing. */
  async function openImport(name: string): Promise<void> {
    setImportReading(true);
    const view = await commands.readImport(name, props.importDir);
    setImportReading(false);
    if (view === null || panel() !== null) return;
    setImportView(view);
    setPanel("import");
  }

  /** Parse "/compare <id> [id]", fetch both runs, then show the compare. A bad line shows its notice and fetches nothing. */
  async function openCompare(text: string): Promise<void> {
    const parsed = parseCompareArgs(text, props.store.state.session.id);
    if (parsed.kind === "notice") {
      commands.notice(parsed.text);
      return;
    }
    const result = await commands.loadCompare(parsed.left, parsed.right);
    if (result === null || panel() !== null) return;
    setCompare(result);
    setPanel("compare");
  }

  // The findings read (card 21.20r, slice 2). The panel opens at once, loading; only the newest open may fill it.
  const [findings, setFindings] = createSignal<FindingsShown>({ state: "loading" });
  let findingsRequest = 0;

  /** Read the findings and show them. The panel opens at once, loading. A reply for a closed panel is dropped. */
  function openFindings(): void {
    const id = ++findingsRequest;
    setFindings({ state: "loading" });
    setPanel("findings");
    void commands.loadFindings().then((outcome) => {
      if (id !== findingsRequest || panel() !== "findings") return;
      setFindings(outcome.ok ? { state: "ready", list: outcome.list } : { state: "failed" });
    });
  }

  // The tool policy read (card 21.20s, PR 2). The panel opens at once, loading; only the newest open may fill it.
  const [policy, setPolicy] = createSignal<PolicyShown>({ state: "loading" });
  let policyRequest = 0;

  /** Read the tool policy and show it. The panel opens at once, loading. A reply for a closed panel is dropped. */
  function openPolicy(): void {
    const id = ++policyRequest;
    setPolicy({ state: "loading" });
    setPanel("policy");
    void commands.loadPolicy().then((outcome) => {
      if (id !== policyRequest || panel() !== "policy") return;
      setPolicy(outcome.ok ? { state: "ready", view: outcome.view } : { state: "failed" });
    });
  }

  // The house rules read (ADR 0046 D7). The panel opens at once, loading; only the newest open may fill it.
  const [rules, setRules] = createSignal<RulesShown>({ state: "loading" });
  let rulesRequest = 0;

  /** Read the house rules of the shown session and show them. A 404 means the flag is off. A reply for a closed panel is dropped. */
  function openRules(): void {
    const id = ++rulesRequest;
    setRules({ state: "loading" });
    setPanel("rules");
    void commands.loadRules(props.store.state.session.id).then((outcome) => {
      if (id !== rulesRequest || panel() !== "rules") return;
      setRules(outcome.ok ? { state: "ready", view: outcome.view } : { state: outcome.off ? "off" : "failed" });
    });
  }

  /** Show a new empty tab. A refused tab shows the notice of the limit in the shown tab. */
  function openTab(): void {
    const refused = tabs.open();
    if (refused !== null) commands.notice(refused);
  }

  /** Close the shown tab. A running tab asks first; the default of that dialog is No. */
  function closeTab(): void {
    const id = tabs.active().id;
    if (tabs.close(id) === "confirm") {
      setClosing(id);
      setPanel("closeTab");
    }
  }

  /** Show the tab with this number, counted from 1. Other numbers show a notice. */
  function jumpTo(number: number): void {
    if (number >= 1 && number <= tabs.tabs().length) tabs.select(number - 1);
    else commands.notice(NO_SUCH_TAB_TEXT);
  }

  /**
   * Open the session with this number in the sidebar (ADR 0050 D5). It opens in a tab, and no panel opens, so the
   * composer keeps the focus. A number with no session shows a note.
   */
  function jumpSession(number: number): void {
    const summary = number >= 1 && number <= SIDEBAR_SESSIONS ? props.store.state.sessions[number - 1] : undefined;
    if (summary === undefined) {
      commands.note(`no session ${number}`);
      return;
    }
    const opened = tabs.openSession(summary.session_id);
    if ("notice" in opened) {
      commands.notice(opened.notice);
      return;
    }
    const tab = opened.tab;
    if (!opened.created) {
      // The tab was open already: it shows with no stale row.
      tab.store.dispatch({ type: "errors/cleared" });
      return;
    }
    void commands.openSession(summary).then((shown) => {
      if (shown) {
        tab.store.dispatch({ type: "errors/cleared" });
      } else {
        // The server no longer has the session, or the history did not load (finding F-4). Only not_found says gone; any other
        // failure shows its own fixed text. Its new tab closes, and the notice shows in the tab that is shown now.
        const failure = tab.store.state.errors.at(-1);
        tabs.close(tab.id);
        commands.notice(failure === undefined || failure.code === "not_found" ? SESSION_GONE_TEXT : failure.text);
      }
      scheduleReload();
    });
  }

  /** The /tab command: new, close or a tab number. */
  function runTab(argument: string): void {
    if (argument === "new") openTab();
    else if (argument === "close") closeTab();
    else if (/^[0-9]+$/.test(argument)) jumpTo(Number(argument));
    else commands.notice(TAB_USAGE_TEXT);
  }

  /**
   * Fill the draft with a draft file (ADR 0047 D3). The draft holds the typed command line (typed) until the file is
   * read: then the command line is replaced by the text. A draft with other text is kept, with a notice. It never
   * sends. A dialog or list that is open refuses it, before the read and after it. A draft that changed during the
   * read is kept.
   */
  async function loadDraft(name: string, typed: string): Promise<void> {
    if (panel() !== null || focus.isOpen()) {
      commands.notice(DRAFT_DIALOG_TEXT);
      return;
    }
    if (draft() !== typed) {
      commands.notice(DRAFT_NOT_EMPTY_TEXT);
      return;
    }
    const text = await commands.readDraft(name, props.draftDir);
    if (text === null) return;
    // A dialog or list can open during the read. Then the text is not put in the draft behind it.
    if (panel() !== null || focus.isOpen()) {
      commands.notice(DRAFT_DIALOG_TEXT);
      return;
    }
    if (draft() !== typed) {
      commands.notice(DRAFT_NOT_EMPTY_TEXT);
      return;
    }
    clearDraft();
    setDraft(text);
    setCursor(text.length);
  }

  /** Run the action of a chord. The tab actions change the tabs; the others run their command. */
  function runAction(action: KeyAction): void {
    if (action === "tabNew") openTab();
    // F1 and leader h open the help overlay (ADR 0050 D5). The /help command keeps its own dialog.
    else if (action === "help") setPanel("keys");
    else if (action === "fold") foldFocused();
    else if (action === "copy") showFocused();
    else if (action === "blockPrev") moveBlockFocus(-1);
    else if (action === "blockNext") moveBlockFocus(1);
    else if (action === "tabClose") closeTab();
    else if (action === "tabNext") tabs.next();
    else if (action === "tabPrev") tabs.prev();
    // The leader key d (ADR 0047 D3). It has no file name, so it shows how to load a draft.
    else if (action === "draft") commands.note(DRAFT_HINT_TEXT);
    // The leader b (ADR 0050 D2). The state is in memory only.
    else if (action === "sidebar") setSidebarOpen(!sidebarOpen());
    else runCommand(action === "palette" ? "" : action);
  }

  /** Put "/<name> " in the draft, so the user types the argument. Nothing is sent or run. */
  function startTemplate(name: string): void {
    const text = `/${name} `;
    setDraft(text);
    setCursor(text.length);
  }

  /** Fill the draft with the expanded template (card 21.20p, S2). A refusal keeps the draft and shows the notice. */
  function fillTemplate(name: string, argument: string): void {
    const result = expandTemplate(name, argument);
    if (!result.ok) {
      commands.notice(result.notice);
      return;
    }
    setDraft(result.text);
    setCursor(result.text.length);
  }

  /** Enter on a row of the `/` menu. The group header does nothing. A template with no argument expands at once. */
  function chooseMenuRow(index: number): void {
    const entry = menuRows().entries[index];
    if (entry === undefined || entry === null) return;
    setPanel(null);
    if (entry.kind === "command" || entry.hint === "") runCommand(entry.name);
    else startTemplate(entry.name);
  }

  /** Run one slash command by its name. "" (a lone "/") opens the command menu. The argument is the text after the name. */
  function runCommand(name: string, argument = "", typed = ""): void {
    if (name === "") {
      setPanel("slash");
      return;
    }
    // The terminal-only settings command (ADR 0052 D2). It opens the panel and sends nothing.
    if (name === SETTINGS_COMMAND) {
      openSettings();
      return;
    }
    // The terminal-only draft command (ADR 0047 D3). It is checked before the templates and the registry.
    if (name === DRAFT_COMMAND) {
      // A read that fails unexpectedly shows the fixed notice; the draft keeps the typed command line.
      loadDraft(argument, typed).catch(() => commands.notice(DRAFT_UNREADABLE_TEXT));
      return;
    }
    // A template fills the draft. It never sends and never runs a command, so its text does not come back here.
    if (!isKnown(name) && findTemplate(name) !== undefined) {
      fillTemplate(name, argument);
      return;
    }
    if (!isKnown(name)) {
      commands.notice(UNKNOWN_TEXT);
      return;
    }
    if (isBlockedWhileRunning(name) && props.session.running) {
      commands.notice(BUSY_TEXT);
      return;
    }
    switch (name) {
      case "model":
        setPanel("models");
        return;
      case "sessions":
        setPanel("sessions");
        void commands.loadSessions();
        return;
      case "run":
        void openRun();
        return;
      case "import":
        void openImport(argument);
        return;
      case "compare":
        void openCompare(argument === "" ? "/compare" : `/compare ${argument}`);
        return;
      case "new":
        props.store.dispatch({ type: "session/cleared" });
        return;
      case "delete":
        if (props.store.state.session.id === null) commands.notice(NO_SESSION_TEXT);
        else setPanel("delete");
        return;
      case "cancel":
        void props.session.cancel();
        return;
      case "help":
        setPanel("help");
        return;
      case "quit":
        props.onQuit();
        return;
      case "status":
      case "runs":
      case "cost":
        // A live view reads only after Yes in its confirm, every time (ADR 0039 D4). A recorded view opens at once.
        askLive(name);
        return;
      case "tools":
        // Open every block when any block is folded (or none is shown); otherwise fold every block.
        setBlockUi(toggleAll(blockUi(), blockRowsNow()));
        return;
      case "export":
        void commands.exportSession(props.writeExport);
        return;
      case "retry":
        // The history of an opened session may still load: the retry waits for it, as the other actions do.
        if (historyPending()) commands.notice(HISTORY_PENDING_TEXT);
        else void commands.retryLast();
        return;
      case "tab":
        runTab(argument);
        return;
      case "tabs":
        setPanel("tabs");
        return;
      case "findings":
        openFindings();
        return;
      case "policy":
        // The policy takes no argument: extra text is refused and nothing opens.
        if (argument !== "") commands.notice(POLICY_ARGUMENT_TEXT);
        else openPolicy();
        return;
      case "rules":
        // The rules take no argument: extra text is refused and nothing opens.
        if (argument !== "") commands.notice(RULES_ARGUMENT_TEXT);
        else openRules();
        return;
      case "templates":
        setPanel("templates");
        return;
      case "theme":
        // The theme row is the first row of the settings panel (ADR 0052 D2). The theme is not drawn live.
        openSettings();
        return;
      default:
        commands.notice(UNKNOWN_TEXT);
    }
  }

  function submit(): void {
    const sent = draft();
    const text = clampBytes(clean(sent), MAX_MESSAGE_BYTES);
    // Input that starts with "/" is a command. It is never sent as a message.
    const name = slashName(text);
    if (name !== null) {
      // A known command clears the draft. An unknown one keeps it, so the text is not lost. The draft command
      // clears the typed line only when its file is read (loadDraft), so a refused name keeps the text.
      if (name === "" || isKnown(name) || name === SETTINGS_COMMAND) clearDraft();
      // Only /compare reads the uncleaned line. Its ids are checked by exact shape (parseCompareArgs) and no
      // notice shows them. Every other command gets the cleaned argument.
      const argument = name === "compare" ? rawSlashArgument(clampBytes(sent, MAX_MESSAGE_BYTES)) : slashArgument(text);
      runCommand(name, argument, sent);
      return;
    }
    if (text.trim() === "") return;
    // The draft clears only after the server accepts the turn. A refused send leaves the draft as it is.
    // If the user typed more meanwhile, the draft is not cleared, so that typing is kept.
    void tabs.send(text, () => {
      if (draft() === sent) clearDraft();
    });
  }

  function pageBy(rows: number): void {
    scroller?.scrollBy(rows);
  }

  // The `@` menu (card 21.20f, slice S3). It is not a focus layer: the composer keeps the keys, so typing filters it.
  // It is open while the caret is on an open `@` token. Escape closes it for that token; the next token opens it again.
  const [refDismissed, setRefDismissed] = createSignal<number | null>(null);
  const [refMark, setRefMark] = createSignal(0);
  const [refLoading, setRefLoading] = createSignal(false);
  const refMenu = () => {
    if (panel() !== null || focus.isOpen()) return null;
    const token = refAtCaret(draft(), cursor());
    return token !== null && token.start !== refDismissed() ? token : null;
  };
  // The rows of the shown tab's session list, filtered by the text after the `@`.
  const refRowsShown = () => {
    const token = refMenu();
    return token === null ? [] : refRows(props.store.state.sessions, token.query);
  };
  const refOpen = createMemo(() => refMenu() !== null);
  // A caret that leaves the token clears the dismissal.
  createEffect(() => {
    if (refAtCaret(draft(), cursor()) === null) setRefDismissed(null);
  });
  // The mark goes back to the first row when the filter text changes.
  createEffect(on(() => refMenu()?.query, () => setRefMark(0), { defer: true }));
  // The menu loads the sessions once, when it opens with no session loaded. A loaded list is shown as it is.
  createEffect(
    on(
      refOpen,
      (open) => {
        if (!open || props.store.state.sessions.length > 0) return;
        setRefLoading(true);
        void commands.loadSessions().then(() => setRefLoading(false));
      },
      { defer: true },
    ),
  );

  /** The keys of the open `@` menu. True when the menu takes the key. Typed text is not taken: it filters the menu. */
  function refKey(name: string): boolean {
    const token = refMenu();
    if (token === null) return false;
    const rows = refRowsShown();
    const last = Math.max(0, rows.length - 1);
    const at = Math.min(refMark(), last);
    if (name === "up") setRefMark(Math.max(0, at - 1));
    else if (name === "down") setRefMark(Math.min(last, at + 1));
    else if (name === "home") setRefMark(0);
    else if (name === "end") setRefMark(last);
    else if (name === "return" || name === "kpenter" || name === "tab") {
      // With no row, the menu takes no key: Enter falls through and sends the draft, as the web client does.
      const row = rows[at];
      if (row === undefined) return false;
      const done = completeRef(draft(), cursor(), row.id);
      // The insert is refused when the text would pass the message limit. The menu stays open.
      if (done === null) return true;
      setDraft(done.text);
      setCursor(done.caret);
    } else if (name === "escape") setRefDismissed(token.start);
    else return false;
    return true;
  }

  useKeyboard((key) => {
    // While a dialog or list is open, the composer gets no keys (ADR 0041 D5). The layer on top gets them.
    if (focus.isOpen()) {
      // A layer that opened while the leader was armed ends the leader, so the next key after it is not swallowed.
      if (leader().armedAt !== null) setLeaderState(LEADER_IDLE);
      return;
    }
    if (key.ctrl && key.name === "c") {
      setLeaderState(LEADER_IDLE);
      if (draft() !== "") clearDraft();
      else props.onQuit();
      return;
    }
    // The leader key (card 21.20t). It arms only here, so no dialog, panel or list is open. Armed, the next key
    // runs its action or cancels, and is never typed. Escape only closes the hint: it does not cancel a turn.
    const before = leader();
    const step = leaderStep(before, { key: key.name, ctrl: key.ctrl, alt: key.meta, shift: key.shift }, Date.now(), liveLeader());
    if (step.state !== before) setLeaderState(step.state);
    if (step.action !== null) {
      // The digit action jumps to the session with that number (ADR 0050 D5). The others run their action.
      if (step.action === LEADER_DIGIT_ACTION) jumpSession(Number(key.name));
      else runAction(step.action);
      return;
    }
    if (step.swallowed) return;
    // The `@` menu takes its keys before Escape cancels a turn, so the first Escape only closes the menu.
    if (!key.ctrl && !key.meta && refKey(key.name)) return;
    // Alt+Enter adds a line break to the draft. Enter alone sends it (ADR 0047 D2).
    if (key.meta && (key.name === "return" || key.name === "kpenter")) {
      insert("\n");
      return;
    }
    if (key.name === "return" || key.name === "kpenter") {
      submit();
      return;
    }
    if (key.name === "escape") {
      void props.session.cancel();
      return;
    }
    if (key.name === "pageup") {
      pageBy(-(scroller?.height ?? 0));
      return;
    }
    if (key.name === "pagedown") {
      pageBy(scroller?.height ?? 0);
      return;
    }
    // A chord of the keymap runs its action (card 21.20i). A chord is never typed text.
    // Alt+1 to Alt+8 show a tab (card 21.20k). The keymap cannot bind these keys.
    if (key.meta && JUMP_KEY.test(key.name)) {
      jumpTo(Number(key.name));
      return;
    }
    const action = matchAction(liveKeys(), { key: key.name, ctrl: key.ctrl, alt: key.meta, shift: key.shift });
    if (action !== null) {
      runAction(action);
      return;
    }
    if (key.ctrl || key.meta) return;
    if (key.name === "backspace") {
      const at = cursor();
      if (at === 0) return;
      setDraft(draft().slice(0, at - 1) + draft().slice(at));
      setCursor(at - 1);
      return;
    }
    if (key.name === "left") {
      setCursor(Math.max(0, cursor() - 1));
      return;
    }
    if (key.name === "right") {
      setCursor(Math.min(draft().length, cursor() + 1));
      return;
    }
    if (TYPED.test(key.sequence)) insert(clean(key.sequence));
  });

  usePaste((event) => {
    event.preventDefault();
    // While a dialog or list is open, a paste does not reach the draft.
    if (focus.isOpen()) return;
    // A line break in a paste is kept as "\n" (ADR 0047 D2). CRLF and CR become LF.
    insert(pasteText(new TextDecoder().decode(event.bytes)));
  });

  return (
    <FocusContext.Provider value={focus}>
      <box backgroundColor={BG} flexDirection="column" width="100%" height="100%">
        <box flexShrink={0}>
          <SafeText value={TOP_LINE} fg={WARN} />
        </box>
        <TabsBar tabs={tabs.tabs()} active={tabs.activeIndex()} />
        <box flexDirection="row" flexGrow={1}>
          <Show when={sidebarShown()}>
            <Sidebar sessions={props.store.state.sessions} current={props.store.state.session.id} tabs={tabs.tabs()} active={tabs.activeIndex()} />
          </Show>
          <box flexDirection="column" flexGrow={1}>
            <Show when={startShown()}>
              <StartScreen notice={TOP_LINE} keys={liveKeys()} leader={liveLeader()} sessions={props.store.state.sessions} problem={startProblem()} settingsNotice={props.settingsNotice} />
            </Show>
            <Timeline entries={props.store.state.timeline} scrollRef={(el) => (scroller = el)} blocks={blockUi()} focusKey={focusedKey()} paneColumns={paneColumns()} />
          </box>
          <Show when={wide()}>
            <SidePanel state={props.store.state} />
          </Show>
        </box>
        <Switch>
          <Match when={panel() === "slash"}>
            <List
              items={slashRows()}
              onSelect={chooseMenuRow}
              onClose={closePanel}
            />
          </Match>
          <Match when={panel() === "templates"}>
            <List
              items={templateRows("").map((row) => templateLine(row))}
              onSelect={(i) => {
                const row = templateRows("")[i];
                setPanel(null);
                if (row !== undefined) startTemplate(row.name);
              }}
              onClose={closePanel}
            />
          </Match>
          <Match when={panel() === "models"}>
            <List
              items={modelRows(props.store.state.session.models)}
              onSelect={(i) => {
                // The model is used by the next new session and the next turn.
                props.session.setModel(props.store.state.session.models[i].id);
                setPanel(null);
              }}
              onClose={closePanel}
            />
          </Match>
          <Match when={panel() === "sessions"}>
            <SessionsPanel sessions={props.store.state.sessions} onOpen={openHistory} onClose={closePanel} />
          </Match>
          <Match when={panel() === "run"}>
            <Show when={run()}>{(view: Accessor<RunView>) => <RunPanel view={view()} onClose={closePanel} />}</Show>
          </Match>
          <Match when={panel() === "compare"}>
            <Show when={compare()}>{(result: Accessor<CompareResult>) => <ComparePanel result={result()} onClose={closePanel} />}</Show>
          </Match>
          <Match when={panel() === "import"}>
            <Show when={importView()}>{(view: Accessor<ImportView>) => <ImportPanel view={view()} onClose={closePanel} />}</Show>
          </Match>
          <Match when={panel() === "history"}>
            <List
              items={historyRows(props.store.state.history)}
              emptyText={historyPending() ? HISTORY_PENDING_TEXT : EMPTY_TEXT}
              onSelect={(i) => {
                const view = props.store.state.history;
                // The row after the items is "more".
                if (view !== null && i === view.items.length) void commands.loadMore();
              }}
              onClose={closeHistory}
            />
          </Match>
          <Match when={panel() === "findings"}>
            <FindingsPanel
              shown={findings()}
              onClose={closePanel}
              onMark={(body) => commands.saveMark(body)}
              onReread={openFindings}
            />
          </Match>
          <Match when={panel() === "policy"}>
            <PolicyPanel shown={policy()} onClose={closePanel} />
          </Match>
          <Match when={panel() === "block"}>
            <BlockPanel lines={shownBlock()} onClose={closePanel} />
          </Match>
          <Match when={panel() === "settings"}>
            <SettingsPanel values={settingValues()} baseline={startValues()} inFile={fileState().present} onChoose={chooseSetting} onChord={chordSetting} onSave={saveSettingsRow} onUndo={undoSettingsRow} onReload={reloadSettingsRow} fileNote={fileState().note} notice={panelNotice()} onClose={closePanel} />
          </Match>
          <Match when={panel() === "rules"}>
            <RulesPanel shown={rules()} onClose={closePanel} />
          </Match>
          <Match when={panel() === "tabs"}>
            <List
              items={tabs.tabs().map((tab, index) => tabRow(tab, index, tabs.activeIndex()))}
              onSelect={(i) => {
                setPanel(null);
                tabs.select(i);
              }}
              onClose={closePanel}
            />
          </Match>
          <Match when={panel() === "closeTab"}>
            <Dialog
              title="Close this tab?"
              body={CLOSE_TAB_BODY}
              buttons={[
                // The first button has focus, so the default is No.
                { label: "No", onPress: closePanel },
                {
                  label: "Yes",
                  onPress: () => {
                    setPanel(null);
                    const id = closing();
                    if (id !== null) void tabs.confirmClose(id);
                  },
                },
              ]}
              onClose={closePanel}
            />
          </Match>
          <Match when={panel() === "delete"}>
            <Dialog
              title="Delete this session?"
              body={`Session ${props.store.state.session.id ?? "none"}. The server deletes the session file.`}
              buttons={[
                // The first button has focus, so the default is No.
                { label: "No", onPress: closePanel },
                {
                  label: "Yes",
                  onPress: () => {
                    setPanel(null);
                    const current = props.store.state.session.id;
                    if (current !== null) void commands.deleteSession(current);
                  },
                },
              ]}
              onClose={closePanel}
            />
          </Match>
          <Match when={panel() === "help"}>
            <Dialog title="Help" body={helpBody(liveLeader())} bodyLines={HELP_LINES} onClose={closePanel} />
          </Match>
          <Match when={panel() === "keys"}>
            <HelpOverlay keys={liveKeys()} leader={liveLeader()} onClose={closePanel} />
          </Match>
          <Match when={panel() === "status"}>
            <Dialog
              // The source scan allows only a literal title. The title is the status view's policy title (LIVE_TITLE).
              title="Live status"
              body={liveReadPolicy(liveAsk()).text}
              buttons={[
                // The first button has focus, so the default is No. Only Yes reads the live view.
                { label: "No", onPress: closePanel },
                {
                  label: "Yes",
                  onPress: () => {
                    setPanel(null);
                    openAws(liveAsk(), true);
                  },
                },
              ]}
              onClose={closePanel}
            />
          </Match>
          <Match when={panel() === "aws"}>
            <Show when={aws()}>
              {(shown: Accessor<AwsShown>) => <AwsPanel shown={shown()} onClose={closeAws} />}
            </Show>
          </Match>
        </Switch>
        <Show when={refOpen()}>
          <RefMenu
            rows={refRowsShown()}
            mark={Math.min(refMark(), Math.max(0, refRowsShown().length - 1))}
            loading={refLoading()}
            noSessions={props.store.state.sessions.length === 0}
          />
        </Show>
        <Show when={leader().armedAt !== null}>
          <LeaderHint />
        </Show>
        <Show when={importReading()}>
          <SafeText value={IMPORT_READING_TEXT} fg={DIM} maxLines={1} />
        </Show>
        <Composer draft={draft()} cursor={cursor()} columns={dimensions().width} />
        <Footer state={props.store.state} scope={props.serverScope} />
      </box>
    </FocusContext.Provider>
  );
}
