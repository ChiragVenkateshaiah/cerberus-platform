// The start settings of the terminal client (ADR 0052 D1): the sidebar and the tool blocks at start, the start value of
// each new session, and the wiring from main.tsx. The run switches (leader b and /tools) stay as they were.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { testRender } from "@opentui/solid";
import type { StreamEvent, ToolBlocksStart } from "console-client-core";
import { createConsoleStore, type Api } from "console-client-core";
import { App } from "./app";
import type { ConsoleSession } from "./session";

const CTRL_L = "\u000c";
const RECORDED = "Recorded data";
const SID = "a".repeat(32);
const SID_TWO = "b".repeat(32);

function fakeSession() {
  return {
    running: false,
    async send(_text: string, onAccept?: () => void) {
      onAccept?.();
    },
    async cancel() {},
    setModel() {},
  };
}

async function mount(width: number, start: { startSidebar?: boolean; startToolBlocks?: ToolBlocksStart }, store = createConsoleStore()) {
  const setup = await testRender(
    () => (
      <App
        session={fakeSession() as ConsoleSession}
        store={store}
        api={{} as Api}
        onQuit={() => {}}
        startSidebar={start.startSidebar}
        startToolBlocks={start.startToolBlocks}
      />
    ),
    { width, height: 30, exitOnCtrlC: false },
  );
  return { setup, store };
}

async function frameOf(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

/** One tool call and its result in session `id`. A failed result is ok false. */
function dispatchBlock(store: ReturnType<typeof createConsoleStore>, id: string, callId: string, text: string, ok: boolean): void {
  const events: StreamEvent[] = [
    { type: "tool_call", turn: 1, seq: 1, call_id: callId, name: "lookup", arguments: { q: "x" } },
    { type: "tool_result", turn: 1, seq: 2, call_id: callId, name: "lookup", ok, text, truncated: false },
    { type: "turn_done", turn: 1, seq: 3, text: "done", model_calls: 1 },
  ];
  store.dispatch({ type: "session/created", id, model: "m-test" });
  for (const event of events) {
    store.dispatch({ type: "stream/event", event, sessionId: id });
  }
}

test("the sidebar is hidden at start when startSidebar is hidden, and leader b shows it again at 120 columns", async () => {
  const { setup } = await mount(120, { startSidebar: false });
  try {
    expect(await frameOf(setup)).not.toContain(RECORDED);
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["b"]);
    expect(await frameOf(setup)).toContain(RECORDED);
  } finally {
    await setup.dispose();
  }
});

test("the sidebar is shown at start by default and when startSidebar is shown, at 120 columns", async () => {
  for (const start of [{}, { startSidebar: true }]) {
    const { setup } = await mount(120, start);
    try {
      expect(await frameOf(setup)).toContain(RECORDED);
    } finally {
      await setup.dispose();
    }
  }
});

test("startToolBlocks auto opens a failed block and folds a good one at start", async () => {
  const { setup, store } = await mount(100, { startToolBlocks: "auto" });
  try {
    dispatchBlock(store, SID, "c1", "good-result", true);
    const good = await frameOf(setup);
    expect(good).toContain("+ [ok] lookup");
    expect(good).not.toContain("result: good-result");
    dispatchBlock(store, SID, "c2", "boom", false);
    expect(await frameOf(setup)).toContain("failed: boom");
  } finally {
    await setup.dispose();
  }
});

test("startToolBlocks open shows a good block's result at start", async () => {
  const { setup, store } = await mount(100, { startToolBlocks: "open" });
  try {
    dispatchBlock(store, SID, "c1", "good-result", true);
    expect(await frameOf(setup)).toContain("result: good-result");
  } finally {
    await setup.dispose();
  }
});

test("startToolBlocks folded keeps even a failed block's result folded at start", async () => {
  const { setup, store } = await mount(100, { startToolBlocks: "folded" });
  try {
    dispatchBlock(store, SID, "c1", "boom", false);
    const frame = await frameOf(setup);
    expect(frame).toContain("[!!] lookup");
    expect(frame).not.toContain("failed: boom");
  } finally {
    await setup.dispose();
  }
});

test("a new session starts with the start value again, after /tools has changed it", async () => {
  const { setup, store } = await mount(100, { startToolBlocks: "folded" });
  try {
    dispatchBlock(store, SID, "c1", "first-result", true);
    await setup.mockInput.typeText("/tools");
    setup.mockInput.pressEnter();
    expect(await frameOf(setup)).toContain("result: first-result");
    dispatchBlock(store, SID_TWO, "c2", "second-result", false);
    const frame = await frameOf(setup);
    expect(frame).not.toContain("result: second-result");
    expect(frame).not.toContain("failed: second-result");
    expect(frame).toContain("[!!] lookup");
  } finally {
    await setup.dispose();
  }
});

test("a store with a session at mount keeps the start value, so a failed block stays folded", async () => {
  const store = createConsoleStore();
  dispatchBlock(store, SID, "c1", "boom", false);
  const { setup } = await mount(100, { startToolBlocks: "folded" }, store);
  try {
    const frame = await frameOf(setup);
    expect(frame).toContain("[!!] lookup");
    expect(frame).not.toContain("failed: boom");
  } finally {
    await setup.dispose();
  }
});

test("main.tsx passes both start settings to the App, so the file values reach the screen", () => {
  const main = readFileSync(join(import.meta.dir, "main.tsx"), "utf8");
  expect(main).toContain("startSidebar={settings.startSidebar}");
  expect(main).toContain("startToolBlocks={settings.startToolBlocks}");
});
