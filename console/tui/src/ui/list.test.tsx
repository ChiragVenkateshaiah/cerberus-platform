// The list: keys, the selected row marker, scrolling at 80x24, the empty text and safe rows.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { List, keepVisible, EMPTY_TEXT } from "./list";
import { createFocusStack, FocusContext, type FocusStack } from "./focus";

async function mount(items: string[], rows?: number, handlers: { onSelect?: (i: number) => void; onClose?: () => void } = {}) {
  const focus: FocusStack = createFocusStack();
  const setup = await testRender(
    () => (
      <FocusContext.Provider value={focus}>
        <List items={items} rows={rows} onSelect={handlers.onSelect} onClose={handlers.onClose} />
      </FocusContext.Provider>
    ),
    { width: 80, height: 24, exitOnCtrlC: false },
  );
  return { setup, focus };
}

async function frameOf(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

const THREE = ["alpha", "beta", "gamma"];

test("the first row is selected and starts with the marker", async () => {
  const { setup } = await mount(THREE);
  try {
    const frame = await frameOf(setup);
    expect(frame).toContain("> alpha");
    expect(frame).toContain("  beta");
    expect(frame).toContain("  gamma");
  } finally {
    await setup.dispose();
  }
});

test("Down and Up move the marker and stop at both ends", async () => {
  const { setup } = await mount(THREE);
  try {
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> beta");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> gamma");
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> beta");
    setup.mockInput.pressArrow("up");
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> alpha");
  } finally {
    await setup.dispose();
  }
});

test("Home and End jump to the first and the last row", async () => {
  const { setup } = await mount(THREE);
  try {
    setup.mockInput.pressKey("END");
    expect(await frameOf(setup)).toContain("> gamma");
    setup.mockInput.pressKey("HOME");
    expect(await frameOf(setup)).toContain("> alpha");
  } finally {
    await setup.dispose();
  }
});

test("Enter calls onSelect with the selected index", async () => {
  const picked: number[] = [];
  const { setup } = await mount(THREE, undefined, { onSelect: (i) => picked.push(i) });
  try {
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(picked).toEqual([1]);
  } finally {
    await setup.dispose();
  }
});

test("keypad Enter calls onSelect like Enter", async () => {
  const picked: number[] = [];
  const { setup } = await mount(THREE, undefined, { onSelect: (i) => picked.push(i) });
  try {
    setup.mockInput.pressArrow("down");
    await setup.mockInput.pressKeys(["\u001B[57414u"]);
    await setup.waitFor(() => picked.length === 1);
    expect(picked).toEqual([1]);
  } finally {
    await setup.dispose();
  }
});

test("at 80x24 a long row is cut to one screen line with ..., and keeps its marker", async () => {
  const items = Array.from({ length: 4 }, (_, i) => `row ${i} ${"word ".repeat(60)}`);
  const { setup } = await mount(items);
  try {
    const lines = (await frameOf(setup)).split("\n");
    const rows = lines.filter((line) => line.includes("row "));
    expect(rows.length).toBe(4);
    for (const line of rows) {
      expect(line.trimEnd().length).toBeLessThanOrEqual(80);
      expect(line.trimEnd().endsWith("...")).toBe(true);
    }
    expect(rows[0]).toContain("> row 0 word");
    expect(rows[1]).toContain("  row 1 word");
  } finally {
    await setup.dispose();
  }
});

test("Escape calls onClose and closes the layer", async () => {
  let closed = 0;
  const { setup, focus } = await mount(THREE, undefined, { onClose: () => (closed += 1) });
  try {
    expect(focus.isOpen()).toBe(true);
    await escape(setup);
    expect(closed).toBe(1);
    expect(focus.isOpen()).toBe(false);
  } finally {
    await setup.dispose();
  }
});

test("an empty list shows the fixed text and Enter selects nothing", async () => {
  const picked: number[] = [];
  const { setup } = await mount([], undefined, { onSelect: (i) => picked.push(i) });
  try {
    expect(await frameOf(setup)).toContain(EMPTY_TEXT);
    setup.mockInput.pressEnter();
    setup.mockInput.pressArrow("down");
    await setup.renderOnce();
    expect(picked).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("at 80x24 the selected row stays on screen when it is far down", async () => {
  const items = Array.from({ length: 30 }, (_, i) => `row ${String(i).padStart(2, "0")}`);
  const { setup } = await mount(items);
  try {
    expect(await frameOf(setup)).toContain("row 00");
    setup.mockInput.pressKey("END");
    const end = await frameOf(setup);
    expect(end).toContain("> row 29");
    expect(end).not.toContain("row 00");
    setup.mockInput.pressKey("HOME");
    const home = await frameOf(setup);
    expect(home).toContain("> row 00");
    expect(home).not.toContain("row 29");
  } finally {
    await setup.dispose();
  }
});

test("a row holds data text: ESC is cleaned before it is drawn", async () => {
  const { setup } = await mount(["a\u001Bb"]);
  try {
    const frame = await frameOf(setup);
    expect(frame).toContain("> a?b");
    expect(frame).not.toContain("\u001B");
  } finally {
    await setup.dispose();
  }
});

test("keepVisible moves the top only as far as the selected row needs", () => {
  expect(keepVisible(0, 3, 10)).toBe(0);
  expect(keepVisible(0, 12, 10)).toBe(3);
  expect(keepVisible(5, 2, 10)).toBe(2);
  expect(keepVisible(5, 9, 10)).toBe(5);
});
