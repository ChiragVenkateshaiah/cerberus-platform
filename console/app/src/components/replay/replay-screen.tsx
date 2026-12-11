import { useState } from "react";

import { Hero } from "@/components/replay/hero";
import { Library } from "@/components/replay/library";
import { Player } from "@/components/replay/player";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StateCard } from "@/components/ui/state-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { goReplay, useWindowId } from "@/hooks/use-route";
import { LOAD_FAILED, useReplay, useRuns } from "@/lib/api";

const PANEL = "min-w-0 data-[state=inactive]:hidden md:data-[state=inactive]:block";

function LibrarySkeleton() {
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">Loading the replay windows.</span>
      <Skeleton className="h-6 w-2/3" />
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-20 w-full rounded-lg" />
      ))}
    </div>
  );
}

function PlayerSkeleton() {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">Loading the replay.</span>
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-14 w-full rounded-lg" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <Skeleton className="h-48 w-full rounded-lg" />
        <Skeleton className="h-48 w-full rounded-lg" />
      </div>
    </div>
  );
}

export function ReplayScreen() {
  const runs = useRuns();
  const hashId = useWindowId();
  const windows = runs.data?.windows;
  // An id in the hash counts only if it names a window in the loaded list.
  const id = hashId !== null && windows?.some((w) => w.id === hashId) ? hashId : null;
  const replay = useReplay(id);
  const [tab, setTab] = useState("replay");
  const [focusHeading, setFocusHeading] = useState(false);

  // A window in the hash on load or on back and forward shows the player on a phone.
  const [seenId, setSeenId] = useState(id);
  if (id !== seenId) {
    setSeenId(id);
    setTab(id === null ? "windows" : "replay");
  }

  const open = (next: string | null) => {
    setFocusHeading(next !== null);
    goReplay(next);
    setTab(next === null ? "windows" : "replay");
  };

  const failed = runs.isError || replay.isError;
  const firstId = windows && windows.length > 0 ? String(windows[0].id) : null;
  const retry = () => {
    if (runs.isError) void runs.refetch();
    if (replay.isError) void replay.refetch();
  };

  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="mx-auto w-full max-w-page gap-4 px-4 py-5 sm:px-6 md:grid md:grid-cols-[19rem_minmax(0,1fr)] md:gap-8 md:py-8 lg:px-8"
    >
      <TabsList className="w-full md:hidden" aria-label="Console views">
        <TabsTrigger value="windows">Windows</TabsTrigger>
        <TabsTrigger value="replay">Replay</TabsTrigger>
      </TabsList>
      <TabsContent value="windows" forceMount tabIndex={-1} className={PANEL}>
        {windows ? (
          <Library windows={windows} selected={id} onOpen={open} />
        ) : failed ? (
          <p className="text-sm text-muted-foreground">{LOAD_FAILED}</p>
        ) : (
          <LibrarySkeleton />
        )}
      </TabsContent>
      <TabsContent value="replay" forceMount tabIndex={-1} className={PANEL}>
        <main id="main">
          {failed ? (
            <StateCard
              tone="error"
              title={LOAD_FAILED}
              action={
                <Button variant="outline" size="sm" onClick={retry}>
                  Try again
                </Button>
              }
            >
              The local server holds the recorded data. Check that it is running, then try again.
            </StateCard>
          ) : id === null ? (
            <Hero
              disabled={firstId === null}
              count={windows ? windows.length : null}
              onStart={() => firstId !== null && open(firstId)}
            />
          ) : replay.data && runs.data ? (
            <Player
              key={id}
              win={replay.data}
              sourceLabel={runs.data.sourceLabel}
              focusHeading={focusHeading}
              onBack={() => open(null)}
            />
          ) : (
            <PlayerSkeleton />
          )}
        </main>
      </TabsContent>
    </Tabs>
  );
}
