// The player of one replay window (ADR 0040 D2; ported from the React player). A Solid store holds the state of the
// pure reducer in lib/replay.ts, and each control sends one action. The STEP_MS timer runs only while the player
// plays; its cleanup clears it. Under the reduced-motion preference every item shows at once and Play is disabled.
// A control that turns disabled under the focus moves the focus to an enabled control. The parent mounts one player
// per window, so a new window starts fresh.
// Browser cases: e2e/replay.spec.ts, and e2e/reduced-motion.spec.ts for reduced motion.
import { createEffect, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js";
import { createStore } from "solid-js/store";

import { EvidenceTable, type Hit } from "./evidence-table";
import { Answer, Question, Stopped } from "./answer";
import { outcomeTone } from "./library";
import { ToolCard } from "./tool-card";
import {
  fmtText,
  initialPlayer,
  type Item,
  outcomeInfo,
  playerReducer,
  replayItems,
  STEP_MS,
  type Cite,
  type PlayerAction,
  type PlayerState,
  type Step,
  type Win,
} from "../lib/replay";
import { SafeText } from "../safe";
import { Badge } from "../ui";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const BUTTON = `rounded border px-3 py-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
const REDUCED_NOTE = "Reduced motion is on: every item is shown at once.";
const EVIDENCE_EMPTY = "Select a citation in an answer to see the tool result behind it.";
const CONTROLS = [
  ["play", "Play"],
  ["pause", "Pause"],
  ["step", "Step"],
  ["restart", "Restart"],
  ["showAll", "Show all"],
] as const;

type Control = "play" | "pause" | "step" | "restart" | "showAll";
type Evidence = { step: Step; hit: Hit; chip: number | null } | null;

/** True while the reduced-motion preference matches. Follows the preference while the player is open. */
function reducedMotion() {
  const [flag, setFlag] = createSignal(false);
  if (typeof window.matchMedia !== "function") return flag;
  const query = window.matchMedia(REDUCED_QUERY);
  const update = () => setFlag(query.matches);
  update();
  query.addEventListener("change", update);
  onCleanup(() => query.removeEventListener("change", update));
  return flag;
}

export function Player(props: { win: Win; sourceLabel: string; focusHeading: boolean; onBack: () => void }) {
  const reduced = reducedMotion();
  const items = replayItems(props.win);
  const total = items.length;
  const [state, setState] = createStore<PlayerState>(initialPlayer(props.win, reduced()));
  const [evidence, setEvidence] = createSignal<Evidence>(null);
  let heading: HTMLHeadingElement | undefined;
  let bar: HTMLDivElement | undefined;

  const dispatch = (action: PlayerAction) => {
    setState(playerReducer(props.win, reduced())(state, action));
  };

  const done = () => state.shown >= total;
  const shownCount = () => Math.min(state.shown, total);
  const off = (name: Control): boolean => {
    switch (name) {
      case "play":
        return reduced() || state.playing || done();
      case "pause":
        return !state.playing;
      case "restart":
        return state.shown <= 1 && !state.playing;
      default:
        return done();
    }
  };

  // The timer exists only while playing and never under reduced motion. Each tick restarts it.
  createEffect(
    on([() => state.playing, () => state.shown, reduced], ([playing, , isReduced]) => {
      if (!playing) return;
      if (isReduced) {
        dispatch({ type: "pause" });
        return;
      }
      const timer = window.setTimeout(() => dispatch({ type: "tick" }), STEP_MS);
      onCleanup(() => window.clearTimeout(timer));
    }),
  );

  // A control that turns disabled under the focus would drop the focus to the page: move it to an enabled one.
  createEffect(
    on(
      [() => state.shown, () => state.playing],
      () => {
        const active = document.activeElement;
        if (!bar || !(active instanceof HTMLButtonElement) || !bar.contains(active) || !active.disabled) return;
        const order = state.playing ? ["pause", "step", "restart"] : ["play", "step", "restart", "pause"];
        for (const name of order) {
          const next = bar.querySelector<HTMLButtonElement>(`[data-control="${name}"]`);
          if (next && !next.disabled) {
            next.focus();
            return;
          }
        }
      }, { defer: true }),
  );

  onMount(() => {
    if (props.focusHeading) heading?.focus();
  });

  const press = (name: Control) => {
    if (name === "restart") setEvidence(null);
    dispatch({ type: name });
  };
  const onChip = (at: number, cite: Cite) => {
    setEvidence({ step: cite.step, hit: { index: cite.index, col: cite.col }, chip: at });
  };
  const pressed = () => evidence()?.chip ?? null;
  const visible = () => items.slice(0, state.shown);
  const info = outcomeInfo(props.win);

  // One thread item. The question and the stopped notice are fixed; the tool and answer parts take server data.
  const renderItem = (item: Item): JSX.Element => {
    if (item.kind === "question") return <Question win={props.win} />;
    if (item.kind === "tool") {
      return <ToolCard step={item.step} index={item.index} onShowRows={() => setEvidence({ step: item.step, hit: null, chip: null })} />;
    }
    if (item.kind === "stopped") return <Stopped win={props.win} />;
    return <Answer win={props.win} pressed={pressed} onChip={onChip} />;
  };

  return (
    <div class="space-y-5">
      <header class="space-y-1.5">
        <div class="flex flex-wrap items-center gap-3">
          <h2 ref={heading} tabIndex={-1} class="text-2xl font-semibold">
            <SafeText value={`Replay of window ${fmtText(props.win.id)}`} />
          </h2>
          <Badge tone={outcomeTone(info.tone)}>
            <SafeText value={info.text} />
          </Badge>
          <Badge tone="neutral">
            <SafeText value="Synthetic data, recorded" />
          </Badge>
        </div>
        <p class="text-sm text-gray-700 dark:text-gray-300">
          <SafeText value={props.sourceLabel} />
        </p>
      </header>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-gray-300 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <button type="button" class={BUTTON} onClick={() => props.onBack()}>
          All windows
        </button>
        <div ref={bar} role="group" aria-label="Replay controls" class="flex flex-wrap gap-2">
          {/* scan-ok: the child is a function of one control; its text goes through SafeText */}
          <For each={CONTROLS}>{([name, text]) => <button type="button" class={BUTTON} data-control={name} disabled={off(name)} onClick={() => press(name)}><SafeText value={text} /></button>}</For>
        </div>
        <div class="ml-auto flex min-w-32 items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
          <span class="whitespace-nowrap tabular-nums">
            <SafeText value={`Item ${shownCount()} of ${total}`} />
          </span>
          <progress aria-label="Replay progress" max={total} value={shownCount()} class="hidden h-1.5 w-24 sm:block" />
        </div>
      </div>
      <Show when={reduced()}>
        <p class="rounded-lg border border-gray-300 bg-gray-100 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800">
          <SafeText value={REDUCED_NOTE} />
        </p>
      </Show>
      <p aria-live="polite" aria-atomic="true" class="sr-only" data-testid="live">
        <SafeText value={state.message} />
      </p>
      <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div class="min-w-0 space-y-3" data-testid="thread">
          {/* scan-ok: the child is a function of one item; its text goes through SafeText */}
          <For each={visible()}>{(item) => renderItem(item)}</For>
        </div>
        <section aria-label="Evidence" class="min-w-0 rounded-xl border border-gray-300 bg-white p-4 shadow-sm lg:sticky lg:top-4 dark:border-gray-700 dark:bg-gray-900">
          <Show
            when={evidence()}
            fallback={
              <div class="flex flex-col items-center gap-2 px-2 py-8 text-center">
                <span aria-hidden="true" class="flex size-10 items-center justify-center rounded-full border border-gray-500 font-semibold">
                  #
                </span>
                <p class="text-sm font-semibold">Evidence</p>
                <p class="text-sm text-gray-700 dark:text-gray-300">
                  <SafeText value={EVIDENCE_EMPTY} />
                </p>
              </div>
            }
          >
            {/* scan-ok: the child is a function of the evidence; its text goes through SafeText */}
            {(ev) => <EvidenceTable step={ev().step} hit={ev().hit} />}
          </Show>
        </section>
      </div>
    </div>
  );
}
