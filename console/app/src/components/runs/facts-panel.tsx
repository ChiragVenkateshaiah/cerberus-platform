import { useEffect, useRef, type ReactNode } from "react";

import { RunId } from "@/components/runs/run-id";
import { StatusBadge } from "@/components/runs/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StateCard } from "@/components/ui/state-card";
import { useReplay, useRunDetail } from "@/lib/api";
import {
  fmtInt,
  fmtText,
  fmtTime,
  findingText,
  ID_RE,
  isObject,
  NOT_RECORDED,
  outcomeInfo,
  plural,
  type Win,
} from "@/lib/replay";
import {
  checkInfo,
  dqText,
  fmtDuration,
  fmtFact,
  isMoneyUnit,
  kindText,
  listedSource,
  statusInfo,
  SYNTHETIC_LINE,
  type Group,
  type Run,
} from "@/lib/runs";

const DETAIL_FAILED = "The facts of this run did not load.";
const CARD = "space-y-5 rounded-xl border border-border bg-card p-5 shadow-card sm:p-6";
const GRID =
  "grid grid-cols-[minmax(0,1fr)] gap-x-6 sm:grid-cols-[repeat(2,minmax(0,1fr))] 2xl:grid-cols-[repeat(3,minmax(0,1fr))]";

type Props = {
  group: Group;
  row: Run;
  runLabel: string;
  sources: string[];
  focusHeading: boolean;
  onOpenReplay: (id: string) => void;
};

/** One labelled figure. The source line says where the figure comes from. */
function Fact({ label, value, source }: { label: string; value: string; source: string }) {
  return (
    <div className="min-w-0 border-b border-border py-2">
      <dt className="text-xs text-muted-foreground break-words">{label}</dt>
      <dd className="text-base font-semibold break-words tabular-nums">{value}</dd>
      <dd className="text-xs text-muted-foreground">Source: {source}</dd>
    </div>
  );
}

function Head({
  id,
  badge,
  label,
  focusHeading,
}: {
  id: string;
  badge: ReactNode;
  label: string;
  focusHeading: boolean;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusHeading) ref.current?.focus();
  }, [focusHeading, id]);
  return (
    <div className="space-y-2">
      <h3 ref={ref} tabIndex={-1} className="text-xl font-semibold font-mono wrap-anywhere focus:outline-none">
        <RunId id={id} />
      </h3>
      <div className="flex flex-wrap gap-2">
        {badge}
        <Badge variant="brand" className="max-w-full whitespace-normal break-words">
          {label}
        </Badge>
      </div>
    </div>
  );
}

function SourceLine({
  group,
  id,
  what,
  sources,
}: {
  group: Group;
  id: string;
  what: string;
  sources: string[];
}) {
  const path = listedSource(group, id, sources); // text only, never a link; null shows no path
  return (
    <p className="text-xs text-muted-foreground">
      {path === null ? "" : `Source: ${path}. `}
      {what} {SYNTHETIC_LINE}
    </p>
  );
}

export function FactsPanel(props: Props) {
  const id = fmtText(props.row.id);
  if (!ID_RE.test(id)) return <p>{NOT_RECORDED}</p>;
  return props.group === "e1" ? <WindowFacts {...props} id={id} /> : <RunFacts {...props} id={id} />;
}

