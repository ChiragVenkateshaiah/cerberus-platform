// The dialog: focus inside it, Tab and Shift+Tab, Enter, Escape, and focus back to the layer below.
import { expect, test } from "bun:test";
import { createSignal, Show } from "solid-js";
import { testRender, useKeyboard } from "@opentui/solid";
import { Dialog, cycle, type DialogButton } from "./dialog";
import { List } from "./list";
import { createFocusStack, FocusContext, type FocusStack } from "./focus";
import { SafeText } from "../safe";
import { TEXT } from "../colors";

// A stand-in for the composer. Like App, it reads keys only while no layer is open. It is mounted
// first, so it is registered first, as App is.
function Base(props: { focus: FocusStack; keys: string[] }) {
  useKeyboard((key) => {
    if (props.focus.isOpen()) return;
    props.keys.push(key.name);
  });
  return <SafeText value="base screen" fg={TEXT} />;
}

async function mount(buttons?: DialogButton[]) {
  const focus = createFocusStack();
  const keys: string[] = [];
  const [open, setOpen] = createSignal(true);
  const closes = { count: 0 };
  const setup = await testRender(
    () => (
      <FocusContext.Provider value={focus}>
        <Base focus={focus} keys={keys} />
        <Show when={open()}>
          <Dialog
            title="Confirm"
            body="Delete the draft?"
            buttons={buttons}
            onClose={() => {
              closes.count += 1;
              setOpen(false);
            }}
          />
        </Show>
      </FocusContext.Provider>
    ),
    { width: 80, height: 24, exitOnCtrlC: false },
  );
  return { setup, focus, keys, closes };
}

type Setup = Awaited<ReturnType<typeof mount>>["setup"];

async function frameOf(setup: Setup): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

// A lone ESC byte waits for the parser's flush timer, so wait for real time, not render passes.
async function escape(setup: Setup): Promise<void> {
  await setup.mockInput.pressKeys(["\u001B"]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await setup.renderOnce();
}

function twoButtons(presses: string[]): DialogButton[] {
  return [
    { label: "Yes", onPress: () => presses.push("yes") },
    { label: "No", onPress: () => presses.push("no") },
  ];
}

test("the dialog shows its title, body, buttons and hint, with the first button marked", async () => {
  const { setup } = await mount(twoButtons([]));
  try {
    const frame = await frameOf(setup);
    expect(frame).toContain("Confirm");
    expect(frame).toContain("Delete the draft?");
    expect(frame).toContain("> Yes");
    expect(frame).toContain("  No");
    expect(frame).toContain("Tab moves");
  } finally {
    await setup.dispose();
  }
});

test("Tab moves the marker to the next button and wraps to the first", async () => {
  const presses: string[] = [];
  const { setup } = await mount(twoButtons(presses));
  try {
    setup.mockInput.pressTab();
    expect(await frameOf(setup)).toContain("> No");
    setup.mockInput.pressTab();
    expect(await frameOf(setup)).toContain("> Yes");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(presses).toEqual(["yes"]);
  } finally {
    await setup.dispose();
  }
});

test("Shift+Tab moves the marker back and wraps to the last button", async () => {
  const presses: string[] = [];
  const { setup } = await mount(twoButtons(presses));
  try {
    setup.mockInput.pressTab({ shift: true });
    expect(await frameOf(setup)).toContain("> No");
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(presses).toEqual(["no"]);
  } finally {
    await setup.dispose();
  }
});

test("Tab and Enter with no buttons do nothing and do not fail", async () => {
  const { setup, keys, closes } = await mount();
  try {
    setup.mockInput.pressTab();
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(closes.count).toBe(0);
    expect(keys).toEqual([]);
    expect(await frameOf(setup)).toContain("Confirm");
  } finally {
    await setup.dispose();
  }
});

test("typing, Tab and Enter while the dialog is open do not reach the base", async () => {
  const { setup, keys } = await mount(twoButtons([]));
  try {
    await setup.mockInput.typeText("abc");
    setup.mockInput.pressTab();
    setup.mockInput.pressEnter();
    await setup.renderOnce();
    expect(keys).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("Escape closes the dialog, calls onClose and gives the keys back to the base", async () => {
  const { setup, focus, keys, closes } = await mount(twoButtons([]));
  try {
    await escape(setup);
    expect(closes.count).toBe(1);
    expect(focus.isOpen()).toBe(false);
    expect(await frameOf(setup)).not.toContain("Confirm");
    // The Escape that closed the dialog did not reach the base.
    expect(keys).toEqual([]);
    await setup.mockInput.typeText("x");
    await setup.renderOnce();
    expect(keys).toEqual(["x"]);
  } finally {
    await setup.dispose();
  }
});

test("Escape returns focus to the list below the dialog", async () => {
  const focus = createFocusStack();
  const [open, setOpen] = createSignal(false);
  const setup = await testRender(
    () => (
      <FocusContext.Provider value={focus}>
        <List items={["row 0", "row 1"]} />
        <Show when={open()}>
          <Dialog title="Stop" body="Stop the list?" onClose={() => setOpen(false)} />
        </Show>
      </FocusContext.Provider>
    ),
    { width: 80, height: 24, exitOnCtrlC: false },
  );
  try {
    setup.mockInput.pressArrow("down");
    expect(await frameOf(setup)).toContain("> row 1");
    setOpen(true);
    // The list is under the dialog, so an arrow goes to the dialog and not to the list.
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> row 1");
    await escape(setup);
    expect(await frameOf(setup)).not.toContain("Stop");
    setup.mockInput.pressArrow("up");
    expect(await frameOf(setup)).toContain("> row 0");
  } finally {
    await setup.dispose();
  }
});

test("cycle wraps in both directions and gives zero for no items", () => {
  expect(cycle(0, 1, 2)).toBe(1);
  expect(cycle(1, 1, 2)).toBe(0);
  expect(cycle(0, -1, 2)).toBe(1);
  expect(cycle(0, 1, 0)).toBe(0);
});
