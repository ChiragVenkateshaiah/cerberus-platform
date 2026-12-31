// The client settings panel (ADR 0052 D2, slices ST2 and ST3b): the Look and Layout rows, opened from the command menu or
// with /settings. Keys only. The panel keeps the draft, the focus and the selection. Save and Reload are tested in settings-save.test.tsx.
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PANEL_ROWS, nextChoice, rowText, type SettingValues } from "./settings-panel";
import { SETTINGS_CATALOGUE } from "console-client-core";
import { HELP_BODY, SETTINGS_HELP_LINE, slashRows } from "./commands";
import { readConsoleConfig } from "./config";
import { frameOf, frameProblems, hasComposer, loadTurn, mount, press, typeLine, type Mounted } from "./whole-client-kit";

const TITLE = "Client settings";
const NOTE = "Changes last for this run. Save writes them to the file. Escape closes.";
const THEME_NOTE = "applies at next start";
const CTRL_K = { key: "k", ctrl: true };
const CTRL_C = { key: "c", ctrl: true };
const BASELINE: SettingValues = { theme: "dark", startSidebar: "shown", startToolBlocks: "auto" };
const SESSION_A = "a1".repeat(16);
const SESSION_B = "b2".repeat(16);

/** Open the panel from the command line: type /settings and press Enter. */
async function openByCommand(mounted: Mounted): Promise<void> {
  await typeLine(mounted.setup, "/settings");
  await press(mounted.setup, "enter");
}

/** Open the panel from the command menu: Ctrl+K, then down to the /settings row, then Enter. */
async function openByMenu(mounted: Mounted): Promise<void> {
  await press(mounted.setup, CTRL_K);
  const row = slashRows().findIndex((text) => text.startsWith("/settings "));
  for (let i = 0; i < row; i += 1) await press(mounted.setup, "down");
  await press(mounted.setup, "enter");
}

describe("the panel rows and the choices (pure)", () => {
  test("the panel shows the Look, Layout and Keys rows, in catalogue order (ST4 adds the Keys rows)", () => {
    expect(PANEL_ROWS.map((row) => row.key)).toEqual(SETTINGS_CATALOGUE.map((row) => row.key));
    expect(PANEL_ROWS.slice(0, 3).map((row) => row.key)).toEqual(["theme", "startSidebar", "startToolBlocks"]);
    expect(PANEL_ROWS.filter((row) => row.section === "Keys").length).toBe(12);
  });

  test("nextChoice goes to the next value, wraps to the first, and starts at the first for an unknown value", () => {
    const theme = PANEL_ROWS[0];
    expect(nextChoice(theme, "dark")).toBe("light");
    expect(nextChoice(theme, "light")).toBe("dark");
    expect(nextChoice(theme, "not a theme")).toBe("dark");
    expect(nextChoice(theme, undefined)).toBe("dark");
    const tools = PANEL_ROWS[2];
    expect([nextChoice(tools, "auto"), nextChoice(tools, "open"), nextChoice(tools, "folded")]).toEqual(["open", "folded", "auto"]);
  });

  test("rowText shows the value, marks a change, and says the theme has no effect yet", () => {
    expect(rowText(PANEL_ROWS[0], BASELINE, BASELINE)).toBe(`theme  dark  (${THEME_NOTE})`);
    expect(rowText(PANEL_ROWS[0], { ...BASELINE, theme: "light" }, BASELINE)).toBe(`theme  light  (${THEME_NOTE}, changed)`);
    expect(rowText(PANEL_ROWS[1], { ...BASELINE, startSidebar: "hidden" }, BASELINE)).toBe("startSidebar  hidden  (changed)");
    expect(rowText(PANEL_ROWS[2], BASELINE, BASELINE)).toBe("startToolBlocks  auto");
  });
});

