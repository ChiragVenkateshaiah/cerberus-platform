// The timeline (ADR 0040 D2): our own log of the session. Each block shows its text through SafeText.
// It follows the newest block while the view is at the end. A user scroll up stops the follow.
// The log is not a live region (aria-live off): one status line announces the turn instead.
import { createEffect, For, Match, Switch } from "solid-js";
import { type ConsoleState, MAX_MESSAGE_BYTES, type TimelineEntry } from "console-client-core";
import { SafeText } from "./safe";

// Source: MAX_ANSWER_CHARS = 4 * MAX_OUTPUT_TOKENS (1024) in console/cerberus_investigator/loop.py.
const MAX_ANSWER_CHARS = 4 * 1024;
// Source: MAX_TOOL_BYTES = 16 * 1024 in console/cerberus_investigator/loop.py.
const MAX_TOOL_CHARS = 16 * 1024;
// A text of n characters has at most n + 1 lines, so these line limits never cut a full text.
const ANSWER_LINES = MAX_ANSWER_CHARS + 1;
const TOOL_LINES = MAX_TOOL_CHARS + 1;
const MESSAGE_LINES = MAX_MESSAGE_BYTES + 1;
// Within this many pixels of the bottom, the view counts as at the end.
const AT_END_PX = 16;

const BLOCK = "border-l-4 pl-3";

function argumentsText(entry: TimelineEntry): string {
  return Object.entries(entry.arguments ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
}

function Block(props: { entry: TimelineEntry }) {
  const e = () => props.entry;
  return (
    <Switch fallback={null}>
      <Match when={e().kind === "user"}>
        <div class={`${BLOCK} border-sky-600`}>
          <p class="text-xs font-medium opacity-75">You</p>
          <SafeText value={e().text} maxChars={MAX_MESSAGE_BYTES} maxLines={MESSAGE_LINES} />
        </div>
      </Match>
      <Match when={e().kind === "tool_call"}>
        <div class={`${BLOCK} border-amber-600`}>
          <p class="text-xs font-medium opacity-75">Tool call</p>
          <SafeText value={`tool ${e().name ?? ""} ${argumentsText(e())}`} />
        </div>
      </Match>
      <Match when={e().kind === "tool_result"}>
        <div class={`${BLOCK} ${e().ok ? "border-emerald-600" : "border-red-600"}`}>
          <p class="text-xs font-medium opacity-75">Tool result</p>
          <SafeText
            value={`${e().ok ? "result" : "failed"}: ${e().text}`}
            maxChars={MAX_TOOL_CHARS}
            maxLines={TOOL_LINES}
          />
        </div>
      </Match>
      <Match when={e().kind === "started"}>
        <p class="text-sm opacity-75">
          <SafeText value={`turn ${e().turn} started on ${e().text}`} />
        </p>
      </Match>
      <Match when={e().kind === "context"}>
        <p class="text-sm opacity-75">
          <SafeText value={e().text} />
        </p>
      </Match>
      <Match when={e().kind === "answer"}>
        <div class="whitespace-pre-wrap">
          <SafeText value={e().text} maxChars={MAX_ANSWER_CHARS} maxLines={ANSWER_LINES} />
        </div>
      </Match>
      <Match when={e().kind === "failed"}>
        <p class="font-medium text-red-700 dark:text-red-400">
          <SafeText value={e().text} />
        </p>
      </Match>
    </Switch>
  );
}

// One list item. The text goes through SafeText in Block.
const renderEntry = (entry: TimelineEntry) => (
  <div class="mb-3">
    <Block entry={entry} />
  </div>
);

// The one line a screen reader hears for the turn. Fixed texts only: no block or tool text is announced.
function turnText(status: ConsoleState["session"]["status"]): string {
  if (status === "running") return "turn running";
  if (status === "done") return "answer ready";
  if (status === "failed") return "turn failed";
  return "";
}

export function Timeline(props: { state: ConsoleState }) {
  let box: HTMLDivElement | undefined;
  let atEnd = true;

  function onScroll(): void {
    if (box) atEnd = box.scrollHeight - box.scrollTop - box.clientHeight <= AT_END_PX;
  }

  // Runs after each change of the list. The length alone does not change once the list is full (MAX_TIMELINE),
  // so the key of the last entry is read too. Setting scrollTop is instant, so reduced motion needs no check.
  createEffect(() => {
    void props.state.timeline.length;
    void props.state.timeline.at(-1)?.key;
    if (atEnd && box) box.scrollTop = box.scrollHeight;
  });

  return (
    <>
      {/* scan-ok: turnText returns a fixed text, never server text */}
      <p role="status" class="sr-only">{turnText(props.state.session.status)}</p>
      <div
        ref={(el) => (box = el)}
        role="log"
        aria-live="off"
        aria-label="Timeline"
        tabIndex={0}
        onScroll={onScroll}
        class="min-h-0 flex-1 overflow-y-auto rounded border p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
      >
        {/* scan-ok: the list child is renderEntry, a function; its text goes through SafeText */}
        <For each={props.state.timeline}>{renderEntry}</For>
      </div>
    </>
  );
}
