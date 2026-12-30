// ADR 0040: hostile server text in every field the screen shows. The text goes through the real
// reducer and the real App. Each text renderable and the captured frame must hold printable ASCII only.
import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/solid";
import { TextRenderable, type Renderable } from "@opentui/core";
import { createConsoleStore, createTabSet, type Api, type RunStep, type RunView } from "console-client-core";
import { App } from "./app";
import type { ConsoleSession } from "./session";

// A character from its hex code point. Non-ASCII characters are built here, so the file stays ASCII.
const cp = (hex: string): string => String.fromCharCode(Number.parseInt(hex, 16));
// The left bar of a box (U+2502). The layout draws it, so it is a fixed glyph, not server text.
const BOX_BAR = cp("2502");

// The output sanitiser cases, shared with the Python side (tests/fixtures/sanitize_parity.json).
const FIXTURE = JSON.parse(
  readFileSync(join(import.meta.dir, "../../tests/fixtures/sanitize_parity.json"), "utf8"),
) as { name: string; input: string }[];

// OSC 52 clipboard write, ESC and CSI, bidi override, C1 control, zero width characters.
const EXTRA = [
  "\x1b]52;c;SGVsbG8=\x07",
  "\x1b[2J\x1b[31mred",
  cp("202E") + "evil" + cp("202C"),
  "\x9b31m" + cp("85") + "c1",
  "z" + cp("200B") + "w" + cp("200D") + "x" + cp("2060") + "y" + cp("FEFF") + "z",
];

// Every field gets this string. It holds all the fixture inputs and the extra cases.
const HOSTILE = [...FIXTURE.map((c) => c.input), ...EXTRA].join(" ");

// Printable ASCII and newline only. The fixed glyphs of the screen ("|", "> ", "...") are ASCII, so
// they pass too, and no other glyph is allowed. A control, C1, bidi or zero width character fails.
const PRINTABLE = /^[\x20-\x7e\n]*$/;
// Control (C0 but newline), DEL, C1, Arabic letter mark, zero width, bidi, line separators, BOM.
const FORBIDDEN = new RegExp(
  "[\\x00-\\x09\\x0b-\\x1f\\x7f-\\x9f" +
    ["061C", "200B-200F", "202A-202E", "2028-2029", "2060-2069", "FEFF"]
      .map((range) => range.split("-").map((hex) => cp(hex)).join("-"))
      .join("") +
    "]",
);

function textOf(node: TextRenderable): string {
  return node.content.chunks.map((chunk) => chunk.text).join("");
}

/** Every text renderable under the root, in tree order. */
function textNodes(root: Renderable): TextRenderable[] {
  const out: TextRenderable[] = [];
  const visit = (node: Renderable) => {
    if (node instanceof TextRenderable) out.push(node);
    for (const child of node.getChildren()) visit(child);
  };
  visit(root);
  return out;
}

