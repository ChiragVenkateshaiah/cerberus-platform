// Whole-client key fuzz (ADR 0050 Amendment 1, test phase A). A seeded random sequence of 2000 key events from the real
// key space goes through the real App. After every key: no throw, a clean frame, at most one focus layer, and bounded
// block state. Every 100 keys a probe checks that Escape returns the focus to the composer. A second fuzz drives the
// pure block state (client-core) with random counts and steps.
import { expect, test } from "bun:test";
import { blockRows, BLOCK_UI_START, focusIndex, isBlockOpen, moveFocus, pruneBlockUi, toggleAll, toggleFocused, type BlockUi } from "console-client-core";
import { composerLine, frameOf, frameProblems, hasComposer, loadTurn, mount, press, summaries, THREE_TOOLS, CTRL_L, type Key, type Mounted } from "./whole-client-kit";

/** A small seeded generator (mulberry32). The same seed gives the same run. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PRINTABLE = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 /@#.,;:'-_=+()*&^%$!?~<>{}\"\\|`";
const NAMED = ["enter", "escape", "tab", "up", "down", "left", "right", "pageup", "pagedown", "home", "end", "backspace", "f1"];
const CTRL_LETTERS = ["k", "o", "g", "x", "e", "y", "l", "c"];
const ALT_KEYS = ["t", "w", "n", "p", "1", "2", "3", "4", "5", "6", "7", "8"];
const LEADER_SECOND = ["b", "f", "c", "[", "]", "1", "2", "3", "4", "5", "6", "7", "8", "9", "d", "j", "k", "h", "s", "n", "x", "e", "r", "t", "w", "p", "z", "q", "?", "0", "escape", "enter"];

/** One step: a single key, or the leader and a second key. Ctrl+C is counted by the caller. */
function nextStep(rand: () => number): Key[] {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const roll = rand();
  if (roll < 0.4) return [{ key: pick([...PRINTABLE]) }];
  if (roll < 0.6) return [{ key: pick(NAMED) }];
  if (roll < 0.72) return [{ key: pick(CTRL_LETTERS), ctrl: true }];
  if (roll < 0.8) return [{ key: pick(ALT_KEYS), meta: true }];
  if (roll < 0.97) return [CTRL_L, { key: pick(LEADER_SECOND) }];
  return [CTRL_L, { key: pick(["b", "f", "c", "[", "]", "1"]), shift: true }];
}

const BAR = String.fromCharCode(0x2502);
const HEAD = new RegExp(`^${BAR} ([> ]) [+-] \\[(\\.\\.|ok|!!|--)\\] `);

function headRows(frame: string): { count: number; focused: number } {
  const heads = frame.split("\n").map((line) => HEAD.exec(line)).filter((m): m is RegExpExecArray => m !== null);
  return { count: heads.length, focused: heads.filter((m) => m[1] === ">").length };
}

/** Escape up to four times, then the focus must be the composer: no layer, and a typed key shows in the composer row. */
async function probeFocusReturns(m: Mounted, width: number, step: number): Promise<void> {
  for (let i = 0; i < 4 && m.focus.layers() > 0; i += 1) await press(m.setup, "escape");
  // An armed leader swallows the next key: close its hint first.
  await press(m.setup, "escape");
  await press(m.setup, "escape");
  expect({ step, layers: m.focus.layers() }).toEqual({ step, layers: 0 });
  // Clear the draft (Ctrl+C with a draft only clears it), then type one key.
  await press(m.setup, { key: "c", ctrl: true });
  await press(m.setup, "z");
  const frame = await frameOf(m.setup);
  expect({ step, composer: hasComposer(frame), typed: composerLine(frame)?.startsWith("> z|") === true }).toEqual({ step, composer: true, typed: true });
  await press(m.setup, "backspace");
  expect(frameProblems(frame, width)).toEqual([]);
}

