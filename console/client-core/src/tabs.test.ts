// The tab set (card 21.20k, slice A): the running limit, close with confirm, open-by-session, labels and
// the isolation of one tab's stream from another tab's store. The sessions here are fakes.
import { expect, test } from "bun:test";
import { createRoot } from "solid-js";
import type { StreamEvent } from "./api-schema.gen";
import { createConsoleStore } from "./store";
import { createTabSet, MAX_RUNNING, NEW_TAB_TEXT, RUNNING_LIMIT_TEXT, tabLabel, type TabSession, type TabSet } from "./tabs";

/** A session that only records what it was asked. Running starts with a send and ends with a cancel. */
class FakeTab implements TabSession {
  readonly store = createConsoleStore();
  sent: string[] = [];
  cancels = 0;
  private on = false;
  get running(): boolean {
    return this.on;
  }
  send(text: string): Promise<void> {
    this.sent.push(text);
    this.on = true;
    return Promise.resolve();
  }
  setModel(): void {}
  cancel(): Promise<void> {
    this.cancels += 1;
    this.on = false;
    return Promise.resolve();
  }
}

function event(e: Record<string, unknown>): StreamEvent {
  return e as unknown as StreamEvent;
}

function harness(maxRunning?: number): { set: TabSet; made: Map<number, FakeTab> } {
  const made = new Map<number, FakeTab>();
  const set = createRoot(() =>
    createTabSet({
      makeTab(id) {
        const tab = new FakeTab();
        made.set(id, tab);
        return { store: tab.store, session: tab };
      },
      maxRunning,
    }),
  );
  return { set, made };
}

function fakeOf(made: Map<number, FakeTab>, id: number): FakeTab {
  const tab = made.get(id);
  if (tab === undefined) throw new Error(`no fake tab ${id}`);
  return tab;
}

test("the running limit is 3, and a new set starts with one tab", () => {
  expect(MAX_RUNNING).toBe(3);
  const { set } = harness();
  expect(set.tabs().map((t) => t.id)).toEqual([0]);
});

test("a fourth turn is refused with a notice, and the other tabs keep running", async () => {
  const { set, made } = harness();
  for (let i = 0; i < 3; i++) {
    if (i > 0) set.open();
    set.select(i);
    await set.send(`turn ${i}`);
  }
  set.open();
  set.select(3);
  await set.send("turn 3");
  expect(fakeOf(made, 3).sent).toEqual([]);
  const last = set.active().store.state.errors.at(-1);
  expect(last?.code).toBe("running_limit");
  expect(last?.text).toBe(RUNNING_LIMIT_TEXT);
  expect(fakeOf(made, 0).sent).toEqual(["turn 0"]);
});

test("a caller can lower the running limit", async () => {
  const { set, made } = harness(1);
  await set.send("first");
  set.open();
  set.select(1);
  await set.send("second");
  expect(fakeOf(made, 1).sent).toEqual([]);
  expect(set.active().store.state.errors.at(-1)?.text).toBe(RUNNING_LIMIT_TEXT);
});

test("closing the last tab leaves one empty tab with a new id", () => {
  const { set } = harness();
  expect(set.close(0)).toBe("closed");
  expect(set.tabs().map((t) => t.id)).toEqual([1]);
  expect(set.tabs()[0].store.state.timeline).toEqual([]);
});

test("a running tab is not closed until the cancel is confirmed", async () => {
  const { set, made } = harness();
  set.open();
  set.select(0);
  await set.send("hello");
  expect(set.close(0)).toBe("confirm");
  expect(set.tabs().map((t) => t.id)).toEqual([0, 1]);
  await set.confirmClose(0);
  expect(fakeOf(made, 0).cancels).toBe(1);
  expect(set.tabs().map((t) => t.id)).toEqual([1]);
});

test("close of an unknown id changes nothing", () => {
  const { set } = harness();
  expect(set.close(99)).toBe("none");
  expect(set.tabs().map((t) => t.id)).toEqual([0]);
});

test("the ninth open is refused with the notice", () => {
  const { set } = harness();
  for (let i = 0; i < 7; i++) expect(set.open()).toBeNull();
  expect(set.tabs()).toHaveLength(8);
  expect(set.open()).toBe("Tab limit reached (8)");
  expect(set.tabs()).toHaveLength(8);
});

test("a new tab copies the model list of the first store", () => {
  const { set } = harness();
  const first = set.tabs()[0];
  first.store.dispatch({ type: "models/loaded", models: [{ id: "fake", label: "Fake model", eval_status: "pass" }] });
  set.open();
  expect(set.tabs()[1].store.state.session.models.map((m) => m.id)).toEqual(["fake"]);
});

