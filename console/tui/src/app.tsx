// The terminal screen. It owns the draft and the keys. It sends turns through the session
// controller, which the caller passes in, so a test can use a fake one.
import { createEffect, createSignal, Match, on, Show, Switch, type Accessor } from "solid-js";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import type { ScrollBoxRenderable } from "@opentui/core";
import { clean, DEFAULT_KEYMAP, matchAction, MAX_MESSAGE_BYTES, parseCompareArgs, toolHeader, toolPairs, type Api, type CompareResult, type Keymap, type RunView, type SessionSummary, type TimelineEntry } from "console-client-core";
import { SafeText } from "./safe";
import { clampBytes, byteLength, Composer } from "./composer";
import { Timeline } from "./timeline";
import { Footer, SidePanel } from "./status";
import { SessionsPanel } from "./sessions-panel";
import { RunPanel } from "./run-panel";
import { ComparePanel } from "./compare-panel";
import type { ConsoleSession, ConsoleStore } from "./session";
import {
  AWS_BUSY_TEXT,
  AWS_SOURCE,
  AWS_TITLE,
  BUSY_TEXT,
  COMMANDS,
  CONFIRM_TEXT,
  HELP_BODY,
  NO_RUN_TEXT,
  NO_SESSION_TEXT,
  THEME_RESTART_TEXT,
  UNKNOWN_TEXT,
  createCommands,
  historyRows,
  isBlockedWhileRunning,
  isKnown,
  modelRows,
  slashName,
  slashRows,
  type AwsCommand,
  type ExportWriter,
} from "./commands";
import { DIM } from "./colors";
import { createFocusStack, FocusContext, type FocusStack } from "./ui/focus";
import { EMPTY_TEXT, List } from "./ui/list";
import { Dialog } from "./ui/dialog";
import { AwsPanel, type AwsShown } from "./ui/aws";

/** The width from which the right panel shows. */
export const WIDE_COLUMNS = 120;
const TOP_LINE = "FAKE MODEL - synthetic text only";
const HISTORY_PENDING_TEXT = "Reading the history. Escape discards it.";
const NEWLINES = /\r\n|\r|\n/g;
// A key that types a character has no control character in it.
const TYPED = /^[^\x00-\x1f\x7f]+$/;
const HELP_LINES = HELP_BODY.split("\n").length;

/** The menus and dialogs. Only one is open at a time. */
type Panel = "slash" | "models" | "sessions" | "history" | "delete" | "help" | "status" | "aws" | "run" | "compare";

export interface AppProps {
  session: ConsoleSession;
  store: ConsoleStore;
  /** The API client. The slash commands use it for sessions, history and delete. */
  api: Api;
  /** Called by Ctrl+C when the draft is empty. The caller restores the terminal. */
  onQuit: () => void;
  /** The key chords of the actions (card 21.20i). The defaults when the caller passes none. */
  keys?: Keymap;
  /** The focus stack of the screen. The app makes its own when the caller passes none. */
  focus?: FocusStack;
  /** The --last option: open the newest session once, at start (card 21.20a). */
  resumeLast?: boolean;
  /** Saves an export (card 21.20c). Without one, /export shows the failed notice. */
  writeExport?: ExportWriter;
}

