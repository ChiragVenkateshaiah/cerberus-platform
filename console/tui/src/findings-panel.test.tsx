// The findings panel (card 21.20r, slice 2): the list keys with both ends, the detail, the Escape order, the empty,
// failed, loading, skipped and truncated lines, a forged status in a title, and two tabs. The keys go through the
// real App and a fake API.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import {
  createConsoleStore,
  createTabSet,
  FINDINGS_EMPTY_TEXT,
  FINDINGS_FAILED_TEXT,
  FINDINGS_LOADING_TEXT,
  type Api,
  type FindingItem,
  type FindingsList,
} from "console-client-core";
import { App } from "./app";
import type { ConsoleSession } from "./session";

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
  ...extra,
});
const LIST = (items: FindingItem[], extra: Partial<FindingsList> = {}): FindingsList => ({
  ok: true,
  items,
  total: items.length,
  truncated: false,
  skipped: 0,
  decisions: false,
  scope: "cerberus",
  marks_ignored: false,
  marks_ignored_lines: 0,
  ...extra,
});
const THREE = [item("a"), item("b"), item("c")];

type Reply = { list: FindingsList } | { fail: true } | { wait: Promise<FindingsList> };

async function mount(reply: Reply, size = { width: 100, height: 30 }) {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const api = {
    getFindings: async () => {
      if ("fail" in reply) throw new Error("SERVER-SECRET-TEXT");
      if ("wait" in reply) return reply.wait;
      return reply.list;
    },
  } as unknown as Api;
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session: session as ConsoleSession } : { store: createConsoleStore(), session: session as ConsoleSession }),
  });
  const setup = await testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={api} onQuit={() => {}} />,
    { width: size.width, height: size.height, exitOnCtrlC: false },
  );
  return { setup, tabs };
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

/** Type /findings and press Enter, then let the read finish. */
async function openFindings(setup: Setup): Promise<void> {
  await setup.mockInput.typeText("/findings");
  setup.mockInput.pressEnter();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await setup.renderOnce();
}

test("the header says recorded status, read only, and each item is one row with its kind and recorded status", async () => {
  const { setup } = await mount({ list: LIST(THREE) });
  try {
    await openFindings(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain("recorded status, read only");
    expect(frame).toContain("> triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding a");
    expect(frame).toContain("  triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding c");
  } finally {
    await setup.dispose();
  }
});

test("Up, Down, Home and End move the marker and stop at both ends", async () => {
  const { setup } = await mount({ list: LIST(THREE) });
  try {
    await openFindings(setup);
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding a");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding c");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding c");
    setup.mockInput.pressKey("HOME");
    expect(await frameOf(setup)).toContain("> triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding a");
    setup.mockInput.pressKey("END");
    expect(await frameOf(setup)).toContain("> triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding c");
  } finally {
    await setup.dispose();
  }
});

test("Enter opens the detail with the numbers and the note; Escape closes the detail, then the list, and focus goes back to the composer", async () => {
  const { setup } = await mount({ list: LIST(THREE) });
  try {
    await openFindings(setup);
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    let frame = await frameOf(setup);
    expect(frame).toContain("id: triage:b");
    expect(frame).toContain("rows: 12");
    expect(frame).toContain("note: Checked by hand.");
    expect(frame).not.toContain("> triage");
    // The first Escape closes the detail only: the list is shown again with the same marker.
    await escape(setup);
    frame = await frameOf(setup);
    expect(frame).toContain("recorded status, read only");
    expect(frame).toContain("> triage  status: finding  finding: yes  cited: 1 of 1  subject: rules  Finding b");
    // The second Escape closes the list. Typed text then reaches the composer.
    await escape(setup);
    frame = await frameOf(setup);
    expect(frame).not.toContain("recorded status, read only");
    await setup.mockInput.typeText("k");
    expect(await frameOf(setup)).toContain("> k|");
  } finally {
    await setup.dispose();
  }
});

test("an empty result shows the fixed empty line", async () => {
  const { setup } = await mount({ list: LIST([]) });
  try {
    await openFindings(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(FINDINGS_EMPTY_TEXT);
    expect(frame).toContain("No findings recorded.");
    // Enter on an empty list opens nothing.
    setup.mockInput.pressEnter();
    expect(await frameOf(setup)).not.toContain("id: ");
  } finally {
    await setup.dispose();
  }
});

test("a failed read shows the fixed text only, never the text of the server", async () => {
  const { setup } = await mount({ fail: true });
  try {
    await openFindings(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain(FINDINGS_FAILED_TEXT);
    expect(frame).not.toContain("SERVER-SECRET-TEXT");
  } finally {
    await setup.dispose();
  }
});

test("while the read is pending, the loading line shows and no row does", async () => {
  let release: (list: FindingsList) => void = () => {};
  const wait = new Promise<FindingsList>((resolve) => {
    release = resolve;
  });
  const { setup } = await mount({ wait });
  try {
    await openFindings(setup);
    expect(await frameOf(setup)).toContain(FINDINGS_LOADING_TEXT);
    release(LIST(THREE));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const frame = await frameOf(setup);
    expect(frame).not.toContain(FINDINGS_LOADING_TEXT);
    expect(frame).toContain("Finding a");
  } finally {
    await setup.dispose();
  }
});

test("skipped files show their count, and a list the server cut shows how many rows it has", async () => {
  const { setup } = await mount({ list: LIST(THREE, { skipped: 2, truncated: true, total: 5 }) });
  try {
    await openFindings(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain("2 files skipped");
    expect(frame).toContain("Showing 3 of 5 findings.");
  } finally {
    await setup.dispose();
  }
});

test("no skipped line shows when no file was skipped", async () => {
  const { setup } = await mount({ list: LIST(THREE) });
  try {
    await openFindings(setup);
    expect(await frameOf(setup)).not.toContain("files skipped");
  } finally {
    await setup.dispose();
  }
});

test("a title that says approved is text: the row shows the recorded status, never approved", async () => {
  const { setup } = await mount({ list: LIST([item("x", { title: "approved", status: "reviewed" })]) });
  try {
    await openFindings(setup);
    const frame = await frameOf(setup);
    expect(frame).toContain("status: reviewed");
    expect(frame).toContain("Finding");
    expect(frame).toContain("approved");
    expect(frame).not.toContain("status: approved");
  } finally {
    await setup.dispose();
  }
});

test("with two tabs, the panel opens in the shown tab and Escape gives the composer back", async () => {
  const { setup, tabs } = await mount({ list: LIST(THREE) });
  try {
    await setup.mockInput.typeText("/tab new");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(tabs.tabs()).toHaveLength(2);
    await openFindings(setup);
    expect(await frameOf(setup)).toContain("recorded status, read only");
    await escape(setup);
    await setup.mockInput.typeText("k");
    expect(await frameOf(setup)).toContain("> k|");
  } finally {
    await setup.dispose();
  }
});
