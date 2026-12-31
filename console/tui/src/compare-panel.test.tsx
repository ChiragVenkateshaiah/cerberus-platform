// The compare panel (card 21.20j, slice C): /compare opens the rows of two recorded runs. It fetches the two
// runs and nothing else, and d, the marked row keys and Escape work as in the run panel. The keys go through the
// real App and a fake API. Bad ids and a reply for another session open nothing.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import {
  BAD_ID_TEXT,
  createConsoleStore,
  NO_OPEN_SESSION_TEXT,
  REPLY_MISMATCH_TEXT,
  SAME_SESSION_TEXT,
  USAGE_TEXT,
  type Api,
  type RunStep,
  type RunView,
} from "console-client-core";
import { App } from "./app";
import type { ConsoleSession } from "./session";

const LEFT = "a".repeat(32);
const RIGHT = "b".repeat(32);

function step(overrides: Partial<RunStep> = {}): RunStep {
  return {
    kind: "model_call",
    turn: 1,
    name: "",
    status: "ok",
    stop_reason: "end_turn",
    tokens_in: 12,
    tokens_out: 3,
    timed: false,
    duration_ms: 0,
    ...overrides,
  };
}

function view(id: string, steps: RunStep[]): RunView {
  return { ok: true, session_id: id, model: "fake-model", created: 1, busy: false, turns: 1, total: steps.length, truncated: false, cost: "none", steps };
}

// Left and right differ only in row 2: the status of the right run is failed.
const LEFT_STEPS: RunStep[] = [step(), step({ kind: "tool_call", name: "runs", stop_reason: "none" }), step({ tokens_in: 9 })];
const RIGHT_STEPS: RunStep[] = [step(), step({ kind: "tool_call", name: "runs", stop_reason: "none" }), step({ tokens_in: 9, status: "failed" })];

/** The run views by session id, and the ids that were fetched in order. */
function mount(runs: Record<string, RunView>, openId: string | null = LEFT) {
  const fetched: string[] = [];
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  if (openId !== null) store.dispatch({ type: "session/created", id: openId, model: "fake-model" });
  const api = {
    getRun: async (id: string) => {
      fetched.push(id);
      const found = runs[id];
      if (found === undefined) throw new Error("no run");
      return found;
    },
  } as unknown as Api;
  return { session, store, api, fetched };
}

