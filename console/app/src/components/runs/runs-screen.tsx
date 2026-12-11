import { useState } from "react";

import { FactsPanel } from "@/components/runs/facts-panel";
import { RunList } from "@/components/runs/run-list";
import { ScaleChart } from "@/components/runs/scale-chart";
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
    <main id="main" className="flex-1 space-y-4 p-4">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Run explorer</h2>
        <p className="text-sm text-muted-foreground">
          Recorded runs of synthetic data, and frozen synthetic replay windows. {NOTE_LINE}
        </p>
      </div>
      {runs.isError ? (
        <p role="alert">{LOAD_FAILED}</p>
      ) : !data ? (
        <p className="text-sm text-muted-foreground">Loading the runs.</p>
      ) : (
        <Tabs value={tab} onValueChange={changeTab} className="gap-3">
          <TabsList className="h-auto w-full flex-wrap justify-start" aria-label="Run groups">
            {GROUPS.map((g) => (
              <TabsTrigger key={g} value={g} className="flex-none">
                {`${GROUP_LABEL[g]} (${rowsOf(g).length})`}
              </TabsTrigger>
            ))}
          </TabsList>
          {GROUPS.map((g) => (
            <TabsContent key={g} value={g} className="space-y-4">
              <p className="text-sm text-muted-foreground">{GROUP_NOTE[g]}</p>
              {/* overflow-x-clip: a run of control characters is one unbreakable cluster; clip it, never widen the page. */}
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] md:gap-6">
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
                    <p className="text-sm" role="status">
                      {NOT_IN_LIST}
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground">{FACTS_EMPTY}</p>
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