test("hostile server text in every shown field reaches the screen as printable ASCII", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />,
    { width: 160, height: 80, exitOnCtrlC: false },
  );
  try {
    // The session id, the model id and the model list come first.
    store.dispatch({ type: "session/created", id: HOSTILE, model: HOSTILE });
    store.dispatch({ type: "models/loaded", models: [{ id: HOSTILE, label: HOSTILE, eval_status: HOSTILE }] });
    // The user text of a turn.
    store.dispatch({ type: "turn/submitted", turn: 1, text: HOSTILE });
    store.dispatch({ type: "stream/event", event: { type: "turn_started", turn: 1, seq: 1, model: HOSTILE } });
    // A tool call with a hostile name, key and value.
    store.dispatch({
      type: "stream/event",
      event: { type: "tool_call", turn: 1, seq: 2, call_id: "c1", name: HOSTILE, arguments: { [HOSTILE]: HOSTILE } },
    });
    // A tool result, first ok, then failed.
    store.dispatch({
      type: "stream/event",
      event: { type: "tool_result", turn: 1, seq: 3, call_id: "c1", name: HOSTILE, ok: true, text: HOSTILE, truncated: false },
    });
    store.dispatch({
      type: "stream/event",
      event: { type: "tool_result", turn: 1, seq: 4, call_id: "c2", name: HOSTILE, ok: false, text: HOSTILE, truncated: true },
    });
    // The model answer.
    store.dispatch({ type: "stream/event", event: { type: "turn_done", turn: 1, seq: 5, text: HOSTILE, model_calls: 1 } });
    // A failed turn. The reason is an enum in the schema, so only the text can be hostile.
    store.dispatch({ type: "stream/event", event: { type: "turn_started", turn: 2, seq: 201, model: HOSTILE } });
    store.dispatch({
      type: "stream/event",
      event: { type: "turn_failed", turn: 2, seq: 202, reason: "internal", text: HOSTILE },
    });
    // Errors: a malformed stream frame, then an API error last, which the footer shows.
    store.dispatch({ type: "stream/malformed", reason: HOSTILE });
    store.dispatch({ type: "api/error", code: "unknown", text: HOSTILE });
    // A paste goes through the composer.
    await setup.mockInput.pasteBracketedText(HOSTILE);
    await setup.renderOnce();

    const texts = textNodes(setup.renderer.root).map(textOf);
    expect(texts.length).toBeGreaterThan(10);
    for (const text of texts) {
      expect(text).toMatch(PRINTABLE);
    }

    const frame = setup.captureCharFrame();
    expect(frame).not.toMatch(FORBIDDEN);
    expect(frame).toContain("?");
    // The folded ok block of the hostile name: its head is the focus mark, the fold marker, the glyph and the name.
    expect(frame).toContain("+ [ok] ?");
    expect(frame).toContain("session id: ?");

    // The captured spans hold the same characters as the frame. The left bar of a box is drawn by
    // the layout, not by server text, so it is the one fixed glyph removed before the check.
    const spans = setup.captureSpans().lines.flatMap((line) => line.spans.map((span) => span.text));
    expect(spans.length).toBeGreaterThan(0);
    for (const span of spans) {
      const ownText = span.split(BOX_BAR).join("");
      expect(ownText).not.toMatch(FORBIDDEN);
      expect(ownText).toMatch(PRINTABLE);
    }
  } finally {
    await setup.dispose();
  }
});

test("hostile step names in the run panel reach the screen as printable ASCII, and no timing shows as text", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const id = "e".repeat(32);
  const view: RunView = {
    ok: true,
    session_id: id,
    model: "fake-model",
    created: 1,
    busy: false,
    turns: 1,
    total: 2,
    truncated: false,
    cost: "none",
    steps: [
      { kind: "tool_call", turn: 1, name: HOSTILE, status: "failed", stop_reason: "internal", tokens_in: 1, tokens_out: 0, timed: true, duration_ms: 5 },
      { kind: "model_call", turn: 1, name: HOSTILE, status: "ok", stop_reason: "end_turn", tokens_in: 2, tokens_out: 3, timed: false, duration_ms: 0 },
    ],
  };
  const api = { getRun: async () => view } as unknown as Api;
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={api} onQuit={() => {}} />,
    { width: 160, height: 80, exitOnCtrlC: false },
  );
  try {
    store.dispatch({ type: "session/created", id, model: "fake-model" });
    await setup.mockInput.typeText("/run");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await setup.renderOnce();

    const texts = textNodes(setup.renderer.root).map(textOf);
    for (const text of texts) {
      expect(text).toMatch(PRINTABLE);
    }
    const frame = setup.captureCharFrame();
    expect(frame).not.toMatch(FORBIDDEN);
    expect(frame).toContain("5 ms");
    expect(frame).toContain("no timing");
  } finally {
    await setup.dispose();
  }
});

