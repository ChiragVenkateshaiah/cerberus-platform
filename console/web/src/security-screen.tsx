// The Security checks screen (ADR 0037 D13, D14; ported to Solid under ADR 0040). Every sentence on it comes from
// the fixed text table in lib/security.ts or from the fixed sentences below. Server data reaches the page only
// through SafeText, and only as an allowlisted value that lib/security.ts checked. The shell mounts this screen on
// each entry, so the snapshot is loaded again each time the screen opens.
import { createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import {
  type Counts,
  CAVEAT,
  EMPTY_FINDINGS,
  findingDetails,
  type Detail,
  type Finding,
  HEADLINE_LABEL,
  headlineCount,
  INTRO,
  NO_CITES,
  NOT_RUN,
  NOT_SHOWN,
  OPEN_NOTE,
  REASON_TEXT,
  RULE_CLASS_TEXT,
  ruleClass,
  SEVERITY_TEXT,
  type Severity,
  shortId,
  shortSha,
  type Snapshot,
  type State,
  STATE_TEXT,
  type SummaryRow,
  summaryText,
  SUMMARY_LABEL,
  TITLE,
  type ToolRow,
  toolText,
  UNKNOWN_SEVERITY,
  UNKNOWN_STATE,
  ZERO_NOTE,
} from "./lib/security";
import { LOAD_FAILED, loadSecurity } from "./recorded-api";
import { SafeText } from "./safe";
import { Badge, StateCard, type Tone } from "./ui";

const SEVERITY_TONE: Record<Severity, Tone> = {
  critical: "bad",
  high: "bad",
  unknown: "bad",
  medium: "warn",
  low: "neutral",
};
const STATE_TONE: Record<State, Tone> = { open: "warn", fixed: "neutral", accepted: "neutral" };

// Fixed sentences of this screen that are not in lib/security.ts.
const LOAD_HELP = "The local server holds the recorded data. Check that it is running, then try again.";
const LOADING = "Loading the security checks.";
const RETRY = "Try again";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500";
const BUTTON = `rounded border px-3 py-1 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const CELL = "border-b border-gray-300 px-2.5 py-1.5 dark:border-gray-700";
const CARD = "rounded-xl border border-gray-300 bg-white px-3.5 py-3 dark:border-gray-700 dark:bg-gray-900";

type Load = { kind: "loading" } | { kind: "error" } | { kind: "ready"; snap: Snapshot };

// An allowlisted id, version or sha: always a monospace text child. Long ids wrap, never widen the page.
function Mono(props: { children: JSX.Element }) {
  // scan-ok: the children are SafeText from the caller, never raw server text
  return <span class="rounded bg-gray-100 px-1 py-0.5 font-mono text-sm text-gray-900 break-words dark:bg-gray-800 dark:text-gray-100">{props.children}</span>;
}

function Stat(props: { label: string; value: number; testId: string }) {
  return (
    <div class={CARD}>
      <dt class="text-xs text-gray-700 dark:text-gray-300">
        <SafeText value={props.label} />
      </dt>
      <dd data-testid={props.testId} class="text-lg font-semibold tabular-nums">
        <SafeText value={String(props.value)} />
      </dd>
    </div>
  );
}

function CountsStrip(props: { counts: Counts }) {
  const head = () => headlineCount(props.counts);
  const c = () => props.counts;
  return (
    <section aria-labelledby="sec-counts" class="space-y-3">
      <h3 id="sec-counts" class="text-lg font-semibold">Counts</h3>
      <div data-testid="headline" class="rounded-xl border border-gray-500 bg-white px-4 py-4 dark:border-gray-400 dark:bg-gray-900">
        <p class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span data-testid="headline-count" class="text-2xl font-semibold tabular-nums">
            <SafeText value={String(head())} />
          </span>
          <span class="text-base font-medium">
            <SafeText value={HEADLINE_LABEL} />
          </span>
        </p>
        <Show when={head() === 0}>
          <p class="mt-2 text-sm text-gray-700 dark:text-gray-300">
            <SafeText value={ZERO_NOTE} />
          </p>
        </Show>
      </div>
      <dl class="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="All findings" value={c().total} testId="n-total" />
        <Stat label="Open" value={c().open} testId="n-open" />
        <Stat label="Fixed" value={c().fixed} testId="n-fixed" />
        <Stat label="Accepted" value={c().accepted} testId="n-accepted" />
        <Stat label="Dropped by the gate" value={c().dropped} testId="n-dropped" />
        <Stat label="Open, critical" value={c().openCritical} testId="n-open-critical" />
        <Stat label="Open, high" value={c().openHigh} testId="n-open-high" />
        <Stat label="Open, unknown" value={c().openUnknown} testId="n-open-unknown" />
        <Stat label="Open, medium" value={c().openMedium} testId="n-open-medium" />
        <Stat label="Open, low" value={c().openLow} testId="n-open-low" />
      </dl>
    </section>
  );
}

function toolRow(t: ToolRow): JSX.Element {
  return (
    <tr>
      <th scope="row" class={CELL}>
        <SafeText value={toolText(t.name)} />
      </th>
      <td class={CELL}>
        <Show when={t.ran && t.version !== null} fallback={<SafeText value="-" />}>
          <span class="whitespace-nowrap">
            <Mono>
              <SafeText value={t.version ?? ""} />
            </Mono>
          </span>
        </Show>
      </td>
      <td class={CELL}>
        <Show when={t.ran} fallback={<Badge tone="neutral"><SafeText value={NOT_RUN} /></Badge>}>
          <SafeText value="yes" />
        </Show>
      </td>
      <td class={`${CELL} tabular-nums`}>
        <SafeText value={t.exitCode === null ? "-" : String(t.exitCode)} />
      </td>
    </tr>
  );
}

function ToolsTable(props: { tools: ToolRow[] }) {
  return (
    <section aria-labelledby="sec-tools" class="space-y-3">
      <h3 id="sec-tools" class="text-lg font-semibold">Tools</h3>
      <div
        role="region"
        aria-label="Tools that were asked to run"
        tabIndex={0}
        class={`overflow-x-auto rounded-lg border border-gray-300 bg-white dark:border-gray-700 dark:bg-gray-900 ${FOCUS}`}
      >
        <table data-testid="tools" class="w-full border-collapse text-left text-sm">
          <caption class="sr-only">The scan tools, their version, whether each ran, and the exit code.</caption>
          <thead>
            <tr>
              <th scope="col" class="border-b border-gray-300 bg-gray-100 px-2.5 py-1.5 font-semibold dark:border-gray-700 dark:bg-gray-800">Tool</th>
              <th scope="col" class="border-b border-gray-300 bg-gray-100 px-2.5 py-1.5 font-semibold dark:border-gray-700 dark:bg-gray-800">Version</th>
              <th scope="col" class="border-b border-gray-300 bg-gray-100 px-2.5 py-1.5 font-semibold dark:border-gray-700 dark:bg-gray-800">Ran</th>
              <th scope="col" class="border-b border-gray-300 bg-gray-100 px-2.5 py-1.5 font-semibold dark:border-gray-700 dark:bg-gray-800">Exit code</th>
            </tr>
          </thead>
          <tbody>
            {/* scan-ok: the list child is toolRow, a function; its text goes through SafeText */}
            <For each={props.tools}>{toolRow}</For>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function detailRow(d: Detail): JSX.Element {
  return (
    <>
      <dt class="text-gray-700 dark:text-gray-300">
        <SafeText value={d.label} />
      </dt>
      <dd class="min-w-0">
        <Mono>
          <SafeText value={d.value} />
        </Mono>
      </dd>
    </>
  );
}

function findingRow(f: Finding): JSX.Element {
  const details = findingDetails(f);
  const state = f.state;
  const idShort = f.id === null ? null : shortId(f.id);
  const reason = f.reason === null ? "" : REASON_TEXT[f.reason];
  return (
    <li data-state={state ?? "unknown"} class={`${CARD} min-w-0 space-y-2`}>
      <div class="flex flex-wrap items-center gap-2">
        <Badge tone={f.severity ? SEVERITY_TONE[f.severity] : "bad"}>
          <SafeText value={f.severity ? SEVERITY_TEXT[f.severity] : UNKNOWN_SEVERITY} />
        </Badge>
        <Badge tone={state ? STATE_TONE[state] : "neutral"}>
          <SafeText value={state ? STATE_TEXT[state] : UNKNOWN_STATE} />
        </Badge>
        <span class="text-sm">
          <SafeText value={toolText(f.tool)} />
        </span>
      </div>
      <p class="text-sm">
        <SafeText value={`${RULE_CLASS_TEXT[ruleClass(f.ruleId)]}: `} />
        <Show when={f.ruleId !== null} fallback={<SafeText value={NOT_SHOWN} />}>
          <Mono>
            <SafeText value={f.ruleId ?? ""} />
          </Mono>
        </Show>
      </p>
      <Show when={idShort !== null}>
        <p class="text-xs text-gray-700 dark:text-gray-300">
          Finding id{" "}
          <Mono>
            <SafeText value={idShort ?? ""} />
          </Mono>
        </p>
      </Show>
      <Show when={state === "open"}>
        <p class="text-xs text-gray-700 dark:text-gray-300">
          <SafeText value={OPEN_NOTE} />
        </p>
      </Show>
      <Show when={state === "accepted" && reason !== ""}>
        <p class="text-sm">
          <SafeText value={`Accepted because ${reason}.`} />
        </p>
      </Show>
      <Show when={details.length > 0}>
        <dl class="grid grid-cols-2 gap-3 text-sm">
          {/* scan-ok: the list child is detailRow, a function; its text goes through SafeText */}
          <For each={details}>{detailRow}</For>
        </dl>
      </Show>
    </li>
  );
}

function Findings(props: { findings: Finding[] }) {
  return (
    <section aria-labelledby="sec-findings" class="space-y-3">
      <h3 id="sec-findings" class="text-lg font-semibold">Findings</h3>
      <Show when={props.findings.length > 0} fallback={<StateCard tone="empty" heading={EMPTY_FINDINGS} />}>
        <ul aria-label="Findings list" data-testid="findings" class="space-y-3">
          {/* scan-ok: the list child is findingRow, a function; its text goes through SafeText */}
          <For each={props.findings}>{findingRow}</For>
        </ul>
      </Show>
    </section>
  );
}

function citeId(id: string): JSX.Element {
  return (
    <span class="mr-1.5 inline-block">
      <Mono>
        <SafeText value={shortId(id)} />
      </Mono>
    </span>
  );
}

function summaryRow(row: SummaryRow): JSX.Element {
  return (
    <li class="rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm dark:border-gray-700 dark:bg-gray-900">
      <p>
        <SafeText value={summaryText(row)} />
      </p>
      <p class="mt-1 text-xs text-gray-700 dark:text-gray-300">
        <Show when={row.ids.length > 0} fallback={<SafeText value={NO_CITES} />}>
          {/* scan-ok: the list child is citeId, a function; its text goes through SafeText */}
          Cites: <For each={row.ids}>{citeId}</For>
        </Show>
      </p>
    </li>
  );
}

function Summary(props: { rows: SummaryRow[] }) {
  return (
    <section aria-labelledby="sec-summary" class="space-y-3">
      <h3 id="sec-summary" class="text-lg font-semibold">
        <SafeText value={SUMMARY_LABEL} />
      </h3>
      <ul data-testid="summary" class="space-y-2">
        {/* scan-ok: the list child is summaryRow, a function; its text goes through SafeText */}
        <For each={props.rows}>{summaryRow}</For>
      </ul>
    </section>
  );
}

function dateText(snap: Snapshot): string {
  return snap.date !== null ? `${snap.date} ${snap.time} UTC` : NOT_SHOWN;
}

function Report(props: { snap: Snapshot }) {
  const sha = () => shortSha(props.snap.sha);
  return (
    <>
      <section aria-label="Snapshot" data-testid="snapshot" class="space-y-1 rounded-xl border border-gray-300 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-900">
        <p class="text-sm">
          Snapshot date: <span data-testid="snap-date"><SafeText value={dateText(props.snap)} /></span>. Commit:{" "}
          <Show when={sha() !== null} fallback={<SafeText value={NOT_SHOWN} />}>
            <Mono>
              <SafeText value={sha() ?? ""} />
            </Mono>
          </Show>
          .
        </p>
        <p class="text-sm text-gray-700 dark:text-gray-300">
          <SafeText value={CAVEAT} />
        </p>
      </section>
      <CountsStrip counts={props.snap.counts} />
      <ToolsTable tools={props.snap.tools} />
      <Findings findings={props.snap.findings} />
      <Summary rows={props.snap.summary} />
    </>
  );
}

// The Security checks screen. Every sentence is from the fixed text table (src/lib/security.ts) or this file.
export function SecurityScreen() {
  const [load, setLoad] = createSignal<Load>({ kind: "loading" });
  // Only the newest load may set the screen. A load that ends after the screen closed is dropped.
  let request = 0;

  function run(): void {
    const id = ++request;
    setLoad({ kind: "loading" });
    loadSecurity().then(
      (snap) => {
        if (id === request) setLoad({ kind: "ready", snap });
      },
      () => {
        if (id === request) setLoad({ kind: "error" });
      },
    );
  }

  onMount(run);
  onCleanup(() => {
    request += 1;
  });

  const snap = (): Snapshot | null => {
    const l = load();
    return l.kind === "ready" ? l.snap : null;
  };

  return (
    <div class="mx-auto w-full max-w-4xl space-y-3 p-4">
      <div class="space-y-1">
        <h2 class="text-2xl font-semibold">
          <SafeText value={TITLE} />
        </h2>
        <p class="max-w-prose text-sm text-gray-700 dark:text-gray-300">
          <SafeText value={INTRO} />
        </p>
      </div>
      <Show when={load().kind === "error"}>
        <StateCard
          tone="error"
          heading={LOAD_FAILED}
          body={LOAD_HELP}
          action={
            <button type="button" class={BUTTON} onClick={run}>
              <SafeText value={RETRY} />
            </button>
          }
        />
      </Show>
      <Show when={load().kind === "loading"}>
        <StateCard tone="loading" heading={LOADING} />
      </Show>
      <Show when={snap()}>
        {/* scan-ok: the child is a function of the snapshot; its text goes through SafeText */}
        {(s) => <Report snap={s()} />}
      </Show>
    </div>
  );
}
