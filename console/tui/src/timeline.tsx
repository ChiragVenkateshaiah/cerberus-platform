// The scrolling timeline. It follows the newest entry while the view sits at the bottom. A user
// block and a tool block have a left bar. Every text goes through SafeText.
// A tool call and its result form one block (card 21.20d, ADR 0050 D4). A block shows one head line: the focus
// mark, the fold marker, the glyph and the name, with the time at the right. Its body (the arguments and the
// result) shows only when the block is open. A failed block opens by default and an ok block folds. /tools opens or
// folds every block, leader f folds the focused block, and leader [ and ] move the focus (ADR 0050 D5). The block text
// comes from client-core blocks.ts.
import { createMemo, For, Show } from "solid-js";
import type { JSX } from "@opentui/solid";
import type { ScrollBoxRenderable } from "@opentui/core";
import {
  blockBody,
  blockHead,
  blockRows,
  blockTime,
  DEFAULT_BLOCK_COLUMNS,
  isBlockOpen,
  LINE_CHARS,
  MAX_MESSAGE_BYTES,
  refChipText,
  type BlockLine,
  type BlockRow,
  type BlockUi,
  type ShownRef,
  type TimelineEntry,
} from "console-client-core";
import { SafeText } from "./safe";
import { ACCENT, DIM, ERROR, OK, TEXT } from "./colors";

// The columns a Barred block takes at its left edge: the border and the padding (finding F-7).
const BARRED_COLUMNS = 2;
// Source: MAX_ANSWER_CHARS = 4 * MAX_OUTPUT_TOKENS (1024) in console/cerberus_investigator/loop.py.
const MAX_ANSWER_CHARS = 4 * 1024;
// A text of n characters has at most n + 1 lines, so this line limit never cuts a full answer.
const ANSWER_LINES = MAX_ANSWER_CHARS + 1;

export interface TimelineProps {
  entries: TimelineEntry[];
  scrollRef: (el: ScrollBoxRenderable) => void;
  /** The block state: the open choices, /tools and the focus (ADR 0050 D5). In memory only. */
  blocks: BlockUi;
  /** The key of the focused block, or undefined when the session has no block. */
  focusKey?: string;
  /** The columns of the pane: the screen less the sidebar and the side panel when each one shows. Default: DEFAULT_BLOCK_COLUMNS. */
  paneColumns?: number;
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

/** The colour of a body line. The role comes from client-core; a diff line is ok or error (ADR 0050 D4). */
function lineColour(role: BlockLine["role"]): string {
  if (role === "ok") return OK;
  if (role === "error") return ERROR;
  if (role === "dim") return DIM;
  return TEXT;
}

/** One tool block: the head line always; the body lines only when the block is open. */
function ToolBlock(props: { row: () => BlockRow | undefined; blocks: () => BlockUi; focusKey: () => string | undefined; columns: () => number }) {
  const open = () => {
    const row = props.row();
    return row !== undefined && isBlockOpen(props.blocks(), row);
  };
  const focused = () => {
    const row = props.row();
    return row !== undefined && row.key === props.focusKey();
  };
  const head = () => {
    const row = props.row();
    return row === undefined ? "" : blockHead(row, open(), focused());
  };
  const time = () => {
    const row = props.row();
    return row === undefined ? "" : blockTime(row);
  };
  const colour = () => {
    if (focused()) return ACCENT;
    return props.row()?.header.failed === true ? ERROR : TEXT;
  };
  // The body is built only while the block is open, so a folded block costs one line.
  const body = createMemo<BlockLine[]>(() => {
    const row = props.row();
    return open() && row !== undefined ? blockBody(row, props.columns()) : [];
  });
  return (
    <Barred>
      <box flexDirection="row">
        <box flexGrow={1}>
          <SafeText value={head()} fg={colour()} maxLines={1} maxChars={LINE_CHARS} />
        </box>
        <Show when={time() !== ""}>
          <box>
            <SafeText value={time()} fg={DIM} maxLines={1} maxChars={LINE_CHARS} />
          </box>
        </Show>
      </box>
      <For each={body()}>
        {(line) => <SafeText value={line.text} fg={lineColour(line.role)} maxLines={1} maxChars={LINE_CHARS} />}
      </For>
    </Barred>
  );
}

function Block(props: { entry: TimelineEntry }) {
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

/** Two rows are the same block when their key and their call and result entries are the same objects (P11). */
function sameBlock(a: BlockRow | undefined, b: BlockRow | undefined): boolean {
  if (a === b) return true;
  return a !== undefined && b !== undefined && a.key === b.key && a.call === b.call && a.result === b.result;
}

export function Timeline(props: TimelineProps) {
  // The blocks follow the entries. A result that has a call before it is inside the call's block, so it has no block.
  const byKey = createMemo(() => new Map(blockRows(props.entries).map((row) => [row.key, row])));
  // A table row fills the pane less the Barred edge (finding F-7). Without a pane width, the default columns are used.
  const columns = () => (props.paneColumns === undefined ? DEFAULT_BLOCK_COLUMNS : Math.max(1, props.paneColumns - BARRED_COLUMNS));
  return (
    <scrollbox ref={props.scrollRef} stickyScroll={true} stickyStart="bottom" flexGrow={1}>
      <For each={props.entries}>
        {(entry) => {
          const isTool = entry.kind === "tool_call" || entry.kind === "tool_result";
          // A row memo keeps the old block while it is the same block, so one new event does not re-run every block (P11).
          const row = createMemo<BlockRow | undefined>(() => byKey().get(entry.key), undefined, { equals: sameBlock });
          const visible = createMemo(() => !isTool || row() !== undefined);
          return (
            <Show when={visible()}>
              <box flexDirection="column" marginBottom={1}>
                <Show when={isTool} fallback={<Block entry={entry} />}>
                  <ToolBlock row={row} blocks={() => props.blocks} focusKey={() => props.focusKey} columns={columns} />
                </Show>
              </box>
            </Show>
          );
        }}
      </For>
    </scrollbox>
  );
}
