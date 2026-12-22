// The tab bar and the tab screen of the web console (card 21.20k, slice C; ADR 0040 D2). The bar is a tablist of
// tabs: aria-selected marks the shown tab, and only that tab is in the Tab order (roving tabindex). Left, Right,
// Home and End move the focus along the live tabs. Enter or Space selects a tab (a button click). A background
// tab shows its status as text: [run], [err] or [done] (tabLabel). Each tab has a close button. A running tab
// asks first, with No as the default (ConfirmDialog).
// The ChatView is made again on each tab switch (the Show is keyed by the tab). So the view reads the store and
// the session of its own tab, and the composer starts with no busy state of another tab.
// The keyboard cases for the Playwright spec (e2e/tabs.spec.ts): the roles, the selected state, the arrows,
// Home and End, Enter on a tab, the close confirm, and the tab limit.
import { For, Show } from "solid-js";
import { tabLabel } from "console-client-core";
import { ChatView } from "./app";
import type { ChatState } from "./chat-state";
import { ConfirmDialog } from "./dialog";
import { SafeText } from "./safe";
import { askClose, CLOSE_TAB_BODY, CLOSE_TAB_TITLE, newTab } from "./tabs-logic";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const BUTTON = `rounded border px-2 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`;

/** The tab bar. The tabs come from the tab set, so each change of the set shows at once. */
function TabBar(props: { chat: ChatState }) {
  // The focus moves along the tabs that are live at the key press, so a tab that was closed is not used.
  function onKeyDown(event: KeyboardEvent) {
    const bar = event.currentTarget;
    const list = bar instanceof HTMLElement ? Array.from(bar.querySelectorAll<HTMLElement>('[role="tab"]')) : [];
    const at = list.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    let to = -1;
    if (event.key === "ArrowRight") to = (at + 1) % list.length;
    else if (event.key === "ArrowLeft") to = (at - 1 + list.length) % list.length;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = list.length - 1;
    if (to < 0) return;
    event.preventDefault();
    list[to].focus();
  }

  // The close buttons stay out of the tablist: a button inside a tablist fails the axe check
  // aria-required-children. Each close button follows the tab row, in the same order.
  return (
    <div class="flex flex-wrap items-center gap-2">
      <div role="tablist" aria-label="Tabs" class="flex flex-wrap items-center gap-2" onKeyDown={onKeyDown}>
        <For each={props.chat.tabs.tabs()}>
          {/* scan-ok: the child maps each open tab to a tab button; the titles are shown by SafeText */}
          {(tab, index) => {
            const shown = () => index() === props.chat.tabs.activeIndex();
            return (
              <button
                type="button"
                role="tab"
                aria-selected={shown()}
                tabIndex={shown() ? 0 : -1}
                class={`${BUTTON} ${shown() ? "font-semibold" : ""}`}
                onClick={() => props.chat.tabs.select(index())}
              >
                <SafeText value={`${index() + 1} ${tabLabel(tab, !shown())}`} />
              </button>
            );
          }}
        </For>
      </div>
      <div role="group" aria-label="Close a tab" class="flex flex-wrap items-center gap-2">
        <For each={props.chat.tabs.tabs()}>
          {/* scan-ok: the child maps each open tab to its close button; the number is shown by SafeText */}
          {(tab, index) => (
            <button type="button" class={BUTTON} onClick={() => askClose(props.chat, tab.id)}>
              <SafeText value={`Close ${index() + 1}`} />
            </button>
          )}
        </For>
      </div>
      <button type="button" class={BUTTON} onClick={() => newTab(props.chat)}>
        New tab
      </button>
    </div>
  );
}

/**
 * The tab screen: the tab bar, the shown tab's view, and the close confirm. The view is keyed by the shown tab,
 * so a switch makes it again with that tab's store and session.
 */
export function TabScreen(props: { chat: ChatState }) {
  return (
    <div class="flex h-full flex-col">
      <TabBar chat={props.chat} />
      <Show when={props.chat.tabs.active()} keyed>
        {/* scan-ok: the child is the view of the shown tab, made again on each switch (keyed) */}
        {(_tab) => <ChatView chat={props.chat} />}
      </Show>
      <ConfirmDialog
        open={props.chat.closing() !== null}
        heading={CLOSE_TAB_TITLE}
        body={CLOSE_TAB_BODY}
        onConfirm={() => {
          const id = props.chat.closing();
          props.chat.setClosing(null);
          if (id !== null) void props.chat.tabs.confirmClose(id);
        }}
        onCancel={() => props.chat.setClosing(null)}
      />
    </div>
  );
}
