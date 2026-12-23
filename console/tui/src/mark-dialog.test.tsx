// The owner mark dialog and the marks in the findings panel (ADR 0045 D2, D4, D5): the keys, the buttons, the
// note, the fixed texts, the changed item, the marks that are ignored and the decision log that is off. The keys
// go through the real App and a fake API.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import {
  ApiError,
  createConsoleStore,
  createTabSet,
  MARK_CHANGED_TEXT,
  MARK_DIALOG_TITLE,
  MARK_ERROR_TEXT,
  MARK_IGNORED_TEXT,
  MARK_NOTE_MAX,
  MARK_SAVED_TEXT,
  type Api,
  type DecisionAccepted,
  type DecisionRequest,
  type FindingItem,
  type FindingsList,
} from "console-client-core";
import { App } from "./app";
import type { ConsoleSession } from "./session";

const HASH = "a".repeat(64);
const HINT = "Tab moves. Enter presses. Escape closes.";
const NOTE_LABEL = "Note (optional, 200 characters at most)";

const item = (name: string, extra: Partial<FindingItem> = {}): FindingItem => ({
  id: `triage:${name}`,
  kind: "triage",
  title: `Finding ${name}`,
  status: "finding",
  finding: true,
  cited: "1 of 1",
  subject: "rules",
  numbers: [{ label: "rows", value: "12" }],
  note: "Checked by hand.",
  item_sha256: HASH,
  ...extra,
});
const LIST = (items: FindingItem[], extra: Partial<FindingsList> = {}): FindingsList => ({
  ok: true,
  items,
  total: items.length,
  truncated: false,
  skipped: 0,
  decisions: true,
  scope: "cerberus",
  marks_ignored: false,
  marks_ignored_lines: 0,
  ...extra,
});
const TWO = [item("a"), item("b")];

const accepted = (body: DecisionRequest): DecisionAccepted => ({
  ok: true,
  unchanged: false,
  owner_mark: { mark: body.mark, at: "2026-12-23T10:00:00Z", note: body.note ?? "", state: "current" },
});

type Decide = (body: DecisionRequest) => Promise<DecisionAccepted>;

async function mount(list: FindingsList, decide: Decide = async (body) => accepted(body)) {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const calls = { reads: 0, decisions: [] as DecisionRequest[] };
  const api = {
    getFindings: async () => {
      calls.reads += 1;
      return list;
    },
    createDecision: async (body: DecisionRequest) => {
      calls.decisions.push(body);
      return decide(body);
    },
  } as unknown as Api;
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session: session as ConsoleSession } : { store: createConsoleStore(), session: session as ConsoleSession }),
  });
  const setup = await testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={api} onQuit={() => {}} />,
    { width: 100, height: 30, exitOnCtrlC: false },
  );
  return { setup, calls };
}

type Setup = Awaited<ReturnType<typeof mount>>["setup"];

async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Setup): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

async function settle(setup: Setup): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  await setup.renderOnce();
}

/** Type /findings and press Enter, then let the read finish. */
async function openFindings(setup: Setup): Promise<void> {
  await setup.mockInput.typeText("/findings");
  setup.mockInput.pressEnter();
  await settle(setup);
}

const ROW_A = "> triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding a";
const ROW_B = "> triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding b";

test("test_mark_dialog_keyboard_terminal", async () => {
  const { setup, calls } = await mount(LIST(TWO));
  try {
    await openFindings(setup);
    // m opens the dialog with No marked first.
    await setup.mockInput.typeText("m");
    await settle(setup);
    let frame = await frameOf(setup);
    expect(frame).toContain(MARK_DIALOG_TITLE);
    expect(frame).toContain(HINT);
    expect(frame).toContain("> No");
    expect(frame).toContain("  Mark approved");
    expect(frame).toContain("  Mark rejected");
    expect(frame).not.toContain("Withdraw mark");
    // Enter on No closes the dialog and sends nothing.
    setup.mockInput.pressEnter();
    frame = await frameOf(setup);
    expect(frame).not.toContain(HINT);
    expect(calls.decisions).toEqual([]);
    // Tab to Mark approved, then Enter: one call with the exact body.
    await setup.mockInput.typeText("m");
    setup.mockInput.pressTab();
    setup.mockInput.pressEnter();
    await settle(setup);
    expect(calls.decisions).toEqual([{ item_id: "triage:a", item_sha256: HASH, mark: "approved" }]);
    frame = await frameOf(setup);
    expect(frame).toContain(MARK_SAVED_TEXT);
    expect(frame).not.toContain(HINT);
    // Escape closes with no call, and focus is back on the list: Down moves to row b.
    await setup.mockInput.typeText("m");
    await settle(setup);
    await escape(setup);
    expect(calls.decisions).toHaveLength(1);
    expect(await frameOf(setup)).not.toContain(HINT);
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain(ROW_B);
  } finally {
    await setup.dispose();
  }
});

