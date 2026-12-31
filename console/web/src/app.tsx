// The connected screen (ADR 0040 D2): the banner, the toolbar, the status bar, the history list, the timeline,
// the composer and a footer notice line. The toolbar opens the confirm dialogs, the sessions panel and the AWS
// view panel. While a layer is open the composer is read-only, and Escape discards a pending AWS read.
// Each dialog and list is tested with the keyboard in e2e/keyboard.spec.ts (ADR 0040 D2).
import { createEffect, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { type AwsView, commandSpec, type CompareResult, DEFAULT_KEYMAP, DEFAULT_LEADER, findTemplate, isKnownCommand, type KeyAction, LEADER_IDLE, leaderStep, type LeaderState, liveReadPolicy, LEADER_TIMEOUT_MS, matchAction, rawSlashArgument, type RunView, slashArgument, slashName } from "console-client-core";
import { AwsPanel } from "./aws-view";
import type { ChatState } from "./chat-state";
import { ConfirmDialog } from "./dialog";
import { ComparePanel } from "./compare-panel";
import { download } from "./download";
import { setTheme } from "./theme";
import { Composer, type ComposerHandle } from "./composer";
import {
  type AwsCommand,
  DELETE_TITLE,
  MORE_ROW,
  deleteBody,
  CLEAR_FIRST_TEXT,
  TEMPLATE_CLEAR_TEXT,
  historyRows,
  runSlash,
  type SlashDeps,
} from "./commands";
import { CommandPalette } from "./palette";
import { FindingsPanel } from "./findings-panel";
import { ImportPanel } from "./import-panel";
import { PolicyPanel } from "./policy-panel";
import { createPolicyRead, type PolicyShown } from "./policy-logic";
import { RulesPanel } from "./rules-panel";
import { createRulesRead, type RulesShown } from "./rules-logic";
import { applyMark, createFindingsRead, type FindingsShown } from "./findings-logic";
import { List } from "./list";
import { modelOf } from "./model-of";
import { SafeText } from "./safe";
import { ModelSelect } from "./select";
import { RunPanel } from "./run-panel";
import { SessionsPanel } from "./sessions";
import { Banner, StatusBar } from "./status";
import { createToolView } from "./tool-view";
import { Timeline } from "./timeline";
import { focusShownTab, jumpNumber, jumpTo, runTabChord, runTabCommand } from "./tabs-logic";
import { LeaderHint } from "./leader";
import { leaderHintRows, webCanRun } from "./leader-logic";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
// The hint rows of the leader key: the actions the web can run, from the shared tables (leader-logic.ts).
const LEADER_ROWS = leaderHintRows();
// The actions the web answers to a chord (card 21.20i, review F1). The other actions have no web chord.
const WEB_ACTIONS: readonly KeyAction[] = ["palette", "help", "tabNew", "tabClose", "tabNext", "tabPrev"];
const BUTTON = `rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;

/** A confirm the screen shows: the delete of one session, or a live read (asked every time, ADR 0039 D4). */
type Confirm = { kind: "delete"; sessionId: string } | { kind: "live"; command: AwsCommand };

export function ChatView(props: { chat: ChatState }) {
  const state = props.chat.store.state;
  const commands = props.chat.commands;
  // The open or folded state of the tool blocks. /tools opens or folds all of them (card 21.20d).
  const tools = createToolView();
  // A new, opened or deleted session changes the id. The tool choices of the old session must not reach the new one.
  createEffect(on(() => state.session.id, () => tools.reset(), { defer: true }));
  const [confirm, setConfirm] = createSignal<Confirm | null>(null);
  const [sessionsOpen, setSessionsOpen] = createSignal(false);
  const [view, setView] = createSignal<AwsView | null>(null);
  // The run of the open session (card 21.20n). Read once when the panel opens; the panel never refreshes it.
  const [run, setRun] = createSignal<RunView | null>(null);
  // The result of the last /compare (card 21.20j). Made before the panel opens, as the run is.
  const [compare, setCompare] = createSignal<CompareResult | null>(null);
  // The findings dialog (card 21.20r): loading at once, then the reply. A reply after a close is dropped.
  const [findings, setFindings] = createSignal<FindingsShown | null>(null);
  const findingsRead = createFindingsRead(() => commands.loadFindings(), (shown) => setFindings(shown));
  // The tool policy dialog (card 21.20s, PR 2): loading at once, then the reply. A reply after a close is dropped.
  const [policy, setPolicy] = createSignal<PolicyShown | null>(null);
  const policyRead = createPolicyRead(() => commands.loadPolicy(), (shown) => setPolicy(shown));
  // The house rules view (ADR 0046 D7): loading at once, then the reply. Read only. A reply after a close is dropped.
  const [rules, setRules] = createSignal<RulesShown | null>(null);
  const rulesRead = createRulesRead(() => commands.loadRules(), (shown) => setRules(shown));
  // True while an AWS read is pending. Escape then discards it (AWS_BUSY_TEXT says so).
  const [reading, setReading] = createSignal(false);
  const [chosen, setChosen] = createSignal<string | null>(null);
  // The id of the AWS read in progress. Escape takes a new id too, so a reply of a discarded read is dropped.
  let viewRequest = 0;
  // The id of the sessions load in progress. Only the newest load may open the panel.
  let sessionsRequest = 0;
  const [paletteOpen, setPaletteOpen] = createSignal(false);
  // The import dialog (card 21.20r, web side): a file the user picks, read in this page. Nothing is sent.
  const [importOpen, setImportOpen] = createSignal(false);
  // The control that had the focus when the palette opened. Focus goes back there when no other layer opens.
  let paletteOpener: HTMLElement | null = null;
  let composer: ComposerHandle | undefined;

  // True while any layer is open. The composer is then read-only, so typing and paste do not reach it.
  const layerOpen = () => confirm() !== null || props.chat.closing() !== null || sessionsOpen() || view() !== null || run() !== null || compare() !== null || findings() !== null || policy() !== null || rules() !== null || importOpen() || paletteOpen();
  const modelId = () => chosen() ?? modelOf(state)?.id ?? null;
  // The footer shows the last refusal or the last note. A note (code "ui-note") is shown without an error label (B2).
  const notice = () => state.errors.filter((e) => e.code === "command" || e.code === "ui-note").at(-1)?.text ?? "";
  const confirmHeading = () => {
    const c = confirm();
    return c?.kind === "live" ? liveReadPolicy(c.command).title : c?.kind === "delete" ? DELETE_TITLE : "";
  };
  const confirmBody = () => {
    const c = confirm();
    return c?.kind === "live" ? liveReadPolicy(c.command).text : c?.kind === "delete" ? deleteBody(c.sessionId) : "";
  };

  function focusDraft(): void {
    document.getElementById("draft")?.focus();
  }

  function askDelete(): void {
    const sessionId = commands.startDelete();
    if (sessionId !== null) setConfirm({ kind: "delete", sessionId });
  }

  // Export builds the text, then starts one download of it. The notice names the file, never the content.
  async function exportSession(): Promise<void> {
    const out = await commands.exportSession();
    if (out !== null && download(out.name, out.text)) commands.note(`Export started: ${out.name}`);
  }

  function onConfirm(): void {
    const c = confirm();
    setConfirm(null);
    if (c?.kind === "delete") void commands.confirmDelete(c.sessionId, true);
    if (c?.kind === "live") void readView(c.command, true);
  }

  // One AWS read. A busy call only sets the busy notice; the read in progress keeps the reading flag.
  async function readView(command: AwsCommand, confirmed: boolean): Promise<void> {
    if (commands.awsPending()) {
      await commands.readAws(command, confirmed);
      return;
    }
    const id = ++viewRequest;
    setReading(true);
    const outcome = await commands.readAws(command, confirmed);
    // A discarded read, or a read that a newer id replaced, changes no flag and shows nothing.
    if (id !== viewRequest) return;
    setReading(false);
    // One layer at a time: a reply that comes while another layer is open is dropped.
    if (outcome.kind === "done" && !layerOpen()) setView(outcome.view);
  }

  // The one door to an AWS read (ADR 0039 D4). A view whose policy needs confirm opens its dialog and sends nothing.
  function askLive(command: AwsCommand): void {
    if (liveReadPolicy(command).needsConfirm) setConfirm({ kind: "live", command });
    else void readView(command, false);
  }

  // The list is loaded before the panel opens, so the rows do not change under the focus of the panel.
  // The panel opens only when the load worked, it is the newest load, and no other layer is open.
  async function openSessions(): Promise<void> {
    const id = ++sessionsRequest;
    const loaded = await commands.loadSessions();
    if (!loaded || id !== sessionsRequest || layerOpen()) return;
    setSessionsOpen(true);
  }

  // The run is loaded before the view opens. The view opens only when the load worked and no other layer is open.
  async function openRun(): Promise<void> {
    const loaded = await commands.loadRun();
    if (loaded !== null && !layerOpen()) setRun(loaded);
  }

  // /compare: the two runs are fetched before the panel opens. The panel opens only when no other layer is open.
  async function openCompare(arg: string): Promise<void> {
    const result = await commands.compare(arg);
    if (result !== null && !layerOpen()) setCompare(result);
  }

  // /findings (card 21.20r): the dialog opens at once, loading. It opens only when no other layer is open.
  function showFindings(): void {
    if (!layerOpen()) findingsRead.open();
  }

  // /policy (card 21.20s, PR 2): the dialog opens at once, loading. It opens only when no other layer is open.
  function showPolicy(): void {
    if (!layerOpen()) policyRead.open();
  }

  // /rules (ADR 0046 D7): the view opens at once, loading. It opens only when no other layer is open.
  function showRules(): void {
    if (!layerOpen()) rulesRead.open();
  }

  // /import (card 21.20r, web side): the dialog opens with nothing picked. It opens only when no other layer is open.
  function showImport(): void {
    if (!layerOpen()) setImportOpen(true);
  }

  // A session that is open in a tab selects that tab and is not loaded again (card 21.20k).
  function openRow(sessionId: string): void {
    const summary = state.sessions.find((s) => s.session_id === sessionId);
    setSessionsOpen(false);
    if (summary === undefined) return;
    const shownBefore = props.chat.store;
    const opened = props.chat.tabs.openSession(sessionId);
    if ("notice" in opened) commands.notice(opened.notice);
    // The history loads for a new tab, and for the tab that is already shown. Another open tab is only selected.
    else if (opened.created || opened.tab.store === shownBefore) void commands.openSession(summary);
  }

  // The last history row is the "more" row: it loads the next page. Other rows only show text.
  function onHistoryRow(index: number): void {
    const rows = historyRows(state.history);
    if (index === rows.length - 1 && rows[index] === MORE_ROW) void commands.loadMore();
  }

  function onModel(id: string): void {
    const index = state.session.models.findIndex((m) => m.id === id);
    if (index < 0) return;
    setChosen(id);
    commands.chooseModel(index);
  }

  // Ctrl+K (Cmd+K on Mac) opens the palette. Only a plain chord with no other layer open does it.
  function openPalette(): void {
    if (layerOpen()) return;
    paletteOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPaletteOpen(true);
  }

  function closePalette(): void {
    setPaletteOpen(false);
    paletteOpener?.focus();
  }

  // The palette ran a command. A command with an argument goes into the composer as "/name ". Any other
  // command runs now. The focus goes back to the opener only when the command opened no other layer.
  function onPaletteRun(name: string): void {
    setPaletteOpen(false);
    const spec = commandSpec(name);
    const template = spec === undefined ? findTemplate(name) : undefined;
    if (spec?.arg !== undefined || (template !== undefined && template.args.length > 0)) {
      // A typed message stays as it is; the notice says what to do.
      if (composer?.insert(`/${name} `) !== true) {
        commands.notice(template === undefined ? CLEAR_FIRST_TEXT : TEMPLATE_CLEAR_TEXT);
        paletteOpener?.focus();
      }
      return;
    }
    // The focus goes to the opener before the command runs. A confirm then records the opener, so it returns there.
    paletteOpener?.focus();
    runSlash(name, "", slashDeps());
  }

  // The actions a command runs. The buttons and a typed "/" line use the same functions.
  function slashDeps(): SlashDeps {
    return {
      running: () => props.chat.session.running,
      sessionOpen: () => state.session.id !== null,
      models: () => state.session.models,
      notice: (text) => commands.notice(text),
      chooseModel: (id) => onModel(id),
      focusModel: () => document.getElementById("model-trigger")?.focus(),
      openPalette,
      openSessions: () => void openSessions(),
      newSession: () => {
        commands.newSession();
      },
      askDelete,
      cancel: () => void props.chat.session.cancel(),
      askLive,
      exportSession: () => void exportSession(),
      retry: () => void commands.retryLast(),
      toggleTools: () => tools.toggleAll(),
      openRun: () => void openRun(),
      openCompare: (arg) => void openCompare(arg),
      openFindings: () => showFindings(),
      openPolicy: () => showPolicy(),
      openRules: () => showRules(),
      openImport: () => showImport(),
      note: (text) => commands.note(text),
      setTheme: (name) => setTheme(name),
      tab: (arg) => runTabCommand(props.chat, arg),
      openTabs: () => focusShownTab(),
      fillDraft: (text) => {
        if (composer?.insert(text) !== true) commands.notice(TEMPLATE_CLEAR_TEXT);
      },
    };
  }

  // A draft that starts with "/" is a command. The composer passes the cleaned text and the raw line, both capped.
  // It returns false for an unknown name, so the composer keeps the text. The notice does not repeat it.
  // A template returns false too: the composer then keeps the draft, which holds the expansion (or the unchanged command).
  function onCommand(text: string, raw: string): boolean {
    const name = slashName(text) ?? "";
    // Only /compare reads the uncleaned line. Its ids are checked by exact shape (parseCompareArgs) and no notice shows them.
    // Every other command gets the cleaned argument.
    runSlash(name, name === "compare" ? rawSlashArgument(raw) : slashArgument(text), slashDeps());
    return name === "" || isKnownCommand(name);
  }

  // The keys of the actions (card 21.20i, 21.20k). The web reads no settings file, so it uses the defaults. Meta
  // counts as Ctrl, as the palette chord always has. Only the palette, the help and the tab chords are active
  // here: the other chords are not bound on the web, so Ctrl+X, Ctrl+Y and the browser find keys reach the composer.
  // Alt+1 to Alt+8 show a tab. They match the digit key by its code, so a key layout does not change them.
  function onChord(event: KeyboardEvent): void {
    const action = matchAction(DEFAULT_KEYMAP, { key: event.key, ctrl: event.ctrlKey || event.metaKey, alt: event.altKey, shift: event.shiftKey });
    const jump = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey ? jumpNumber(event.code) : 0;
    if (jump === 0 && (action === null || !WEB_ACTIONS.includes(action))) return;
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || layerOpen()) return;
    event.preventDefault();
    if (jump > 0) jumpTo(props.chat, jump);
    else if (action === "palette") openPalette();
    else if (action?.startsWith("tab")) runTabChord(props.chat, action);
    else if (action !== null) runSlash(action, "", slashDeps());
  }

  // The leader key (card 21.20t, web side). Ctrl+L (Meta counts as Ctrl) arms it, and a hint lists the keys and takes
  // the focus. The next key runs its action or ends the leader. The focus goes back to the opener when the leader
  // ends, unless the user moved the focus out of the hint. A timer ends an armed leader after LEADER_TIMEOUT_MS.
  const [leader, setLeader] = createSignal<LeaderState>(LEADER_IDLE);
  let leaderTimer: ReturnType<typeof setTimeout> | undefined;
  let leaderOpener: HTMLElement | null = null;
  let hint: HTMLElement | undefined;

  function setLeaderState(next: LeaderState): void {
    clearTimeout(leaderTimer);
    leaderTimer = undefined;
    setLeader(next);
    if (next.armedAt !== null) leaderTimer = setTimeout(endLeader, LEADER_TIMEOUT_MS);
  }

  // The focus is read before the hint closes, because the hint holds the focus while it is shown.
  function endLeader(): void {
    const focusInHint = hint !== undefined && hint.contains(document.activeElement);
    setLeaderState(LEADER_IDLE);
    if (focusInHint) leaderOpener?.focus();
    leaderOpener = null;
  }

  // The action of the second key, run as its chord would run it. The focus is back on the opener first.
  function runLeaderAction(action: KeyAction): void {
    if (action === "palette") openPalette();
    else if (action.startsWith("tab")) runTabChord(props.chat, action);
    else runSlash(action, "", slashDeps());
  }

  // The first listener of the keys (capture), so an armed key does not reach the composer: Enter does not send,
  // Escape does not cancel a turn and a letter is not typed. Nothing runs while a layer is open (as Ctrl+K).
  function onLeaderKey(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) return;
    const before = leader();
    if (layerOpen()) {
      // A layer that opens while the leader is armed ends the leader. The key goes to that layer.
      if (before.armedAt !== null) setLeaderState(LEADER_IDLE);
      return;
    }
    const step = leaderStep(before, { key: event.key, ctrl: event.ctrlKey || event.metaKey, alt: event.altKey, shift: event.shiftKey }, Date.now(), DEFAULT_LEADER);
    if (!step.swallowed) return;
    event.preventDefault();
    event.stopPropagation();
    if (step.state.armedAt !== null) {
      // The focus before the arming is the one that comes back when the leader ends.
      leaderOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setLeaderState(step.state);
      return;
    }
    endLeader();
    if (step.action !== null && webCanRun(step.action)) runLeaderAction(step.action);
  }

  function discardRead(): void {
    viewRequest += 1;
    commands.discardAws();
    setReading(false);
  }

  // The listener runs in the capture phase, before a dialog handles the key. So a layer that this Escape
  // closes is still open here, and its Escape does not discard the read.
  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !reading() || layerOpen() || event.defaultPrevented) return;
    discardRead();
  }

  onMount(() => {
    window.addEventListener("keydown", onLeaderKey, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keydown", onChord);
  });
  onCleanup(() => {
    clearTimeout(leaderTimer);
    window.removeEventListener("keydown", onLeaderKey, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keydown", onChord);
  });

  return (
    <div class="mx-auto flex h-full max-w-4xl flex-col gap-3 p-4">
      <h1 class="sr-only">Cerberus Console</h1>
      <Banner state={state} />
      <div class="flex flex-wrap items-end gap-2">
        <div class="w-56">
          <ModelSelect
            models={state.session.models}
            value={modelId()}
            onChange={onModel}
            disabled={state.session.models.length <= 1}
          />
        </div>
        <button type="button" class={BUTTON} onClick={() => void openSessions()}>
          Sessions
        </button>
        <button type="button" class={BUTTON} onClick={() => commands.newSession()}>
          New session
        </button>
        <button
          type="button"
          class={BUTTON}
          onClick={() => {
            runSlash("export", "", slashDeps());
            focusDraft();
          }}
        >
          Export
        </button>
        <button
          type="button"
          class={BUTTON}
          onClick={() => {
            runSlash("retry", "", slashDeps());
            focusDraft();
          }}
        >
          Retry
        </button>
        <button type="button" class={BUTTON} onClick={askDelete}>
          Delete session
        </button>
        <button type="button" class={BUTTON} onClick={() => askLive("runs")}>
          Runs
        </button>
        <button type="button" class={BUTTON} onClick={() => askLive("cost")}>
          Cost
        </button>
        <button type="button" class={BUTTON} onClick={() => askLive("status")}>
          Status
        </button>
        <button type="button" class={BUTTON} onClick={openPalette}>
          Commands (Ctrl+K)
        </button>
      </div>
      <StatusBar state={state} />
      <Show when={state.history !== null}>
        <section class="flex max-h-40 flex-col gap-1">
          <h2 id="history-title" class="text-sm font-medium">
            History
          </h2>
          <div class="min-h-0 overflow-y-auto">
            <List
              rows={historyRows(state.history)}
              labelledBy="history-title"
              onSelect={onHistoryRow}
              onClose={focusDraft}
            />
          </div>
        </section>
      </Show>
      <Timeline state={state} tools={tools} />
      <Show when={leader().armedAt !== null}>
        <LeaderHint rows={LEADER_ROWS} expose={(el) => (hint = el)} />
      </Show>
      <Composer
        session={props.chat.session}
        locked={layerOpen()}
        onCommand={onCommand}
        expose={(handle) => (composer = handle)}
        refs={{ sessions: () => state.sessions, load: () => commands.loadSessions() }}
      />
      <p role="status" class="text-sm">
        <SafeText value={notice()} />
      </p>
      <ConfirmDialog
        open={confirm() !== null}
        heading={confirmHeading()}
        body={confirmBody()}
        onConfirm={onConfirm}
        onCancel={() => setConfirm(null)}
      />
      <SessionsPanel
        open={sessionsOpen()}
        sessions={state.sessions}
        onOpen={openRow}
        onClose={() => setSessionsOpen(false)}
      />
      <AwsPanel view={view()} onClose={() => setView(null)} />
      <RunPanel view={run()} onClose={() => setRun(null)} />
      <ComparePanel result={compare()} onClose={() => setCompare(null)} />
      <FindingsPanel
        shown={findings()}
        onClose={() => findingsRead.close()}
        save={(body) => commands.saveMark(body)}
        onMarked={(id, owner) => setFindings((shown) => (shown?.state === "ready" ? { state: "ready", list: applyMark(shown.list, id, owner) } : shown))}
        onReread={() => findingsRead.open()}
      />
      <PolicyPanel shown={policy()} onClose={() => policyRead.close()} />
      <RulesPanel shown={rules()} onClose={() => rulesRead.close()} />
      <ImportPanel open={importOpen()} onClose={() => setImportOpen(false)} />
      <CommandPalette open={paletteOpen()} onRun={onPaletteRun} onClose={closePalette} />
    </div>
  );
}
