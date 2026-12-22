// The logic of the findings dialog of the web console (card 21.20r, web slice). No JSX and no DOM, so bun test runs
// it with fakes. The dialog shows the list of the findings and reviews, read only, with the status as recorded.
// A reply that comes after the dialog closed is dropped. The page keys move the mark PAGE_ROWS rows and stop at both ends.
// Idea source: ADR 0025 drafts and reviews (our own design). Code: ours (ADR 0043 D2).
import type { FindingsList } from "console-client-core";
import type { FindingsOutcome } from "./commands";

/** The rows that PageUp and PageDown move the mark by. */
export const PAGE_ROWS = 10;

/** What the dialog shows: the read is pending, it failed, or it is done. */
export type FindingsShown = { state: "loading" } | { state: "failed" } | { state: "ready"; list: FindingsList };

/**
 * The dialog read. Open shows the loading state at once and fills it with the reply. Close shows nothing and
 * drops a reply that is still on its way, so a dialog closed meanwhile never opens again with an old reply.
 */
export function createFindingsRead(load: () => Promise<FindingsOutcome>, show: (shown: FindingsShown | null) => void) {
  let request = 0;
  return {
    open(): void {
      const id = ++request;
      show({ state: "loading" });
      void load().then((outcome) => {
        if (id !== request) return;
        show(outcome.ok ? { state: "ready", list: outcome.list } : { state: "failed" });
      });
    },
    close(): void {
      request += 1;
      show(null);
    },
  };
}

/** The row a page key moves to: the mark moves by delta rows and stops at the first and the last row. */
export function pageTarget(current: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(current + delta, 0), count - 1);
}
