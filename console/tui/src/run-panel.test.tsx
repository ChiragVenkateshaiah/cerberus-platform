// The run panel (card 21.20n, slice 2): /run opens the steps of the open session, Up, Down, Home and End
// move the marked row, s and r cycle the filters, Escape closes. The keys go through the real App and a
// fake API. The marked row is read from the frame at each step, so a re-render cannot leave a stale id.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, type Api, type RunStep, type RunView } from "console-client-core";
import { App } from "./app";
import { NO_RUN_TEXT } from "./commands";
import type { ConsoleSession } from "./session";

const ID = "d".repeat(32);
const STEPS: RunStep[] = [
  { kind: "model_call", turn: 1, name: "", status: "ok", stop_reason: "tool_use", tokens_in: 12, tokens_out: 3, timed: false, duration_ms: 0 },
  { kind: "tool_call", turn: 1, name: "runs", status: "ok", stop_reason: "none", tokens_in: 0, tokens_out: 0, timed: false, duration_ms: 0 },
  { kind: "model_call", turn: 2, name: "", status: "failed", stop_reason: "model_unavailable", tokens_in: 9, tokens_out: 0, timed: false, duration_ms: 0 },
];
const VIEW: RunView = {
  ok: true,
  session_id: ID,
  model: "fake-model",
  created: 1,
  busy: false,
  turns: 2,
  total: 3,
  truncated: false,
  cost: "none",
  steps: STEPS,
};

async function mount(view: RunView | null, withSession = true) {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  if (withSession) store.dispatch({ type: "session/created", id: ID, model: "fake-model" });
  const api = {
    getRun: async () => {
      if (view === null) throw new Error("no run");
      return view;
    },
  } as unknown as Api;
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={api} onQuit={() => {}} />,
    { width: 80, height: 24, exitOnCtrlC: false },
  );
  return { setup, store };
}

type Setup = Awaited<ReturnType<typeof mount>>["setup"];

async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

async function openRun(setup: Setup): Promise<void> {
  await setup.mockInput.typeText("/run");
  setup.mockInput.pressEnter();
  await setup.renderOnce();
  // The view loads over the fake API; one more render shows it.
  await new Promise((resolve) => setTimeout(resolve, 20));
  await setup.renderOnce();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Setup): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

test("/run shows the count, the filters and the steps, and a step with no timing says no timing", async () => {
  const { setup } = await mount(VIEW);
  try {
    await openRun(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain("3 steps in 2 turns");
    expect(frame).toContain("Status: any  Stop reason: any");
    expect(frame).toContain("> 1 model_call");
    expect(frame).toContain("1 tool_call runs");
    expect(frame).toContain("no timing");
    expect(frame).toContain("in 12 out 3");
    expect(frame).toContain("in 0 out -");
  } finally {
    await setup.dispose();
  }
});

test("Up, Down, Home and End move the marked row and stop at both ends", async () => {
  const { setup } = await mount(VIEW);
  try {
    await openRun(setup);
    setup.mockInput.pressKey("END");
    expect(await frameOf(setup)).toContain("> 2 model_call");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> 2 model_call");
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> 1 tool_call runs");
    setup.mockInput.pressKey("HOME");
    expect(await frameOf(setup)).toContain("> 1 model_call");
  } finally {
    await setup.dispose();
  }
});

test("s cycles the status filter and r cycles the stop reason filter; no match shows the fixed text", async () => {
  const { setup } = await mount(VIEW);
  try {
    await openRun(setup);
    await setup.mockInput.typeText("s");
    let frame = await frameOf(setup);
    expect(frame).toContain("Status: ok");
    expect(frame).toContain("1 tool_call runs");
    expect(frame).not.toContain("failed  model_unavailable");
    await setup.mockInput.typeText("s");
    frame = await frameOf(setup);
    expect(frame).toContain("Status: failed");
    expect(frame).toContain("> 2 model_call");
    await setup.mockInput.typeText("s");
    expect(await frameOf(setup)).toContain("No step matches the filter.");
    await setup.mockInput.typeText("s");
    expect(await frameOf(setup)).toContain("Status: any");
    await setup.mockInput.typeText("r");
    frame = await frameOf(setup);
    expect(frame).toContain("Stop reason: tool_use");
    expect(frame).toContain("> 1 model_call");
    expect(frame).not.toContain("tool_call runs");
  } finally {
    await setup.dispose();
  }
});

test("Escape closes the run panel and the composer takes the keys again", async () => {
  const { setup } = await mount(VIEW);
  try {
    await openRun(setup);
    expect(await frameOf(setup)).toContain("Status: any");
    await escape(setup);
    expect(await frameOf(setup)).not.toContain("Status: any");
  } finally {
    await setup.dispose();
  }
});

test("a session with no steps shows the fixed empty text", async () => {
  const { setup } = await mount({ ...VIEW, total: 0, turns: 0, steps: [] });
  try {
    await openRun(setup);
    expect(await frameOf(setup)).toContain("This session has no steps yet.");
  } finally {
    await setup.dispose();
  }
});

test("/run with no session open shows the notice and opens nothing", async () => {
  const { setup } = await mount(VIEW, false);
  try {
    await openRun(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(NO_RUN_TEXT);
    expect(frame).not.toContain("Status: any");
  } finally {
    await setup.dispose();
  }
});

test("a run view that arrives after another session is opened is dropped, and no old steps show", async () => {
  const OTHER = "e".repeat(32);
  let release: (view: RunView) => void = () => {};
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  store.dispatch({ type: "session/created", id: ID, model: "fake-model" });
  const api = {
    getRun: () => new Promise<RunView>((resolve) => { release = resolve; }),
  } as unknown as Api;
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={api} onQuit={() => {}} />,
    { width: 80, height: 24, exitOnCtrlC: false },
  );
  try {
    await setup.mockInput.typeText("/run");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    store.dispatch({ type: "session/created", id: OTHER, model: "fake-model" });
    release(VIEW);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await setup.renderOnce();
    const frame = await frameOf(setup);
    expect(frame).not.toContain("Status: any");
    expect(frame).not.toContain("3 steps in 2 turns");
  } finally {
    await setup.dispose();
  }
});
