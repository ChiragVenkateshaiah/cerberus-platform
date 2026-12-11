import { useState } from "react";

import { FactsPanel } from "@/components/runs/facts-panel";
import { RunList } from "@/components/runs/run-list";
import { ScaleChart } from "@/components/runs/scale-chart";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StateCard } from "@/components/ui/state-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { goReplay, goRuns, useRunId } from "@/hooks/use-route";
import { LOAD_FAILED, useRuns } from "@/lib/api";
import {
  GROUP_LABEL,
  GROUP_NOTE,
  GROUPS,
  groupOfId,
  ladderBars,
  NOTE_LINE,
  runsOf,
  type Group,
  type Run,
} from "@/lib/runs";

const FACTS_EMPTY = "Select a run in the list to see its facts.";
const NOT_IN_LIST = "That run is not in the loaded list.";

// The run explorer: tabs for the three groups, a list, and the facts of the selected item.
// The id in the hash is used only if it names an item of the loaded list.
export function RunsScreen() {
  const runs = useRuns();
  const hashId = useRunId();
  const data = runs.data;
  const group = data && hashId !== null ? groupOfId(hashId, data.runs, data.windows) : null;
  const id = group !== null ? hashId : null;
  const [tab, setTab] = useState<Group>("scale");
  const [focusHeading, setFocusHeading] = useState(false);

  // An id in the hash moves the tabs to its group (on load, back and forward).
  const [seen, setSeen] = useState<Group | null>(null);
  if (group !== seen) {
    setSeen(group);
    if (group !== null) setTab(group);
  }

  const rowsOf = (g: Group): Run[] =>
    !data ? [] : g === "e1" ? data.windows : runsOf(data.runs, g);
  const rows = rowsOf(tab);
  const selected = id !== null ? (rows.find((r) => r.id === id) ?? null) : null;

  const pick = (next: string) => {
    setFocusHeading(true);
    goRuns(next);
  };
  const changeTab = (value: string) => {
    const next = GROUPS.find((g) => g === value);
    if (!next) return;
    setFocusHeading(false);
    setTab(next);
    goRuns(null);
  };

  return (
    <main id="main" className="mx-auto w-full max-w-page space-y-6 px-4 py-5 sm:px-6 md:py-8 lg:px-8">
      <div className="space-y-1.5">
        <h2 className="text-2xl font-semibold">Run explorer</h2>
        <p className="max-w-prose text-sm text-muted-foreground">
          Recorded runs of synthetic data, and frozen synthetic replay windows. {NOTE_LINE}
        </p>
      </div>
      {runs.isError ? (
        <StateCard
          tone="error"
          title={LOAD_FAILED}
          action={
            <Button variant="outline" size="sm" onClick={() => void runs.refetch()}>
              Try again
            </Button>
          }
        >
          The local server holds the recorded data. Check that it is running, then try again.
        </StateCard>
      ) : !data ? (
        <div role="status" className="space-y-4">
          <span className="sr-only">Loading the runs.</span>
          <Skeleton className="h-11 w-full max-w-lg rounded-lg" />
          <div className="grid gap-4 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
            <Skeleton className="h-64 w-full rounded-xl" />
            <Skeleton className="h-64 w-full rounded-xl" />
          </div>
        </div>
      ) : (
        <Tabs value={tab} onValueChange={changeTab} className="gap-3">
          <TabsList className="h-auto w-fit max-w-full flex-wrap justify-start" aria-label="Run groups">
            {GROUPS.map((g) => (
              <TabsTrigger key={g} value={g} className="flex-none">
                {`${GROUP_LABEL[g]} (${rowsOf(g).length})`}
              </TabsTrigger>
            ))}
          </TabsList>
          {GROUPS.map((g) => (
            <TabsContent key={g} value={g} className="space-y-5">
              <p className="text-sm text-muted-foreground">{GROUP_NOTE[g]}</p>
              {/* overflow-x-clip: a run of control characters is one unbreakable cluster; clip it, never widen the page. */}
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] md:gap-8">
                <div className="min-w-0 overflow-x-clip">
                  <RunList group={g} rows={rows} selected={id} onOpen={pick} />
                </div>
                <div className="min-w-0 overflow-x-clip">
                  {selected ? (
                    <FactsPanel
                      key={id}
                      group={g}
                      row={selected}
                      runLabel={data.runLabel}
                      sources={data.sources}
                      focusHeading={focusHeading}
                      onOpenReplay={(wid) => goReplay(wid)}
                    />
                  ) : hashId !== null && group === null ? (
                    <div role="status">
                      <StateCard title={NOT_IN_LIST} />
                    </div>
                  ) : (
                    <StateCard title="No run selected">{FACTS_EMPTY}</StateCard>
                  )}
                </div>
              </div>
              {g === "scale" ? <ScaleChart bars={ladderBars(data.runs)} /> : null}
            </TabsContent>
          ))}
        </Tabs>
      )}
    </main>
  );
}
