import { useEffect, useMemo, useReducer, useRef, useState } from "react";

import { Answer, Question, Stopped } from "@/components/replay/answer";
import { EvidenceTable, type Hit } from "@/components/replay/evidence-table";
import { ToolCard } from "@/components/replay/tool-card";
import { Button } from "@/components/ui/button";
import { useReducedMotion } from "@/hooks/use-media";
import {
  fmtText,
  initialPlayer,
  playerReducer,
  replayItems,
  STEP_MS,
  type Cite,
  type Step,
  type Win,
} from "@/lib/replay";

type Evidence = { step: Step; hit: Hit; chip: number | null } | null;

const REDUCED_NOTE = "Reduced motion is on: every item is shown at once.";
const EVIDENCE_EMPTY = "Select a citation in an answer to see the tool result behind it.";

// The player of one window. The parent keys it by window id, so a new window starts fresh.
export function Player({
  win,
  sourceLabel,
  focusHeading,
  onBack,
}: {
  win: Win;
  sourceLabel: string;
  focusHeading: boolean;
  onBack: () => void;
}) {
  const reduced = useReducedMotion();
  const items = useMemo(() => replayItems(win), [win]);
  const reducer = useMemo(() => playerReducer(win, reduced), [win, reduced]);
  const [state, dispatch] = useReducer(reducer, undefined, () => initialPlayer(win, reduced));
  const [evidence, setEvidence] = useState<Evidence>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);

  // The timer exists only while playing and never under reduced motion.
  useEffect(() => {
    if (!state.playing) return;
    if (reduced) {
      dispatch({ type: "pause" });
      return;
    }
    const timer = window.setTimeout(() => dispatch({ type: "tick" }), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [state.playing, state.shown, reduced]);

  const done = state.shown >= items.length;
  const disabled = {
    play: reduced || state.playing || done,
    pause: !state.playing,
    step: done,
    showAll: done,
    restart: state.shown <= 1 && !state.playing,
  };

  // A button that turns disabled under the focus would drop the focus to the page: move it on.
  useEffect(() => {
    const active = document.activeElement;
    const group = bar.current;
    if (!group || !(active instanceof HTMLButtonElement) || !group.contains(active)) return;
    if (!active.disabled) return;
    const order = state.playing ? ["pause", "step", "restart"] : ["play", "step", "restart", "pause"];
    for (const name of order) {
      const next = group.querySelector<HTMLButtonElement>(`[data-control="${name}"]`);
      if (next && !next.disabled) {
        next.focus();
        return;
      }
    }
  }, [state.shown, state.playing]);

  const press = (type: "play" | "pause" | "step" | "showAll" | "restart") => {
    if (type === "restart") setEvidence(null);
    dispatch({ type });
  };
  const onChip = (at: number, cite: Cite) =>
    setEvidence({ step: cite.step, hit: { index: cite.index, col: cite.col }, chip: at });
  const pressed = evidence?.chip ?? null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold focus-visible:outline-none">
          Replay of window {fmtText(win.id)}
        </h2>
      </div>
      <p className="text-sm text-muted-foreground">{sourceLabel}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={onBack}>
          All windows
        </Button>
        <div ref={bar} role="group" aria-label="Replay controls" className="flex flex-wrap gap-2">
          {(
            [
              ["play", "Play"],
              ["pause", "Pause"],
              ["step", "Step"],
              ["restart", "Restart"],
              ["showAll", "Show all"],
            ] as const
          ).map(([name, text]) => (
            <Button
              key={name}
              size="sm"
              data-control={name}
              disabled={disabled[name]}
              onClick={() => press(name)}
            >
              {text}
            </Button>
          ))}
        </div>
      </div>
      {reduced && <p className="text-sm text-muted-foreground">{REDUCED_NOTE}</p>}
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-testid="live">
        {state.message}
      </p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="space-y-2" data-testid="thread">
          {items.slice(0, state.shown).map((item, i) => {
            if (item.kind === "question") return <Question key={i} win={win} />;
            if (item.kind === "tool") {
              return (
                <ToolCard
                  key={i}
                  step={item.step}
                  index={item.index}
                  onShowRows={() => setEvidence({ step: item.step, hit: null, chip: null })}
                />
              );
            }
            if (item.kind === "stopped") return <Stopped key={i} win={win} />;
            return <Answer key={i} win={win} pressed={pressed} onChip={onChip} />;
          })}
        </div>
        <section aria-label="Evidence" className="min-w-0 rounded-lg border border-border p-3">
          {evidence ? (
            <EvidenceTable step={evidence.step} hit={evidence.hit} />
          ) : (
            <p className="text-sm text-muted-foreground">{EVIDENCE_EMPTY}</p>
          )}
        </section>
      </div>
    </div>
  );
}
