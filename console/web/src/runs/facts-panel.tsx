// The facts of the selected run or window (ADR 0040 D2; ported from the React facts panel). A run loads its detail
// (facts and checks) from the server. A window loads its replay record. The source path shows only if the server
// lists it in generated_from. Money carries the word "(estimated)". The heading takes the focus after a click.
// The parent keys the panel by id, so each id starts with a fresh load. Every server text goes through SafeText.
import { type Accessor, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";

import {
  findingText,
  fmtInt,
  fmtText,
  fmtTime,
  isObject,
  NOT_RECORDED,
  outcomeInfo,
  plural,
  type Rec,
  type Win,
} from "../lib/replay";
import {
  checkInfo,
  dqText,
  fmtDuration,
  fmtFact,
  type Group,
  type Info,
  isMoneyUnit,
  kindText,
  listedSource,
  type Run,
  statusInfo,
  SYNTHETIC_LINE,
  truthLine,
} from "../lib/runs";
import { loadReplay, loadRunDetail, type RunDetail } from "../recorded-api";
import { SafeText } from "../safe";
import { Badge, StateCard } from "../ui";
import { RunId } from "./run-id";
import { StatusBadge } from "./status-badge";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const CARD = "space-y-5 rounded-xl border border-gray-300 bg-white p-5 dark:border-gray-700 dark:bg-gray-900";
const GRID = "grid grid-cols-[minmax(0,1fr)] gap-x-6 sm:grid-cols-[repeat(2,minmax(0,1fr))]";
const BUTTON = `rounded border px-3 py-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-800 ${FOCUS}`;
const DETAIL_FAILED = "The facts of this run did not load.";
const LOADING_FACTS = "Loading the facts.";
const CHECKS_SOURCE = "Source: run detail, data checks";
const STEPS_SOURCE = "Source: run list, step times";
const ESTIMATE_NOTE = "Cost figures are an estimate, not a bill.";

export type Props = {
  group: Group;
  row: Run;
  runLabel: string;
  sources: string[];
  focusHeading: boolean;
  onOpenReplay: (id: string) => void;
};

type Load<T> = { kind: "loading" } | { kind: "error" } | { kind: "ready"; value: T };

/** Starts the one load of a panel. A load that ends after the panel closed is dropped. */
function loadInto<T>(id: string, request: (id: string) => Promise<T>): Accessor<Load<T>> {
  const [state, setState] = createSignal<Load<T>>({ kind: "loading" });
  let open = true;
  onCleanup(() => {
    open = false;
  });
  request(id).then(
    (value) => {
      if (open) setState({ kind: "ready", value });
    },
    () => {
      if (open) setState({ kind: "error" });
    },
  );
  return state;
}

/** One labelled figure. The source line says where the figure comes from. */
function Fact(props: { label: string; value: string; source: string }) {
  return (
    <div class="min-w-0 border-b border-gray-300 py-2 dark:border-gray-700">
      <dt class="break-words text-xs text-gray-700 dark:text-gray-300">
        <SafeText value={props.label} />
      </dt>
      <dd class="break-words font-semibold tabular-nums">
        <SafeText value={props.value} />
      </dd>
      <dd class="text-xs text-gray-700 dark:text-gray-300">
        <SafeText value={`Source: ${props.source}`} />
      </dd>
    </div>
  );
}

function Head(props: { id: string; info: Info; label: string; focusHeading: boolean }) {
  let heading: HTMLHeadingElement | undefined;
  onMount(() => {
    if (props.focusHeading) heading?.focus();
  });
  return (
    <div class="space-y-2">
      <h3 id="facts-title" ref={heading} tabIndex={-1} class="break-words font-mono text-xl font-semibold focus:outline-none">
        <RunId id={props.id} />
      </h3>
      <div class="flex flex-wrap gap-2">
        <StatusBadge info={props.info} />
        <Badge tone="neutral">
          <SafeText value={props.label} />
        </Badge>
      </div>
    </div>
  );
}

/** The source line. The path is shown only when the server lists it; the text is never a link. */
function SourceLine(props: { group: Group; id: string; what: string; sources: string[] }) {
  const path = () => listedSource(props.group, props.id, props.sources);
  const text = () => `${path() === null ? "" : `Source: ${path()}. `}${props.what} ${SYNTHETIC_LINE}`;
  return (
    <p class="text-xs text-gray-700 dark:text-gray-300">
      <SafeText value={text()} />
    </p>
  );
}

export function FactsPanel(props: Props) {
  return (
    <Switch>
      <Match when={props.group === "e1"}>
        <WindowFacts panel={props} />
      </Match>
      <Match when={props.group !== "e1"}>
        <RunFacts panel={props} />
      </Match>
    </Switch>
  );
}

function RunFacts(props: { panel: Props }) {
  const p = props.panel;
  const id = fmtText(p.row.id);
  const detail = loadInto(id, (x) => loadRunDetail(x));
  const ready = (): RunDetail | null => {
    const s = detail();
    return s.kind === "ready" ? s.value : null;
  };
  const facts = (): Rec[] => ready()?.facts ?? [];
  const checks = (): Rec[] => ready()?.checks ?? [];
  const count = (word: string) => checks().filter((c) => c.status === word).length;
  const steps = (): Rec[] => (Array.isArray(p.row.steps) ? p.row.steps.filter(isObject) : []);
  const estimated = p.row.cost_estimated === true;
  const label = p.runLabel === "" ? "synthetic" : p.runLabel;
  return (
    <section aria-labelledby="facts-title" class={CARD} data-testid="facts">
      <Head id={id} info={statusInfo(p.row.status)} label={label} focusHeading={p.focusHeading} />
      <dl class={GRID}>
        <Fact label="Kind" value={kindText(p.row.kind)} source="run list" />
        <Fact label="Start (UTC)" value={fmtTime(p.row.start)} source="run list" />
        <Fact label="End (UTC)" value={fmtTime(p.row.end)} source="run list" />
        <Fact label="Data checks" value={dqText(p.row.dq)} source="run list" />
        {/* scan-ok: the child is a function of one fact; its text goes through SafeText */}
        <For each={facts()}>{(f) => <Fact label={fmtText(f.label)} value={fmtFact(f.value, f.unit, estimated && isMoneyUnit(f.unit))} source="run detail" />}</For>
      </dl>
      <Switch>
        <Match when={detail().kind === "error"}>
          <StateCard tone="error" heading={DETAIL_FAILED} />
        </Match>
        <Match when={detail().kind === "loading"}>
          <StateCard tone="loading" heading={LOADING_FACTS} />
        </Match>
        <Match when={ready() !== null}>
          <div class="space-y-2">
            <h4 class="text-sm font-semibold">Checks</h4>
            <p class="text-sm">
              <SafeText value={`${plural(checks().length, "check")}: ${count("pass")} pass, ${count("warn")} warn, ${count("fail")} fail`} />
            </p>
            <p class="text-xs text-gray-700 dark:text-gray-300">
              <SafeText value={CHECKS_SOURCE} />
            </p>
            <ul class="space-y-1 text-sm">
              {/* scan-ok: the child is a function of one check; its text goes through SafeText */}
              <For each={checks()}>{(c) => (
                <li class="flex items-start justify-between gap-2">
                  <span class="min-w-0 break-all">
                    <SafeText value={fmtText(c.name)} />
                  </span>
                  <StatusBadge info={checkInfo(c.status)} />
                </li>
              )}</For>
            </ul>
          </div>
        </Match>
      </Switch>
      <Show when={p.group === "scale" && steps().length > 0}>
        <div class="space-y-2">
          <h4 class="text-sm font-semibold">Steps</h4>
          <p class="text-xs text-gray-700 dark:text-gray-300">
            <SafeText value={STEPS_SOURCE} />
          </p>
          <ul class="space-y-1 text-sm">
            {/* scan-ok: the child is a function of one step; its text goes through SafeText */}
            <For each={steps()}>{(s) => (
              <li class="flex justify-between gap-2">
                <span class="min-w-0 break-all">
                  <SafeText value={fmtText(s.state)} />
                </span>
                <span class="tabular-nums">
                  <SafeText value={fmtDuration(s.seconds)} />
                </span>
              </li>
            )}</For>
          </ul>
        </div>
      </Show>
      <Show when={estimated}>
        <p class="text-xs text-gray-700 dark:text-gray-300">
          <SafeText value={ESTIMATE_NOTE} />
        </p>
      </Show>
      <SourceLine group={p.group} id={id} what="Recorded run of synthetic data." sources={p.sources} />
    </section>
  );
}

function WindowFacts(props: { panel: Props }) {
  const p = props.panel;
  const id = fmtText(p.row.id);
  const replay = loadInto(id, (x) => loadReplay(x));
  // The summary row has no steps or answer. The full window comes from the replay record.
  const win = (): Win => {
    const s = replay();
    return s.kind === "ready" ? s.value : {};
  };
  const ready = () => replay().kind === "ready";
  const answer = (): Rec => {
    const a = win().answer;
    return isObject(a) ? a : {};
  };
  const truth = (): Rec[] => {
    const list = win().truth;
    return Array.isArray(list) ? list.filter(isObject) : [];
  };
  const steps = (): Rec[] => {
    const list = win().steps;
    return Array.isArray(list) ? list.filter(isObject) : [];
  };
  return (
    <section aria-labelledby="facts-title" class={CARD} data-testid="facts">
      <Head id={id} info={outcomeInfo(p.row)} label="synthetic" focusHeading={p.focusHeading} />
      <dl class={GRID}>
        <Fact label="From (UTC)" value={fmtTime(p.row.from)} source="window list" />
        <Fact label="To (UTC)" value={fmtTime(p.row.to)} source="window list" />
        <Show when={ready()}>
          <Fact label="Finding" value={findingText(win())} source="replay record, answer" />
          <Fact label="Reported issuer" value={fmtText(answer().issuer)} source="replay record, answer" />
          <Fact label="Reported type" value={fmtText(answer().type)} source="replay record, answer" />
        </Show>
      </dl>
      <Switch>
        <Match when={replay().kind === "error"}>
          <StateCard tone="error" heading={DETAIL_FAILED} />
        </Match>
        <Match when={replay().kind === "loading"}>
          <StateCard tone="loading" heading={LOADING_FACTS} />
        </Match>
        <Match when={ready()}>
          <div class="space-y-2">
            <h4 class="text-sm font-semibold">Truth</h4>
            <p class="text-xs text-gray-700 dark:text-gray-300">Source: replay record, injected truth (synthetic)</p>
            <ul class="space-y-1 text-sm">
              <Show when={truth().length === 0}>
                <li>
                  <SafeText value={NOT_RECORDED} />
                </li>
              </Show>
              {/* scan-ok: the child is a function of one truth item; its text goes through SafeText */}
              <For each={truth()}>{(t) => (
                <li class="break-words">
                  <SafeText value={truthLine(t)} />
                </li>
              )}</For>
            </ul>
          </div>
          <div class="space-y-2">
            <h4 class="text-sm font-semibold">Steps</h4>
            <p class="text-xs text-gray-700 dark:text-gray-300">Source: replay record, tool calls</p>
            <ul class="space-y-1 text-sm">
              {/* scan-ok: the child is a function of one step; its text goes through SafeText */}
              <For each={steps()}>{(s) => (
                <li class="flex justify-between gap-2">
                  <span class="min-w-0 break-words">
                    <SafeText value={`${fmtText(s.tool)}: ${fmtText(s.args_summary)}`} />
                  </span>
                  <span class="whitespace-nowrap tabular-nums">
                    <SafeText value={isObject(s.result_summary) ? `${fmtInt(s.result_summary.row_count)} rows` : NOT_RECORDED} />
                  </span>
                </li>
              )}</For>
            </ul>
          </div>
          <div class="space-y-1">
            <h4 class="text-sm font-semibold">Answer note</h4>
            <p class="break-words text-sm">
              <SafeText value={fmtText(answer().note)} />
            </p>
            <p class="text-xs text-gray-700 dark:text-gray-300">Source: replay record, answer</p>
          </div>
        </Match>
      </Switch>
      <SourceLine group="e1" id={id} what="Replay of a frozen synthetic sample, no model call." sources={p.sources} />
      <button type="button" class={BUTTON} onClick={() => p.onOpenReplay(id)}>
        Open replay
      </button>
    </section>
  );
}
