import { useState } from "react";

import { Hero } from "@/components/replay/hero";
import { Library } from "@/components/replay/library";
import { Player } from "@/components/replay/player";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { goReplay, useWindowId } from "@/hooks/use-route";
import { LOAD_FAILED, useReplay, useRuns } from "@/lib/api";

const PANEL =
  "min-w-0 data-[state=inactive]:hidden md:data-[state=inactive]:block";

export default function App() {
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

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h1 className="text-lg font-semibold">Cerberus Console</h1>
        <Badge variant="outline" data-testid="data-badge">
          Synthetic data, recorded
        </Badge>
      </header>
      <Tabs value={tab} onValueChange={setTab} className="flex-1 gap-3 p-4 md:grid md:grid-cols-[18rem_minmax(0,1fr)] md:gap-6">
        <TabsList className="w-full md:hidden" aria-label="Console views">
          <TabsTrigger value="windows">Windows</TabsTrigger>
          <TabsTrigger value="replay">Replay</TabsTrigger>
        </TabsList>
        <TabsContent value="windows" forceMount tabIndex={-1} className={PANEL}>
          {windows ? (
            <Library windows={windows} selected={id} onOpen={open} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {failed ? LOAD_FAILED : "Loading the replay windows."}
            </p>
          )}
        </TabsContent>
        <TabsContent value="replay" forceMount tabIndex={-1} className={PANEL}>
          <main id="main">
            {failed ? (
              <p role="alert">{LOAD_FAILED}</p>
            ) : id === null ? (
              <Hero disabled={firstId === null} onStart={() => firstId !== null && open(firstId)} />
            ) : replay.data && runs.data ? (
              <Player
                key={id}
                win={replay.data}
                sourceLabel={runs.data.sourceLabel}
                focusHeading={focusHeading}
                onBack={() => open(null)}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Loading the replay.</p>
            )}
          </main>
        </TabsContent>
      </Tabs>
    </div>
  );
}
