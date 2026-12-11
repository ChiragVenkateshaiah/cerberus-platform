import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StateCard } from "@/components/ui/state-card";
import { LOAD_FAILED, useSecurity } from "@/lib/api";
import {
  CAVEAT,
  EMPTY_FINDINGS,
  findingDetails,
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
  shortId,
  shortSha,
  STATE_TEXT,
  summaryText,
  SUMMARY_LABEL,
  TITLE,
  toolText,
  UNKNOWN_SEVERITY,
  UNKNOWN_STATE,
  ZERO_NOTE,
  type Counts,
  type Finding,
  type Severity,
  type Snapshot,
  type State,
} from "@/lib/security";

type Tone = "ok" | "warn" | "bad" | "neutral";
const SEVERITY_TONE: Record<Severity, Tone> = {
  critical: "bad",
  high: "bad",
  unknown: "bad",
  medium: "warn",
  low: "neutral",
};
const STATE_TONE: Record<State, Tone> = { open: "warn", fixed: "ok", accepted: "neutral" };

// An allowlisted id, version or sha: always a monospace text child. Long ids wrap, never widen the page.
function Mono({ children }: { children: string }) {
  return (
    <span className="rounded bg-secondary px-1 py-0.5 font-mono text-[0.8125rem] text-secondary-foreground [overflow-wrap:anywhere]">
      {children}
    </span>
  );
}

function Stat({ label, value, testId }: { label: string; value: number; testId: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-3.5 py-3 shadow-card">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd data-testid={testId} className="text-xl font-semibold tabular-nums">
        {value}
      </dd>
    </div>
  );
}

function CountsStrip({ counts }: { counts: Counts }) {
  const head = headlineCount(counts);
  return (
    <section aria-labelledby="sec-counts" className="space-y-3">
      <h3 id="sec-counts" className="text-lg font-semibold">
        Counts
      </h3>
      <div
        data-testid="headline"
        className="rounded-xl border border-border-strong bg-card px-4 py-4 shadow-card"
      >
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span data-testid="headline-count" className="text-4xl font-semibold tabular-nums">
            {head}
          </span>
          <span className="text-base font-medium">{HEADLINE_LABEL}</span>
        </p>
        {head === 0 ? <p className="mt-2 text-sm text-muted-foreground">{ZERO_NOTE}</p> : null}
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="All findings" value={counts.total} testId="n-total" />
        <Stat label="Open" value={counts.open} testId="n-open" />
        <Stat label="Fixed" value={counts.fixed} testId="n-fixed" />
        <Stat label="Accepted" value={counts.accepted} testId="n-accepted" />
        <Stat label="Dropped by the gate" value={counts.dropped} testId="n-dropped" />
        <Stat label="Open, critical" value={counts.openCritical} testId="n-open-critical" />
        <Stat label="Open, high" value={counts.openHigh} testId="n-open-high" />
        <Stat label="Open, unknown" value={counts.openUnknown} testId="n-open-unknown" />
        <Stat label="Open, medium" value={counts.openMedium} testId="n-open-medium" />
        <Stat label="Open, low" value={counts.openLow} testId="n-open-low" />
      </dl>
    </section>
  );
}

