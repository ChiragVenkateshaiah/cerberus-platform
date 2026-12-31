// The key rows of the client settings panel (ADR 0052 D2, slice ST4): the capture rules (pure), the keyboard set of the
// capture (run), Save and Undo with the keys, the "(set in file)" mark, the help heading that follows the leader (F15),
// and the static gate of the new file. No test touches the real settings folder: the files are fakes or temp folders.
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chordText, DEFAULT_KEYMAP, DEFAULT_LEADER, defaultConfig, loadCliConfig, parseChord, type Chord } from "console-client-core";
import { helpBody } from "./commands";
import { helpLeaderHead } from "./help-overlay";
import { PANEL_ROWS, UNDO_TEXT } from "./settings-panel";
import { BAD_CHORD_TEXT, CAPTURE_TEXT, CHANGED_KEY_TEXT, captureKey, chordFromInput, DEFAULT_OTHER_TEXT, KEPT_TEXT, keyTarget, keyValues, LEADER_CLASH_TEXT, LEADER_TAKEN_TEXT, RESERVED_TEXT, TAKEN_TEXT, type CaptureInput, type KeyState } from "./settings-keys";
import { presentKeys, saveSettings } from "./settings-file";
import { fakeSettingsFiles, frameOf, frameProblems, mount, press, typeLine, type Mounted } from "./whole-client-kit";
import type { SettingsFiles } from "./settings-file";

const TITLE = "Client settings";
const CTRL_K = { key: "k", ctrl: true };
const CTRL_C = { key: "c", ctrl: true };
const ALT_K = { key: "k", meta: true };
const PALETTE_MENU_ROW = "/help  show the keys and the commands";
const START: KeyState = { keys: DEFAULT_KEYMAP, leader: DEFAULT_LEADER };
const ctrl = (name: string): CaptureInput => ({ name, ctrl: true, alt: false, shift: false });
const alt = (name: string): CaptureInput => ({ name, ctrl: false, alt: true, shift: false });

/** Open the panel from the command line: type /settings and press Enter. */
async function openByCommand(mounted: Mounted): Promise<void> {
  await typeLine(mounted.setup, "/settings");
  await press(mounted.setup, "enter");
}

/** Move the list selection to a row by its catalogue name, from the top of the list. */
async function selectRow(mounted: Mounted, rowKey: string): Promise<void> {
  await press(mounted.setup, "home");
  const at = PANEL_ROWS.findIndex((row) => row.key === rowKey);
  for (let i = 0; i < at; i += 1) await press(mounted.setup, "down");
}

/** Start the capture of a key row: select it and press Enter. */
async function startCapture(mounted: Mounted, rowKey: string): Promise<void> {
  await selectRow(mounted, rowKey);
  await press(mounted.setup, "enter");
}

