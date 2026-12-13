import { useEffect } from "react";

import { ReplayScreen } from "@/components/replay/replay-screen";
import { RunsScreen } from "@/components/runs/runs-screen";
import { SecurityScreen } from "@/components/security/security-screen";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { goScreen, useScreen, type Screen } from "@/hooks/use-route";
import { cn } from "@/lib/utils";

const NAV: { screen: Screen; label: string }[] = [
  { screen: "replay", label: "Replay" },
  { screen: "runs", label: "Runs" },
  { screen: "security", label: "Security" },
];
const TITLE: Record<Screen, string> = {
  replay: "Replay - Cerberus Console",
  runs: "Runs - Cerberus Console",
  security: "Security checks - Cerberus Console",
};

// The brand mark: three discs on a teal tile, a quiet nod to the name. Plain boxes, no file,
// no image, no request.
function Mark() {
  return (
    <span
      aria-hidden="true"
      className="relative block size-8 shrink-0 rounded-[0.6rem] bg-primary shadow-card"
    >
      <span className="absolute top-[18%] left-1/2 size-[30%] -translate-x-1/2 rounded-full bg-primary-foreground" />
      <span className="absolute bottom-[20%] left-[20%] size-[26%] rounded-full bg-primary-foreground opacity-75" />
      <span className="absolute right-[20%] bottom-[20%] size-[26%] rounded-full bg-primary-foreground opacity-75" />
    </span>
  );
}

// The shell: the header, the top-level navigation and one screen. The navigation holds buttons
// (not links): the hash is written by goScreen only, never built from data.
export default function App() {
  const screen = useScreen();
  useEffect(() => {
    document.title = TITLE[screen];
  }, [screen]);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-page flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex w-full items-center gap-3 sm:order-1 sm:w-auto">
            <Mark />
            <h1 className="text-base font-semibold tracking-tight sm:text-lg">Cerberus Console</h1>
          </div>
          <div className="w-full sm:order-4 sm:w-auto">
            <Badge variant="brand" data-testid="data-badge">
              Synthetic data, recorded
            </Badge>
          </div>
          <nav
            aria-label="Console sections"
            className="mr-auto flex gap-1 sm:order-2 sm:ml-4"
          >
            {NAV.map((item) => (
              <button
                key={item.screen}
                type="button"
                aria-current={screen === item.screen ? "page" : undefined}
                onClick={() => goScreen(item.screen)}
                className={cn(
                  "h-9 rounded-md px-3.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:bg-accent",
                  "aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground",
                )}
              >
                {item.label}
              </button>
            ))}
          </nav>
          <div className="ml-auto sm:order-3 sm:ml-0">
            <ThemeToggle />
          </div>
        </div>
      </header>
      <div className="flex-1">{screen === "runs" ? <RunsScreen /> : screen === "security" ? <SecurityScreen /> : <ReplayScreen />}</div>
      <footer className="border-t border-border py-4 text-center text-xs text-muted-foreground">
        Recorded, synthetic data. Nothing here calls a model or reads a live system.
      </footer>
    </div>
  );
}