function RunFacts({ group, row, runLabel, sources, focusHeading, id }: Props & { id: string }) {
  const detail = useRunDetail(id);
  const label = runLabel === "" ? "synthetic" : runLabel;
  const estimated = row.cost_estimated === true;
  const facts = detail.data?.facts ?? [];
  const checks = detail.data?.checks ?? [];
  const count = (word: string) => checks.filter((c) => c.status === word).length;
  const steps = Array.isArray(row.steps) ? row.steps.filter(isObject) : [];
  return (
    <section aria-label={`Facts of run ${id}`} className={CARD} data-testid="facts">
      <Head id={id} badge={<StatusBadge info={statusInfo(row.status)} />} label={label} focusHeading={focusHeading} />
      <dl className={GRID}>
        <Fact label="Kind" value={kindText(row.kind)} source="run list" />
        <Fact label="Start (UTC)" value={fmtTime(row.start)} source="run list" />
        <Fact label="End (UTC)" value={fmtTime(row.end)} source="run list" />
        <Fact label="Data checks" value={dqText(row.dq)} source="run list" />
        {facts.map((f, i) => (
          <Fact
            key={i}
            label={fmtText(f.label)}
            value={fmtFact(f.value, f.unit, estimated && isMoneyUnit(f.unit))}
            source="run detail"
          />
        ))}
      </dl>
      {detail.isError ? (
        <StateCard tone="error" title={DETAIL_FAILED} className="py-6" />
      ) : detail.isPending ? (
        <div role="status" className="space-y-2">
          <span className="sr-only">Loading the facts.</span>
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold">Checks</h4>
          <p className="text-sm">
            {`${plural(checks.length, "check")}: ${count("pass")} pass, ${count("warn")} warn, ${count("fail")} fail`}
          </p>
          <p className="text-xs text-muted-foreground">Source: run detail, data checks</p>
          <ul className="space-y-1 text-sm">
            {checks.map((c, i) => (
              <li key={i} className="flex items-start justify-between gap-2">
                <span className="min-w-0 break-all">{fmtText(c.name)}</span>
                <StatusBadge info={checkInfo(c.status)} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {group === "scale" && steps.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold">Steps</h4>
          <p className="text-xs text-muted-foreground">Source: run list, step times</p>
          <ul className="space-y-1 text-sm">
            {steps.map((s, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="min-w-0 break-all">{fmtText(s.state)}</span>
                <span className="tabular-nums">{fmtDuration(s.seconds)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {estimated ? (
        <p className="text-xs text-muted-foreground">Cost figures are an estimate, not a bill.</p>
      ) : null}
      <SourceLine group={group} id={id} what="Recorded run of synthetic data." sources={sources} />
    </section>
  );
}

function WindowFacts({ row, sources, focusHeading, onOpenReplay, id }: Props & { id: string }) {
  // The summary row has no steps or answer; the full window comes from the replay endpoint.
  const replay = useReplay(id);
  const win: Win = replay.data ?? row;
  const answer = isObject(win.answer) ? win.answer : null;
  const steps = (Array.isArray(win.steps) ? win.steps : []).filter(isObject);
  const truth = (Array.isArray(win.truth) ? win.truth : []).filter(isObject);
  const label = "synthetic";
  return (
    <section aria-label={`Facts of window ${id}`} className={CARD} data-testid="facts">
      <Head id={id} badge={<StatusBadge info={outcomeInfo(row)} />} label={label} focusHeading={focusHeading} />
      <dl className={GRID}>
        <Fact label="From (UTC)" value={fmtTime(row.from)} source="window list" />
        <Fact label="To (UTC)" value={fmtTime(row.to)} source="window list" />
        {replay.data ? (
          <>
            <Fact label="Finding" value={findingText(win)} source="replay record, answer" />
            <Fact label="Reported issuer" value={fmtText(answer?.issuer)} source="replay record, answer" />
            <Fact label="Reported type" value={fmtText(answer?.type)} source="replay record, answer" />
          </>
        ) : null}
      </dl>
      {replay.isError ? (
        <StateCard tone="error" title={DETAIL_FAILED} className="py-6" />
      ) : replay.isPending ? (
        <div role="status" className="space-y-2">
          <span className="sr-only">Loading the facts.</span>
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : (
        <>
          <div className="space-y-2">
            <h4 className="text-sm font-semibold">Truth</h4>
            <p className="text-xs text-muted-foreground">Source: replay record, injected truth (synthetic)</p>
            <ul className="space-y-1 text-sm">
              {truth.length === 0 ? <li>{NOT_RECORDED}</li> : null}
              {truth.map((t, i) => (
                <li key={i} className="break-words">
                  {[t.issuer, t.type ?? t.kind, t.grade]
                    .filter((v): v is string => typeof v === "string" && v !== "")
                    .join(", ") || NOT_RECORDED}
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-2">
            <h4 className="text-sm font-semibold">Steps</h4>
            <p className="text-xs text-muted-foreground">Source: replay record, tool calls</p>
            <ul className="space-y-1 text-sm">
              {steps.map((s, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="min-w-0 break-words">{`${fmtText(s.tool)}: ${fmtText(s.args_summary)}`}</span>
                  <span className="tabular-nums whitespace-nowrap">
                    {isObject(s.result_summary) ? `${fmtInt(s.result_summary.row_count)} rows` : NOT_RECORDED}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-1">
            <h4 className="text-sm font-semibold">Answer note</h4>
            <p className="text-sm break-words">{fmtText(answer?.note)}</p>
            <p className="text-xs text-muted-foreground">Source: replay record, answer</p>
          </div>
        </>
      )}
      <SourceLine group="e1" id={id} what="Replay of a frozen synthetic sample, no model call." sources={sources} />
      <Button variant="outline" onClick={() => onOpenReplay(id)}>
        Open replay
      </Button>
    </section>
  );
}
