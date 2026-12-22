// The focus stack, and the App gate: while a layer is open, typing, paste and Escape do not reach the composer.
import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createConsoleStore, type Api } from "console-client-core";
import { App } from "../app";
import type { ConsoleSession } from "../session";
import { createFocusStack } from "./focus";

test("only the top layer is top, and closing it returns focus to the layer below", () => {
  const stack = createFocusStack();
  expect(stack.isOpen()).toBe(false);
  const first = stack.open();
  const second = stack.open();
  expect(first).not.toBe(second);
  expect(stack.isOpen()).toBe(true);
  expect(stack.isTop(first)).toBe(false);
  expect(stack.isTop(second)).toBe(true);
  stack.close(second);
  expect(stack.isTop(first)).toBe(true);
  stack.close(first);
  expect(stack.isOpen()).toBe(false);
});

test("closing a layer under the top keeps the top", () => {
  const stack = createFocusStack();
  const first = stack.open();
  const second = stack.open();
  stack.close(first);
  expect(stack.isTop(second)).toBe(true);
  expect(stack.isOpen()).toBe(true);
});

test("closing an unknown or closed layer does nothing", () => {
  const stack = createFocusStack();
  const layer = stack.open();
  stack.close(999);
  expect(stack.isTop(layer)).toBe(true);
  stack.close(layer);
  stack.close(layer);
  expect(stack.isOpen()).toBe(false);
});

function fakeSession() {
  const sent: string[] = [];
  const fake = {
    running: false,
    cancels: 0,
    sent,
    async send(text: string, onAccept?: () => void) {
      sent.push(text);
      onAccept?.();
    },
    async cancel() {
      fake.cancels += 1;
    },
    setModel() {},
  };
  return fake;
}

async function mount(focus = createFocusStack()) {
  const session = fakeSession();
  const store = createConsoleStore();
  const setup = await testRender(
    () => <App session={session as ConsoleSession} store={store} api={{} as Api} onQuit={() => {}} focus={focus} />,
    { width: 80, height: 24, exitOnCtrlC: false },
  );
  return { setup, session, focus };
}

async function frameOf(setup: Awaited<ReturnType<typeof mount>>["setup"]): Promise<string> {
  await setup.renderOnce();
  return setup.captureCharFrame();
}

test("while a layer is open, typing does not reach the draft", async () => {
  const { setup, focus } = await mount();
  try {
    focus.open();
    await setup.mockInput.typeText("abc");
    expect(await frameOf(setup)).toContain("> |");
  } finally {
    await setup.dispose();
  }
});

test("while a layer is open, a paste does not reach the draft", async () => {
  const { setup, focus } = await mount();
  try {
    focus.open();
    await setup.mockInput.pasteBracketedText("pasted");
    expect(await frameOf(setup)).toContain("> |");
  } finally {
    await setup.dispose();
  }
});

test("while a layer is open, Enter does not send and Escape does not cancel", async () => {
  const { setup, session, focus } = await mount();
  try {
    await setup.mockInput.typeText("hi");
    focus.open();
    setup.mockInput.pressEnter();
    await setup.mockInput.pressKeys(["\u001B"]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await setup.renderOnce();
    expect(session.sent).toEqual([]);
    expect(session.cancels).toBe(0);
  } finally {
    await setup.dispose();
  }
});

test("after the layer closes, typing reaches the draft again", async () => {
  const { setup, focus } = await mount();
  try {
    const layer = focus.open();
    await setup.mockInput.typeText("abc");
    focus.close(layer);
    await setup.mockInput.typeText("def");
    expect(await frameOf(setup)).toContain("> def|");
  } finally {
    await setup.dispose();
  }
});