export function App(props: AppProps) {
  const focus = props.focus ?? createFocusStack();
  const [draft, setDraft] = createSignal("");
  const [cursor, setCursor] = createSignal(0);
  const [panel, setPanel] = createSignal<Panel | null>(null);
  // /tools: true opens every tool block, false folds them, null keeps each block at its default (card 21.20d).
  const [toolsOpen, setToolsOpen] = createSignal<boolean | null>(null);
  const commands = createCommands({ api: props.api, store: props.store, session: props.session });
  if (props.resumeLast) void commands.resumeLast();
  const closePanel = () => setPanel(null);
  const [aws, setAws] = createSignal<AwsShown | null>(null);
  // The id of the newest AWS read. The reply of an older or discarded read is dropped.
  let awsRequest = 0;
  // The id of the newest history open. The reply of an older or discarded open is dropped.
  let historyRequest = 0;
  const [historyPending, setHistoryPending] = createSignal(false);
  let scroller: ScrollBoxRenderable | undefined;
  const dimensions = useTerminalDimensions();
  const wide = () => dimensions().width >= WIDE_COLUMNS;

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
      // A failed read shows its text in the footer, and no panel stays open.
      if (view === null) closeAws();
      else setAws({ title: AWS_TITLE[command], source: view.source, pending: false, text: view.text });
    });
  }

  /** Open a stored session and its history. The panel opens at once, pending; only the newest request may close it. */
  function openHistory(summary: SessionSummary): void {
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

  // The open state of each tool block now shown: true when it is open. A call is failed when its result failed.
  function blockStates(): boolean[] {
    const entries: TimelineEntry[] = props.store.state.timeline;
    const pairs = toolPairs(entries);
    const states: boolean[] = [];
    for (const entry of entries) {
      if (entry.kind === "tool_call") {
        states.push(toolsOpen() ?? toolHeader(entry, pairs.resultFor(entry)).failed);
      } else if (entry.kind === "tool_result" && pairs.isStandalone(entry)) {
        states.push(toolsOpen() ?? toolHeader(undefined, entry).failed);
      }
    }
    return states;
  }

  // A new, opened or deleted session changes the id. The /tools choice of the old session is not carried over.
  createEffect(on(() => props.store.state.session.id, () => setToolsOpen(null), { defer: true }));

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
    if (view === null || panel() !== null) return;
    setRun(view);
    setPanel("run");
  }

  // The result of the last /compare (card 21.20j). It is read once when the panel opens, as the run is.
  const [compare, setCompare] = createSignal<CompareResult | null>(null);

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

  /** Run one slash command by its name. "" (a lone "/") opens the command menu. The text is the whole line (for /compare). */
  function runCommand(name: string, text = ""): void {
    if (name === "") {
      setPanel("slash");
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
      case "compare":
        void openCompare(text);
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
        // Live status reads only after Yes in the confirm, every time (ADR 0039 D4).
        setPanel("status");
        return;
      case "runs":
        openAws("runs", false);
        return;
      case "cost":
        openAws("cost", false);
        return;
      case "tools":
        // Open every block when any block is folded (or none is shown); otherwise fold every block.
        setToolsOpen(blockStates().some((open) => !open) || blockStates().length === 0);
        return;
      case "export":
        void commands.exportSession(props.writeExport);
        return;
      case "retry":
        // The history of an opened session may still load: the retry waits for it, as the other actions do.
        if (historyPending()) commands.notice(HISTORY_PENDING_TEXT);
        else void commands.retryLast();
        return;
      case "theme":
        // The theme is fixed at start-up from the settings file, so this client only says how to change it.
        commands.notice(THEME_RESTART_TEXT);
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
      // A known command clears the draft. An unknown one keeps it, so the text is not lost.
      if (name === "" || isKnown(name)) clearDraft();
      runCommand(name, text);
      return;
    }
    if (text.trim() === "") return;
    // The draft clears only after the server accepts the turn. A refused send leaves the draft as it is.
    // If the user typed more meanwhile, the draft is not cleared, so that typing is kept.
    void props.session.send(text, () => {
      if (draft() === sent) clearDraft();
    });
  }

  function pageBy(rows: number): void {
    scroller?.scrollBy(rows);
  }

  useKeyboard((key) => {
    // While a dialog or list is open, the composer gets no keys (ADR 0041 D5). The layer on top gets them.
    if (focus.isOpen()) return;
    if (key.ctrl && key.name === "c") {
      if (draft() !== "") clearDraft();
      else props.onQuit();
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
    const action = matchAction(props.keys ?? DEFAULT_KEYMAP, { key: key.name, ctrl: key.ctrl, alt: key.meta, shift: key.shift });
    if (action !== null) {
      runCommand(action === "palette" ? "" : action);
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
    // A line break in a paste is one space: the composer holds one line.
    insert(clean(new TextDecoder().decode(event.bytes).replace(NEWLINES, " ")));
  });

  return (
    <FocusContext.Provider value={focus}>
      <box flexDirection="column" width="100%" height="100%">
        <box flexShrink={0}>
          <SafeText value={TOP_LINE} fg={DIM} />
        </box>
        <box flexDirection="row" flexGrow={1}>
          <box flexDirection="column" flexGrow={1}>
            <Timeline entries={props.store.state.timeline} scrollRef={(el) => (scroller = el)} toolsOpen={toolsOpen()} />
          </box>
          <Show when={wide()}>
            <SidePanel state={props.store.state} />
          </Show>
        </box>
        <Switch>
          <Match when={panel() === "slash"}>
            <List
              items={slashRows()}
              onSelect={(i) => {
                setPanel(null);
                runCommand(COMMANDS[i].name);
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
            <Dialog title="Help" body={HELP_BODY} bodyLines={HELP_LINES} onClose={closePanel} />
          </Match>
          <Match when={panel() === "status"}>
            <Dialog
              title="Live status"
              body={CONFIRM_TEXT}
              buttons={[
                // The first button has focus, so the default is No. Only Yes reads the live status.
                { label: "No", onPress: closePanel },
                {
                  label: "Yes",
                  onPress: () => {
                    setPanel(null);
                    openAws("status", true);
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
        <Composer draft={draft()} cursor={cursor()} columns={dimensions().width} />
        <Footer state={props.store.state} />
      </box>
    </FocusContext.Provider>
  );
}
