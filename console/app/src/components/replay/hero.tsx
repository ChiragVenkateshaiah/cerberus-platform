import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const STEPS: { title: string; text: string }[] = [
  { title: "A question", text: "The investigator is asked to review one window of recorded traffic." },
  { title: "Tool calls", text: "Each step reads a table. You see the call and the rows it returned." },
  { title: "A checked answer", text: "Every number in the answer links to the row that holds it, or says it has no evidence." },
];

// ADR 0036 D8: with no window selected, one short hero and one button. The three step cards and
// the figures below are fixed text; only the window count comes from the loaded list.
export function Hero({
  disabled,
  count,
  onStart,
}: {
  disabled: boolean;
  count: number | null;
  onStart: () => void;
}) {
  return (
    <section
      aria-labelledby="hero-title"
      className="relative overflow-hidden rounded-2xl border border-border bg-card shadow-raised"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(48rem_26rem_at_85%_-10%,var(--glow),transparent_70%)]"
      />
      <div className="relative grid gap-8 p-6 sm:p-10 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:items-center xl:gap-12 xl:p-14">
        <div className="space-y-6">
          <Badge variant="brand">Incident replay</Badge>
          <h2 id="hero-title" className="text-display font-semibold text-balance">
            Watch an incident investigation, step by step
          </h2>
          <p className="max-w-prose text-lg text-muted-foreground">
            Each replay shows the question, every tool call and the answer, and checks each number in
            the answer against the tool results. The windows are frozen, synthetic and (fictional). No
            model is called.
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button size="lg" disabled={disabled} onClick={onStart}>
              Replay a real outage
            </Button>
            <p className="text-sm text-muted-foreground">Runs on your computer with recorded, synthetic data.</p>
          </div>
        </div>
        <ol className="space-y-3" aria-label="How a replay reads">
          {STEPS.map((s, i) => (
            <li
              key={s.title}
              className="flex gap-4 rounded-xl border border-border bg-background/60 p-4 backdrop-blur-sm"
            >
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground"
              >
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="font-semibold">{s.title}</p>
                <p className="text-sm text-muted-foreground">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <dl className="relative grid grid-cols-1 divide-y divide-border border-t border-border bg-background/40 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <Figure value={count === null ? "-" : String(count)} label="frozen incident windows" />
        <Figure value="0" label="model calls during a replay" />
        <Figure value="Every" label="number in an answer is checked" />
      </dl>
    </section>
  );
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-col px-6 py-4 text-center sm:py-5">
      <dt className="order-2 text-sm text-muted-foreground">{label}</dt>
      <dd className="order-1 text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