function ToolsTable({ snap }: { snap: Snapshot }) {
  return (
    <section aria-labelledby="sec-tools" className="space-y-3">
      <h3 id="sec-tools" className="text-lg font-semibold">
        Tools
      </h3>
      <div
        role="region"
        aria-label="Tools that were asked to run"
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-border bg-card"
      >
        <table data-testid="tools" className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">
            The scan tools, their version, whether each ran, and the exit code.
          </caption>
          <thead>
            <tr>
              {["Tool", "Version", "Ran", "Exit code"].map((h) => (
                <th
                  key={h}
                  scope="col"
                  className="border-b border-border bg-secondary px-2.5 py-1.5 font-semibold text-secondary-foreground"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {snap.tools.map((t, i) => (
              <tr key={i} className="odd:bg-secondary/30">
                <th scope="row" className="border-b border-border px-2.5 py-1.5 font-normal">
                  {toolText(t.name)}
                </th>
                <td className="border-b border-border px-2.5 py-1.5">
                  {t.ran && t.version !== null ? (
                    <span className="whitespace-nowrap">
                      <Mono>{t.version}</Mono>
                    </span>
                  ) : (
                    "-"
                  )}
                </td>
                <td className="border-b border-border px-2.5 py-1.5">
                  {t.ran ? "yes" : <Badge variant="neutral">{NOT_RUN}</Badge>}
                </td>
                <td className="border-b border-border px-2.5 py-1.5 tabular-nums">
                  {t.exitCode !== null ? t.exitCode : "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FindingRow({ f }: { f: Finding }) {
  const details = findingDetails(f);
  const state = f.state;
  return (
    <li
      data-state={state ?? "unknown"}
      className="min-w-0 space-y-2 rounded-xl border border-border bg-card px-3.5 py-3 shadow-card"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={f.severity ? SEVERITY_TONE[f.severity] : "bad"}>
          {f.severity ? SEVERITY_TEXT[f.severity] : UNKNOWN_SEVERITY}
        </Badge>
        <Badge variant={state ? STATE_TONE[state] : "neutral"}>
          {state ? STATE_TEXT[state] : UNKNOWN_STATE}
        </Badge>
        <span className="text-sm">{toolText(f.tool)}</span>
      </div>
      <p className="text-sm">
        {RULE_CLASS_TEXT[ruleClass(f.ruleId)]}:{" "}
        {f.ruleId !== null ? <Mono>{f.ruleId}</Mono> : NOT_SHOWN}
      </p>
      {f.id !== null ? (
        <p className="text-xs text-muted-foreground">
          Finding id <Mono>{shortId(f.id)}</Mono>
        </p>
      ) : null}
      {state === "open" ? <p className="text-xs text-muted-foreground">{OPEN_NOTE}</p> : null}
      {state === "accepted" && f.reason !== null ? (
        <p className="text-sm">Accepted because {REASON_TEXT[f.reason]}.</p>
      ) : null}
      {details.length > 0 ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          {details.map((d) => (
            <div key={d.label} className="col-span-2 grid grid-cols-subgrid">
              <dt className="text-muted-foreground">{d.label}</dt>
              <dd className="min-w-0">
                <Mono>{d.value}</Mono>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </li>
  );
}

function Findings({ findings }: { findings: Finding[] }) {
  return (
    <section aria-labelledby="sec-findings" className="space-y-3">
      <h3 id="sec-findings" className="text-lg font-semibold">
        Findings
      </h3>
      {findings.length === 0 ? (
        <StateCard title={EMPTY_FINDINGS} />
      ) : (
        <ul aria-label="Findings list" data-testid="findings" className="space-y-3">
          {findings.map((f, i) => (
            <FindingRow key={i} f={f} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Summary({ snap }: { snap: Snapshot }) {
  return (
    <section aria-labelledby="sec-summary" className="space-y-3">
      <h3 id="sec-summary" className="text-lg font-semibold">
        {SUMMARY_LABEL}
      </h3>
      <ul data-testid="summary" className="space-y-2">
        {snap.summary.map((row, i) => (
          <li key={i} className="rounded-lg border border-border bg-card px-3.5 py-2.5 text-sm">
            <p>{summaryText(row)}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {row.ids.length === 0 ? (
                NO_CITES
              ) : (
                <>
                  Cites:{" "}
                  {row.ids.map((id) => (
                    <span key={id} className="mr-1.5 inline-block">
                      <Mono>{shortId(id)}</Mono>
                    </span>
                  ))}
                </>
              )}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The Security checks screen. Every sentence is from the fixed text table (src/lib/security.ts).
export function SecurityScreen() {
  const query = useSecurity();
  const snap = query.data;
  const sha = snap ? shortSha(snap.sha) : null;
  return (
    <main id="main" className="mx-auto w-full max-w-page space-y-6 px-4 py-5 sm:px-6 md:py-8 lg:px-8">
      <div className="space-y-1.5">
        <h2 className="text-2xl font-semibold">{TITLE}</h2>
        <p className="max-w-prose text-sm text-muted-foreground">{INTRO}</p>
      </div>
      {query.isError ? (
        <StateCard
          tone="error"
          title={LOAD_FAILED}
          action={
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Try again
            </Button>
          }
        >
          The local server holds the recorded data. Check that it is running, then try again.
        </StateCard>
      ) : !snap ? (
        <div role="status" className="space-y-4">
          <span className="sr-only">Loading the security checks.</span>
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      ) : (
        <>
          <section
            aria-label="Snapshot"
            data-testid="snapshot"
            className="space-y-1 rounded-xl border border-border bg-card px-4 py-3 shadow-card"
          >
            <p className="text-sm">
              Snapshot date:{" "}
              <span data-testid="snap-date">
                {snap.date !== null ? `${snap.date} ${snap.time} UTC` : NOT_SHOWN}
              </span>
              . Commit: {sha !== null ? <Mono>{sha}</Mono> : NOT_SHOWN}.
            </p>
            <p className="text-sm text-muted-foreground">{CAVEAT}</p>
          </section>
          <CountsStrip counts={snap.counts} />
          <ToolsTable snap={snap} />
          <Findings findings={snap.findings} />
          <Summary snap={snap} />
        </>
      )}
    </main>
  );
}