describe("the capture rules (pure, ADR 0052 D2)", () => {
  test("keyTarget maps a key row to its action or the leader, and refuses any other name", () => {
    expect(keyTarget("keys.palette")).toEqual({ kind: "action", action: "palette" });
    expect(keyTarget("keys.leader")).toEqual({ kind: "leader" });
    expect(keyTarget("theme")).toBeNull();
    expect(keyTarget("keys.bogus")).toBeNull();
    expect(keyTarget("keys.__proto__")).toBeNull();
  });

  test("chordFromInput takes one ASCII key name with its modifiers, and refuses anything else (printable ASCII only)", () => {
    expect(chordFromInput(ctrl("k"))).toEqual({ key: "k", ctrl: true, alt: false });
    expect(chordFromInput(alt("7"))).toEqual({ key: "7", ctrl: false, alt: true });
    expect(chordFromInput({ name: "f1", ctrl: false, alt: false, shift: false })).toEqual({ key: "f1", ctrl: false, alt: false });
    expect(chordFromInput({ name: "k", ctrl: true, alt: false, shift: true })).toBeNull();
    expect(chordFromInput(ctrl("é"))).toBeNull();
    expect(chordFromInput(ctrl("ab"))).toBeNull();
    expect(chordFromInput(ctrl(""))).toBeNull();
    expect(chordFromInput(ctrl("\u001b[A"))).toBeNull();
    expect(chordFromInput(ctrl("K"))).toBeNull();
  });

  test("Escape that ended the capture keeps the old state and says so", () => {
    const outcome = captureKey(START, "keys.palette", null);
    expect(outcome.state).toEqual(START);
    expect(outcome.notice).toBe(KEPT_TEXT);
  });

  test("a bad press (no modifier, shift, a text key) keeps the old state with the bad-chord line", () => {
    expect(captureKey(START, "keys.palette", { name: "a", ctrl: false, alt: false, shift: false })).toEqual({ state: START, notice: BAD_CHORD_TEXT });
    expect(captureKey(START, "keys.palette", { name: "k", ctrl: true, alt: false, shift: true })).toEqual({ state: START, notice: BAD_CHORD_TEXT });
    expect(captureKey(START, "keys.palette", { name: "return", ctrl: false, alt: false, shift: false })).toEqual({ state: START, notice: BAD_CHORD_TEXT });
  });

  test("a reserved chord is refused: Ctrl+Q, Ctrl+C and Alt+1 to Alt+8", () => {
    expect(captureKey(START, "keys.palette", ctrl("q")).notice).toBe(RESERVED_TEXT);
    expect(captureKey(START, "keys.palette", ctrl("c")).notice).toBe(RESERVED_TEXT);
    expect(captureKey(START, "keys.palette", alt("3")).notice).toBe(RESERVED_TEXT);
    expect(captureKey(START, "keys.palette", ctrl("q")).state).toEqual(START);
  });

  test("a chord that is the default of another action is refused, as the loader refuses it", () => {
    const outcome = captureKey(START, "keys.sessions", ctrl("k"));
    expect(outcome.notice).toBe(DEFAULT_OTHER_TEXT);
    expect(outcome.state).toEqual(START);
  });

  test("a chord that another action uses now is refused as taken", () => {
    const moved = captureKey(START, "keys.palette", alt("x")).state;
    expect(captureKey(moved, "keys.tabNew", alt("x")).notice).toBe(TAKEN_TEXT);
  });

  test("a swap is refused: each side takes the other's default, and nothing changes", () => {
    expect(captureKey(START, "keys.palette", ctrl("o")).notice).toBe(DEFAULT_OTHER_TEXT);
    expect(captureKey(START, "keys.sessions", ctrl("k")).notice).toBe(DEFAULT_OTHER_TEXT);
    expect(captureKey(START, "keys.palette", ctrl("o")).state).toEqual(START);
  });

  test("a chord that is the leader is refused for an action (leader clash), and the leader refuses an action's chord", () => {
    expect(captureKey(START, "keys.palette", ctrl("l")).notice).toBe(LEADER_CLASH_TEXT);
    expect(captureKey(START, "keys.leader", ctrl("k")).notice).toBe(LEADER_TAKEN_TEXT);
    const moved = captureKey(START, "keys.palette", alt("x")).state;
    expect(captureKey(moved, "keys.leader", alt("x")).notice).toBe(LEADER_TAKEN_TEXT);
  });

  test("a free chord changes the action for this run, and the leader takes a free chord too", () => {
    const outcome = captureKey(START, "keys.palette", alt("k"));
    expect(outcome.notice).toBe(CHANGED_KEY_TEXT);
    expect(chordText(outcome.state.keys.palette)).toBe("Alt+K");
    const leader = captureKey(START, "keys.leader", ctrl("b")).state;
    expect(chordText(leader.leader)).toBe("Ctrl+B");
  });

  test("a chord text with more than one key name is refused by the grammar, at any length", () => {
    expect(parseChord("x".repeat(17))).toBeNull();
    expect(parseChord(`Ctrl+${"k".repeat(10)}`)).toBeNull();
    expect(parseChord(`Ctrl+${"k".repeat(11)}`)).toBeNull();
    expect(parseChord("Ctrl+K")).toEqual({ key: "k", ctrl: true, alt: false });
  });

  test("keyValues gives the chord text of every key row", () => {
    const values = keyValues(START);
    expect(values["keys.palette"]).toBe("Ctrl+K");
    expect(values["keys.help"]).toBe("F1");
    expect(values["keys.tabNew"]).toBe("Alt+T");
    expect(values["keys.leader"]).toBe("Ctrl+L");
    expect(Object.keys(values).length).toBe(12);
  });
});