async function render(runs: Record<string, RunView>, openId: string | null = LEFT) {
  const parts = mount(runs, openId);
  const setup = await testRender(
    () => <App session={parts.session as ConsoleSession} store={parts.store} api={parts.api} onQuit={() => {}} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  return { setup, fetched: parts.fetched };
}

type Setup = Awaited<ReturnType<typeof render>>["setup"];

async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

async function typeCommand(setup: Setup, line: string): Promise<void> {
  await setup.mockInput.typeText(line);
  setup.mockInput.pressEnter();
  await setup.renderOnce();
  // The views load over the fake API; one more render shows them.
  await new Promise((resolve) => setTimeout(resolve, 20));
  await setup.renderOnce();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Setup): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

test("/compare with two ids fetches both runs in order and shows the rows that changed", async () => {
  const { setup, fetched } = await render({ [LEFT]: view(LEFT, LEFT_STEPS), [RIGHT]: view(RIGHT, RIGHT_STEPS) }, null);
  try {
    await typeCommand(setup, `/compare ${LEFT} ${RIGHT}`);
    const frame = await frameOf(setup);
    expect(fetched).toEqual([LEFT, RIGHT]);
    expect(frame).toContain("Differences found.");
    expect(frame).toContain("Changes only: no");
    expect(frame).toContain("> 1 same");
    expect(frame).toContain("3 status ok -> failed");
    expect(frame).toContain("no timing");
    expect(frame).toContain("no cost");
  } finally {
    await setup.dispose();
  }
});

test("/compare with one id compares the open session with that id", async () => {
  const { setup, fetched } = await render({ [LEFT]: view(LEFT, LEFT_STEPS), [RIGHT]: view(RIGHT, RIGHT_STEPS) }, LEFT);
  try {
    await typeCommand(setup, `/compare ${RIGHT}`);
    expect(fetched).toEqual([LEFT, RIGHT]);
    expect(await frameOf(setup)).toContain("Differences found.");
  } finally {
    await setup.dispose();
  }
});

test("d shows only the rows with a change, and a changed filter starts at the first row", async () => {
  const { setup } = await render({ [LEFT]: view(LEFT, LEFT_STEPS), [RIGHT]: view(RIGHT, RIGHT_STEPS) }, null);
  try {
    await typeCommand(setup, `/compare ${LEFT} ${RIGHT}`);
    setup.mockInput.pressKey("END");
    expect(await frameOf(setup)).toContain("> 3 status ok -> failed");
    await setup.mockInput.typeText("d");
    const frame = await frameOf(setup);
    expect(frame).toContain("Changes only: yes");
    expect(frame).not.toContain("1 same");
    expect(frame).toContain("> 3 status ok -> failed");
  } finally {
    await setup.dispose();
  }
});

test("Up, Down, Home, End, PageUp and PageDown move the marked row and stop at both ends", async () => {
  const many = Array.from({ length: 25 }, (_, i) => step({ tokens_in: i }));
  const { setup } = await render({ [LEFT]: view(LEFT, many), [RIGHT]: view(RIGHT, many) }, null);
  try {
    await typeCommand(setup, `/compare ${LEFT} ${RIGHT}`);
    expect(await frameOf(setup)).toContain("> 1 same");
    setup.mockInput.pressKey("END");
    expect(await frameOf(setup)).toContain("> 25 same");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> 25 same");
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> 24 same");
    setup.mockInput.pressKey("HOME");
    expect(await frameOf(setup)).toContain("> 1 same");
    await setup.mockInput.pressKeys(["\u001B[6~"]);
    expect(await frameOf(setup)).toContain("> 11 same");
    await setup.mockInput.pressKeys(["\u001B[5~"]);
    expect(await frameOf(setup)).toContain("> 1 same");
  } finally {
    await setup.dispose();
  }
});

test("equal runs say No differences, and a filter with no change says so", async () => {
  const { setup } = await render({ [LEFT]: view(LEFT, LEFT_STEPS), [RIGHT]: view(RIGHT, LEFT_STEPS) }, null);
  try {
    await typeCommand(setup, `/compare ${LEFT} ${RIGHT}`);
    expect(await frameOf(setup)).toContain("No differences.");
    await setup.mockInput.typeText("d");
    expect(await frameOf(setup)).toContain("No row has a change.");
  } finally {
    await setup.dispose();
  }
});

test("Escape closes the compare panel and the composer takes the keys again", async () => {
  const { setup } = await render({ [LEFT]: view(LEFT, LEFT_STEPS), [RIGHT]: view(RIGHT, RIGHT_STEPS) }, null);
  try {
    await typeCommand(setup, `/compare ${LEFT} ${RIGHT}`);
    expect(await frameOf(setup)).toContain("Changes only: no");
    await escape(setup);
    expect(await frameOf(setup)).not.toContain("Changes only: no");
  } finally {
    await setup.dispose();
  }
});

test("bad, short and same ids show the fixed notice and fetch nothing", async () => {
  const cases: [string, string][] = [
    [`/compare ${"z".repeat(32)}`, BAD_ID_TEXT],
    ["/compare abc", BAD_ID_TEXT],
    [`/compare ${LEFT} abc`, BAD_ID_TEXT],
    [`/compare ${LEFT} ${LEFT}`, SAME_SESSION_TEXT],
    [`/compare ${LEFT} ${RIGHT} ${LEFT}`, USAGE_TEXT],
    ["/compare", USAGE_TEXT],
  ];
  for (const [line, text] of cases) {
    const { setup, fetched } = await render({ [LEFT]: view(LEFT, LEFT_STEPS), [RIGHT]: view(RIGHT, RIGHT_STEPS) }, LEFT);
    try {
      await typeCommand(setup, line);
      const frame = await frameOf(setup);
      expect(frame).toContain(text);
      expect(frame).not.toContain("Changes only");
      expect(fetched).toEqual([]);
    } finally {
      await setup.dispose();
    }
  }
});

// A valid id with a 12-digit run between letters (32 hex characters). The typed line must reach the id check whole.
const RUN_ID = "abcdef123456789012abcdefabcdefab";

test("/compare with a typed id that holds a 12-digit run between letters compares the two runs", async () => {
  const { setup, fetched } = await render({ [RUN_ID]: view(RUN_ID, LEFT_STEPS), [RIGHT]: view(RIGHT, RIGHT_STEPS) }, null);
  try {
    await typeCommand(setup, `/compare ${RUN_ID} ${RIGHT}`);
    expect(fetched).toEqual([RUN_ID, RIGHT]);
    expect(await frameOf(setup)).toContain("Differences found.");
  } finally {
    await setup.dispose();
  }
});

test("a /compare argument with ANSI, bidi or a 12-digit run is refused and never shown raw", async () => {
  const lines = [`/compare \u001B[31m${LEFT}\u001B[0m`, `/compare ${LEFT} \u202E${RIGHT}`, `/compare 123456789012 ${RIGHT}`];
  for (const line of lines) {
    const { setup, fetched } = await render({ [LEFT]: view(LEFT, LEFT_STEPS), [RIGHT]: view(RIGHT, RIGHT_STEPS) }, LEFT);
    try {
      await setup.mockInput.pasteBracketedText(line);
      setup.mockInput.pressEnter();
      await setup.renderOnce();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const frame = await frameOf(setup);
      expect(frame).toContain(BAD_ID_TEXT);
      expect(frame).not.toContain("\u202E");
      expect(frame).not.toContain("123456789012");
      expect(frame).not.toContain("[31m");
      expect(fetched).toEqual([]);
    } finally {
      await setup.dispose();
    }
  }
});

test("one id with no session open shows the notice and fetches nothing", async () => {
  const { setup, fetched } = await render({ [RIGHT]: view(RIGHT, RIGHT_STEPS) }, null);
  try {
    await typeCommand(setup, `/compare ${RIGHT}`);
    expect(await frameOf(setup)).toContain(NO_OPEN_SESSION_TEXT);
    expect(fetched).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("a reply for another session is refused and opens nothing", async () => {
  const { setup } = await render({ [LEFT]: view(LEFT, LEFT_STEPS), [RIGHT]: view(LEFT, RIGHT_STEPS) }, null);
  try {
    await typeCommand(setup, `/compare ${LEFT} ${RIGHT}`);
    const frame = await frameOf(setup);
    expect(frame).toContain(REPLY_MISMATCH_TEXT);
    expect(frame).not.toContain("Changes only");
  } finally {
    await setup.dispose();
  }
});
