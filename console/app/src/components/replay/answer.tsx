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
    <div data-kind="question" className="rounded-xl bg-secondary px-4 py-3 text-secondary-foreground motion-safe:animate-rise">
      <p className="text-xs font-semibold uppercase tracking-wider">Question</p>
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
      className="rounded-xl border border-warning-foreground/50 bg-warning px-4 py-3 text-warning-foreground motion-safe:animate-rise"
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
      <div data-kind="answer" className="rounded-xl border border-border bg-card px-4 py-3 shadow-card motion-safe:animate-rise">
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
    <div data-kind="answer" className="space-y-3 rounded-xl border border-primary/50 bg-card px-4 py-4 shadow-raised motion-safe:animate-rise">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Answer</p>
      <p>{fmtText(answer.note)}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-secondary/60 p-3 text-sm">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {nums.length > 0 && (
        <>
          <h4 className="pt-1 text-sm font-semibold">Numbers in the answer</h4>
          <ul className="space-y-2 text-sm">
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
                      className="rounded-full border border-border-strong bg-card px-2.5 py-0.5 font-mono text-xs font-semibold transition-colors hover:bg-secondary active:bg-accent aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                    >
                      {stepLabel(cite.step)}
                    </button>
                  ) : (
                    <span data-unsupported="true" className="inline-flex items-center gap-1 rounded-full bg-destructive-bg px-2 py-0.5 text-xs font-semibold text-destructive-foreground before:content-['✕']">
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
