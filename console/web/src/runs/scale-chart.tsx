// The scale ladder chart (ADR 0040 D2; ported from the React scale chart). Hand-built SVG, no chart library. Each bar
// is a root svg with two rects; its length is a number from barPercent (0 to 100). The colours come from the
// chart-track and chart-bar classes in styles.css, so no style attribute is used. The figure is named by a sr-only
// summary; a details element holds the data table. Every figure and id goes through SafeText.
import { For, Show } from "solid-js";

import { fmtInt } from "../lib/replay";
import { type Bar, barPercent, chartSummary, fmtDuration, fmtUsd } from "../lib/runs";
import { SafeText } from "../safe";

const SUMMARY_ID = "chart-summary";
const SOURCE = "Source: the recorded scale runs (synthetic data). Cost is an estimate.";

// One bar. A component returns the svg root only: the rects stay inside it (no bare SVG children from a component).
function Bar(props: { seconds: number; max: number }) {
  const percent = () => barPercent(props.seconds, props.max);
  return (
    <svg
      viewBox="0 0 100 6"
      preserveAspectRatio="none"
      class="h-4 w-full overflow-hidden rounded-sm"
      aria-hidden="true"
    >
      <rect x="0" y="0" width="100" height="6" class="chart-track" />
      <rect x="0" y="0" width={percent()} height="6" class="chart-bar" />
    </svg>
  );
}

export function ScaleChart(props: { bars: Bar[] }) {
  const max = () => props.bars.reduce((m, b) => (b.seconds > m ? b.seconds : m), 0);
  return (
    <Show when={props.bars.length > 0}>
      <figure
        aria-labelledby={SUMMARY_ID}
        class="space-y-3 rounded-xl border border-gray-300 bg-white p-5 dark:border-gray-700 dark:bg-gray-900"
      >
        <figcaption class="text-base font-semibold">Run time by size across the scale ladder (synthetic)</figcaption>
        <p id={SUMMARY_ID} class="sr-only">
          <SafeText value={chartSummary(props.bars)} />
        </p>
        <p class="max-w-prose text-sm text-gray-700 dark:text-gray-300">
          Small runs take long too: a fixed cost of starting the pipeline does not shrink with the event count.{" "}
          <SafeText value={SOURCE} />
        </p>
        <div class="space-y-2">
          {/* scan-ok: the child is a function of one bar; its text goes through SafeText */}
          <For each={props.bars}>{(b) => (
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)_6rem]">
              <span class="text-right tabular-nums">
                <SafeText value={`${fmtInt(b.events)} events`} />
              </span>
              <Bar seconds={b.seconds} max={max()} />
              <span class="font-semibold tabular-nums">
                <SafeText value={fmtDuration(b.seconds)} />
              </span>
            </div>
          )}</For>
        </div>
        <details class="text-sm">
          <summary class="cursor-pointer rounded-md py-1 font-medium">Data table of the chart</summary>
          <div role="region" aria-label="Chart data table" tabIndex={0} class="mt-2 overflow-x-auto rounded-md">
            <table class="w-full min-w-[28rem] border-collapse text-left text-xs">
              <caption class="sr-only">Run time and cost of each scale run, smallest first</caption>
              <thead>
                <tr class="border-b border-gray-300 dark:border-gray-700">
                  <th scope="col" class="py-1 pr-3">Run</th>
                  <th scope="col" class="py-1 pr-3">Events</th>
                  <th scope="col" class="py-1 pr-3">Run time</th>
                  <th scope="col" class="py-1">Cost</th>
                </tr>
              </thead>
              <tbody>
                {/* scan-ok: the child is a function of one bar; its text goes through SafeText */}
                <For each={props.bars}>{(b) => (
                  <tr class="border-b border-gray-300 dark:border-gray-700">
                    <th scope="row" class="py-1 pr-3 font-normal break-all">
                      <SafeText value={b.id} />
                    </th>
                    <td class="py-1 pr-3 tabular-nums">
                      <SafeText value={fmtInt(b.events)} />
                    </td>
                    <td class="py-1 pr-3 tabular-nums">
                      <SafeText value={fmtDuration(b.seconds)} />
                    </td>
                    <td class="py-1 tabular-nums">
                      <SafeText value={fmtUsd(b.cost, b.estimated)} />
                    </td>
                  </tr>
                )}</For>
              </tbody>
            </table>
          </div>
        </details>
      </figure>
    </Show>
  );
}
