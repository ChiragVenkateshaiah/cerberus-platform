import { fmtInt } from "@/lib/replay";
import { barPercent, chartSummary, fmtDuration, fmtUsd, type Bar } from "@/lib/runs";

const SOURCE = "Source: the recorded scale runs (synthetic data). Cost is an estimate.";

// Run time of each scale run, ordered by event count. Plain inline SVG, no chart library: each
// bar is one rect in its own small svg. The text alternative is the aria-label of the chart;
// the data table below it holds every figure. Numbers and ids reach the page as text only.
export function ScaleChart({ bars }: { bars: Bar[] }) {
  if (bars.length === 0) return null;
  const max = Math.max(...bars.map((b) => b.seconds));
  return (
    <figure className="space-y-2" aria-labelledby="chart-title" data-testid="scale-chart">
      <figcaption id="chart-title" className="text-sm font-semibold">
        Run time by size across the scale ladder (synthetic)
      </figcaption>
      <p className="text-xs text-muted-foreground">
        Small runs take long too: a fixed cost of starting the pipeline does not shrink with the
        event count. {SOURCE}
      </p>
      <div role="img" aria-label={chartSummary(bars)} className="space-y-1">
        {bars.map((b) => (
          <div
            key={b.id}
            className="grid grid-cols-[7.5rem_minmax(0,1fr)_5.5rem] items-center gap-2 text-xs sm:grid-cols-[8rem_minmax(0,1fr)_6rem]"
          >
            <span className="text-right tabular-nums">{fmtInt(b.events)} events</span>
            <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="h-3 w-full" focusable="false" aria-hidden="true">
              <rect x="0" y="0" width="100" height="6" className="fill-secondary" />
              <rect x="0" y="0" width={barPercent(b.seconds, max)} height="6" className="fill-primary" />
            </svg>
            <span className="tabular-nums">{fmtDuration(b.seconds)}</span>
          </div>
        ))}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer rounded-md py-1 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Data table of the chart
        </summary>
        <div
          role="region"
          aria-label="Chart data table"
          tabIndex={0}
          className="mt-2 overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <table className="w-full min-w-[28rem] border-collapse text-left text-xs">
            <caption className="sr-only">Run time and cost of each scale run, smallest first</caption>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-1 pr-3">Run</th>
                <th scope="col" className="py-1 pr-3">Events</th>
                <th scope="col" className="py-1 pr-3">Run time</th>
                <th scope="col" className="py-1">Cost</th>
              </tr>
            </thead>
            <tbody>
              {bars.map((b) => (
                <tr key={b.id} className="border-b border-border">
                  <th scope="row" className="py-1 pr-3 font-normal break-all">{b.id}</th>
                  <td className="py-1 pr-3 tabular-nums">{fmtInt(b.events)}</td>
                  <td className="py-1 pr-3 tabular-nums">{fmtDuration(b.seconds)}</td>
                  <td className="py-1 tabular-nums">{fmtUsd(b.cost, b.estimated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
