import { Badge } from "@/components/ui/badge";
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
    <section aria-labelledby="library-title" className="flex min-h-0 flex-col gap-3 md:sticky md:top-24">
      <h2 id="library-title" className="text-base font-semibold">
        Incident library (synthetic)
      </h2>
      <p className="-mt-2 text-sm text-muted-foreground">{LIBRARY_LINE}</p>
      <div className="-mx-1 max-h-[60vh] overflow-y-auto px-1 py-1 md:max-h-[calc(100vh-13rem)]">
        <ul className="space-y-2.5">
          {windows.map((win) => {
            const id = fmtText(win.id);
            const info = outcomeInfo(win);
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-current={selected === id ? "true" : undefined}
                  onClick={() => onOpen(id)}
                  className="group flex w-full min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-card px-3.5 py-3 text-left text-sm shadow-card transition-[border-color,background-color,box-shadow] hover:border-border-strong hover:shadow-raised active:bg-secondary aria-[current=true]:border-primary aria-[current=true]:bg-accent aria-[current=true]:text-accent-foreground"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono font-semibold">{id}</span>
                    <Badge variant={info.tone}>{info.text}</Badge>
                  </span>
                  <span className="break-words text-muted-foreground group-aria-[current=true]:text-accent-foreground">
                    {truthText(win)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
