import { useEffect } from "react";

import { ReplayScreen } from "@/components/replay/replay-screen";
import { RunsScreen } from "@/components/runs/runs-screen";
import { Badge } from "@/components/ui/badge";
import { goScreen, useScreen, type Screen } from "@/hooks/use-route";
import { cn } from "@/lib/utils";

const NAV: { screen: Screen; label: string }[] = [
  { screen: "replay", label: "Replay" },
  { screen: "runs", label: "Runs" },
];
const TITLE: Record<Screen, string> = {
  replay: "Replay - Cerberus Console",
  runs: "Runs - Cerberus Console",
};

// The shell: the header, the top-level navigation and one screen. The navigation holds buttons
// (not links): the hash is written by goScreen only, never built from data.
export default function App() {
  const screen = useScreen();
  useEffect(() => {
    document.title = TITLE[screen];
  }, [screen]);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h1 className="text-lg font-semibold">Cerberus Console</h1>
        <nav aria-label="Console sections" className="flex gap-1">
          {NAV.map((item) => (
            <button
              key={item.screen}
              type="button"
              aria-current={screen === item.screen ? "page" : undefined}
              onClick={() => goScreen(item.screen)}
              className={cn(
                "h-9 rounded-md px-3 text-sm font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                "aria-[current=page]:bg-secondary aria-[current=page]:text-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <Badge variant="outline" data-testid="data-badge">
          Synthetic data, recorded
        </Badge>
      </header>
      {screen === "runs" ? <RunsScreen /> : <ReplayScreen />}
    </div>
  );
}
