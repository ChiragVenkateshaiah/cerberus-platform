// Test kit of the whole-client tests (ADR 0050 Amendment 1, test phase A). It mounts the real App in the test
// renderer with a fake session and a fake API, sends real key bytes, and reads the frame. It is a source file, so the
// source scan covers it: ASCII only, no console calls, no text tags.
import { testRender } from "@opentui/solid";
import { createConsoleStore, createTabSet, defaultConfig, type Api, type Chord, type Keymap, type SessionSummary, type SettingChange, type ThemeName, type ToolBlocksStart } from "console-client-core";
import { App } from "./app";
import type { FileBaseline, SaveResult, SettingsFiles } from "./settings-file";
import type { ConsoleSession } from "./session";
import { createFocusStack, type FocusStack } from "./ui/focus";

export type Store = ReturnType<typeof createConsoleStore>;
export type Setup = Awaited<ReturnType<typeof testRender>>;

/** One key press: a named key or a character, with modifiers. The test renderer encodes it as the terminal would. */
export interface Key {
  readonly key: string;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly shift?: boolean;
}

export const ESCAPE = "\u001B";

/** The byte sequences of the named keys, as a terminal sends them. */
export const NAMED: Readonly<Record<string, string>> = {
  enter: "\r",
  tab: "\t",
  backspace: "\b",
  escape: ESCAPE,
  up: "\u001B[A",
  down: "\u001B[B",
  right: "\u001B[C",
  left: "\u001B[D",
  home: "\u001B[H",
  end: "\u001B[F",
  pageup: "\u001B[5~",
  pagedown: "\u001B[6~",
  f1: "\u001BOP",
};
export const CTRL_L: Key = { key: "l", ctrl: true };

/** A focus stack that counts its open layers, so a test can assert that at most one layer is active. */
export interface CountingFocus extends FocusStack {
  layers(): number;
}

export function countingFocus(): CountingFocus {
  const inner = createFocusStack();
  const open = new Set<number>();
  return {
    open() {
      const id = inner.open();
      open.add(id);
      return id;
    },
    close(id) {
      open.delete(id);
      inner.close(id);
    },
    isOpen: () => inner.isOpen(),
    isTop: (id) => inner.isTop(id),
    layers: () => open.size,
  };
}

export interface FakeSession extends ConsoleSession {
  sent: string[];
  cancels: number;
  running: boolean;
}

export function fakeSession(): FakeSession {
  const fake = {
    running: false,
    cancels: 0,
    sent: [] as string[],
    async send(text: string, onAccept?: () => void) {
      fake.sent.push(text);
      onAccept?.();
    },
    async cancel() {
      fake.cancels += 1;
    },
    setModel() {},
  };
  return fake as FakeSession;
}

export function summaries(titles: string[]): SessionSummary[] {
  return titles.map((title, i) => ({
    session_id: `${i.toString(16).padStart(2, "0")}`.repeat(16),
    model: "fake-model",
    created: 1_700_000_000 + i,
    turns: 1,
    busy: false,
    title,
    preview: title,
  }));
}

export interface MountOptions {
  width: number;
  height: number;
  api?: Partial<Api>;
  store?: Store;
  session?: FakeSession;
  sidebarList?: boolean;
  kitty?: boolean;
  /** The sessions the fake list route returns. Default: none. */
  sessions?: SessionSummary[];
  /** The start values of the settings (ADR 0052 D1). Each one defaults as the App does. */
  start?: { theme?: ThemeName; startSidebar?: boolean; startToolBlocks?: ToolBlocksStart };
  /** The keys and the leader chord in use at start-up (ADR 0052 D1). Default: the defaults of the client. */
  keys?: Keymap;
  leader?: Chord;
  /** The settings files of the panel. Default: fakeSettingsFiles(), which never touches the disk (ADR 0052 D4). */
  settingsFiles?: SettingsFiles;
}

export interface Mounted {
  setup: Setup;
  store: Store;
  session: FakeSession;
  focus: CountingFocus;
  /** How many times the screen called onQuit (Ctrl+C with an empty draft, /quit). */
  quits: () => number;
  /** The Save calls the default fake files received, in order. Empty when the test passes its own files. */
  saves: () => readonly SaveCall[];
}

