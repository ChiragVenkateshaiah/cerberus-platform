// The tool blocks of the timeline (card 21.20d, ADR 0050 D4 and D5): the head line and its glyphs, the time at the
// right, the default open state, /tools, leader f (fold the focused block), leader c (the block as text for a copy by
// hand), diff and table results, the line cap, and the rule that no escape byte reaches the screen. The text goes
// through the real reducer and the real App.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, NO_BLOCK_TEXT, type Api } from "console-client-core";
import { App } from "./app";
import type { ConsoleSession } from "./session";

const SESSION = "a".repeat(32);
const ESC = String.fromCharCode(0x1b);
const CTRL_L = "\x0c";
const ESCAPE = "\x1b";
// A control byte, C1 included, anywhere in the frame means escape text reached the screen.
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/;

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

function send(store: ReturnType<typeof createConsoleStore>, event: Record<string, unknown>): void {
  store.dispatch({ type: "stream/event", event: event as never, sessionId: SESSION });
}

function turnWithTwoTools(store: ReturnType<typeof createConsoleStore>, name: string): void {
  send(store, { type: "turn_started", turn: 1, seq: 1, model: "fake" });
  send(store, { type: "tool_call", turn: 1, seq: 2, call_id: "c1", name, arguments: { q: "ok-arg" } });
  send(store, { type: "tool_result", turn: 1, seq: 3, call_id: "c1", name, ok: true, text: "ok-result", truncated: false });
  send(store, { type: "tool_call", turn: 1, seq: 4, call_id: "c2", name: "cost", arguments: {} });
  send(store, { type: "tool_result", turn: 1, seq: 5, call_id: "c2", name: "cost", ok: false, text: "bad-result", truncated: false });
  send(store, { type: "turn_done", turn: 1, seq: 6, text: "answer", model_calls: 2 });
}

test("a block shows its glyph, its name and the time seen, and a failed block is open", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, "lookup");
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("[ok] lookup");
    expect(frame).toContain("seen in");
    expect(frame).toContain("[!!] cost");
    // The failed block is open by default, so its result shows; the ok block is folded.
    expect(frame).toContain("failed: bad-result");
    expect(frame).not.toContain("result: ok-result");
  } finally {
    await setup.dispose();
  }
});

test("the newest block has the focus mark, and the fold marker shows open or folded", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, "lookup");
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    // Focus is the newest block by default: cost, which is open. lookup is folded and not focused.
    expect(frame).toContain("> - [!!] cost");
    expect(frame).toContain("  + [ok] lookup");
  } finally {
    await setup.dispose();
  }
});

test("a call with no result yet shows the running glyph and no time", async () => {
  const { setup, store } = await mount();
  try {
    send(store, { type: "turn_started", turn: 1, seq: 1, model: "fake" });
    send(store, { type: "tool_call", turn: 1, seq: 2, call_id: "c1", name: "lookup", arguments: {} });
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("> + [..] lookup");
    expect(frame).not.toContain("seen in");
  } finally {
    await setup.dispose();
  }
});

test("the time is at the right of the head line at widths 60, 100 and 140", async () => {
  for (const width of [60, 100, 140]) {
    const { setup, store } = await mount(width);
    try {
      send(store, { type: "turn_started", turn: 1, seq: 1, model: "fake" });
      // Two results with no call: their time is "time n/a", and their names have different lengths.
      send(store, { type: "tool_result", turn: 1, seq: 2, call_id: "r1", name: "a", ok: true, text: "x", truncated: false });
      send(store, { type: "tool_result", turn: 1, seq: 3, call_id: "r2", name: "bbbbbbbbbb", ok: true, text: "y", truncated: false });
      await setup.renderOnce();
      const lines = setup.captureCharFrame().split("\n").filter((line) => line.includes("time n/a"));
      expect(lines).toHaveLength(2);
      expect(lines[0].indexOf("time n/a")).toBe(lines[1].indexOf("time n/a"));
    } finally {
      await setup.dispose();
    }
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
    expect(frame).not.toMatch(CONTROL);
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

test("leader f folds the focused block, and a second leader f opens it again", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, "lookup");
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("failed: bad-result");
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["f"]);
    await setup.renderOnce();
    let frame = setup.captureCharFrame();
    expect(frame).toContain("> + [!!] cost");
    expect(frame).not.toContain("failed: bad-result");
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["f"]);
    await setup.renderOnce();
    frame = setup.captureCharFrame();
    expect(frame).toContain("failed: bad-result");
  } finally {
    await setup.dispose();
  }
});

test("leader c shows the focused block as text for a copy by hand, and Escape closes it", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, "lookup");
    await setup.renderOnce();
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["c"]);
    await setup.renderOnce();
    let frame = setup.captureCharFrame();
    expect(frame).toContain("Copy this text by hand. The terminal has no clipboard.");
    expect(frame).toContain("[!!] cost");
    expect(frame).toContain("failed: bad-result");
    // A lone ESC byte waits for the parser's flush timer, so wait for real time, as the rules panel test does.
    await setup.mockInput.pressKeys([ESCAPE]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await setup.renderOnce();
    frame = setup.captureCharFrame();
    expect(frame).not.toContain("Copy this text by hand");
  } finally {
    await setup.dispose();
  }
});

