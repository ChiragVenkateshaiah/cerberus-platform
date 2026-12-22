// The tab rules of the web console (card 21.20k, slice C). No JSX here, so bun test runs them. The texts are the
// same as the terminal client (console/tui/src/app.tsx). The chords are the web defaults only (DEFAULT_KEYMAP).
import type { KeyAction } from "console-client-core";
import type { ChatState } from "./chat-state";

export const TAB_USAGE_TEXT = "Use /tab new, /tab close or /tab <n>.";
export const NO_SUCH_TAB_TEXT = "No tab has that number.";
export const CLOSE_TAB_TITLE = "Close this tab?";
export const CLOSE_TAB_BODY = "The turn in this tab is running. Closing the tab cancels it.";

/** What the /tab argument asks for. */
export type TabArgument = { kind: "new" } | { kind: "close" } | { kind: "jump"; number: number } | { kind: "usage" };

/** The meaning of the argument of /tab: "new", "close" or a number. Anything else is the usage text. */
export function tabArgument(arg: string): TabArgument {
  if (arg === "new") return { kind: "new" };
  if (arg === "close") return { kind: "close" };
  if (/^[0-9]+$/.test(arg)) return { kind: "jump", number: Number(arg) };
  return { kind: "usage" };
}

/** The tab number of an Alt+digit chord (Digit1 to Digit8), or 0 for another key. The Alt check is the caller's. */
export function jumpNumber(code: string): number {
  const match = /^Digit([1-8])$/.exec(code);
  return match === null ? 0 : Number(match[1]);
}

/** Open a new empty tab and show it. A refused tab shows the limit notice in the shown tab. */
export function newTab(chat: ChatState): void {
  const refused = chat.tabs.open();
  if (refused !== null) chat.commands.notice(refused);
}

/** Close a tab by id. A running tab is not closed: the close confirm asks first, and No is the default. */
export function askClose(chat: ChatState, id: number): void {
  if (chat.tabs.close(id) === "confirm") chat.setClosing(id);
}

/** Show the tab with this number, counted from 1. Other numbers show a notice. */
export function jumpTo(chat: ChatState, number: number): void {
  if (number >= 1 && number <= chat.tabs.tabs().length) chat.tabs.select(number - 1);
  else chat.commands.notice(NO_SUCH_TAB_TEXT);
}

/** The /tab command. */
export function runTabCommand(chat: ChatState, arg: string): void {
  const parsed = tabArgument(arg);
  if (parsed.kind === "new") newTab(chat);
  else if (parsed.kind === "close") askClose(chat, chat.tabs.active().id);
  else if (parsed.kind === "jump") jumpTo(chat, parsed.number);
  else chat.commands.notice(TAB_USAGE_TEXT);
}

/** The tab chords: Alt+T new, Alt+W close, Alt+N next, Alt+P previous. Other actions are not tab actions. */
export function runTabChord(chat: ChatState, action: KeyAction): void {
  if (action === "tabNew") newTab(chat);
  else if (action === "tabClose") askClose(chat, chat.tabs.active().id);
  else if (action === "tabNext") chat.tabs.next();
  else if (action === "tabPrev") chat.tabs.prev();
}

/** Move the focus to the shown tab of the tab bar. The bar keeps the focus on that tab (card 21.20k). */
export function focusShownTab(): void {
  document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
}
