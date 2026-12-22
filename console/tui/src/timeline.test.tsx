// The tool blocks of the timeline (card 21.20d): the header line, the default open state, /tools, and the
// rule that no escape byte reaches the screen. The text goes through the real reducer and the real App.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, type Api } from "console-client-core";
import { App } from "./app";
import type { ConsoleSession } from "./session";

const SESSION = "a".repeat(32);
const ESC = String.fromCharCode(0x1b);

function fakeSession() {
  return { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
}

async function mount(width = 100, height = 40) {
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={fakeSession() as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />,
    { width, height, exitOnCtrlC: false },
  );
  store.dispatch({ type: "session/created", id: SESSION, model: "fake" });
  return { setup, store };
}

function turnWithTwoTools(store: ReturnType<typeof createConsoleStore>, name: string): void {
  const send = (event: Record<string, unknown>) =>
    store.dispatch({ type: "stream/event", event: event as never, sessionId: SESSION });
  send({ type: "turn_started", turn: 1, seq: 1, model: "fake" });
  send({ type: "tool_call", turn: 1, seq: 2, call_id: "c1", name, arguments: { q: "ok-arg" } });
  send({ type: "tool_result", turn: 1, seq: 3, call_id: "c1", name, ok: true, text: "ok-result", truncated: false });
  send({ type: "tool_call", turn: 1, seq: 4, call_id: "c2", name: "cost", arguments: {} });
  send({ type: "tool_result", turn: 1, seq: 5, call_id: "c2", name: "cost", ok: false, text: "bad-result", truncated: false });
  send({ type: "turn_done", turn: 1, seq: 6, text: "answer", model_calls: 2 });
}

test("a block shows its name, its status and the time seen, and a failed block is open", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, "lookup");
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("tool lookup ok, seen in");
    expect(frame).toContain("tool cost failed, seen in");
    // The failed block is open by default, so its result shows; the ok block is folded.
    expect(frame).toContain("failed: bad-result");
    expect(frame).not.toContain("result: ok-result");
  } finally {
    await setup.dispose();
  }
});

test("an escape byte in a tool name or result never reaches the screen", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, `${ESC}[31mlookup${ESC}[0m`);
    await setup.mockInput.typeText("/tools");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).not.toContain(ESC);
    expect(frame).toContain("?[31mlookup?[0m");
    expect(frame).toContain("result: ok-result");
  } finally {
    await setup.dispose();
  }
});

test("/tools opens every block when one is folded, and a second /tools folds every block", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, "lookup");
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("result: ok-result");
    await setup.mockInput.typeText("/tools");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("result: ok-result");
    await setup.mockInput.typeText("/tools");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    const folded = setup.captureCharFrame();
    expect(folded).not.toContain("result: ok-result");
    expect(folded).not.toContain("failed: bad-result");
  } finally {
    await setup.dispose();
  }
});
