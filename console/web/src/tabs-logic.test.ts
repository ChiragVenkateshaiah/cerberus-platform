// The tab rules of the web console (card 21.20k, slice C). The chat state is made with a fake fetch that
// answers nothing useful: no request is expected from these tests.
import { expect, test } from "bun:test";
import { createApi, TAB_LIMIT_TEXT, type FetchLike } from "console-client-core";
import { createChatState } from "./chat-state";
import { jumpNumber, NO_SUCH_TAB_TEXT, runTabChord, runTabCommand, tabArgument, TAB_USAGE_TEXT } from "./tabs-logic";

const BASE = "http://127.0.0.1:8765";
const TOKEN = "t".repeat(64);

function makeChat() {
  const fetchFn: FetchLike = async () => new Response("{}", { status: 500 });
  const api = createApi({ baseUrl: BASE, token: TOKEN, fetch: fetchFn });
  return createChatState(api, { sleep: async () => {}, retryDelayMs: 0 });
}

test("the /tab argument is new, close or a number; anything else is the usage", () => {
  expect(tabArgument("new")).toEqual({ kind: "new" });
  expect(tabArgument("close")).toEqual({ kind: "close" });
  expect(tabArgument("3")).toEqual({ kind: "jump", number: 3 });
  expect(tabArgument("")).toEqual({ kind: "usage" });
  expect(tabArgument("3x")).toEqual({ kind: "usage" });
  expect(tabArgument("1.5")).toEqual({ kind: "usage" });
});

test("Alt+digit jumps only for Digit1 to Digit8; every other code is 0", () => {
  expect(jumpNumber("Digit1")).toBe(1);
  expect(jumpNumber("Digit8")).toBe(8);
  expect(jumpNumber("Digit9")).toBe(0);
  expect(jumpNumber("Digit0")).toBe(0);
  expect(jumpNumber("Numpad1")).toBe(0);
  expect(jumpNumber("KeyT")).toBe(0);
});

test("/tab new opens a tab, and the ninth tab shows the fixed limit notice", () => {
  const chat = makeChat();
  for (let i = 0; i < 7; i += 1) runTabCommand(chat, "new");
  expect(chat.tabs.tabs()).toHaveLength(8);
  runTabCommand(chat, "new");
  expect(chat.tabs.tabs()).toHaveLength(8);
  expect(chat.store.state.errors.at(-1)?.text).toBe(TAB_LIMIT_TEXT);
  expect(TAB_LIMIT_TEXT).toBe("Tab limit reached (8)");
});

test("/tab with a number out of range and a bad argument change nothing and show the notice", () => {
  const chat = makeChat();
  runTabCommand(chat, "new");
  runTabCommand(chat, "9");
  expect(chat.store.state.errors.at(-1)?.text).toBe(NO_SUCH_TAB_TEXT);
  expect(chat.tabs.activeIndex()).toBe(1);
  runTabCommand(chat, "x");
  expect(chat.store.state.errors.at(-1)?.text).toBe(TAB_USAGE_TEXT);
  runTabCommand(chat, "1");
  expect(chat.tabs.activeIndex()).toBe(0);
});

test("/tab close on a tab that does not run closes it at once, and no confirm is asked", () => {
  const chat = makeChat();
  runTabCommand(chat, "new");
  runTabCommand(chat, "close");
  expect(chat.tabs.tabs()).toHaveLength(1);
  expect(chat.closing()).toBeNull();
});

test("the tab chords move next and previous, and wrap at both ends", () => {
  const chat = makeChat();
  runTabCommand(chat, "new");
  runTabCommand(chat, "new");
  expect(chat.tabs.activeIndex()).toBe(2);
  runTabChord(chat, "tabNext");
  expect(chat.tabs.activeIndex()).toBe(0);
  runTabChord(chat, "tabPrev");
  expect(chat.tabs.activeIndex()).toBe(2);
  runTabChord(chat, "help");
  expect(chat.tabs.activeIndex()).toBe(2);
});

test("a command runs in the tab that is shown after a switch (card 21.20k)", () => {
  const chat = makeChat();
  expect(chat.tabs.open()).toBeNull();
  chat.commands.notice("in tab two");
  expect(chat.store.state.errors.at(-1)?.text).toBe("in tab two");
  chat.tabs.select(0);
  expect(chat.store.state.errors).toEqual([]);
  expect(chat.tabs.tabs()[1].store.state.errors.at(-1)?.text).toBe("in tab two");
});
