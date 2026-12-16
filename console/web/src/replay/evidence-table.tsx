// The evidence table of one tool result (ADR 0040 D2; ported from the React evidence table). `hit` marks the cited
// row and column. Every cell is SafeText. The first column cells are row headers, and the column heads carry scope.
// Browser cases: e2e/replay.spec.ts.
import { For, Show } from "solid-js";

import { cellText, columnsOf, fmtText, isObject, rowsOf, stepLabel, type Step } from "../lib/replay";
import { SafeText } from "../safe";

export type Hit = { index: number; col: string } | null;

const NO_ROWS = "No rows were recorded for this tool call.";
const HEAD = "border-b border-gray-300 bg-gray-100 px-2.5 py-1.5 font-semibold dark:border-gray-700 dark:bg-gray-800";
const CELL = "border-b border-gray-300 px-2.5 py-1.5 font-normal tabular-nums dark:border-gray-700";
const HIT_CELL = "bg-amber-200 font-bold text-gray-900 underline";

export function EvidenceTable(props: { step: Step; hit: Hit }) {
  const rows = rowsOf(props.step);
  const cols = columnsOf(rows);
  const label = stepLabel(props.step);
  // Each row keeps its index in the step, so the hit index means the same row. Rows that are not objects are skipped.
  const shown = rows.map((row, index) => ({ row, index })).filter((x) => isObject(x.row));
  return (
    <div data-testid="evidence">
      <h3 id="evidence-title" class="font-semibold">
        <SafeText value={`${label} ${fmtText(props.step.tool)}`} />
      </h3>
      <p class="text-sm text-gray-700 dark:text-gray-300">
        <SafeText value={`Arguments: ${fmtText(props.step.args_summary)}`} />
      </p>
      <Show when={cols.length > 0} fallback={<p class="mt-2 text-sm text-gray-700 dark:text-gray-300"><SafeText value={NO_ROWS} /></p>}>
        <p id="evidence-rows" class="sr-only">
          <SafeText value={`Rows of tool result ${label}`} />
        </p>
        <div role="region" aria-labelledby="evidence-rows" tabIndex={0} class="mt-3 overflow-x-auto rounded-lg border border-gray-300 dark:border-gray-700">
          <table class="w-full border-collapse text-left text-sm">
            <caption class="sr-only">
              <SafeText value={`Rows returned by ${label}.`} />
            </caption>
            <thead>
              <tr>
                {/* scan-ok: the child is a function of one column; its text goes through SafeText */}
                <For each={cols}>{(col) => <th scope="col" class={`${HEAD} whitespace-nowrap ${props.hit?.col === col ? "underline" : ""}`}><SafeText value={col} /></th>}</For>
              </tr>
            </thead>
            <tbody>
              {/* scan-ok: the child is a function of one row; its text goes through SafeText */}
              <For each={shown}>{(item) => <TableRow row={item.row} index={item.index} cols={cols} hit={props.hit} />}</For>
            </tbody>
          </table>
        </div>
      </Show>
    </div>
  );
}

function TableRow(props: { row: unknown; index: number; cols: string[]; hit: Hit }) {
  const onRow = () => props.hit?.index === props.index;
  return (
    <tr class={onRow() ? "bg-amber-100 dark:bg-amber-950" : "odd:bg-gray-50 dark:odd:bg-gray-800"}>
      {/* scan-ok: the child is a function of one column; its text goes through SafeText */}
      <For each={props.cols}>{(col, i) => <Cell row={props.row} col={col} first={i() === 0} lit={onRow() && props.hit?.col === col} />}</For>
    </tr>
  );
}

function Cell(props: { row: unknown; col: string; first: boolean; lit: boolean }) {
  const value = () => (isObject(props.row) ? cellText(props.row[props.col]) : "");
  return (
    <Show when={props.first} fallback={<td class={`${CELL} ${props.lit ? HIT_CELL : ""}`}><SafeText value={value()} /></td>}>
      <th scope="row" class={`${CELL} ${props.lit ? HIT_CELL : ""}`}>
        <SafeText value={value()} />
      </th>
    </Show>
  );
}
