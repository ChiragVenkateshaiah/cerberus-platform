// Whole-client size sweep (ADR 0050 Amendment 1, test phase A). The real App is mounted at 11 sizes in 7 states. Each
// frame must hold printable ASCII only (plus the fixed border and scrollbar glyphs of the layout), no line wider than
// the screen, and the composer row when the size allows.
import { expect, test } from "bun:test";
import type { Api } from "console-client-core";
import { fakeApi, frameOf, frameProblems, hasComposer, leader, loadTurn, mount, press, summaries, THREE_TOOLS, typeLine, settle, type Mounted } from "./whole-client-kit";

const SIZES: readonly (readonly [number, number])[] = [
  [1, 1],
  [20, 5],
  [40, 10],
  [60, 20],
  [79, 23],
  [80, 24],
  [100, 30],
  [119, 35],
  [120, 35],
  [140, 40],
  [200, 60],
];

type Prepare = (m: Mounted) => Promise<void>;

/**
 * The states. minRows is the smallest height at which the composer must show. Finding F-5 (fixed): the copy panel, the
 * lists and the default dialog body size their rows from the height (panelRows). The copy panel and the delete dialog
 * now keep the composer at 10 rows (they were 20). The heights between 10 and 20 are not in SIZES, so they are not checked.
 */
const STATES: { name: string; minRows: number; prepare: Prepare }[] = [
  { name: "empty start screen", minRows: 5, prepare: async () => {} },
  {
    name: "start screen with recent sessions",
    minRows: 5,
    prepare: async (m) => {
      m.store.dispatch({ type: "sessions/loaded", sessions: summaries(["first", "second", "third"]) });
    },
  },
  {
    name: "session with 3 tool blocks, one open",
    minRows: 5,
    prepare: async (m) => {
      loadTurn(m.store, THREE_TOOLS);
      await leader(m.setup, "f");
    },
  },
  {
    name: "sidebar hidden",
    minRows: 5,
    prepare: async (m) => {
      m.store.dispatch({ type: "sessions/loaded", sessions: summaries(["first", "second"]) });
      loadTurn(m.store, THREE_TOOLS);
      await leader(m.setup, "b");
    },
  },
  {
    name: "help overlay open",
    minRows: 10,
    prepare: async (m) => {
      await press(m.setup, "f1");
    },
  },
  {
    name: "copy panel open",
    minRows: 10,
    prepare: async (m) => {
      loadTurn(m.store, THREE_TOOLS);
      await leader(m.setup, "c");
    },
  },
  {
    name: "a dialog open (delete)",
    minRows: 20,
    prepare: async (m) => {
      loadTurn(m.store, THREE_TOOLS);
      await typeLine(m.setup, "/delete");
      await press(m.setup, "enter");
    },
  },
];

for (const state of STATES) {
  test(`size sweep: ${state.name}: no throw, clean frame, no wide line, composer when the size allows`, async () => {
    for (const [width, height] of SIZES) {
      const m = await mount({ width, height });
      try {
        await state.prepare(m);
        const frame = await frameOf(m.setup);
        const where = `${state.name} at ${width}x${height}`;
        expect({ where, problems: frameProblems(frame, width) }).toEqual({ where, problems: [] });
        // At most one focus layer is active at any time.
        expect(m.focus.layers()).toBeLessThanOrEqual(1);
        if (height >= state.minRows && width >= 20) expect({ where, composer: hasComposer(frame) }).toEqual({ where, composer: true });
      } finally {
        await m.setup.dispose();
      }
    }
  });
}

test("size sweep: a resize of a live screen keeps the frame clean (every size, one mount)", async () => {
  const m = await mount({ width: 140, height: 40 });
  try {
    loadTurn(m.store, THREE_TOOLS);
    await leader(m.setup, "f");
    for (const [width, height] of SIZES) {
      m.setup.resize(width, height);
      const frame = await frameOf(m.setup);
      expect({ at: `${width}x${height}`, problems: frameProblems(frame, width) }).toEqual({ at: `${width}x${height}`, problems: [] });
    }
    // Back to a normal size: the composer is back.
    m.setup.resize(100, 30);
    expect(hasComposer(await frameOf(m.setup))).toBe(true);
  } finally {
    await m.setup.dispose();
  }
});

// Finding F-7 (fixed): a wide table result is cut to the pane, so its rows do not wrap at 80 or 140 columns.
test("finding F-7: a wide table result keeps every row inside the screen at 80 and 140 columns", async () => {
  const wide = Array.from({ length: 3 }, (_, row) => Array.from({ length: 12 }, (_, col) => `r${row}c${col}${"x".repeat(20)}`).join(" | ")).join("\n");
  for (const width of [80, 140]) {
    const m = await mount({ width, height: 60 });
    try {
      loadTurn(m.store, [{ name: "wide", args: { a: "1" }, text: wide }]);
      await typeLine(m.setup, "/tools");
      await press(m.setup, "enter");
      const frame = await frameOf(m.setup);
      expect({ width, problems: frameProblems(frame, width) }).toEqual({ width, problems: [] });
      expect(frame).toContain("...");
    } finally {
      await m.setup.dispose();
    }
  }
});

test("size sweep: the sidebar shows from 120 columns and not below, and leader b hides it", async () => {
  const widths = [119, 120];
  const seen: Record<number, boolean> = {};
  for (const width of widths) {
    const m = await mount({ width, height: 35 });
    try {
      m.store.dispatch({ type: "sessions/loaded", sessions: summaries(["alpha session"]) });
      seen[width] = (await frameOf(m.setup)).includes("Recorded data");
      if (width === 120) {
        await leader(m.setup, "b");
        expect(await frameOf(m.setup)).not.toContain("Recorded data");
        await leader(m.setup, "b");
        expect(await frameOf(m.setup)).toContain("Recorded data");
      }
    } finally {
      await m.setup.dispose();
    }
  }
  expect(seen).toEqual({ 119: false, 120: true });
});

