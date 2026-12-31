// The Save and Reload rows of the client settings panel (ADR 0052 D3, D4 and D5, slice ST3b). The run test of the gate
// (ADR 0052 D4 test 2) drives the paths of its tests with the writer replaced by a spy: only Enter on the Save row calls it.
// No test touches the disk: the settings files are fakes from the test kit, or the test's own fakes.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Chord, DEFAULT_KEYMAP, DEFAULT_LEADER, defaultConfig, KEY_ACTIONS } from "console-client-core";
import { slashRows } from "./commands";
import { HELP_TITLE } from "./help-overlay";
import { fakeSettingsFiles, frameOf, leader, loadTurn, mount, press, settle, THREE_TOOLS, typeLine, type Key, type Mounted } from "./whole-client-kit";
import type { SettingsFiles } from "./settings-file";
import { PANEL_ROWS, UNDO_TEXT } from "./settings-panel";

const TITLE = "Client settings";
const CTRL_K = { key: "k", ctrl: true };
const CTRL_C = { key: "c", ctrl: true };
const CTRL_S = { key: "s", ctrl: true };
/** A row of the command menu (the palette chord). It shows only while the menu is open. */
const PALETTE_ROW = "/help  show the keys and the commands";
const SAVED = "Saved to cli.json. A theme change applies at next start.";
const REFUSED = "cli.json cannot be read safely. Nothing was saved.";
const RELOADED = "Reloaded from the file. Unsaved changes were dropped.";
const CARRY = "Settings from console.json will be copied.";
// The Save row follows the panel rows (Look, Layout and Keys); Undo changes is the row after it (ADR 0052 D2).
const SAVE_INDEX = PANEL_ROWS.length;
const UNDO_INDEX = PANEL_ROWS.length + 1;
const RELOAD_INDEX = PANEL_ROWS.length + 2;
const PALETTE_INDEX = PANEL_ROWS.findIndex((row) => row.key === "keys.palette");

/** Open the panel from the command line: type /settings and press Enter. */
async function openByCommand(mounted: Mounted): Promise<void> {
  await typeLine(mounted.setup, "/settings");
  await press(mounted.setup, "enter");
}

/** Press down the given number of times. */
async function down(mounted: Mounted, times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) await press(mounted.setup, "down");
}

describe("the writer is called only by Enter on the Save row (ADR 0052 D4, run test)", () => {
  test("the help, the menu, the leader keys, a chat line, Reload and Ctrl+C do not call the writer, and Enter on the Save row does", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      // The help overlay, the command menu, the leader keys, a chat line and the panel with Reload and Ctrl+C.
      await typeLine(mounted.setup, "/help");
      await press(mounted.setup, "enter");
      await press(mounted.setup, "escape");
      await press(mounted.setup, CTRL_K);
      await press(mounted.setup, "escape");
      await leader(mounted.setup, "b");
      await typeLine(mounted.setup, "hello");
      await press(mounted.setup, "enter");
      expect(mounted.saves()).toEqual([]);
      await openByCommand(mounted);
      await press(mounted.setup, "enter");
      await down(mounted, RELOAD_INDEX);
      await press(mounted.setup, "enter");
      expect(mounted.saves()).toEqual([]);
      await press(mounted.setup, CTRL_C);
      expect(mounted.saves()).toEqual([]);
      expect(mounted.quits()).toBe(0);
      // Now the owner's Save: the changed row is written, and only that row.
      await openByCommand(mounted);
      await press(mounted.setup, "enter");
      expect(mounted.saves()).toEqual([]);
      await down(mounted, SAVE_INDEX);
      expect(await frameOf(mounted.setup)).toContain("> Save");
      expect(mounted.saves()).toEqual([]);
      await press(mounted.setup, "enter");
      expect(mounted.saves()).toEqual([{ changes: [{ key: "theme", value: "light" }] }]);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("the Save row writes only the rows that changed this run", async () => {
    const mounted = await mount({ width: 140, height: 40, start: { startSidebar: false } });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "enter");
      await down(mounted, SAVE_INDEX);
      await press(mounted.setup, "enter");
      expect(mounted.saves()).toEqual([{ changes: [{ key: "theme", value: "light" }] }]);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("with no change, Save still goes to the writer, and the writer decides what to do", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await down(mounted, SAVE_INDEX);
      await press(mounted.setup, "enter");
      expect(mounted.saves()).toEqual([{ changes: [] }]);
    } finally {
      await mounted.setup.dispose();
    }
  });
});

