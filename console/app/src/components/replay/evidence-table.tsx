import { cellText, columnsOf, fmtText, isObject, rowsOf, stepLabel, type Step } from "@/lib/replay";

export type Hit = { index: number; col: string } | null;

// The evidence table of one tool result. `hit` marks the cited row and column. Every cell is a
// React text child. Header and first column cells carry scope.
export function EvidenceTable({ step, hit }: { step: Step; hit: Hit }) {
  const rows = rowsOf(step);
  const cols = columnsOf(rows);
  const label = stepLabel(step);
  return (
    <div data-testid="evidence">
      <h3 className="font-semibold">
        {label} {fmtText(step.tool)}
      </h3>
      <p className="text-sm text-muted-foreground">Arguments: {fmtText(step.args_summary)}</p>
      {cols.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No rows were recorded for this tool call.</p>
      ) : (
        <div
          role="region"
          aria-label={`Rows of tool result ${label}`}
          tabIndex={0}
          className="mt-3 overflow-x-auto rounded-lg border border-border"
        >
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Rows returned by {label}.</caption>
            <thead>
              <tr>
                {cols.map((col) => (
                  <th
                    key={col}
                    scope="col"
                    data-hit={hit?.col === col ? "true" : undefined}
                    className="border-b border-border bg-secondary px-2.5 py-1.5 font-semibold text-secondary-foreground whitespace-nowrap data-[hit=true]:underline data-[hit=true]:decoration-2 data-[hit=true]:underline-offset-4"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                if (!isObject(row)) return null;
                const onRow = hit?.index === index;
                return (
                  <tr key={index} data-sel={onRow ? "true" : undefined} className="odd:bg-secondary/30 data-[sel=true]:bg-hit/40">
                    {cols.map((col, i) => {
                      const lit = onRow && hit.col === col;
                      const Cell = i === 0 ? "th" : "td";
                      return (
                        <Cell
                          key={col}
                          scope={i === 0 ? "row" : undefined}
                          data-hit={lit ? "true" : undefined}
                          className="border-b border-border px-2.5 py-1.5 font-normal tabular-nums data-[hit=true]:bg-hit data-[hit=true]:font-bold data-[hit=true]:text-hit-foreground data-[hit=true]:outline data-[hit=true]:outline-2 data-[hit=true]:-outline-offset-2 data-[hit=true]:outline-foreground"
                        >
                          {cellText(row[col])}
                        </Cell>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
