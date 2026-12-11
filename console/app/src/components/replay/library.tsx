import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cspNonce } from "@/lib/nonce";
import { fmtText, outcomeInfo, truthText, type Win } from "@/lib/replay";

const LIBRARY_LINE = "Choose a frozen window to replay. No model is called.";

// The incident library: the frozen synthetic windows from /api/runs. A button exists only for
// an id that came from the loaded list (the list is already filtered by ID_RE).
export function Library({
  windows,
  selected,
  onOpen,
}: {
  windows: Win[];
  selected: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <section aria-labelledby="library-title" className="flex min-h-0 flex-col gap-2">
      <h2 id="library-title" className="text-base font-semibold">
        Incident library (synthetic)
      </h2>
      <p className="text-sm text-muted-foreground">{LIBRARY_LINE}</p>
      <ScrollArea className="max-h-[60vh] md:max-h-[calc(100vh-14rem)]" nonce={cspNonce()}>
        <ul className="space-y-2 pr-3">
          {windows.map((win) => {
            const id = fmtText(win.id);
            const info = outcomeInfo(win);
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-current={selected === id ? "true" : undefined}
                  onClick={() => onOpen(id)}
                  className="flex w-full min-w-0 flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:border-primary aria-[current=true]:bg-accent"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold">{id}</span>
                    <Badge variant={info.tone}>{info.text}</Badge>
                  </span>
                  <span className="break-words text-muted-foreground">{truthText(win)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </ScrollArea>
    </section>
  );
}