test("opening a session that a tab already holds selects that tab", () => {
  const { set, made } = harness();
  fakeOf(made, 0).store.dispatch({ type: "session/opened", id: "s1", model: "fake", turn: 0 });
  set.open();
  expect(set.activeIndex()).toBe(1);
  const again = set.openSession("s1");
  expect("tab" in again && again.created).toBe(false);
  expect(set.activeIndex()).toBe(0);
  expect(set.active().id).toBe(0);
  const fresh = set.openSession("s2");
  expect("tab" in fresh && fresh.created).toBe(true);
  expect(set.tabs()).toHaveLength(3);
  expect(set.active().id).toBe(2);
});

test("a label is New before the first message, then the first 16 characters of the title", () => {
  const { set, made } = harness();
  const tab = set.tabs()[0];
  expect(tabLabel(tab)).toBe(NEW_TAB_TEXT);
  fakeOf(made, 0).store.dispatch({ type: "turn/submitted", turn: 1, text: "Why was the last run slow?" });
  expect(tabLabel(tab)).toBe("Why was the last");
});

test("a hostile title gives one printable line of at most 16 characters", () => {
  const { set, made } = harness();
  const text = `‮evil​\u001b[31mRED\n${"z".repeat(10_000)}`;
  fakeOf(made, 0).store.dispatch({ type: "turn/submitted", turn: 1, text });
  const label = tabLabel(set.tabs()[0]);
  expect(label).toMatch(/^[\x20-\x7e]{1,16}$/);
  expect(label.length).toBeLessThanOrEqual(16);
});

test("finding F-2: a | or > in a title shows as ? so a title cannot make a second tab cell or marker", () => {
  const { set, made } = harness();
  const tab = set.tabs()[0];
  fakeOf(made, 0).store.dispatch({ type: "turn/submitted", turn: 1, text: "a | > 2 forged" });
  expect(tabLabel(tab)).toBe("a ? ? 2 forged");
  expect(tabLabel(tab)).not.toContain("|");
  expect(tabLabel(tab)).not.toContain(">");
});

// Finding A4: a title that starts with a space or a line break cannot make a second cell. The label is one line, with no "|".
test("finding A4: a title that starts with a space or a line break gives one line with no cell bar", () => {
  const { set, made } = harness();
  const tab = set.tabs()[0];
  for (const text of [" | 2 forged", "\n| 2 forged", "  \n> | x", "\t| x"]) {
    fakeOf(made, 0).store.dispatch({ type: "turn/submitted", turn: 1, text });
    const label = tabLabel(tab);
    expect(label).toMatch(/^[\x20-\x7e]+$/);
    expect(label).not.toContain("|");
    expect(label.trimStart().startsWith(">")).toBe(false);
    expect(label.length).toBeLessThanOrEqual(16);
  }
});

test("a background tab adds a text status marker, and the shown tab does not", () => {
  const { set, made } = harness();
  const tab = set.tabs()[0];
  fakeOf(made, 0).store.dispatch({ type: "stream/event", event: event({ seq: 1, turn: 1, type: "turn_started", model: "fake" }) });
  expect(tabLabel(tab, true).startsWith("[run] ")).toBe(true);
  expect(tabLabel(tab).startsWith("[run] ")).toBe(false);
  fakeOf(made, 0).store.dispatch({ type: "stream/event", event: event({ seq: 2, turn: 1, type: "turn_done", text: "ok", model_calls: 0 }) });
  expect(tabLabel(tab, true).startsWith("[done] ")).toBe(true);
});

test("a late event of tab A never reaches the store of tab B", () => {
  const { set, made } = harness();
  set.open();
  fakeOf(made, 0).store.dispatch({ type: "session/opened", id: "sA", model: "fake", turn: 0 });
  fakeOf(made, 1).store.dispatch({ type: "session/opened", id: "sB", model: "fake", turn: 0 });
  const late = { type: "stream/event" as const, sessionId: "sA", event: event({ seq: 1, turn: 1, type: "turn_started", model: "fake" }) };
  fakeOf(made, 1).store.dispatch(late);
  expect(fakeOf(made, 1).store.state.timeline).toEqual([]);
  expect(fakeOf(made, 1).store.state.session.status).toBe("idle");
  fakeOf(made, 0).store.dispatch(late);
  expect(fakeOf(made, 0).store.state.timeline).toHaveLength(1);
});
