import { Badge } from "@/components/ui/badge";
import type { Info } from "@/lib/runs";

// Hostile or long text must wrap inside the badge, never widen the page.
const WRAP = "min-w-0 max-w-full whitespace-normal break-all [unicode-bidi:isolate]";

/** The status word is always text; the tone comes from a fixed map, never from data. */
export function StatusBadge({ info }: { info: Info }) {
  if (info.tone === "bad") {
    return (
      <Badge variant="outline" className={`${WRAP} border-destructive text-destructive`}>
        {info.text}
      </Badge>
    );
  }
  return (
    <Badge variant={info.tone} className={WRAP}>
      {info.text}
    </Badge>
  );
}
