// The import panel (card 21.20r, slice B): /import <name> reads one export file from the export folder and shows it
// as a read-only panel. The banner, the header facts, the items and the cut note show as text. Up, Down, PageUp,
// PageDown, Home and End scroll and stop at both ends. Escape closes the panel. No api call is made, and the
// composer and the session list do not change. The keys go through the real App and a temporary folder.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testRender } from "@opentui/solid";
import { createConsoleStore, IMPORT_BANNER, type Api, type SessionSummary } from "console-client-core";
import { App } from "./app";
import { IMPORT_MISSING_TEXT, IMPORT_NAME_TEXT, IMPORT_REFUSED_TEXT } from "./import-file";
import { IMPORT_READING_TEXT } from "./import-panel";
import { IMPORT_USAGE_TEXT } from "./commands";
import type { ConsoleSession } from "./session";

const NAME = "cerberus-export-01234567-20261220T143005Z.txt";
const HEADER = [
  "Cerberus console export",
  "Date (UTC): 2026-12-20T14:30:05Z",
  "Model: fake-model",
  "Session: 01234567",
  "Turns: 2",
  "",
];
const SESSION: SessionSummary = { session_id: "a".repeat(32), title: "first", preview: "first", turns: 1, model: "fake-model", busy: false, created: 1 };

let root = "";
let folder = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cerberus-import-panel-"));
  folder = join(root, "exports");
  mkdirSync(folder, { mode: 0o700 });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Write one export file into the folder, with the mode of an export file. */