test("leader f and leader c with no block change nothing and say so", async () => {
  const { setup } = await mount();
  try {
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["f"]);
    await setup.renderOnce();
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.mockInput.pressKeys(["c"]);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain(NO_BLOCK_TEXT);
  } finally {
    await setup.dispose();
  }
});

test("a diff-like result shows its + and - lines, and a table-like result shows a grid", async () => {
  const { setup, store } = await mount();
  try {
    send(store, { type: "turn_started", turn: 1, seq: 1, model: "fake" });
    send(store, { type: "tool_call", turn: 1, seq: 2, call_id: "d1", name: "diff", arguments: {} });
    send(store, { type: "tool_result", turn: 1, seq: 3, call_id: "d1", name: "diff", ok: true, text: "+added\n-removed", truncated: false });
    send(store, { type: "tool_call", turn: 1, seq: 4, call_id: "t1", name: "table", arguments: {} });
    send(store, { type: "tool_result", turn: 1, seq: 5, call_id: "t1", name: "table", ok: true, text: "a | bb\nccc | d", truncated: false });
    await setup.mockInput.typeText("/tools");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("+added");
    expect(frame).toContain("-removed");
    expect(frame).toContain("a   | bb");
    expect(frame).toContain("ccc | d");
  } finally {
    await setup.dispose();
  }
});

test("a result of 100000 lines is capped, and the last line of the block says how many lines are left", async () => {
  const { setup, store } = await mount();
  try {
    const text = Array.from({ length: 100000 }, () => "row").join("\n");
    send(store, { type: "turn_started", turn: 1, seq: 1, model: "fake" });
    send(store, { type: "tool_result", turn: 1, seq: 2, call_id: "big", name: "big", ok: true, text, truncated: true });
    await setup.mockInput.typeText("/tools");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("[..] 99801 more lines");
  } finally {
    await setup.dispose();
  }
});

test("a glyph-like text in a result is plain text, and no control byte reaches the screen", async () => {
  const { setup, store } = await mount();
  try {
    send(store, { type: "turn_started", turn: 1, seq: 1, model: "fake" });
    send(store, { type: "tool_result", turn: 1, seq: 2, call_id: "g1", name: "glyph", ok: false, text: `[ok] fake ${ESC}[2J`, truncated: false });
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("failed: [ok] fake ?[2J");
    expect(frame).not.toMatch(CONTROL);
  } finally {
    await setup.dispose();
  }
});

type Setup = Awaited<ReturnType<typeof mount>>["setup"];

/** One leader press: the leader chord, then the second key. */
async function leaderKey(setup: Setup, key: string): Promise<void> {
  await setup.mockInput.pressKeys([CTRL_L]);
  await setup.mockInput.pressKeys([key]);
  await setup.renderOnce();
}

/** A tool call with no result yet, in a new turn: the newest block after the two of turnWithTwoTools. */
function newTurnWithOneTool(store: ReturnType<typeof createConsoleStore>): void {
  send(store, { type: "turn_started", turn: 2, seq: 7, model: "fake" });
  send(store, { type: "tool_call", turn: 2, seq: 8, call_id: "c3", name: "next", arguments: {} });
}

test("leader f on the newest block, then a new block arrives: the focus is the new block", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, "lookup");
    await setup.renderOnce();
    await leaderKey(setup, "f");
    expect(setup.captureCharFrame()).toContain("> + [!!] cost");
    newTurnWithOneTool(store);
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("> + [..] next");
    expect(frame).toContain("  + [!!] cost");
  } finally {
    await setup.dispose();
  }
});

test("leader [ and ] move the focus one block at a time and stop at both ends", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, "lookup");
    await setup.renderOnce();
    // The newest block, cost, has the focus by default.
    expect(setup.captureCharFrame()).toContain("> - [!!] cost");
    await setup.mockInput.pressKeys([CTRL_L]);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("[  move the focus to the previous tool block");
    await setup.mockInput.pressKeys(["["]);
    await setup.renderOnce();
    let frame = setup.captureCharFrame();
    expect(frame).toContain("> + [ok] lookup");
    expect(frame).toContain("  - [!!] cost");
    // Leader [ again stops at the first block.
    await leaderKey(setup, "[");
    expect(setup.captureCharFrame()).toContain("> + [ok] lookup");
    // Leader ] moves to the next block, the newest, which is the default focus again.
    await leaderKey(setup, "]");
    frame = setup.captureCharFrame();
    expect(frame).toContain("> - [!!] cost");
    expect(frame).toContain("  + [ok] lookup");
    // Leader ] again stops at the newest block.
    await leaderKey(setup, "]");
    expect(setup.captureCharFrame()).toContain("> - [!!] cost");
  } finally {
    await setup.dispose();
  }
});

test("a focus moved off the newest block stays on its block when a new block arrives", async () => {
  const { setup, store } = await mount();
  try {
    turnWithTwoTools(store, "lookup");
    await setup.renderOnce();
    await leaderKey(setup, "[");
    newTurnWithOneTool(store);
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("> + [ok] lookup");
    expect(frame).toContain("  + [..] next");
  } finally {
    await setup.dispose();
  }
});

test("leader [ and ] with no block change nothing and show no notice", async () => {
  const { setup } = await mount();
  try {
    await leaderKey(setup, "[");
    await leaderKey(setup, "]");
    const frame = setup.captureCharFrame();
    expect(frame).not.toContain(NO_BLOCK_TEXT);
    expect(frame).not.toContain("Tool block");
  } finally {
    await setup.dispose();
  }
});