describe("Save and Reload on the screen", () => {
  test("a saved result shows its line and takes the saved values as the start values, so no row reads changed", async () => {
    const mounted = await mount({ width: 140, height: 40, settingsFiles: fakeSettingsFiles({ saved: true, notice: SAVED }).files });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "enter");
      await down(mounted, SAVE_INDEX);
      await press(mounted.setup, "enter");
      // The list scrolls to the bottom rows after Save or Reload, so Home brings the top rows back (ADR 0052 D2).
      await press(mounted.setup, "home");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(SAVED);
      expect(frame).toContain("theme  light  (applies at next start)");
      expect(frame).not.toContain("changed");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a refused save keeps the run change, marks it changed, and shows the refusal", async () => {
    const mounted = await mount({ width: 140, height: 40, settingsFiles: fakeSettingsFiles({ saved: false, notice: REFUSED }).files });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "enter");
      await down(mounted, SAVE_INDEX);
      await press(mounted.setup, "enter");
      // The list scrolls to the bottom rows after Save or Reload, so Home brings the top rows back (ADR 0052 D2).
      await press(mounted.setup, "home");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(REFUSED);
      expect(frame).toContain("theme  light  (applies at next start, changed)");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("Reload drops the run changes and says so", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "enter");
      await down(mounted, RELOAD_INDEX);
      expect(await frameOf(mounted.setup)).toContain("> Reload from file (drops unsaved changes)");
      await press(mounted.setup, "enter");
      // The list scrolls to the bottom rows after Save or Reload, so Home brings the top rows back (ADR 0052 D2).
      await press(mounted.setup, "home");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(RELOADED);
      expect(frame).toContain("theme  dark  (applies at next start)");
      expect(frame).not.toContain("changed");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("Undo after Save returns to the saved chord, not to the start-up chord", async () => {
    const { files, saves } = fakeSettingsFiles({ saved: true, notice: SAVED });
    const mounted = await mount({ width: 140, height: 40, settingsFiles: files });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "home");
      await down(mounted, PALETTE_INDEX);
      await press(mounted.setup, "enter");
      await press(mounted.setup, { key: "k", meta: true });
      await press(mounted.setup, "home");
      await down(mounted, SAVE_INDEX);
      await press(mounted.setup, "enter");
      expect(saves.length).toBe(1);
      await press(mounted.setup, "home");
      await down(mounted, PALETTE_INDEX);
      await press(mounted.setup, "enter");
      await press(mounted.setup, { key: "x", meta: true });
      expect(await frameOf(mounted.setup)).toContain("keys.palette  Alt+X  (changed)");
      await press(mounted.setup, "home");
      await down(mounted, UNDO_INDEX);
      await press(mounted.setup, "enter");
      await press(mounted.setup, "home");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(UNDO_TEXT);
      expect(frame).toContain("keys.palette  Alt+K");
      expect(frame).not.toContain("changed");
      expect(saves.length).toBe(1);
      // The chord itself, not only the row text: Alt+K opens the menu, and Ctrl+K does not.
      await press(mounted.setup, "escape");
      await press(mounted.setup, { key: "k", meta: true });
      expect(await frameOf(mounted.setup)).toContain(PALETTE_ROW);
      await press(mounted.setup, "escape");
      await press(mounted.setup, CTRL_K);
      expect(await frameOf(mounted.setup)).not.toContain(PALETTE_ROW);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("Undo after Reload returns to the chord the file gave, not to the start-up chord", async () => {
    const altK: Chord = { key: "k", ctrl: false, alt: true };
    const reloaded = { ...defaultConfig(), keys: { ...DEFAULT_KEYMAP, palette: altK } };
    const files: SettingsFiles = {
      open: () => ({ baseline: { kind: "absent" }, note: null }),
      save: () => ({ saved: false, notice: "unused" }),
      reload: () => ({ config: reloaded }),
    };
    const mounted = await mount({ width: 140, height: 40, settingsFiles: files });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "home");
      await down(mounted, RELOAD_INDEX);
      await press(mounted.setup, "enter");
      await press(mounted.setup, "home");
      expect(await frameOf(mounted.setup)).toContain("keys.palette  Alt+K");
      await down(mounted, PALETTE_INDEX);
      await press(mounted.setup, "enter");
      await press(mounted.setup, { key: "x", meta: true });
      expect(await frameOf(mounted.setup)).toContain("keys.palette  Alt+X  (changed)");
      await press(mounted.setup, "home");
      await down(mounted, UNDO_INDEX);
      await press(mounted.setup, "enter");
      await press(mounted.setup, "home");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(UNDO_TEXT);
      expect(frame).toContain("keys.palette  Alt+K");
      expect(frame).not.toContain("changed");
      // The chord itself, not only the row text: Alt+K opens the menu, and Ctrl+K does not.
      await press(mounted.setup, "escape");
      await press(mounted.setup, { key: "k", meta: true });
      expect(await frameOf(mounted.setup)).toContain(PALETTE_ROW);
      await press(mounted.setup, "escape");
      await press(mounted.setup, CTRL_K);
      expect(await frameOf(mounted.setup)).not.toContain(PALETTE_ROW);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a file that is not valid on Reload changes nothing and shows its line", async () => {
    const files: SettingsFiles = {
      open: () => ({ baseline: { kind: "absent" }, note: null }),
      save: () => ({ saved: false, notice: "unused" }),
      reload: () => ({ config: defaultConfig(), notice: "cli.json could not be read or is not valid. Using the defaults.", refused: true }),
    };
    const mounted = await mount({ width: 140, height: 40, start: { theme: "light" }, settingsFiles: files });
    try {
      await openByCommand(mounted);
      await down(mounted, RELOAD_INDEX);
      await press(mounted.setup, "enter");
      // The list scrolls to the bottom rows after Save or Reload, so Home brings the top rows back (ADR 0052 D2).
      await press(mounted.setup, "home");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain("cli.json could not be read or is not valid. Using the defaults.");
      expect(frame).toContain("theme  light");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("the carry-over note of console.json shows on the panel's note line when the panel opens", async () => {
    const files: SettingsFiles = {
      open: () => ({ baseline: { kind: "absent" }, note: CARRY }),
      save: () => ({ saved: true, notice: SAVED }),
      reload: () => ({ config: defaultConfig() }),
    };
    const mounted = await mount({ width: 140, height: 40, settingsFiles: files });
    try {
      await openByCommand(mounted);
      expect(await frameOf(mounted.setup)).toContain(CARRY);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("the menu row for /settings is still there, and Enter on it opens the panel with the file baseline read", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      expect(slashRows().some((row) => row.startsWith("/settings  "))).toBe(true);
      await press(mounted.setup, CTRL_K);
      const row = slashRows().findIndex((text) => text.startsWith("/settings "));
      await down(mounted, row);
      await press(mounted.setup, "enter");
      expect(await frameOf(mounted.setup)).toContain(TITLE);
      expect(mounted.saves()).toEqual([]);
    } finally {
      await mounted.setup.dispose();
    }
  });
});

test("a gated key on Reload applies the file, and its notice shows (ADR 0052 D5)", async () => {
  const gated = 'cli.json sets "plugin", which is gated by ADR 0043 D3. It is ignored.';
  const files: SettingsFiles = {
    open: () => ({ baseline: { kind: "absent" }, note: null }),
    save: () => ({ saved: false, notice: "unused" }),
    reload: () => ({ config: { ...defaultConfig(), theme: "light" }, notice: gated }),
  };
  const mounted = await mount({ width: 140, height: 40, settingsFiles: files });
  try {
    await openByCommand(mounted);
    await down(mounted, RELOAD_INDEX);
    await press(mounted.setup, "enter");
    // The list scrolls to the bottom rows after Save or Reload, so Home brings the top rows back (ADR 0052 D2).
    await press(mounted.setup, "home");
    const frame = await frameOf(mounted.setup);
    expect(frame).toContain(gated);
    expect(frame).toContain("theme  light");
  } finally {
    await mounted.setup.dispose();
  }
});

test("Reload applies the keys and the leader key of the file, at once (ADR 0052 D5)", async () => {
  const config = {
    ...defaultConfig(),
    keys: { ...DEFAULT_KEYMAP, palette: { key: "b", ctrl: true, alt: false } },
    leader: { key: "q", ctrl: true, alt: false },
  };
  const files: SettingsFiles = {
    open: () => ({ baseline: { kind: "absent" }, note: null }),
    save: () => ({ saved: false, notice: "unused" }),
    reload: () => ({ config }),
  };
  const mounted = await mount({ width: 140, height: 40, settingsFiles: files });
  try {
    await openByCommand(mounted);
    await down(mounted, RELOAD_INDEX);
    await press(mounted.setup, "enter");
    await press(mounted.setup, "escape");
    // The start screen lists the keys in use: the new chords show, and the old palette chord does not.
    const keysShown = await frameOf(mounted.setup);
    expect(keysShown).toContain("Ctrl+B  open the command menu");
    expect(keysShown).not.toContain("Ctrl+K  open the command menu");
    expect(keysShown).toContain("Ctrl+Q, then b  show or hide the sidebar");
    // The new palette chord opens the command menu, and the old chord does not.
    await press(mounted.setup, { key: "b", ctrl: true });
    expect(await frameOf(mounted.setup)).toContain(PALETTE_ROW);
    await press(mounted.setup, "escape");
    await press(mounted.setup, CTRL_K);
    expect(await frameOf(mounted.setup)).not.toContain(PALETTE_ROW);
    await press(mounted.setup, "escape");
    // The new leader key, then h, opens the help overlay.
    await press(mounted.setup, { key: "q", ctrl: true });
    await press(mounted.setup, "h");
    expect(await frameOf(mounted.setup)).toContain(HELP_TITLE);
  } finally {
    await mounted.setup.dispose();
  }
});

/** Open the panel, move to the Save row, press the probe there, and check that the writer was not called. One mount per probe. */
async function probeSaveRow(probe: (mounted: Mounted) => Promise<void>): Promise<void> {
  const mounted = await mount({ width: 140, height: 40 });
  try {
    await openByCommand(mounted);
    await down(mounted, SAVE_INDEX);
    expect(await frameOf(mounted.setup)).toContain("> Save");
    await probe(mounted);
    expect(mounted.saves()).toEqual([]);
  } finally {
    await mounted.setup.dispose();
  }
}

describe("the writer is not called by any other key on the Save row (ADR 0052 D4, run test)", () => {
  test("no key other than Enter calls the writer: space, tab, s, y, Ctrl+S and a pasted return", async () => {
    for (const key of [" ", "tab", "s", "y", CTRL_S]) {
      await probeSaveRow((mounted) => press(mounted.setup, key));
    }
    await probeSaveRow(async (mounted) => {
      await mounted.setup.mockInput.pasteBracketedText("\r");
      await mounted.setup.renderOnce();
    });
  }, 60000);

  test("no key chord of the file calls the writer: every action and the leader key", async () => {
    const chords: Key[] = [...KEY_ACTIONS.map((action) => DEFAULT_KEYMAP[action]), DEFAULT_LEADER].map((chord) => ({ key: chord.key, ctrl: chord.ctrl, meta: chord.alt }));
    for (const chord of chords) {
      await probeSaveRow((mounted) => press(mounted.setup, chord));
    }
  }, 120000);

  test("a model or tool message on the Save row does not call the writer", async () => {
    await probeSaveRow(async (mounted) => {
      loadTurn(mounted.store, THREE_TOOLS);
      await settle(mounted.setup);
    });
  }, 60000);

  test("every slash command leaves the writer alone, /quit included", async () => {
    // The commands may write an export. Their folders are a temp home, so the real home is not touched.
    const home = mkdtempSync(join(tmpdir(), "cerberus-settings-save-"));
    const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    process.env.HOME = home;
    process.env.XDG_CONFIG_HOME = join(home, ".config");
    const mounted = await mount({ width: 140, height: 40 });
    try {
      for (const row of slashRows()) {
        await press(mounted.setup, "escape");
        await typeLine(mounted.setup, row.split(" ")[0] ?? "");
        await press(mounted.setup, "enter");
      }
      expect(mounted.saves()).toEqual([]);
    } finally {
      await mounted.setup.dispose();
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      rmSync(home, { recursive: true, force: true });
    }
  }, 120000);
});