/** One call of the fake Save: the changes the panel passed. */
export interface SaveCall {
  changes: readonly SettingChange[];
}

/**
 * A settings file that is never on disk: it is absent, and each Save is recorded and answered with `reply`. The default of
 * mount, so a test never reads or writes the real settings folder.
 */
export function fakeSettingsFiles(reply: SaveResult = { saved: true, notice: "fake save" }): { files: SettingsFiles; saves: SaveCall[] } {
  const saves: SaveCall[] = [];
  const files: SettingsFiles = {
    open: (): { baseline: FileBaseline; note: null } => ({ baseline: { kind: "absent" }, note: null }),
    save: (changes) => {
      saves.push({ changes });
      return reply;
    },
    reload: () => ({ config: defaultConfig() }),
  };
  return { files, saves };
}

/** A fake API that answers the list and the history routes, and refuses every other call with an error. */
export function fakeApi(sessions: SessionSummary[] = []): Partial<Api> {
  return {
    listSessions: async () => ({ ok: true, sessions }),
    getHistory: async (id: string) => ({ ok: true, session_id: id, items: [], total: 0, offset: 0, busy: false, created: 1, model: "fake-model" }),
  } as unknown as Partial<Api>;
}

/** Mount the real App. A missing API method throws when called, so a test sees the call it did not plan for. */
export async function mount(options: MountOptions): Promise<Mounted> {
  const store = options.store ?? createConsoleStore();
  const session = options.session ?? fakeSession();
  const focus = countingFocus();
  const fake = fakeSettingsFiles();
  let quits = 0;
  const api = new Proxy(options.api ?? fakeApi(options.sessions), {
    get(target, name) {
      const value = (target as Record<string | symbol, unknown>)[name];
      if (value !== undefined) return value;
      return async () => {
        throw new Error(`unplanned api call: ${String(name)}`);
      };
    },
  }) as Api;
  const tabs = createTabSet({ makeTab: (id) => (id === 0 ? { store, session } : { store: createConsoleStore(), session: { ...session } as ConsoleSession }) });
  const setup = await testRender(
    () => <App tabs={tabs} session={session} store={store} api={api} onQuit={() => { quits += 1; }} focus={focus} sidebarList={options.sidebarList} startTheme={options.start?.theme} startSidebar={options.start?.startSidebar} startToolBlocks={options.start?.startToolBlocks} settingsFiles={options.settingsFiles ?? fake.files} keys={options.keys} leader={options.leader} />,
    { width: options.width, height: options.height, exitOnCtrlC: false, kittyKeyboard: options.kitty === true },
  );
  return { setup, store, session, focus, quits: () => quits, saves: () => fake.saves };
}

/** Press one key. A lone Escape waits for the parser flush timer, as the other terminal tests do. */
export async function press(setup: Setup, spec: Key | string): Promise<void> {
  const given = typeof spec === "string" ? { key: spec } : spec;
  const key = { ...given, key: NAMED[given.key] ?? given.key };
  if (key.key === ESCAPE) {
    await setup.mockInput.pressKeys([ESCAPE]);
    await Bun.sleep(30);
  } else {
    setup.mockInput.pressKey(key.key, { ctrl: key.ctrl, meta: key.meta, shift: key.shift });
  }
  await setup.renderOnce();
}

export async function pressAll(setup: Setup, specs: (Key | string)[]): Promise<void> {
  for (const spec of specs) await press(setup, spec);
}

/** Leader, then one key. */
export async function leader(setup: Setup, second: Key | string): Promise<void> {
  await press(setup, CTRL_L);
  await press(setup, second);
}

export async function typeLine(setup: Setup, text: string): Promise<void> {
  await setup.mockInput.typeText(text);
  await setup.renderOnce();
}

export async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

/** Give a pending promise chain time to land in the store (a fake API call), then render. */
export async function settle(setup: Setup, ms = 30): Promise<void> {
  await Bun.sleep(ms);
  await setup.renderOnce();
}

