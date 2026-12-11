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
    <div data-kind="tool" className="rounded-xl border border-border bg-card shadow-card motion-safe:animate-rise">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full min-w-0 items-center gap-2.5 rounded-xl px-3.5 py-3 text-left text-sm transition-colors hover:bg-secondary active:bg-accent"
      >
        <span className="rounded-md bg-accent px-1.5 py-0.5 font-mono text-xs font-semibold text-accent-foreground">
          {stepLabel(step)}
        </span>{" "}
        <span className="truncate font-mono font-medium">{fmtText(step.tool)}</span>{" "}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{fmtText(step.args_summary)}</span>
        <span
          aria-hidden="true"
          className={`mr-1 block size-2 shrink-0 border-r-2 border-b-2 border-muted-foreground transition-transform ${open ? "rotate-45" : "-rotate-45"}`}
        />
      </button>
      <div id={bodyId} hidden={!open} className="space-y-3 border-t border-border px-3.5 py-3 text-sm">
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