test("Shift+Tab wraps to the last button", async () => {
  const { setup } = await mount(LIST(TWO));
  try {
    await openFindings(setup);
    await setup.mockInput.typeText("m");
    await settle(setup);
    setup.mockInput.pressTab({ shift: true });
    expect(await frameOf(setup)).toContain("> Mark rejected");
  } finally {
    await setup.dispose();
  }
});

test("Tab stays inside the dialog", async () => {
  const { setup, calls } = await mount(LIST(TWO));
  try {
    await openFindings(setup);
    await setup.mockInput.typeText("m");
    await settle(setup);
    // Three buttons: three Tabs come back to No, and the list does not move.
    setup.mockInput.pressTab();
    setup.mockInput.pressTab();
    setup.mockInput.pressTab();
    const frame = await frameOf(setup);
    expect(frame).toContain("> No");
    expect(frame).toContain(ROW_A);
    expect(calls.decisions).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("typing does not reach the list while open", async () => {
  const { setup } = await mount(LIST(TWO));
  try {
    await openFindings(setup);
    await setup.mockInput.typeText("m");
    await settle(setup);
    await setup.mockInput.typeText("x");
    setup.mockInput.pressArrow("down");
    const frame = await frameOf(setup);
    expect(frame).toContain(`${NOTE_LABEL}: x`);
    expect(frame).toContain(ROW_A);
    expect(frame).not.toContain(ROW_B);
  } finally {
    await setup.dispose();
  }
});

test("the withdraw button shows only when a mark exists", async () => {
  const none = await mount(LIST(TWO));
  try {
    await openFindings(none.setup);
    await none.setup.mockInput.typeText("m");
    await settle(none.setup);
    expect(await frameOf(none.setup)).not.toContain("Withdraw mark");
  } finally {
    await none.setup.dispose();
  }
  const marked = await mount(LIST([item("a", { owner_mark: { mark: "approved", at: "2026-12-23T10:00:00Z", note: "", state: "current" } })]));
  try {
    await openFindings(marked.setup);
    await marked.setup.mockInput.typeText("m");
    await settle(marked.setup);
    expect(await frameOf(marked.setup)).toContain("Withdraw mark");
  } finally {
    await marked.setup.dispose();
  }
});

test("the row shows Owner mark: approved (record only) apart from the recorded status", async () => {
  const { setup } = await mount(LIST([item("a", { owner_mark: { mark: "approved", at: "2026-12-23T10:00:00Z", note: "", state: "current" } })]));
  try {
    await openFindings(setup);
    setup.mockInput.pressEnter();
    const frame = await frameOf(setup);
    expect(frame).toContain("status: finding");
    expect(frame).toContain("mark: Owner mark: approved (record only)");
    expect(frame).not.toContain(MARK_CHANGED_TEXT);
  } finally {
    await setup.dispose();
  }
});

test("a changed mark shows changed since the mark and never the current text alone", async () => {
  const { setup } = await mount(LIST([item("a", { owner_mark: { mark: "approved", at: "2026-12-23T10:00:00Z", note: "", state: "changed" } })]));
  try {
    await openFindings(setup);
    setup.mockInput.pressEnter();
    const frame = await frameOf(setup);
    expect(frame).toContain(`mark: Owner mark: approved (record only) (${MARK_CHANGED_TEXT})`);
  } finally {
    await setup.dispose();
  }
});

test("marks_ignored shows the fixed text, no m key, no request", async () => {
  const { setup, calls } = await mount(LIST(TWO, { marks_ignored: true, marks_ignored_lines: 3 }));
  try {
    await openFindings(setup);
    expect(await frameOf(setup)).toContain(MARK_IGNORED_TEXT);
    await setup.mockInput.typeText("m");
    await settle(setup);
    expect(await frameOf(setup)).not.toContain(HINT);
    expect(calls.decisions).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("decisions false: no mark text and no m key", async () => {
  const { setup, calls } = await mount(LIST(TWO, { decisions: false }));
  try {
    await openFindings(setup);
    const before = await frameOf(setup);
    expect(before).not.toContain("scope:");
    expect(before).not.toContain("Owner mark");
    expect(before).not.toContain(MARK_IGNORED_TEXT);
    await setup.mockInput.typeText("m");
    await settle(setup);
    expect(await frameOf(setup)).not.toContain(HINT);
    expect(calls.decisions).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("the header shows the scope label of the list", async () => {
  const { setup } = await mount(LIST(TWO, { scope: "generic" }));
  try {
    await openFindings(setup);
    expect(await frameOf(setup)).toContain("scope: generic (local only)");
  } finally {
    await setup.dispose();
  }
});

test("hostile note text renders as text only", async () => {
  const { setup, calls } = await mount(LIST(TWO));
  try {
    await openFindings(setup);
    await setup.mockInput.typeText("m");
    await settle(setup);
    // The right-to-left override is a format character: the key is dropped, and the markup stays text.
    await setup.mockInput.typeText("<b>hi</b>‮abc");
    await settle(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain("<b>hi</b>abc");
    expect(frame).not.toContain("‮");
    expect(calls.decisions).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("a 201st character is not added", async () => {
  const { setup, calls } = await mount(LIST(TWO));
  try {
    await openFindings(setup);
    await setup.mockInput.typeText("m");
    await settle(setup);
    await setup.mockInput.typeText("x".repeat(MARK_NOTE_MAX + 1));
    await settle(setup);
    setup.mockInput.pressTab();
    setup.mockInput.pressEnter();
    await settle(setup);
    expect(calls.decisions).toHaveLength(1);
    expect(calls.decisions[0].note).toBe("x".repeat(MARK_NOTE_MAX));
  } finally {
    await setup.dispose();
  }
});

test("a 429 error shows the fixed text, not the server text", async () => {
  const { setup } = await mount(LIST(TWO), async () => {
    throw new ApiError(429, "rate_limited", "SERVER-TEXT-SECRET");
  });
  try {
    await openFindings(setup);
    await setup.mockInput.typeText("m");
    await settle(setup);
    setup.mockInput.pressTab();
    setup.mockInput.pressEnter();
    await settle(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(MARK_ERROR_TEXT.rate_limited);
    expect(frame).not.toContain("SERVER-TEXT-SECRET");
  } finally {
    await setup.dispose();
  }
});

test("a changed item shows its text and rereads the list", async () => {
  const { setup, calls } = await mount(LIST(TWO), async () => {
    throw new ApiError(409, "item_changed", "SERVER-TEXT-SECRET");
  });
  try {
    await openFindings(setup);
    expect(calls.reads).toBe(1);
    await setup.mockInput.typeText("m");
    await settle(setup);
    setup.mockInput.pressTab();
    setup.mockInput.pressEnter();
    await settle(setup);
    expect(await frameOf(setup)).toContain(MARK_ERROR_TEXT.item_changed);
    expect(calls.reads).toBe(2);
  } finally {
    await setup.dispose();
  }
});

test("a double Enter sends one call", async () => {
  let release: (value: DecisionAccepted) => void = () => {};
  const { setup, calls } = await mount(LIST(TWO), (body) => {
    return new Promise<DecisionAccepted>((resolve) => {
      release = resolve;
      void body;
    });
  });
  try {
    await openFindings(setup);
    await setup.mockInput.typeText("m");
    await settle(setup);
    setup.mockInput.pressTab();
    setup.mockInput.pressEnter();
    setup.mockInput.pressEnter();
    await settle(setup);
    expect(calls.decisions).toHaveLength(1);
    release(accepted(calls.decisions[0]));
    await settle(setup);
    expect(await frameOf(setup)).toContain(MARK_SAVED_TEXT);
  } finally {
    await setup.dispose();
  }
});
