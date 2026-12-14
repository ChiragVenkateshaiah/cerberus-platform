// The scrolling timeline. It follows the newest entry while the view sits at the bottom. A user
// block and a tool block have a left bar. Every text goes through SafeText.
import { For } from "solid-js";
import type { JSX } from "@opentui/solid";
import type { ScrollBoxRenderable } from "@opentui/core";
import { MAX_MESSAGE_BYTES, type TimelineEntry } from "console-client-core";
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
}

function Barred(props: { children: JSX.Element }) {
  return (
    <box flexDirection="column" border={["left"]} borderColor={ACCENT} paddingLeft={1}>
      {props.children}
    </box>
  );
}

function argumentsText(entry: TimelineEntry): string {
  return Object.entries(entry.arguments ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
}

function Block(props: { entry: TimelineEntry }) {
  const e = props.entry;
  switch (e.kind) {
    case "user":
      return (
        <Barred>
          <SafeText value="You" fg={DIM} />
          <SafeText value={e.text} fg={TEXT} maxChars={MAX_MESSAGE_BYTES} />
        </Barred>
      );
    case "tool_call":
      return (
        <Barred>
          <SafeText value={`tool ${e.name ?? ""} ${argumentsText(e)}`} fg={TEXT} />
        </Barred>
      );
    case "tool_result":
      return (
        <Barred>
          <SafeText
            value={`${e.ok ? "result" : "failed"}: ${e.text}`}
            fg={e.ok ? TEXT : ERROR}
            maxChars={MAX_TOOL_CHARS}
          />
        </Barred>
      );
    case "started":
      return <SafeText value={`turn ${e.turn} started on ${e.text}`} fg={DIM} />;
    case "context":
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
  return (
    <scrollbox ref={props.scrollRef} stickyScroll={true} stickyStart="bottom" flexGrow={1}>
      <For each={props.entries}>
        {(entry) => (
          <box flexDirection="column" marginBottom={1}>
            <Block entry={entry} />
          </box>
        )}
      </For>
    </scrollbox>
  );
}