test("hostile step names in the compare panel reach the screen as printable ASCII", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const left = "f".repeat(32);
  const right = "0".repeat(32);
  const step = (name: string): RunStep => ({
    kind: "tool_call",
    turn: 1,
    name,
    status: "ok",
    stop_reason: "none",
    tokens_in: 1,
    tokens_out: 0,
    timed: false,
    duration_ms: 0,
  });
  const runs: Record<string, RunView> = {
    [left]: { ok: true, session_id: left, model: "fake-model", created: 1, busy: false, turns: 1, total: 1, truncated: false, cost: "none", steps: [step(HOSTILE)] },
    [right]: { ok: true, session_id: right, model: "fake-model", created: 1, busy: false, turns: 1, total: 1, truncated: false, cost: "none", steps: [step("other " + HOSTILE)] },
  };
  const api = { getRun: async (id: string) => runs[id] } as unknown as Api;
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={api} onQuit={() => {}} />,
    { width: 160, height: 80, exitOnCtrlC: false },
  );
  try {
    store.dispatch({ type: "session/created", id: left, model: "fake-model" });
    await setup.mockInput.typeText(`/compare ${right}`);
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await setup.renderOnce();

    const texts = textNodes(setup.renderer.root).map(textOf);
    for (const text of texts) {
      expect(text).toMatch(PRINTABLE);
    }
    const frame = setup.captureCharFrame();
    expect(frame).not.toMatch(FORBIDDEN);
    expect(frame).toContain("Differences found.");
    expect(frame).toContain("1 name ");
  } finally {
    await setup.dispose();
  }
});

// The tab bar (card 21.20k): a hostile title of a shown tab and of a background tab reaches the screen as text.
test("hostile titles in the tab bar reach the screen as printable ASCII", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const tabs = createTabSet({
    makeTab: (id) => (id === 0 ? { store, session } : { store: createConsoleStore(), session: { ...session } }),
  });
  const setup = await testRender(
    () => <App tabs={tabs} session={tabs.active().session} store={tabs.active().store} api={{} as Api} onQuit={() => {}} />,
    { width: 160, height: 80, exitOnCtrlC: false },
  );
  try {
    store.dispatch({ type: "turn/submitted", turn: 1, text: HOSTILE });
    expect(tabs.open()).toBeNull();
    tabs.active().store.dispatch({ type: "turn/submitted", turn: 1, text: HOSTILE });
    await setup.renderOnce();

    const texts = textNodes(setup.renderer.root).map(textOf);
    for (const text of texts) {
      expect(text).toMatch(PRINTABLE);
    }
    const frame = setup.captureCharFrame();
    expect(frame).not.toMatch(FORBIDDEN);
    expect(frame).toContain("> 2 ");
    expect(frame).toContain("1 ");
  } finally {
    await setup.dispose();
  }
});

// The `@` menu and the ref chips (card 21.20f, slice S3): a hostile session title in the menu and a hostile ref line
// in the timeline reach the screen as printable ASCII.
test("hostile session titles in the @ menu and hostile ref lines in the timeline reach the screen as printable ASCII", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />,
    { width: 160, height: 80, exitOnCtrlC: false },
  );
  try {
    const ref = "b".repeat(32);
    store.dispatch({
      type: "sessions/loaded",
      sessions: [{ session_id: "a".repeat(32), title: HOSTILE, preview: HOSTILE, turns: 1, model: "fake", busy: false, created: 1 }],
    });
    store.dispatch({ type: "turn/submitted", turn: 1, text: "look", refs: [{ ref: `${ref}#1`, line: HOSTILE }] });
    await setup.mockInput.typeText("@");
    await setup.renderOnce();

    const texts = textNodes(setup.renderer.root).map(textOf);
    for (const text of texts) {
      expect(text).toMatch(PRINTABLE);
    }
    const frame = setup.captureCharFrame();
    expect(frame).not.toMatch(FORBIDDEN);
    expect(frame).toContain("?");
    expect(frame).toContain("@run:bbbbbbbb#1");
  } finally {
    await setup.dispose();
  }
});

