// The Runs screen (ADR 0040 D2; ported from the React run explorer). It loads /api/runs each time the screen opens.
// The route id counts only when the loaded lists name it, and its group moves the tab to that group. The group tabs
// are buttons with aria-pressed, as in replay-screen.tsx, to save bundle size. The route is written through goTo in
// route.ts only. Every server text goes through SafeText.
// Browser cases: e2e/runs.spec.ts.
import { type Accessor, createEffect, createMemo, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";

import { fmtText } from "./lib/replay";
import { GROUP_LABEL, GROUP_NOTE, GROUPS, groupOfId, ladderBars, NOTE_LINE, type Group, type Run, runsOf } from "./lib/runs";
import { LOAD_FAILED, loadRuns, type Runs } from "./recorded-api";
import { goTo, type Route } from "./route";
import { SafeText } from "./safe";
import { FactsPanel } from "./runs/facts-panel";
import { RunList } from "./runs/run-list";
import { ScaleChart } from "./runs/scale-chart";
import { StateCard } from "./ui";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const BUTTON = `rounded border px-3 py-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`;
const TAB = `rounded border px-3 py-1 text-sm ${FOCUS}`;
const TAB_ON = "border-gray-900 bg-gray-900 text-white dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900";
const TAB_OFF = "border-gray-500 hover:bg-gray-100 dark:border-gray-400 dark:hover:bg-gray-800";
const INTRO = `Recorded runs of synthetic data, and frozen synthetic replay windows. ${NOTE_LINE}`;
const LOAD_HELP = "The local server holds the recorded data. Check that it is running, then try again.";
const RETRY = "Try again";
const LOADING_RUNS = "Loading the runs.";
const NO_SELECTION = "No run selected";
const FACTS_EMPTY = "Select a run in the list to see its facts.";
const NOT_IN_LIST = "That run is not in the loaded list.";

type Load = { kind: "loading" } | { kind: "error" } | { kind: "ready"; value: Runs };

export function RunsScreen(props: { route: Accessor<Route> }) {
  const [list, setList] = createSignal<Load>({ kind: "loading" });
  const [tab, setTab] = createSignal<Group>("scale");
  const [focusHeading, setFocusHeading] = createSignal(false);
  // Only the newest load may set the screen. A load that ends after the screen closed is dropped.
  let request = 0;

  function load(): void {
    const mine = ++request;
    setList({ kind: "loading" });
    loadRuns().then(
      (value) => {
        if (mine === request) setList({ kind: "ready", value });
      },
      () => {
        if (mine === request) setList({ kind: "error" });
      },
    );
  }

  onMount(load);
  onCleanup(() => {
    request += 1;
  });

  const data = (): Runs | null => {
    const l = list();
    return l.kind === "ready" ? l.value : null;
  };
  // The route id moves the tabs to its group (on load, back and forward).
  const group = createMemo((): Group | null => {
    const id = props.route().id;
    const d = data();
    if (id === null || d === null) return null;
    return groupOfId(id, d.runs, d.windows);
  });
  createEffect(on(group, (g) => {
    if (g !== null) setTab(g);
  }));
  const shown = (): Group => group() ?? tab();
  const rowsOf = (g: Group): Run[] => {
    const d = data();
    if (d === null) return [];
    return g === "e1" ? d.windows : runsOf(d.runs, g);
  };
  const selected = createMemo((): Run | null => {
    const id = props.route().id;
    if (id === null) return null;
    return rowsOf(shown()).find((r) => fmtText(r.id) === id) ?? null;
  });
  const selectedId = (): string | null => {
    const row = selected();
    return row === null ? null : fmtText(row.id);
  };
  const notFound = () =>
    props.route().invalid === true || (props.route().id !== null && list().kind === "ready" && group() === null);

  const pick = (id: string) => {
    setFocusHeading(true);
    goTo({ screen: "runs", id });
  };
  const changeTab = (g: Group) => {
    setFocusHeading(false);
    setTab(g);
    goTo({ screen: "runs", id: null });
  };
  const openReplay = (id: string) => goTo({ screen: "replay", id });

  // The notice for an id the list does not hold. Its status region stays mounted, so a screen reader announces the text.
  const notice = () => (selected() === null && notFound() ? <StateCard tone="empty" heading={NOT_IN_LIST} /> : null);
  // The panel of no selected row: the empty hint, unless the notice shows.
  const emptyFacts = () => (notFound() ? null : <StateCard tone="empty" heading={NO_SELECTION} body={FACTS_EMPTY} />);

  return (
    <div class="mx-auto w-full max-w-5xl space-y-6 p-4 md:py-6">
      <div class="space-y-1">
        <h2 class="text-xl font-semibold">Run explorer</h2>
        <p class="max-w-prose text-sm text-gray-700 dark:text-gray-300">
          <SafeText value={INTRO} />
        </p>
      </div>
      <Switch fallback={<StateCard tone="loading" heading={LOADING_RUNS} />}>
        <Match when={list().kind === "error"}>
          <StateCard
            tone="error"
            heading={LOAD_FAILED}
            body={LOAD_HELP}
            action={
              <button type="button" class={BUTTON} onClick={() => load()}>
                <SafeText value={RETRY} />
              </button>
            }
          />
        </Match>
        <Match when={data()}>
          <div class="space-y-5">
            <div role="group" aria-label="Run groups" class="flex flex-wrap gap-2">
              {/* scan-ok: the child is a function of one group; its text goes through SafeText */}
              <For each={GROUPS}>{(g) => (
                <button
                  type="button"
                  aria-pressed={shown() === g}
                  class={`${TAB} ${shown() === g ? TAB_ON : TAB_OFF}`}
                  onClick={() => changeTab(g)}
                >
                  <SafeText value={`${GROUP_LABEL[g]} (${rowsOf(g).length})`} />
                </button>
              )}</For>
            </div>
            <p class="max-w-prose text-sm text-gray-700 dark:text-gray-300">
              <SafeText value={GROUP_NOTE[shown()]} />
            </p>
            <div class="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] md:gap-8">
              <div class="min-w-0 overflow-x-clip">
                <RunList group={shown()} rows={rowsOf(shown())} selected={selectedId} onOpen={pick} />
              </div>
              <div class="min-w-0 overflow-x-clip">
                {/* scan-ok: the child is the notice card, a fixed text from this file */}
                <div role="status">{notice()}</div>
                {/* scan-ok: the child is the facts of the selected row, keyed by row so each id loads its own facts */}
                <Show when={selected()} keyed fallback={emptyFacts()}>{(row) => (
                  <FactsPanel
                    group={shown()}
                    row={row}
                    runLabel={data()?.runLabel ?? ""}
                    sources={data()?.sources ?? []}
                    focusHeading={focusHeading()}
                    onOpenReplay={openReplay}
                  />
                )}</Show>
              </div>
            </div>
            <Show when={shown() === "scale"}>
              <ScaleChart bars={ladderBars(data()?.runs ?? [])} />
            </Show>
          </div>
        </Match>
      </Switch>
    </div>
  );
}