test("size sweep: after a turn the settle helper leaves a clean frame (async paths)", async () => {
  const m = await mount({ width: 80, height: 24 });
  try {
    loadTurn(m.store, THREE_TOOLS);
    await settle(m.setup);
    expect(frameProblems(await frameOf(m.setup), 80)).toEqual([]);
  } finally {
    await m.setup.dispose();
  }
});

// Finding A1 (test phase, fix buffer): a wide table row is cut to the timeline pane. The pane is the screen less the
// sidebar (28 columns) and the side panel (44 columns) when each one shows, less the 2 columns of the block's left edge.
// The row keeps its 4-space indent, so the text from the first cell to the "..." is the pane less 2 and 4 columns.
test("finding A1: a wide table row is cut to the pane and stays on one frame line at 80, 100, 120, 140 and 200 columns", async () => {
  const wide = Array.from({ length: 3 }, (_, row) => Array.from({ length: 12 }, (_, col) => `r${row}c${col}${"x".repeat(20)}`).join(" | ")).join("\n");
  for (const [width, height] of [[80, 24], [100, 30], [120, 35], [140, 40], [200, 60]] as const) {
    const m = await mount({ width, height });
    try {
      loadTurn(m.store, [{ name: "wide", args: { a: "1" }, text: wide }]);
      await typeLine(m.setup, "/tools");
      await press(m.setup, "enter");
      const frame = await frameOf(m.setup);
      expect({ width, problems: frameProblems(frame, width) }).toEqual({ width, problems: [] });
      const shown = width >= 120 ? 28 + 44 : 0;
      const columns = width - shown - 2;
      const line = frame.split("\n").find((text) => text.includes("r0c0")) ?? "";
      const from = line.indexOf("r0c0");
      const to = line.indexOf("...", from) + 3;
      expect({ width, cut: from >= 0 && to > from ? to - from : -1 }).toEqual({ width, cut: columns - 4 });
    } finally {
      await m.setup.dispose();
    }
  }
});

test("finding A1: leader b shows or hides the sidebar and the table cut follows the pane at 120 columns", async () => {
  const wide = Array.from({ length: 3 }, (_, row) => Array.from({ length: 12 }, (_, col) => `r${row}c${col}${"x".repeat(20)}`).join(" | ")).join("\n");
  const m = await mount({ width: 120, height: 35 });
  try {
    loadTurn(m.store, [{ name: "wide", args: { a: "1" }, text: wide }]);
    await typeLine(m.setup, "/tools");
    await press(m.setup, "enter");
    const cutOf = (frame: string): number => {
      const line = frame.split("\n").find((text) => text.includes("r0c0")) ?? "";
      const from = line.indexOf("r0c0");
      return line.indexOf("...", from) + 3 - from;
    };
    // The sidebar shows: the pane is 120 - 28 - 44 = 48 columns, so the table keeps 46 - 4 = 42 characters.
    expect(cutOf(await frameOf(m.setup))).toBe(42);
    await leader(m.setup, "b");
    // The sidebar is hidden: the pane is 120 - 44 = 76 columns, so the table keeps 74 - 4 = 70 characters.
    const hidden = await frameOf(m.setup);
    expect(hidden).not.toContain("Recorded data");
    expect(cutOf(hidden)).toBe(70);
    expect(frameProblems(hidden, 120)).toEqual([]);
  } finally {
    await m.setup.dispose();
  }
});

// Finding A3 (test phase, fix buffer): the panel states between 10 and 20 rows, and at 24. The composer row stays on the screen.
const AWS_VIEW = { ok: true, command: "runs", source: "recorded", available: true, text: "runs: 4" };
const PANEL_STATES: { name: string; api?: Partial<Api>; prepare: (m: Mounted) => Promise<void> }[] = [
  {
    name: "sessions dialog",
    prepare: async (m) => {
      m.store.dispatch({ type: "sessions/loaded", sessions: summaries(["first", "second", "third"]) });
      await press(m.setup, { key: "o", ctrl: true });
    },
  },
  {
    name: "history panel",
    prepare: async (m) => {
      m.store.dispatch({ type: "sessions/loaded", sessions: summaries(["first", "second", "third"]) });
      await press(m.setup, { key: "o", ctrl: true });
      await press(m.setup, "enter");
    },
  },
  {
    name: "copy panel",
    prepare: async (m) => {
      loadTurn(m.store, THREE_TOOLS);
      await leader(m.setup, "c");
    },
  },
  {
    name: "delete dialog",
    prepare: async (m) => {
      loadTurn(m.store, THREE_TOOLS);
      await typeLine(m.setup, "/delete");
      await press(m.setup, "enter");
    },
  },
  {
    name: "aws panel",
    api: { ...fakeApi(), aws: async () => AWS_VIEW } as unknown as Partial<Api>,
    prepare: async (m) => {
      await typeLine(m.setup, "/runs");
      await press(m.setup, "enter");
    },
  },
];

test("finding A3: every panel state keeps the composer row at heights 11, 15, 19 and 24", async () => {
  for (const state of PANEL_STATES) {
    for (const height of [11, 15, 19, 24]) {
      const m = await mount({ width: 100, height, api: state.api });
      try {
        await state.prepare(m);
        const frame = await frameOf(m.setup);
        const where = `${state.name} at 100x${height}`;
        expect({ where, problems: frameProblems(frame, 100) }).toEqual({ where, problems: [] });
        expect({ where, composer: hasComposer(frame) }).toEqual({ where, composer: true });
      } finally {
        await m.setup.dispose();
      }
    }
  }
});