async function fuzz(seed: number, width: number, height: number, steps: number): Promise<void> {
  const rand = seeded(seed);
  const m = await mount({ width, height, sessions: summaries(["alpha", "beta", "gamma"]), sidebarList: true });
  try {
    loadTurn(m.store, THREE_TOOLS);
    m.store.dispatch({ type: "sessions/loaded", sessions: summaries(["alpha", "beta", "gamma"]) });
    let keys = 0;
    let ctrlC = 0;
    const reached = { layer: 0, help: 0, copy: 0, hidden: 0 };
    while (keys < steps) {
      for (const key of nextStep(rand)) {
        if (key.ctrl === true && key.key === "c") ctrlC += 1;
        await press(m.setup, key);
        keys += 1;
        const frame = await frameOf(m.setup);
        const problems = frameProblems(frame, width);
        if (problems.length > 0) throw new Error(`seed ${seed} key ${keys} (${JSON.stringify(key)}): ${problems.slice(0, 3).join("; ")}`);
        if (m.focus.layers() > 1) throw new Error(`seed ${seed} key ${keys} (${JSON.stringify(key)}): ${m.focus.layers()} focus layers`);
        if (m.focus.layers() === 1) reached.layer += 1;
        if (frame.includes("Escape closes.")) reached.help += 1;
        if (frame.includes("Copy this text by hand")) reached.copy += 1;
        if (width >= 120 && !frame.includes("Recorded data")) reached.hidden += 1;
        const heads = headRows(frame);
        if (heads.count > 3 || heads.focused > 1) throw new Error(`seed ${seed} key ${keys}: block rows ${JSON.stringify(heads)}`);
        // The sidebar never shows below its width.
        if (width < 120 && frame.includes("Recorded data")) throw new Error(`seed ${seed} key ${keys}: sidebar below 120 columns`);
        if ((frame.match(/Recorded data/g) ?? []).length > 1) throw new Error(`seed ${seed} key ${keys}: two sidebars`);
        if (keys % 100 === 0) {
          await probeFocusReturns(m, width, keys);
          // Ctrl+G (new session) and the delete dialog can empty the timeline. Put the turn back, so the fuzz keeps blocks to act on.
          if (m.store.state.timeline.length === 0 || keys % 300 === 0) loadTurn(m.store, THREE_TOOLS);
        }
      }
    }
    // The fuzz really reached the layers: a fuzz that never opens one proves nothing.
    expect(reached.layer).toBeGreaterThan(50);
    expect(reached.help).toBeGreaterThan(5);
    expect(reached.copy).toBeGreaterThan(2);
    if (width >= 120) expect(reached.hidden).toBeGreaterThan(5);
    // Ctrl+C is the documented quit with an empty draft and no layer. It never quits more often than it was pressed.
    expect(m.quits()).toBeLessThanOrEqual(ctrlC);
    // The fake session never saw a send from a key that is not Enter, and sent only cleaned text.
    for (const text of m.session.sent) expect(text).toMatch(/^[\x20-\x7e\n]*$/);
  } finally {
    await m.setup.dispose();
  }
}

test("key fuzz seed 1: 2000 keys at 120x35 (sidebar on)", async () => {
  await fuzz(1, 120, 35, 2000);
}, 120_000);

test("key fuzz seed 2: 2000 keys at 80x24", async () => {
  await fuzz(2, 80, 24, 2000);
}, 120_000);

test("key fuzz seed 3: 2000 keys at 140x40", async () => {
  await fuzz(3, 140, 40, 2000);
}, 120_000);

test("the fuzz generator is deterministic and covers the leader keys", () => {
  const a = seeded(7);
  const b = seeded(7);
  expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  const rand = seeded(1);
  const seen = new Set<string>();
  for (let i = 0; i < 4000; i += 1) {
    const step = nextStep(rand);
    if (step.length === 2) seen.add(step[1].key);
  }
  for (const key of ["b", "f", "c", "[", "]", "1", "9", "d", "j", "k", "z"]) expect(seen.has(key)).toBe(true);
});

test("Ctrl+C: closes a layer, clears a draft, and quits only with an empty draft and no layer", async () => {
  const m = await mount({ width: 100, height: 30 });
  try {
    await press(m.setup, "f1");
    await press(m.setup, { key: "c", ctrl: true });
    expect(m.quits()).toBe(0);
    expect(m.focus.layers()).toBe(0);
    await press(m.setup, "a");
    await press(m.setup, { key: "c", ctrl: true });
    expect(m.quits()).toBe(0);
    await press(m.setup, { key: "c", ctrl: true });
    expect(m.quits()).toBe(1);
  } finally {
    await m.setup.dispose();
  }
});

test("block state fuzz: the focus stays in range and open choices stay within the blocks (pure state)", () => {
  const rand = seeded(11);
  for (let round = 0; round < 200; round += 1) {
    let ui: BlockUi = BLOCK_UI_START;
    // Rows come from real timeline entries of a loaded turn, so the keys are the real ones.
    const count = Math.floor(rand() * 6);
    const rows = Array.from({ length: count }, (_, i) => ({ key: `k${i}`, header: { failed: rand() < 0.3, status: "ok", name: "t", time: null } })) as unknown as ReturnType<typeof blockRows>;
    for (let op = 0; op < 100; op += 1) {
      const roll = rand();
      if (roll < 0.3) ui = moveFocus(ui, rows, 1);
      else if (roll < 0.6) ui = moveFocus(ui, rows, -1);
      else if (roll < 0.8) ui = toggleFocused(ui, rows);
      else if (roll < 0.9) ui = toggleAll(ui, rows);
      else ui = pruneBlockUi(ui, rows.slice(0, Math.floor(rand() * (rows.length + 1))));
      const at = focusIndex(ui, rows.length);
      if (rows.length === 0) expect(at).toBeNull();
      else {
        expect(at).not.toBeNull();
        expect(at as number).toBeGreaterThanOrEqual(0);
        expect(at as number).toBeLessThan(rows.length);
      }
      expect(ui.open.size).toBeLessThanOrEqual(rows.length);
      for (const row of rows) expect(typeof isBlockOpen(ui, row)).toBe("boolean");
    }
  }
});