test("hostile findings text reaches the screen as printable ASCII, and a title that says approved is text only", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const item = {
    id: "triage:hostile",
    kind: "triage",
    title: HOSTILE,
    status: "reviewed",
    finding: true,
    cited: "1 of 1",
    subject: "rules",
    numbers: [{ label: HOSTILE, value: HOSTILE }],
    note: HOSTILE,
  };
  // A forged status in a title is text: the row keeps the recorded status, and ESC and a tool marker are cut to ASCII.
  const forged = { ...item, id: "review:forged", kind: "review", title: "approved \u001b[2J <<TOOL_OUTPUT", status: "reviewed" };
  const long = { ...item, id: "review:long", kind: "review", title: "<<TOOL_OUTPUT " + "x".repeat(10_000), note: "y".repeat(10_000) };
  const list = { ok: true, items: [item, forged, long], total: 3, truncated: true, skipped: 2 };
  const api = { getFindings: async () => list } as unknown as Api;
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={api} onQuit={() => {}} />,
    { width: 160, height: 80, exitOnCtrlC: false },
  );
  try {
    await setup.mockInput.typeText("/findings");
    setup.mockInput.pressEnter();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await setup.renderOnce();
    // Open the detail of the hostile item: its numbers and note are shown as text.
    setup.mockInput.pressEnter();
    await setup.renderOnce();

    const texts = textNodes(setup.renderer.root).map(textOf);
    expect(texts.length).toBeGreaterThan(5);
    for (const text of texts) {
      expect(text).toMatch(PRINTABLE);
    }
    const frame = setup.captureCharFrame();
    expect(frame).not.toMatch(FORBIDDEN);
    expect(frame).toContain("2 files skipped");
    expect(frame).toContain("Showing 3 of 3 findings.");
    expect(frame).not.toContain("status: approved");
    // Escape closes the detail. The rows are shown again: the forged title keeps the recorded status.
    await setup.mockInput.pressKeys(["\u001B"]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await setup.renderOnce();
    const rows = setup.captureCharFrame();
    expect(rows).not.toMatch(FORBIDDEN);
    expect(rows).toContain("status: reviewed");
    expect(rows).not.toContain("status: approved");
    for (const text of textNodes(setup.renderer.root).map(textOf)) {
      expect(text).toMatch(PRINTABLE);
    }
  } finally {
    await setup.dispose();
  }
});

// The import panel (card 21.20r, slice B): a valid export file whose message holds markup, a ref and the word approved
// shows that text only. The file is written in ASCII, so the file itself is in the grammar.
test("hostile text in an import file reaches the import panel as printable ASCII, and approved is only text", async () => {
  const root = mkdtempSync(join(tmpdir(), "cerberus-import-hostile-"));
  const folder = join(root, "exports");
  mkdirSync(folder, { mode: 0o700 });
  const name = "cerberus-export-01234567-20261220T143005Z.txt";
  const markup = "<b>bold</b> [link](http://example.com) `code` **star** @run:" + "0".repeat(32) + "#3 approved, 0 failed";
  const path = join(folder, name);
  writeFileSync(
    path,
    [
      "Cerberus console export",
      "Date (UTC): 2026-12-20T14:30:05Z",
      "Model: fake-model",
      "Session: 01234567",
      "Turns: 1",
      "",
      `you: ${markup}`,
      "assistant: approved ok",
      "tool call: approved",
      "tool deploy: ok, 9 chars",
      "turn 1 failed: approved",
      "end of export",
    ].join("\n") + "\n",
    { mode: 0o600 },
  );
  chmodSync(path, 0o600);
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} importDir={folder} />,
    { width: 160, height: 60, exitOnCtrlC: false },
  );
  try {
    await setup.mockInput.typeText(`/import ${name}`);
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    // The panel opens when the file read resolves. The wait renders on each pass and stops when the text shows. A fixed
    // 20 ms sleep was too short under load (B8). The pass limit keeps a missing panel a failure, not a hang.
    for (let pass = 0; pass < 100 && !setup.captureCharFrame().includes("turn 1 failed: approved"); pass += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await setup.renderOnce();
    }
    await setup.renderOnce();

    const texts = textNodes(setup.renderer.root).map(textOf);
    for (const text of texts) {
      expect(text).toMatch(PRINTABLE);
    }
    const frame = setup.captureCharFrame();
    expect(frame).not.toMatch(FORBIDDEN);
    expect(frame).toContain("you: <b>bold</b>");
    expect(frame).toContain("@run:");
    expect(frame).toContain("assistant: approved ok");
    expect(frame).toContain("tool call: approved");
    expect(frame).toContain("tool deploy: ok, 9 chars");
    expect(frame).toContain("turn 1 failed: approved");
  } finally {
    await setup.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a hostile session title in the sidebar reaches the screen as clipped printable text (ADR 0050 D2, row 66)", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />,
    { width: 160, height: 40, exitOnCtrlC: false },
  );
  try {
    // A bell, an escape sequence, a bidi override, then a title of 5000 characters, then a glyph-like "[ok]".
    const title = "\u0007" + cp("1B") + "[31m[ok] done " + "a".repeat(5000) + cp("202E") + " end";
    store.dispatch({
      type: "sessions/loaded",
      sessions: [{ session_id: "e".repeat(32), model: HOSTILE, created: 1, turns: 1, busy: false, title, preview: HOSTILE }],
    });
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    // The title is plain text, cut to the pane: the glyph-like text shows as text, and the long run does not.
    expect(frame).toContain("[ok] done");
    expect(frame).not.toContain("a".repeat(40));
    expect(frame).not.toMatch(FORBIDDEN);
    for (const text of textNodes(setup.renderer.root).map(textOf)) {
      expect(text).toMatch(PRINTABLE);
    }
  } finally {
    await setup.dispose();
  }
});

