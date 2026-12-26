// The timeline (ADR 0040 D2): our own log of the session. Each block shows its text through SafeText.
// It follows the newest block while the view is at the end. A user scroll up stops the follow.
// The log is not a live region (aria-live off): one status line announces the turn instead.
// A compaction marker is a polite live region when it is added; the log itself stays aria-live off.
// A tool call and its result form one block (card 21.20d): a header button with aria-expanded, and a body
// that holds the arguments and the result. A failed block opens by default, an ok block folds by default.
import { createEffect, createMemo, For, Match, Show, Switch } from "solid-js";
import { type ConsoleState, MAX_MESSAGE_BYTES, refChipText, type ShownRef, type TimelineEntry, toolHeader, toolPairs } from "console-client-core";
import { SafeText } from "./safe";
import { type ToolView } from "./tool-view";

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
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

function argumentsText(entry: TimelineEntry): string {
  return Object.entries(entry.arguments ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
}

/**
 * One tool block: a call, its result, or a result that stands alone. Every text goes through SafeText. A call with
 * no kept arguments (an imported call: the export file has none) shows no arguments line.
 */
function ToolBlock(props: {
  call?: TimelineEntry;
  result: () => TimelineEntry | undefined;
  view: ToolView;
  viewKey: string;
  id: string;
}) {
  const header = () => toolHeader(props.call, props.result());
  const open = () => props.view.isOpen(props.viewKey, header().failed);
  // One line of text: "Tool NAME ok seen in 12 ms". The name is cut in client-core; SafeText shows it as text.
  const line = () => [`Tool ${header().name} ${header().status}`, header().time].filter((part) => part !== undefined).join(" ");
  return (
    <div class={`${BLOCK} ${header().failed ? "border-red-600" : "border-amber-600"}`}>
      <button
        type="button"
        aria-expanded={open()}
        aria-controls={props.id}
        onClick={() => props.view.toggle(props.viewKey, header().failed)}
        class={`block w-full min-w-0 rounded py-1 text-left text-sm ${FOCUS}`}
      >
        <SafeText value={line()} maxLines={1} />
      </button>
      <div id={props.id} hidden={!open()} class="space-y-1 pt-1 text-sm">
        <Show when={props.call?.arguments !== undefined && props.call}>
          {/* scan-ok: the child is a function of the call; its text goes through SafeText */}
          {(call) => (
            <SafeText value={`arguments: ${argumentsText(call())}`} maxChars={MAX_TOOL_CHARS} maxLines={TOOL_LINES} />
          )}
        </Show>
        <Show when={props.result()} fallback={<p class="opacity-75">no result yet</p>}>
          {/* scan-ok: the child is a function of the result; its text goes through SafeText */}
          {(result) => (
            <SafeText
              value={`${result().ok ? "result" : "failed"}: ${result().text}`}
              maxChars={MAX_TOOL_CHARS}
              maxLines={TOOL_LINES}
            />
          )}
        </Show>
      </div>
    </div>
  );
}

/** The DOM id of a block body. The entry key is "turn:seq", so it is made of letters, digits and dashes. */
const bodyId = (entry: TimelineEntry) => `tool-body-${entry.key.replace(/[^0-9a-zA-Z]/g, "-")}`;

/** The evidence refs of one user turn: a chip and the resolved line of each (card 21.20f). Every text is shown as text. */
function RefLines(props: { refs: ShownRef[] }) {
  return (
    <ul class="mt-1 space-y-1 text-sm" aria-label="Evidence refs">
      <For each={props.refs}>
        {/* scan-ok: the child is the function of one ref; its chip and line go through SafeText */}
        {(ref) => (
          <li class="space-y-1">
            <span class="inline-block rounded border px-1 font-mono text-xs">
              <SafeText value={refChipText(ref.ref) ?? ""} />
            </span>
            <p>
              <SafeText value={ref.line} />
            </p>
          </li>
        )}
      </For>
    </ul>
  );
}

function Block(props: { entry: TimelineEntry }) {
  const e = () => props.entry;
  return (
    <Switch fallback={null}>
      <Match when={e().kind === "user"}>
        <div class={`${BLOCK} border-sky-600`}>
          <p class="text-xs font-medium opacity-75">You</p>
          <SafeText value={e().text} maxChars={MAX_MESSAGE_BYTES} maxLines={MESSAGE_LINES} />
          <Show when={e().refs}>
            {/* scan-ok: the child is the function of the refs of this turn; each text goes through SafeText */}
            {(refs) => <RefLines refs={refs()} />}
          </Show>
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
      <Match when={e().kind === "compaction"}>
        <p role="status" aria-live="polite" class="text-sm opacity-75">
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

// The one line a screen reader hears for the turn. Fixed texts only: no block or tool text is announced.
function turnText(status: ConsoleState["session"]["status"]): string {
  if (status === "running") return "turn running";
  if (status === "done") return "answer ready";
  if (status === "failed") return "turn failed";
  return "";
}

export function Timeline(props: { state: ConsoleState; tools: ToolView }) {
  let box: HTMLDivElement | undefined;
  let atEnd = true;
  // Pairs are rebuilt when the timeline changes. A result stands alone when no call of its id comes before it.
  const pairs = createMemo(() => toolPairs(props.state.timeline));

  // One list item. A call takes its result; a result with no call before it is a block of its own.
  function renderEntry(entry: TimelineEntry) {
    if (entry.kind === "tool_call") {
      return (
        <div class="mb-3">
          <ToolBlock
            call={entry}
            result={() => pairs().resultFor(entry)}
            view={props.tools}
            viewKey={entry.key}
            id={bodyId(entry)}
          />
        </div>
      );
    }
    if (entry.kind === "tool_result") {
      return (
        <Show when={pairs().isStandalone(entry)}>
          <div class="mb-3">
            <ToolBlock
              result={() => entry}
              view={props.tools}
              viewKey={entry.key}
              id={bodyId(entry)}
            />
          </div>
        </Show>
      );
    }
    return (
      <div class="mb-3">
        <Block entry={entry} />
      </div>
    );
  }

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
        <For each={props.state.timeline}>{(entry) => renderEntry(entry)}</For>
      </div>
    </>
  );
}