describe("the client settings panel (keys only)", () => {
  test("/settings from the command line opens the panel on the theme row, sends nothing and clears the typed line", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(TITLE);
      expect(frame).toContain(`> theme  dark  (${THEME_NOTE})`);
      expect(frame).toContain(NOTE);
      expect(mounted.session.sent).toEqual([]);
      // The typed command is cleared: after Escape, the composer holds no "/settings" text.
      await press(mounted.setup, "escape");
      expect(await frameOf(mounted.setup)).not.toContain("/settings");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("the Ctrl+K menu holds /settings, and Enter on that row opens the panel", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      expect(slashRows().some((row) => row.startsWith("/settings  "))).toBe(true);
      await openByMenu(mounted);
      expect(await frameOf(mounted.setup)).toContain(TITLE);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("/theme opens the same panel on the theme row", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await typeLine(mounted.setup, "/theme");
      await press(mounted.setup, "enter");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(TITLE);
      expect(frame).toContain("> theme  dark");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("down, up, End and Home move the selected row", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "down");
      expect(await frameOf(mounted.setup)).toContain("> startSidebar  shown");
      await press(mounted.setup, "up");
      expect(await frameOf(mounted.setup)).toContain("> theme  dark");
      await press(mounted.setup, "end");
      expect(await frameOf(mounted.setup)).toContain("> Reload from file");
      await press(mounted.setup, "home");
      expect(await frameOf(mounted.setup)).toContain("> theme  dark");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("Enter moves a row to its next value, marks it changed, and wraps back to the default", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "enter");
      expect(await frameOf(mounted.setup)).toContain(`> theme  light  (${THEME_NOTE}, changed)`);
      await press(mounted.setup, "enter");
      expect(await frameOf(mounted.setup)).toContain(`> theme  dark  (${THEME_NOTE})`);
      await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      expect(await frameOf(mounted.setup)).toContain("> startSidebar  hidden  (changed)");
      await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      expect(await frameOf(mounted.setup)).toContain("> startToolBlocks  open  (changed)");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a layout change applies to the shown screen now: the sidebar hides at once", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      expect(await frameOf(mounted.setup)).toContain("Sessions");
      await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      await press(mounted.setup, "escape");
      expect(await frameOf(mounted.setup)).not.toContain("Sessions");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("Escape closes the panel, focus returns to the composer, and a typed key reaches the draft", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "escape");
      expect(await frameOf(mounted.setup)).not.toContain(TITLE);
      await typeLine(mounted.setup, "after");
      expect(await frameOf(mounted.setup)).toContain("after");
      expect(mounted.session.sent).toEqual([]);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("Ctrl+C closes the panel and does not quit the client", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, CTRL_C);
      expect(await frameOf(mounted.setup)).not.toContain(TITLE);
      expect(mounted.quits()).toBe(0);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("focus trap: while the panel is open, typed text and Enter never reach the composer or the session", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await typeLine(mounted.setup, "xyz");
      await press(mounted.setup, "enter");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(TITLE);
      expect(frame).not.toContain("xyz");
      expect(mounted.session.sent).toEqual([]);
      expect(mounted.focus.layers()).toBe(1);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a run change keeps the typed draft and the selected row", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await typeLine(mounted.setup, "keep me");
      await press(mounted.setup, CTRL_K);
      const row = slashRows().findIndex((text) => text.startsWith("/settings "));
      for (let i = 0; i < row; i += 1) await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      expect(await frameOf(mounted.setup)).toContain("> startSidebar  hidden  (changed)");
      await press(mounted.setup, "escape");
      expect(await frameOf(mounted.setup)).toContain("keep me");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("the start values come from the start-up settings and are not marked changed", async () => {
    const mounted = await mount({ width: 140, height: 40, start: { theme: "light", startSidebar: false, startToolBlocks: "open" } });
    try {
      await openByCommand(mounted);
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(`> theme  light  (${THEME_NOTE})`);
      await press(mounted.setup, "down");
      expect(await frameOf(mounted.setup)).toContain("> startSidebar  hidden");
      await press(mounted.setup, "down");
      expect(await frameOf(mounted.setup)).toContain("> startToolBlocks  open");
      expect(frame).not.toContain("changed");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("at 80x24 the panel fits, the composer stays on screen, and every line is printable ASCII", async () => {
    const mounted = await mount({ width: 80, height: 24 });
    try {
      await openByCommand(mounted);
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(TITLE);
      expect(frameProblems(frame, 80)).toEqual([]);
      expect(frame).toContain("> theme  dark");
      expect(hasComposer(frame)).toBe(true);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("at 10 rows the selected row stays on screen and the composer is still drawn", async () => {
    const mounted = await mount({ width: 80, height: 10 });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "end");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain("> Reload from file");
      expect(frameProblems(frame, 80)).toEqual([]);
      expect(hasComposer(frame)).toBe(true);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a light theme start value renders the panel at 80x24, clean, with the composer", async () => {
    const mounted = await mount({ width: 80, height: 24, start: { theme: "light" } });
    try {
      await openByCommand(mounted);
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain(TITLE);
      expect(frame).toContain(`> theme  light  (${THEME_NOTE})`);
      expect(frameProblems(frame, 80)).toEqual([]);
      expect(hasComposer(frame)).toBe(true);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("hostile file values and key names from the settings file never reach the screen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tui-settings-panel-"));
    const hostile = "HOSTILE\u001b[31m<b>";
    try {
      const path = join(dir, "console.json");
      writeFileSync(path, JSON.stringify({ theme: hostile, startSidebar: hostile, startToolBlocks: hostile, [hostile]: hostile }));
      // The mode is set, not left to the umask: a group write bit makes the loader use the defaults (config.test.ts).
      chmodSync(path, 0o600);
      const config = readConsoleConfig(path);
      const mounted = await mount({ width: 140, height: 40, start: { theme: config.theme, startSidebar: config.startSidebar, startToolBlocks: config.startToolBlocks } });
      try {
        await openByCommand(mounted);
        const frame = await frameOf(mounted.setup);
        expect(frame).toContain(TITLE);
        expect(frame).not.toContain("HOSTILE");
        expect(frameProblems(frame, 140)).toEqual([]);
      } finally {
        await mounted.setup.dispose();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a paste while the panel is open never reaches the screen, the draft or the session", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await mounted.setup.mockInput.pasteBracketedText("PASTED-TEXT");
      expect(await frameOf(mounted.setup)).not.toContain("PASTED-TEXT");
      await press(mounted.setup, "escape");
      expect(await frameOf(mounted.setup)).not.toContain("PASTED-TEXT");
      expect(mounted.session.sent).toEqual([]);
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a theme row change keeps the typed draft", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await typeLine(mounted.setup, "keep me");
      await press(mounted.setup, CTRL_K);
      const row = slashRows().findIndex((text) => text.startsWith("/settings "));
      for (let i = 0; i < row; i += 1) await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      await press(mounted.setup, "enter");
      expect(await frameOf(mounted.setup)).toContain(`> theme  light  (${THEME_NOTE}, changed)`);
      await press(mounted.setup, "escape");
      expect(await frameOf(mounted.setup)).toContain("keep me");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("Undo changes restores the sidebar and the tool blocks to the start-up values, on the screen", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      // The turn loads first: a new session would reset the tool blocks to the start-up value (ADR 0052 D1).
      loadTurn(mounted.store, [{ name: "lookup", text: "first-result" }], { id: SESSION_A });
      expect(await frameOf(mounted.setup)).not.toContain("result: first-result");
      await openByCommand(mounted);
      await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      expect(await frameOf(mounted.setup)).toContain("> startToolBlocks  open  (changed)");
      await press(mounted.setup, "home");
      for (let i = 0; i < PANEL_ROWS.length + 1; i += 1) await press(mounted.setup, "down");
      expect(await frameOf(mounted.setup)).toContain("> Undo changes");
      await press(mounted.setup, "enter");
      await press(mounted.setup, "escape");
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain("Sessions");
      expect(frame).not.toContain("result: first-result");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("a tool blocks change holds for the run: a new session keeps it, and a hidden sidebar stays hidden", async () => {
    const mounted = await mount({ width: 140, height: 40 });
    try {
      await openByCommand(mounted);
      await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      await press(mounted.setup, "down");
      await press(mounted.setup, "enter");
      await press(mounted.setup, "escape");
      expect(await frameOf(mounted.setup)).not.toContain("Sessions");
      loadTurn(mounted.store, [{ name: "lookup", text: "first-result" }], { id: SESSION_A });
      expect(await frameOf(mounted.setup)).toContain("result: first-result");
      loadTurn(mounted.store, [{ name: "lookup", text: "second-result" }], { id: SESSION_B });
      const frame = await frameOf(mounted.setup);
      expect(frame).toContain("result: second-result");
      expect(frame).not.toContain("Sessions");
    } finally {
      await mounted.setup.dispose();
    }
  });

  test("the help text lists /settings after the shared commands", () => {
    const lines = HELP_BODY.split("\n");
    expect(lines).toContain(SETTINGS_HELP_LINE);
    expect(lines.indexOf(SETTINGS_HELP_LINE)).toBe(lines.indexOf("/theme <name>  choose the colour theme, dark or light") + 1);
  });
});

describe("the panel writes nothing (static gate, ADR 0052 D4)", () => {
  test("the panel imports no file module and no writer", () => {
    const source = readFileSync(join(import.meta.dir, "settings-panel.tsx"), "utf8");
    expect(source).not.toContain("node:fs");
    expect(source).not.toContain("settings-file");
    expect(source).not.toContain("export-file");
    expect(source).not.toContain("draft-file");
  });
});