describe("the help heading and the help text follow the leader (F15)", () => {
  test("/help shows the leader in use on screen, not the default", async () => {
    const mounted = await mount({ width: 140, height: 40, leader: { key: "b", ctrl: true, alt: false } });
    try {
      await typeLine(mounted.setup, "/help");
      await press(mounted.setup, "enter");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain("Ctrl+B, then a key: the leader key.");
      expect(frame).not.toContain("Ctrl+L, then a key");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("the heading and the help line show the leader in use", () => {
    const b: Chord = { key: "b", ctrl: true, alt: false };
    expect(helpLeaderHead()).toBe("Leader keys: Ctrl+L, then a key");
    expect(helpLeaderHead(b)).toBe("Leader keys: Ctrl+B, then a key");
    expect(helpBody(b)).toContain("Ctrl+B, then a key: the leader key.");
    expect(helpBody(b)).not.toContain("Ctrl+L, then a key");
    expect(helpBody()).toContain("Ctrl+L, then a key: the leader key.");
  });
});

describe("the capture on the screen (keyboard set, ADR 0041 D5)", () => {
  test("Enter starts the capture, Escape cancels it, the panel stays open and the old chord stays", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await startCapture(mounted, "keys.palette");
      expect(await frameOf(mounted.setup)).toContain(CAPTURE_TEXT);
      await press(mounted.setup, "escape");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(TITLE);
      expect(frame).toContain(KEPT_TEXT);
      expect(frame).not.toContain(CAPTURE_TEXT);
      expect(frame).toContain("keys.palette  Ctrl+K");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("Ctrl+C during a capture closes the panel, changes no chord, writes nothing and does not quit", async () => {
    const { files, saves } = fakeSettingsFiles();
    const mounted = await mount({ width: 140, height: 40, settingsFiles: files });
    try {
      await openByCommand(mounted);
      await startCapture(mounted, "keys.palette");
      await press(mounted.setup, CTRL_C);
      const frame = await frameOf(mounted.setup);
      expect(frame).not.toContain(TITLE);
      expect(frame).not.toContain(CAPTURE_TEXT);
      expect(mounted.quits()).toBe(0);
      expect(saves).toEqual([]);
      await press(mounted.setup, CTRL_K);
      expect(await frameOf(mounted.setup)).toContain(PALETTE_MENU_ROW);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a free chord changes the row at once, and the next Ctrl+K no longer opens the menu while Alt+K does", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await startCapture(mounted, "keys.palette");
      await press(mounted.setup, ALT_K);
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain("keys.palette  Alt+K  (changed)");
      expect(frame).toContain(CHANGED_KEY_TEXT);
      expect(mounted.saves()).toEqual([]);
      await press(mounted.setup, "escape");
      await press(mounted.setup, CTRL_K);
      expect(await frameOf(mounted.setup)).not.toContain(PALETTE_MENU_ROW);
      await press(mounted.setup, ALT_K);
      expect(await frameOf(mounted.setup)).toContain(PALETTE_MENU_ROW);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a reserved chord, a default of another action and a swap are refused on screen, and the rows do not change", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await startCapture(mounted, "keys.palette");
      await press(mounted.setup, { key: "q", ctrl: true });
      expect(await frameOf(mounted.setup)).toContain(RESERVED_TEXT);
      await startCapture(mounted, "keys.palette");
      await press(mounted.setup, { key: "o", ctrl: true });
      expect(await frameOf(mounted.setup)).toContain(DEFAULT_OTHER_TEXT);
      await startCapture(mounted, "keys.sessions");
      await press(mounted.setup, CTRL_K);
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(DEFAULT_OTHER_TEXT);
      expect(frame).toContain("keys.palette  Ctrl+K");
      expect(frame).toContain("keys.sessions  Ctrl+O");
      expect(frame).not.toContain("(changed)");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a chord of the leader is refused for an action, and the leader takes a free chord, which the help heading then shows", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await startCapture(mounted, "keys.palette");
      await press(mounted.setup, { key: "l", ctrl: true });
      expect(await frameOf(mounted.setup)).toContain(LEADER_CLASH_TEXT);
      await startCapture(mounted, "keys.leader");
      await press(mounted.setup, CTRL_K);
      expect(await frameOf(mounted.setup)).toContain(LEADER_TAKEN_TEXT);
      await startCapture(mounted, "keys.leader");
      await press(mounted.setup, { key: "b", ctrl: true });
      expect(await frameOf(mounted.setup)).toContain("keys.leader  Ctrl+B  (changed)");
      await press(mounted.setup, "escape");
      await press(mounted.setup, { key: "b", ctrl: true });
      await press(mounted.setup, "h");
      expect(await frameOf(mounted.setup)).toContain("Ctrl+B then a key: see the hint");
      await press(mounted.setup, "pagedown");
      expect(await frameOf(mounted.setup)).toContain("Leader keys: Ctrl+B, then a key");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("no key of the capture except Enter on Save calls the writer, and Enter on Save writes only the key rows that changed", async () => {
    const { files, saves } = fakeSettingsFiles({ saved: true, notice: "fake save" });
    const mounted = await mount({ width: 140, height: 40, settingsFiles: files });
    try {
      await openByCommand(mounted);
      await startCapture(mounted, "keys.palette");
      await press(mounted.setup, ALT_K);
      expect(saves).toEqual([]);
      const saveRow = PANEL_ROWS.length;
      await press(mounted.setup, "home");
      for (let i = 0; i < saveRow; i += 1) await press(mounted.setup, "down");
      expect(await frameOf(mounted.setup)).toContain("> Save");
      expect(saves).toEqual([]);
      await press(mounted.setup, "enter");
      expect(saves).toEqual([{ changes: [{ key: "keys.palette", value: "Alt+K" }] }]);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("Undo changes drops the run changes of the keys and the rows, reads no file and writes nothing", async () => {
    const { files, saves } = fakeSettingsFiles();
    const mounted = await mount({ width: 140, height: 40, settingsFiles: files });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "enter");
      expect(await frameOf(mounted.setup)).toContain("theme  light  (applies at next start, changed)");
      await startCapture(mounted, "keys.palette");
      await press(mounted.setup, ALT_K);
      await press(mounted.setup, "home");
      for (let i = 0; i < PANEL_ROWS.length + 1; i += 1) await press(mounted.setup, "down");
      expect(await frameOf(mounted.setup)).toContain("> Undo changes");
      await press(mounted.setup, "enter");
      await press(mounted.setup, "home");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(UNDO_TEXT);
      expect(frame).toContain("theme  dark  (applies at next start)");
      expect(frame).not.toContain("(changed)");
      expect(saves).toEqual([]);
      await press(mounted.setup, "escape");
      await press(mounted.setup, CTRL_K);
      expect(await frameOf(mounted.setup)).toContain(PALETTE_MENU_ROW);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a printable ASCII line only: a typed letter with no modifier is refused and the screen has no bad character", async () => {
    const mounted = await mount({ width: 80, height: 24 });
    try {
      await openByCommand(mounted);
      await startCapture(mounted, "keys.palette");
      await press(mounted.setup, "a");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(BAD_CHORD_TEXT);
      expect(frameProblems(frame, 80)).toEqual([]);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a key the loader drops does not read (set in file), and a key it keeps does", () => {
    const dir = mkdtempSync(join(tmpdir(), "cerberus-keys-dropped-"));
    try {
      chmodSync(dir, 0o700);
      const path = join(dir, "cli.json");
      writeFileSync(path, '{ "theme": "light", "keys": { "palette": "Ctrl+O", "sessions": "Ctrl+K", "tabNew": "Alt+T", "leader": "Ctrl+K", "help": "not a chord" } }');
      chmodSync(path, 0o600);
      expect(presentKeys(dir)).toEqual(["theme", "keys.tabNew"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the rows show a file's keys and a set-in-file mark, from the panel's open, not from the file text", async () => {
    const files: SettingsFiles = {
      open: () => ({ baseline: { kind: "absent" }, note: null, present: ["theme", "keys.palette"] }),
      save: () => ({ saved: false, notice: "unused" }),
      reload: () => ({ config: defaultConfig() }),
    };
    const mounted = await mount({ width: 140, height: 40, settingsFiles: files });
    try {
      await openByCommand(mounted);
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain("theme  dark  (applies at next start, set in file)");
      expect(frame).toContain("keys.palette  Ctrl+K  (set in file)");
      expect(frame).not.toContain("keys.help  F1  (set in file)");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("the leader of the start-up shows on the start screen, and a letter with no Ctrl or Alt is refused with a fixed line and no key name on screen", async () => {
    const leader: Chord = { key: "b", ctrl: true, alt: false };
    const mounted = await mount({ width: 140, height: 40, leader });
    try {
      expect(await frameOf(mounted.setup)).toContain("Ctrl+B, then b  show or hide the sidebar");
      await openByCommand(mounted);
      await startCapture(mounted, "keys.tabNew");
      await press(mounted.setup, "z");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(BAD_CHORD_TEXT);
      expect(frameProblems(frame, 140)).toEqual([]);
    } finally {
      await mounted.setup.dispose();
    }
  });
});

describe("a saved chord reads back at the next start (temp folders only)", () => {
  test("the writer saves a chord and the loader reads the same chord", () => {
    const home = mkdtempSync(join(tmpdir(), "cerberus-keys-home-"));
    try {
      const xdg = join(home, ".config");
      const dir = join(xdg, "cerberus");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const saved = saveSettings({
        dir,
        home,
        changes: [
          { key: "keys.palette", value: "Alt+K" },
          { key: "keys.leader", value: "Ctrl+B" },
        ],
        baseline: { kind: "absent" },
      });
      expect(saved.saved).toBe(true);
      const loaded = loadCliConfig({ env: { XDG_CONFIG_HOME: xdg }, home });
      expect(loaded.refused).toBeUndefined();
      expect(chordText(loaded.config.keys.palette)).toBe("Alt+K");
      expect(chordText(loaded.config.leader)).toBe("Ctrl+B");
      expect(presentKeys(dir)).toEqual(["keys.palette", "keys.leader"]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("presentKeys reads which catalogue keys the file holds (set in file)", () => {
  test("a file lists its root keys and its keys members; an absent or refused file lists none", () => {
    const dir = mkdtempSync(join(tmpdir(), "cerberus-keys-present-"));
    try {
      chmodSync(dir, 0o700);
      writeFileSync(join(dir, "cli.json"), '{\n  // a comment\n  "theme": "light",\n  "keys": { "palette": "Alt+K", "bogus": "Alt+B" }\n}\n');
      chmodSync(join(dir, "cli.json"), 0o600);
      expect(presentKeys(dir)).toEqual(["theme", "keys.palette"]);
      rmSync(join(dir, "cli.json"));
      expect(presentKeys(dir)).toEqual([]);
      writeFileSync(join(dir, "cli.json"), '{ "nested": { "theme": "light" } }');
      chmodSync(join(dir, "cli.json"), 0o600);
      expect(presentKeys(dir)).toEqual([]);
      writeFileSync(join(dir, "cli.json"), "{ not json");
      expect(presentKeys(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the new file is read only and imports no file module (static gate, ADR 0052 D4)", () => {
  test("settings-keys.ts and the panel import no writer, and settings-keys.ts imports no node module", () => {
    const keys = readFileSync(join(import.meta.dir, "settings-keys.ts"), "utf8");
    const panel = readFileSync(join(import.meta.dir, "settings-panel.tsx"), "utf8");
    expect(keys).not.toContain("settings-file");
    expect(keys).not.toContain("node:");
    expect(panel).not.toContain("settings-file");
  });
});
