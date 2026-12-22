// One tool call of the replay (ADR 0040 D2; ported from the React tool card). The header is a button with
// aria-expanded and aria-controls; it opens and closes the body. The focus stays on the header when it toggles.
// Browser cases: e2e/replay.spec.ts.
import { createSignal } from "solid-js";

import { fmtInt, fmtText, rowCount, rowsOf, stepLabel, type Step } from "../lib/replay";
import { SafeText } from "../safe";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const BUTTON = `rounded border px-3 py-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`;

export function ToolCard(props: { step: Step; index: number; onShowRows: () => void }) {
  const [open, setOpen] = createSignal(false);
  const bodyId = `tool-body-${props.index}`;
  return (
    <div data-kind="tool" class="rounded-xl border border-gray-300 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
      <button
        type="button"
        aria-expanded={open()}
        aria-controls={bodyId}
        onClick={() => setOpen((v) => !v)}
        class={`flex w-full min-w-0 items-center gap-2.5 rounded-xl px-3.5 py-3 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`}
      >
        <span class="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs font-semibold dark:bg-gray-800">
          <SafeText value={stepLabel(props.step)} />
        </span>
        <span class="font-mono font-medium">
          <SafeText value={fmtText(props.step.tool)} maxLines={1} />
        </span>
        <span class="min-w-0 flex-1 text-gray-700 dark:text-gray-300">
          <SafeText value={fmtText(props.step.args_summary)} maxLines={1} />
        </span>
        <span
          aria-hidden="true"
          class={`mr-1 block size-2 shrink-0 border-b-2 border-r-2 border-gray-700 motion-safe:transition-transform dark:border-gray-300 ${
            open() ? "rotate-45" : "-rotate-45"
          }`}
        />
      </button>
      <div id={bodyId} hidden={!open()} class="space-y-3 border-t border-gray-300 px-3.5 py-3 text-sm dark:border-gray-700">
        <p>
          <SafeText value={`Arguments: ${fmtText(props.step.args_summary)}`} />
        </p>
        <p>
          <SafeText
            value={`Rows returned: ${fmtInt(rowCount(props.step))}. Rows kept in this replay: ${fmtInt(rowsOf(props.step).length)}.`}
          />
        </p>
        <button type="button" class={BUTTON} onClick={() => props.onShowRows()}>
          Show rows in evidence
        </button>
      </div>
    </div>
  );
}
