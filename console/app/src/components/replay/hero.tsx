import { Button } from "@/components/ui/button";

// ADR 0036 D8: with no window selected, one short hero and one button.
export function Hero({ disabled, onStart }: { disabled: boolean; onStart: () => void }) {
  return (
    <section aria-labelledby="hero-title" className="mx-auto max-w-xl space-y-4 py-10 text-center">
      <h2 id="hero-title" className="text-2xl font-semibold">
        Watch an incident investigation, step by step
      </h2>
      <p className="text-muted-foreground">
        Each replay shows the question, every tool call and the answer, and checks each number in
        the answer against the tool results. The windows are frozen, synthetic and (fictional). No
        model is called.
      </p>
      <Button size="lg" disabled={disabled} onClick={onStart}>
        Replay a real outage
      </Button>
    </section>
  );
}