function writeExport(lines: string[], name = NAME): void {
  const path = join(folder, name);
  writeFileSync(path, lines.join("\n") + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** Twenty-five one-line messages, "you: line 01" to "you: line 25". */
function longFile(): string[] {
  const items = Array.from({ length: 25 }, (_, i) => `you: line ${String(i + 1).padStart(2, "0")}`);
  return [...HEADER, ...items, "end of export"];
}

const CALLS: string[] = [];

/** An api where every property is a function that throws and records its name. */
function throwingApi(): Api {
  return new Proxy(
    {},
    {
      get: (_target, name) => {
        CALLS.push(String(name));
        return () => {
          throw new Error("no api call is allowed here");
        };
      },
    },
  ) as unknown as Api;
}

async function mount() {
  const session = { running: false, send: async () => {}, cancel: async () => {}, setModel: () => {} };
  const store = createConsoleStore();
  store.dispatch({ type: "session/created", id: "b".repeat(32), model: "fake-model" });
  store.dispatch({ type: "sessions/loaded", sessions: [SESSION] });
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={throwingApi()} onQuit={() => {}} importDir={folder} />,
    { width: 110, height: 40, exitOnCtrlC: false },
  );
  return { setup, store };
}

type Setup = Awaited<ReturnType<typeof mount>>["setup"];

async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

async function command(setup: Setup, text: string): Promise<void> {
  await setup.mockInput.typeText(text);
  setup.mockInput.pressEnter();
  await setup.renderOnce();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await setup.renderOnce();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Setup): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

test("the banner, the header facts and the items show as text", async () => {
  writeExport([
    ...HEADER,
    "you: hello there",
    "assistant: hi back",
    "tool call: runs",
    "tool runs: ok, 5 chars",
    "tool fetch: failed, 3 chars",
    "turn 2 failed: timeout",
    "end of export",
  ]);
  const { setup } = await mount();
  try {
    await command(setup, `/import ${NAME}`);
    const frame = await frameOf(setup);
    expect(frame).toContain(IMPORT_BANNER);
    expect(frame).toContain("Date (UTC): 2026-12-20T14:30:05Z");
    expect(frame).toContain("Model: fake-model");
    expect(frame).toContain("Session: 01234567");
    expect(frame).toContain("Turns: 2");
    expect(frame).toContain("you: hello there");
    expect(frame).toContain("assistant: hi back");
    expect(frame).toContain("tool call: runs");
    expect(frame).toContain("tool runs: ok, 5 chars");
    expect(frame).toContain("tool fetch: failed, 3 chars");
    expect(frame).toContain("turn 2 failed: timeout");
    expect(frame).not.toContain("The file is cut");
    // The export file keeps no tool arguments, so the imported call shows no arguments row.
    expect(frame).not.toContain("arguments:");
  } finally {
    await setup.dispose();
  }
});

test("the loading text shows while the file is read, and clears when the file is shown", async () => {
  writeExport([...HEADER, "you: hello there", "end of export"]);
  const { setup } = await mount();
  try {
    await setup.mockInput.typeText(`/import ${NAME}`);
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain(IMPORT_READING_TEXT);
    // Poll for the shown file (up to 3 s) instead of one fixed wait: a loaded machine is slower.
    let frame = setup.captureCharFrame();
    for (let i = 0; i < 60 && !frame.includes(IMPORT_BANNER); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await setup.renderOnce();
      frame = setup.captureCharFrame();
    }
    expect(frame).toContain(IMPORT_BANNER);
    expect(frame).not.toContain(IMPORT_READING_TEXT);
  } finally {
    await setup.dispose();
  }
});

test("a refused file clears the loading text and shows its notice", async () => {
  const { setup } = await mount();
  try {
    await command(setup, `/import ${NAME}`);
    const frame = await frameOf(setup);
    expect(frame).toContain(IMPORT_MISSING_TEXT);
    expect(frame).not.toContain(IMPORT_READING_TEXT);
  } finally {
    await setup.dispose();
  }
});

test("a cut file shows the cut note", async () => {
  writeExport([...HEADER, "you: first", "(cut: 4 items not shown, size limit)"]);
  const { setup } = await mount();
  try {
    await command(setup, `/import ${NAME}`);
    expect(await frameOf(setup)).toContain("The file is cut: 4 items not shown, size limit.");
  } finally {
    await setup.dispose();
  }
});

test("Up, Down, PageUp, PageDown, Home and End scroll the items and stop at both ends", async () => {
  writeExport(longFile());
  const { setup } = await mount();
  try {
    await command(setup, `/import ${NAME}`);
    expect(await frameOf(setup)).toContain("Lines 1-10 of 25");
    setup.mockInput.pressKey("END");
    let frame = await frameOf(setup);
    expect(frame).toContain("you: line 25");
    expect(frame).toContain("Lines 16-25 of 25");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("Lines 16-25 of 25");
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("Lines 15-24 of 25");
    setup.mockInput.pressKey("HOME");
    expect(await frameOf(setup)).toContain("Lines 1-10 of 25");
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("Lines 1-10 of 25");
    await setup.mockInput.pressKeys(["\u001B[6~"]);
    expect(await frameOf(setup)).toContain("Lines 11-20 of 25");
    await setup.mockInput.pressKeys(["\u001B[6~"]);
    expect(await frameOf(setup)).toContain("Lines 16-25 of 25");
    await setup.mockInput.pressKeys(["\u001B[6~"]);
    expect(await frameOf(setup)).toContain("Lines 16-25 of 25");
    await setup.mockInput.pressKeys(["\u001B[5~"]);
    frame = await frameOf(setup);
    expect(frame).toContain("Lines 6-15 of 25");
  } finally {
    await setup.dispose();
  }
});

test("Escape closes the panel, the composer takes the keys again, and nothing typed reached it while open", async () => {
  writeExport([...HEADER, "you: hello there", "end of export"]);
  const { setup } = await mount();
  try {
    await command(setup, `/import ${NAME}`);
    expect(await frameOf(setup)).toContain(IMPORT_BANNER);
    await setup.mockInput.typeText("zz");
    await setup.renderOnce();
    expect(await frameOf(setup)).not.toContain("zz");
    await escape(setup);
    const after = await frameOf(setup);
    expect(after).not.toContain(IMPORT_BANNER);
    expect(after).not.toContain("zz");
    await setup.mockInput.typeText("qv");
    expect(await frameOf(setup)).toContain("qv");
  } finally {
    await setup.dispose();
  }
});

test("no api call is made while the panel opens or is open, and the session list is unchanged", async () => {
  writeExport(longFile());
  CALLS.length = 0;
  const { setup, store } = await mount();
  try {
    const sessionsBefore = JSON.stringify(store.state.sessions);
    await command(setup, `/import ${NAME}`);
    expect(await frameOf(setup)).toContain(IMPORT_BANNER);
    setup.mockInput.pressKey("END");
    await setup.renderOnce();
    expect(CALLS).toEqual([]);
    await escape(setup);
    expect(CALLS).toEqual([]);
    expect(JSON.stringify(store.state.sessions)).toBe(sessionsBefore);
  } finally {
    await setup.dispose();
  }
});

test("a very long line near 8 KiB is cut to the screen and the layout stays", async () => {
  writeExport([...HEADER, `you: ${"x".repeat(8000)}`, "you: after the long line", "end of export"]);
  const { setup } = await mount();
  try {
    await command(setup, `/import ${NAME}`);
    const frame = await frameOf(setup);
    expect(frame).toContain(IMPORT_BANNER);
    expect(frame).toContain("you: xxx");
    expect(frame).toContain("Lines 1-2 of 2");
    expect(frame).toContain("...");
    for (const line of frame.split("\n")) expect(line.length).toBeLessThanOrEqual(110);
  } finally {
    await setup.dispose();
  }
});

test("/import with no name shows the usage notice and opens nothing", async () => {
  const { setup } = await mount();
  try {
    await command(setup, "/import");
    const frame = await frameOf(setup);
    expect(frame).toContain(IMPORT_USAGE_TEXT);
    expect(frame).not.toContain(IMPORT_BANNER);
    expect(CALLS).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("/import with a bad name shows the name notice, and a missing or refused file its fixed notice", async () => {
  writeExport([...HEADER, "end of export"], NAME.replace(".txt", "-2.txt"));
  writeExport([...HEADER, "end of export"], NAME.replace(".txt", "-3.txt"));
  chmodSync(join(folder, NAME.replace(".txt", "-3.txt")), 0o666);
  const cases: [string, string][] = [
    ["/import ../secret.txt", IMPORT_NAME_TEXT],
    ["/import other.txt", IMPORT_NAME_TEXT],
    [`/import ${NAME.replace("01234567", "89abcdef")}`, IMPORT_MISSING_TEXT],
    [`/import ${NAME.replace(".txt", "-3.txt")}`, IMPORT_REFUSED_TEXT],
  ];
  for (const [line, notice] of cases) {
    const { setup } = await mount();
    try {
      await command(setup, line);
      const frame = await frameOf(setup);
      expect(frame).toContain(notice);
      expect(frame).not.toContain(IMPORT_BANNER);
    } finally {
      await setup.dispose();
    }
  }
  const { setup } = await mount();
  try {
    await command(setup, `/import ${NAME.replace(".txt", "-2.txt")}`);
    expect(await frameOf(setup)).toContain(IMPORT_BANNER);
  } finally {
    await setup.dispose();
  }
  expect(CALLS).toEqual([]);
});

test("a parse refusal shows the parser's notice with its line number and opens nothing", async () => {
  writeExport([...HEADER, "you: fine", "this is not a line", "end of export"]);
  const { setup } = await mount();
  try {
    await command(setup, `/import ${NAME}`);
    const frame = await frameOf(setup);
    expect(frame).toContain("Line 8 is not a line of an export.");
    expect(frame).not.toContain(IMPORT_BANNER);
  } finally {
    await setup.dispose();
  }
});