// The frame check. A frame line holds printable ASCII. The layout draws its borders with box-drawing glyphs
// (U+2500 to U+257F) and block glyphs: these are fixed glyphs of the code, never server text. No other glyph is allowed.
const BOX_GLYPH = new RegExp("[" + String.fromCharCode(0x2500) + "-" + String.fromCharCode(0x259f) + "]", "g");
const FRAME_OK = /^[\x20-\x7e]*$/;

/** The problems of a frame: a wrong glyph, or a line wider than the width. An empty list is a clean frame. */
export function frameProblems(frame: string, width: number): string[] {
  const problems: string[] = [];
  frame.split("\n").forEach((line, row) => {
    if (line.length > width) problems.push(`row ${row}: ${line.length} cells, wider than ${width}`);
    const own = line.replace(BOX_GLYPH, "");
    if (!FRAME_OK.test(own)) {
      const bad = [...own].find((ch) => !FRAME_OK.test(ch)) ?? "";
      problems.push(`row ${row}: glyph U+${bad.codePointAt(0)?.toString(16) ?? "??"}`);
    }
  });
  return problems;
}

/** One tool block of a fake turn: a call and its result. */
export interface FakeTool {
  name: string;
  args?: Record<string, string>;
  ok?: boolean;
  text: string;
}

/** Put a finished turn with tool blocks into the store, as the stream would. */
export function loadTurn(store: Store, tools: FakeTool[], options: { id?: string; model?: string; answer?: string; user?: string } = {}): void {
  store.dispatch({ type: "session/created", id: options.id ?? "ab".repeat(16), model: options.model ?? "fake-model" });
  store.dispatch({ type: "turn/submitted", turn: 1, text: options.user ?? "why was the run slow" });
  store.dispatch({ type: "stream/event", event: { type: "turn_started", turn: 1, seq: 1, model: options.model ?? "fake-model" } });
  let seq = 2;
  tools.forEach((tool, i) => {
    const call_id = `c${i}`;
    store.dispatch({ type: "stream/event", event: { type: "tool_call", turn: 1, seq: seq++, call_id, name: tool.name, arguments: tool.args ?? {} } });
    store.dispatch({
      type: "stream/event",
      event: { type: "tool_result", turn: 1, seq: seq++, call_id, name: tool.name, ok: tool.ok ?? true, text: tool.text, truncated: false },
    });
  });
  store.dispatch({ type: "stream/event", event: { type: "turn_done", turn: 1, seq: seq++, text: options.answer ?? "done", model_calls: 1 } });
}

export const THREE_TOOLS: FakeTool[] = [
  { name: "list_runs", args: { limit: "3" }, text: "run-1 ok\nrun-2 ok\nrun-3 failed" },
  { name: "read_metric", args: { name: "latency" }, text: "p50|p99\n12|40\n13|44" },
  { name: "diff_config", args: { a: "1", b: "2" }, text: "+ new line\n- old line\n+ another" },
];

const BAR = String.fromCharCode(0x2502);

/** The composer row of a frame: the line that holds the prompt and the caret, or undefined. The layout may draw a bar before it. */
export function composerLine(frame: string): string | undefined {
  // The composer is the lowest such row: a list row above it can start with the same prompt.
  return frame
    .split("\n")
    .map((line) => (line.startsWith(BAR) ? line.slice(1).trimStart() : line))
    .findLast((line) => /^> .*\|/.test(line));
}

/** True when the frame has a composer row. */
export function hasComposer(frame: string): boolean {
  return composerLine(frame) !== undefined;
}

// A marker row is a tool-block head: the bar, the focus mark, the fold marker and a glyph. The row is not anchored at the
// left, because the sidebar shows to the left of it at 120 columns or more.
const HEAD = new RegExp(`${BAR} ([> ]) [+-] \\[(\\.\\.|ok|!!|--)\\] `);

/** The marker rows of a frame: how many, and how many of them hold the focus mark. */
export function headRows(frame: string): { count: number; focused: number } {
  const found = frame.split("\n").map((line) => HEAD.exec(line)).filter((m): m is RegExpExecArray => m !== null);
  return { count: found.length, focused: found.filter((m) => m[1] === ">").length };
}
