// The scrolling timeline. It follows the newest entry while the view sits at the bottom. A user
// block and a tool block have a left bar. Every text goes through SafeText.
// A tool call and its result form one block (card 21.20d): a header line, and a body with the arguments
// and the result. A failed block opens by default and an ok block folds. /tools opens or folds every block.
import { createMemo, For, Show } from "solid-js";
import type { JSX } from "@opentui/solid";
import type { ScrollBoxRenderable } from "@opentui/core";
import { LINE_CHARS, MAX_MESSAGE_BYTES, refChipText, toolHeader, toolPairs, type ShownRef, type TimelineEntry } from "console-client-core";
import { SafeText } from "./safe";
import { ACCENT, DIM, ERROR, TEXT } from "./colors";

// Source: MAX_ANSWER_CHARS = 4 * MAX_OUTPUT_TOKENS (1024) in console/cerberus_investigator/loop.py.
const MAX_ANSWER_CHARS = 4 * 1024;
// A text of n characters has at most n + 1 lines, so this line limit never cuts a full answer.
const ANSWER_LINES = MAX_ANSWER_CHARS + 1;
// Source: MAX_TOOL_BYTES = 16 * 1024 in console/cerberus_investigator/loop.py. The default line limit
// keeps a tool result readable; a cut result ends with "...".
const MAX_TOOL_CHARS = 16 * 1024;

export interface TimelineProps {
  entries: TimelineEntry[];
  scrollRef: (el: ScrollBoxRenderable) => void;
  /** /tools: true opens every tool block, false folds every block, null keeps each block at its default. */
  toolsOpen: boolean | null;
}

function Barred(props: { children: JSX.Element }) {
  return (
    <box flexDirection="column" border={["left"]} borderColor={ACCENT} paddingLeft={1}>
      {props.children}
    </box>
  );
}

/** One evidence ref of a user turn: a chip, then the line the server resolved. Both are text (card 21.20f). */
function RefLine(props: { shown: ShownRef }) {
  const chip = () => refChipText(props.shown.ref);
  return (
    <box flexDirection="column">
      <Show when={chip() !== null}>
        <SafeText value={chip() ?? ""} fg={ACCENT} maxLines={1} />
      </Show>
      <SafeText value={props.shown.line} fg={DIM} maxLines={1} maxChars={LINE_CHARS} />
    </box>
  );
}

function argumentsText(entry: TimelineEntry): string {
  return Object.entries(entry.arguments ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
}

/** One tool block. The header line is always shown; the body only when the block is open. */
function ToolBlock(props: { call?: TimelineEntry; result: () => TimelineEntry | undefined; toolsOpen: () => boolean | null }) {
  const header = () => toolHeader(props.call, props.result());
  const open = () => props.toolsOpen() ?? header().failed;
  const line = () => [`tool ${header().name} ${header().status}`, header().time].filter((part) => part !== undefined).join(", ");
  const argsLine = () => (props.call === undefined ? "" : `arguments: ${argumentsText(props.call)}`);
  const resultLine = () => `${props.result()?.ok === true ? "result" : "failed"}: ${props.result()?.text ?? ""}`;
  return (
    <Barred>
      <SafeText value={line()} fg={header().failed ? ERROR : TEXT} />
      <Show when={open()}>
        <Show when={props.call !== undefined}>
          <SafeText value={argsLine()} fg={DIM} maxChars={MAX_TOOL_CHARS} />
        </Show>
        <Show when={props.result() !== undefined} fallback={<SafeText value="no result yet" fg={DIM} />}>
          <SafeText value={resultLine()} fg={header().failed ? ERROR : TEXT} maxChars={MAX_TOOL_CHARS} />
        </Show>
      </Show>
    </Barred>
  );
}

function Block(props: { entry: TimelineEntry; result?: () => TimelineEntry | undefined; toolsOpen: () => boolean | null }) {
  const e = props.entry;
  switch (e.kind) {
    case "user":
      return (
        <Barred>
          <SafeText value="You" fg={DIM} />
          <SafeText value={e.text} fg={TEXT} maxChars={MAX_MESSAGE_BYTES} />
          <For each={e.refs ?? []}>{(shown) => <RefLine shown={shown} />}</For>
        </Barred>
      );
    case "tool_call":
      return <ToolBlock call={e} result={props.result ?? (() => undefined)} toolsOpen={props.toolsOpen} />;
    case "tool_result":
      return <ToolBlock result={() => e} toolsOpen={props.toolsOpen} />;
    case "started":
      return <SafeText value={`turn ${e.turn} started on ${e.text}`} fg={DIM} />;
    case "context":
    case "compaction":
      return <SafeText value={e.text} fg={DIM} />;
    case "answer":
      return <SafeText value={e.text} fg={TEXT} maxChars={MAX_ANSWER_CHARS} maxLines={ANSWER_LINES} />;
    case "failed":
      return <SafeText value={e.text} fg={ERROR} />;
    default:
      return null;
  }
}

export function Timeline(props: TimelineProps) {
  // The pairs follow the entries. A result that has a call before it is shown inside the call's block.
  const pairs = createMemo(() => toolPairs(props.entries));
  // Per entry memos: a new pairs object makes each memo run again, but a memo that gives the same value stops there.
  // Without them, one new event re-ran every tool block, and each re-cleaned its text (P11).
  const shown = (entry: TimelineEntry) => entry.kind !== "tool_result" || pairs().isStandalone(entry);
  return (
    <scrollbox ref={props.scrollRef} stickyScroll={true} stickyStart="bottom" flexGrow={1}>
      <For each={props.entries}>
        {(entry) => {
          const visible = createMemo(() => shown(entry));
          const result = createMemo(() => pairs().resultFor(entry));
          return (
          <Show when={visible()}>
            <box flexDirection="column" marginBottom={1}>
              <Block
                entry={entry}
                result={result}
                toolsOpen={() => props.toolsOpen}
              />
            </box>
          </Show>
          );
        }}
      </For>
    </scrollbox>
  );
}