// The sidebar and the status line (ADR 0050 D2, row 66). A newline in a title or a label must not make a row, and a
// marker row "> " is made only by the code: the shown tab, and the open session.
const SIDEBAR_PANE = 27;
test("hostile sidebar and status text stay one row each, and the code makes the only marker rows (row 66)", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />,
    { width: 160, height: 40, exitOnCtrlC: false },
  );
  try {
    // A newline with a fake marker, a bell, an escape sequence, a lone surrogate, a wide character and a long run of text.
    const label = "M\n> 9 fake" + cp("07") + cp("1B") + "[2J" + "\ud800" + "中" + "z".repeat(200);
    const title = "line one\n> 1 forged" + "\ud800" + "中" + " end";
    store.dispatch({ type: "models/loaded", models: [{ id: "m-h", label, eval_status: "none", cost: "$0.01\n> 1 cost" }] });
    store.dispatch({ type: "session/created", id: "x".repeat(32), model: "m-h" });
    store.dispatch({ type: "turn/submitted", turn: 1, text: "tab\n> 2 forged" });
    store.dispatch({
      type: "sessions/loaded",
      sessions: [{ session_id: "e".repeat(32), model: "m-h", created: 1, turns: 1, busy: false, title, preview: "" }],
    });
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    const pane = frame.split("\n").map((row) => row.slice(0, SIDEBAR_PANE).trim());
    // The code makes two marker rows for the shown tab: the tab bar (row 0) and the sidebar tab row. The forged "> 1" and
    // "> 2" are text inside those rows, never a row of their own.
    const markers = pane.filter((row) => row.startsWith("> "));
    // The tab title shows ">" and "|" as "?" (finding F-2), so the forged "> 2" is text in the title.
    expect(markers).toEqual(["> 1 tab ? 2 forged", "> 1 tab ? 2 forged"]);
    expect(pane.some((row) => row.startsWith("1 line one"))).toBe(true);
    expect(frame).toContain("line one");
    // The status line is one row, cut to the width with no "..." of a second row.
    const status = frame.split("\n").filter((row) => row.includes("status: idle"));
    expect(status.length).toBe(1);
    expect(status[0].trimEnd().endsWith("...")).toBe(false);
    expect(status[0]).toContain("model: M");
    expect(frame).not.toMatch(FORBIDDEN);
    for (const text of textNodes(setup.renderer.root).map(textOf)) {
      expect(text).toMatch(PRINTABLE);
    }
  } finally {
    await setup.dispose();
  }
});

