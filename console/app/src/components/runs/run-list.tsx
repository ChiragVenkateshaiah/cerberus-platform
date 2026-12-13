import { RunId } from "@/components/runs/run-id";
import { StatusBadge } from "@/components/runs/status-badge";
import { StateCard } from "@/components/ui/state-card";
import { findingText, fmtInt, fmtText, fmtTime, outcomeInfo, truthText } from "@/lib/replay";
import {
  dqText,
  fmtDuration,
  fmtUsd,
  GROUP_LABEL,
  kindText,
  statusInfo,
  type Group,
  type Run,
} from "@/lib/runs";

const BUTTON =
  "flex w-full min-w-0 flex-col gap-1 rounded-xl border border-border bg-card px-3.5 py-3 text-left text-sm shadow-card transition-[border-color,background-color,box-shadow] hover:border-border-strong hover:shadow-raised active:bg-secondary aria-[current=true]:border-primary aria-[current=true]:bg-accent";

function lines(group: Group, row: Run): [string, string] {
  if (group === "e1") {
    const steps = Array.isArray(row.steps) ? row.steps.length : null;
    return [truthText(row), `${findingText(row)} - ${fmtInt(steps)} steps`];
  }
  const head = `${kindText(row.kind)} - ${fmtTime(row.start)}`;
  if (group === "launch") {
    return [head, `${fmtInt(row.size_events)} events - data checks: ${dqText(row.dq)}`];
  }
  return [
    head,
    `${fmtInt(row.size_events)} events - ${fmtDuration(row.run_seconds)} - ${fmtUsd(row.cost_usd, row.cost_estimated)}`,
  ];
}

// One button per run or window. The list holds only items that passed the id rule on load, and
// an item is selected by its id. A native scroll container (no library) keeps it on one screen.
export function RunList({
  group,
  rows,
  selected,
  onOpen,
}: {
  group: Group;
  rows: Run[];
  selected: string | null;
  onOpen: (id: string) => void;
}) {
  if (rows.length === 0) {
    return (
      <StateCard title="No runs in this group.">Nothing was recorded for this group.</StateCard>
    );
  }
  return (
    <ul
      aria-label={`${GROUP_LABEL[group]} list`}
      className="max-h-[50vh] space-y-2.5 overflow-y-auto p-1 md:max-h-[calc(100vh-19rem)]"
    >
      {rows.map((row) => {
        const id = fmtText(row.id);
        const info = group === "e1" ? outcomeInfo(row) : statusInfo(row.status);
        const [first, second] = lines(group, row);
        return (
          <li key={id}>
            <button
              type="button"
              aria-current={selected === id ? "true" : undefined}
              onClick={() => onOpen(id)}
              className={BUTTON}
            >
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 font-mono font-semibold wrap-anywhere">
                  <RunId id={id} />
                </span>
                <StatusBadge info={info} />
              </span>
              <span className="break-words text-muted-foreground">{first}</span>
              <span className="break-words text-muted-foreground">{second}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
