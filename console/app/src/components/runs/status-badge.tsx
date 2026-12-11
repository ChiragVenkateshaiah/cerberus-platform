import { Badge } from "@/components/ui/badge";
import type { Info } from "@/lib/runs";

// Hostile or long text must wrap inside the badge, never widen the page.
const WRAP = "max-w-[60%] shrink-0 whitespace-normal [overflow-wrap:anywhere] [unicode-bidi:isolate]";

/** The status word is always text; the tone comes from a fixed map, never from data. */
export function StatusBadge({ info }: { info: Info }) {
  return (
    <Badge variant={info.tone} className={WRAP}>
      {info.text}
    </Badge>
  );
}