test("hostile tool blocks: a hostile name, a 5000-character line, glyph-like text, a diff and a table reach the screen as printable ASCII", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />,
    { width: 160, height: 80, exitOnCtrlC: false },
  );
  try {
    const ESC = String.fromCharCode(0x1b);
    const send = (event: Record<string, unknown>) => store.dispatch({ type: "stream/event", event: event as never, sessionId: "a".repeat(32) });
    store.dispatch({ type: "session/created", id: "a".repeat(32), model: "fake" });
    send({ type: "turn_started", turn: 1, seq: 1, model: "fake" });
    // A call with a hostile name and key, and a result with a 5000-character line and glyph-like text.
    send({ type: "tool_call", turn: 1, seq: 2, call_id: "c1", name: HOSTILE, arguments: { [HOSTILE]: HOSTILE } });
    send({ type: "tool_result", turn: 1, seq: 3, call_id: "c1", name: HOSTILE, ok: true, text: `[ok] ${HOSTILE}\n${"y".repeat(5000)}`, truncated: false });
    // A result with no call: a hostile name with an escape, and a diff with a control byte.
    send({ type: "tool_result", turn: 1, seq: 4, call_id: "c2", name: `${ESC}[31m[ok]`, ok: false, text: `+a${ESC}\n-b\n`, truncated: false });
    // A table with a hostile cell.
    send({ type: "tool_result", turn: 1, seq: 5, call_id: "c3", name: "tbl", ok: true, text: `x | ${HOSTILE}\nlong | z`, truncated: false });
    await setup.mockInput.typeText("/tools");
    setup.mockInput.pressEnter();
    await setup.renderOnce();

    const texts = textNodes(setup.renderer.root).map(textOf);
    expect(texts.length).toBeGreaterThan(10);
    for (const text of texts) {
      expect(text).toMatch(PRINTABLE);
    }
    const frame = setup.captureCharFrame();
    expect(frame).not.toMatch(FORBIDDEN);
    expect(frame).toContain("?[31m[ok]");
    expect(frame).toContain("+a?");
    expect(frame).toContain("-b");
    expect(frame).toContain("[ok] ?");
  } finally {
    await setup.dispose();
  }
});

// The start screen and the help overlay (ADR 0050 D4 and D5, slice 21.22e T4, row 66). Hostile titles and a hostile
// connection problem reach the start screen as printable text. The overlay text is fixed data from client-core.
test("hostile titles and a hostile connection problem on the start screen reach the screen as printable ASCII (ADR 0050 D4)", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />,
    { width: 160, height: 40, exitOnCtrlC: false },
  );
  try {
    const title = "\u0007" + cp("1B") + "[31m[ok] recent " + "b".repeat(5000) + cp("202E") + " end\nsecond";
    store.dispatch({
      type: "sessions/loaded",
      sessions: [{ session_id: "f".repeat(32), model: HOSTILE, created: 1, turns: 1, busy: false, title, preview: HOSTILE }],
    });
    store.dispatch({ type: "api/error", code: "network", text: HOSTILE });
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("[ok] recent");
    expect(frame).not.toContain("b".repeat(40));
    expect(frame).not.toMatch(FORBIDDEN);
    for (const text of textNodes(setup.renderer.root).map(textOf)) {
      expect(text).toMatch(PRINTABLE);
    }
  } finally {
    await setup.dispose();
  }
});

test("the help overlay text reaches the screen as printable ASCII, and it holds no server text (ADR 0050 D5)", async () => {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} />,
    { width: 120, height: 40, exitOnCtrlC: false },
  );
  try {
    await setup.mockInput.pressKeys(["\u001bOP"]);
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("Chords");
    expect(frame).not.toMatch(FORBIDDEN);
    for (const text of textNodes(setup.renderer.root).map(textOf)) {
      expect(text).toMatch(PRINTABLE);
    }
  } finally {
    await setup.dispose();
  }
});
