// The hero of the Replay screen with no window open (ADR 0036 D8, ported from the React hero). One short hero and one
// button. The step cards and the figures are fixed text; only the window count comes from the loaded list.
// Browser cases: e2e/replay.spec.ts.
import { For } from "solid-js";

import { SafeText } from "../safe";
import { Badge } from "../ui";

const BUTTON = "rounded border px-4 py-2 font-semibold hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";

// Each entry is [title, text].
const STEPS: [string, string][] = [
  ["A question", "The investigator is asked to review one window of recorded traffic."],
  ["Tool calls", "Each step reads a table. You see the call and the rows it returned."],
  ["A checked answer", "Every number in the answer links to the row that holds it, or says it has no evidence."],
];

export function Hero(props: { disabled: boolean; count: number | null; onStart: () => void }) {
  return (
    <section aria-labelledby="hero-title" class="overflow-hidden rounded-2xl border border-gray-300 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
      <div class="space-y-5 p-6">
        <Badge tone="neutral">
          <SafeText value="Synthetic data, recorded" />
        </Badge>
        <h2 id="hero-title" class="text-2xl font-semibold">
          Watch an incident investigation, step by step
        </h2>
        <p class="max-w-prose text-base text-gray-700 dark:text-gray-300">
          Each replay shows the question, every tool call and the answer, and checks each number in the answer against
          the tool results. The windows are frozen, synthetic and (fictional). No model is called.
        </p>
        <div class="flex flex-wrap items-center gap-x-5 gap-y-3">
          <button type="button" class={BUTTON} disabled={props.disabled} onClick={() => props.onStart()}>
            Replay an incident
          </button>
          <p class="text-sm text-gray-700 dark:text-gray-300">Runs on your computer with recorded, synthetic data.</p>
        </div>
      </div>
      <ol aria-label="How a replay reads" class="grid gap-3 px-6 pb-6">
        {/* scan-ok: the child is a function of one step card; its text goes through SafeText */}
        <For each={STEPS}>{(step, i) => <Step name={step[0]} detail={step[1]} n={i() + 1} />}</For>
      </ol>
      <dl class="grid grid-cols-1 divide-y divide-gray-300 border-t border-gray-300 sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-gray-700 dark:border-gray-700">
        <Figure value={props.count === null ? "-" : String(props.count)} label="frozen incident windows" />
        <Figure value="0" label="model calls during a replay" />
        <Figure value="Every" label="number in an answer is checked" />
      </dl>
    </section>
  );
}

function Step(props: { name: string; detail: string; n: number }) {
  return (
    <li class="flex gap-4 rounded-xl border border-gray-300 p-4 dark:border-gray-700">
      <span aria-hidden="true" class="flex size-9 shrink-0 items-center justify-center rounded-full border border-gray-500 text-sm font-semibold">
        <SafeText value={String(props.n)} />
      </span>
      <div class="min-w-0">
        <p class="font-semibold">
          <SafeText value={props.name} />
        </p>
        <p class="text-sm text-gray-700 dark:text-gray-300">
          <SafeText value={props.detail} />
        </p>
      </div>
    </li>
  );
}

function Figure(props: { value: string; label: string }) {
  return (
    <div class="flex flex-col px-6 py-4 text-center sm:py-5">
      <dt class="order-2 text-sm text-gray-700 dark:text-gray-300">
        <SafeText value={props.label} />
      </dt>
      <dd class="order-1 text-2xl font-semibold tabular-nums">
        <SafeText value={props.value} />
      </dd>
    </div>
  );
}
