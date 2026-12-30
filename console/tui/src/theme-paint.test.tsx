// The theme paints the background (finding F-8, owner decision 2026-12-30: "Paint the theme background"). Every cell of
// a frame has the theme bg, and the sidebar and the layers have the surface. The check reads the captured spans of the
// test renderer, so a cell with the terminal default background fails the test. Both themes are checked.
import { afterEach, expect, test } from "bun:test";
import type { RGBA } from "@opentui/core";
import { TOKENS, type ThemeName } from "console-client-core";
import { applyTheme, BG, SURFACE } from "./colors";
import { frameOf, leader, loadTurn, mount, press, summaries, THREE_TOOLS, typeLine, type Mounted, type Setup } from "./whole-client-kit";

afterEach(() => applyTheme("dark"));

const THEMES: readonly ThemeName[] = ["dark", "light"];

/** A colour as "#rrggbb", or "not opaque" for a cell with no paint (the terminal default is not opaque). */
function hexOf(color: RGBA): string {
  const [r, g, b, a] = color.toInts();
  if (a !== 255) return "not opaque";
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Every span of the frame must have an allowed background, and the spans of each row must cover the whole row. */
function paintProblems(setup: Setup, allowed: string[]): string[] {
  const frame = setup.captureSpans();
  const problems: string[] = [];
  if (frame.lines.length !== frame.rows) problems.push(`${frame.lines.length} lines, screen ${frame.rows}`);
  frame.lines.forEach((line, row) => {
    let cells = 0;
    for (const span of line.spans) {
      cells += span.text.length;
      const hex = hexOf(span.bg);
      if (!allowed.includes(hex)) problems.push(`row ${row}: background ${hex} on "${span.text.slice(0, 12)}"`);
    }
    if (cells !== frame.cols) problems.push(`row ${row}: ${cells} cells, screen ${frame.cols}`);
  });
  return problems;
}

/** The backgrounds used in the frame, as a sorted list of distinct values. */
function backgroundsOf(setup: Setup): string[] {
  const used = new Set<string>();
  for (const line of setup.captureSpans().lines) for (const span of line.spans) used.add(hexOf(span.bg));
  return [...used].sort();
}

async function mountThemed(theme: ThemeName, width: number, height: number): Promise<Mounted> {
  applyTheme(theme);
  return mount({ width, height });
}

test("applyTheme switches the background and the surface with the text colours", () => {
  applyTheme("light");
  expect([BG, SURFACE]).toEqual([TOKENS.light.bg, TOKENS.light.surface]);
  applyTheme("dark");
  expect([BG, SURFACE]).toEqual([TOKENS.dark.bg, TOKENS.dark.surface]);
  expect(BG).toBe("#0b0f14");
});

test("finding F-8: in both themes every cell of the start screen at 80x24 and 140x40 has the theme background", async () => {
  for (const theme of THEMES) {
    for (const [width, height] of [[80, 24], [140, 40]] as const) {
      const m = await mountThemed(theme, width, height);
      try {
        await frameOf(m.setup);
        const where = `${theme} start screen at ${width}x${height}`;
        // The sidebar shows from 120 columns and has the surface; every other cell has the background.
        const allowed = width >= 120 ? [TOKENS[theme].bg, TOKENS[theme].surface] : [TOKENS[theme].bg];
        expect({ where, problems: paintProblems(m.setup, allowed) }).toEqual({ where, problems: [] });
        expect({ where, used: backgroundsOf(m.setup).includes(TOKENS[theme].bg) }).toEqual({ where, used: true });
      } finally {
        await m.setup.dispose();
      }
    }
  }
});

test("finding F-8: in both themes a session with tool blocks, the help overlay and a dialog keep every cell painted", async () => {
  for (const theme of THEMES) {
    const states: { name: string; prepare: (m: Mounted) => Promise<void> }[] = [
      {
        name: "tool blocks",
        prepare: async (m) => {
          loadTurn(m.store, THREE_TOOLS);
          await leader(m.setup, "f");
        },
      },
      { name: "help overlay", prepare: async (m) => press(m.setup, "f1") },
      {
        name: "delete dialog",
        prepare: async (m) => {
          loadTurn(m.store, THREE_TOOLS);
          await typeLine(m.setup, "/delete");
          await press(m.setup, "enter");
        },
      },
    ];
    for (const state of states) {
      const m = await mountThemed(theme, 140, 40);
      try {
        m.store.dispatch({ type: "sessions/loaded", sessions: summaries(["first", "second"]) });
        await state.prepare(m);
        await frameOf(m.setup);
        const where = `${theme} ${state.name} at 140x40`;
        const allowed = [TOKENS[theme].bg, TOKENS[theme].surface];
        expect({ where, problems: paintProblems(m.setup, allowed) }).toEqual({ where, problems: [] });
        // A layer is painted with the surface, so the surface is in use while it is open.
        expect({ where, surface: backgroundsOf(m.setup).includes(TOKENS[theme].surface) }).toEqual({ where, surface: true });
      } finally {
        await m.setup.dispose();
      }
    }
  }
});

test("finding F-8: the paint follows a resize, so no cell is left unpainted at any size", async () => {
  const m = await mountThemed("light", 140, 40);
  try {
    for (const [width, height] of [[80, 24], [200, 60], [100, 30], [140, 40]] as const) {
      m.setup.resize(width, height);
      await frameOf(m.setup);
      const allowed = width >= 120 ? [TOKENS.light.bg, TOKENS.light.surface] : [TOKENS.light.bg];
      expect({ at: `${width}x${height}`, problems: paintProblems(m.setup, allowed) }).toEqual({ at: `${width}x${height}`, problems: [] });
    }
  } finally {
    await m.setup.dispose();
  }
});
