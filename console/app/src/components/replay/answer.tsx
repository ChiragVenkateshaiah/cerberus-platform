import {
  cellText,
  findingText,
  fmtText,
  fmtTime,
  isObject,
  issuerInEvidence,
  numbersOf,
  outcomeInfo,
  resolveCite,
  stepLabel,
  UNSUPPORTED,
  type Cite,
  type Win,
} from "@/lib/replay";

export function Question({ win }: { win: Win }) {
  return (
    <div data-kind="question" className="rounded-lg bg-secondary px-3 py-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Question</p>
      <p>
        Review the window from {fmtTime(win.from)} to {fmtTime(win.to)}.
      </p>
    </div>
  );
}

export function Stopped({ win }: { win: Win }) {
  return (
    <div
      data-kind="stopped"
      role="group"
      aria-label="Stopped window"
      className="rounded-lg border border-warning-foreground/40 bg-warning px-3 py-2 text-warning-foreground"
    >
      <p className="text-xs font-semibold uppercase tracking-wide">Stopped</p>
      <p>The investigation stopped before an answer. Outcome: {outcomeInfo(win).text}.</p>
    </div>
  );
}

export function Answer({
  win,
  pressed,
  onChip,
}: {
  win: Win;
  pressed: number | null;
  onChip: (at: number, cite: Cite) => void;
}) {
  const answer = isObject(win.answer) ? win.answer : null;
  if (!answer) {
    return (
      <div data-kind="answer" className="rounded-lg border border-border px-3 py-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Answer</p>
        <p>No answer was recorded for this window.</p>
      </div>
    );
  }
  const issuer = fmtText(answer.issuer);
  const noEvidence = typeof answer.issuer === "string" && !issuerInEvidence(win, answer.issuer);
  const facts: [string, string][] = [
    ["Finding", findingText(win)],
    ["Reported issuer", noEvidence ? `${issuer} (${UNSUPPORTED})` : issuer],
    ["Reported type", fmtText(answer.type)],
    ["Reported start", fmtTime(answer.start)],
  ];
  const nums = numbersOf(win);
  return (
    <div data-kind="answer" className="space-y-2 rounded-lg border border-border px-3 py-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Answer</p>
      <p>{fmtText(answer.note)}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {nums.length > 0 && (
        <>
          <h4 className="text-sm font-semibold">Numbers in the answer</h4>
          <ul className="space-y-1 text-sm">
            {nums.map((num, at) => {
              const cite = resolveCite(win, num);
              return (
                <li key={at} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words">
                    {fmtText(num.label)}: {cellText(num.value)}
                  </span>
                  {cite ? (
                    <button
                      type="button"
                      aria-pressed={pressed === at}
                      aria-label={`Show evidence ${stepLabel(cite.step)} for number ${at + 1}`}
                      onClick={() => onChip(at, cite)}
                      className="rounded-full border border-border bg-background px-2 py-0.5 font-mono text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                    >
                      {stepLabel(cite.step)}
                    </button>
                  ) : (
                    <span data-unsupported="true" className="text-sm font-semibold text-destructive">
                      {UNSUPPORTED}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
