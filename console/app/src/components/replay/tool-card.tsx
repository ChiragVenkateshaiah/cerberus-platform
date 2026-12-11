import { useState } from "react";

import { Button } from "@/components/ui/button";
import { fmtInt, fmtText, rowCount, rowsOf, stepLabel, type Step } from "@/lib/replay";

export function ToolCard({
  step,
  index,
  onShowRows,
}: {
  step: Step;
  index: number;
  onShowRows: () => void;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = `tool-body-${index}`;
  return (
    <div data-kind="tool" className="rounded-lg border border-border bg-card">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="rounded bg-secondary px-1.5 font-mono text-xs font-semibold">
          {stepLabel(step)}
        </span>{" "}
        <span className="truncate font-medium">{fmtText(step.tool)}</span>{" "}
        <span className="truncate text-muted-foreground">{fmtText(step.args_summary)}</span>
      </button>
      <div id={bodyId} hidden={!open} className="space-y-2 border-t border-border px-3 py-2 text-sm">
        <p>Arguments: {fmtText(step.args_summary)}</p>
        <p>
          Rows returned: {fmtInt(rowCount(step))}. Rows kept in this replay:{" "}
          {fmtInt(rowsOf(step).length)}.
        </p>
        <Button variant="outline" size="sm" onClick={onShowRows}>
          Show rows in evidence
        </Button>
      </div>
    </div>
  );
}
