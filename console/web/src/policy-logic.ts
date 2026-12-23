// The logic of the tool policy dialog of the web console (card 21.20s, PR 2). No JSX and no DOM, so bun test runs
// it with fakes. The dialog shows the read-only tool policy. A reply that comes after the dialog closed is dropped.
import type { PolicyView } from "console-client-core";
import type { PolicyOutcome } from "./commands";

/** What the dialog shows: the read is pending, it failed, or it is done. */
export type PolicyShown = { state: "loading" } | { state: "failed" } | { state: "ready"; view: PolicyView };

/**
 * The dialog read. Open shows the loading state at once and fills it with the reply. Close shows nothing and
 * drops a reply that is still on its way, so a dialog closed meanwhile never opens again with an old reply.
 */
export function createPolicyRead(load: () => Promise<PolicyOutcome>, show: (shown: PolicyShown | null) => void) {
  let request = 0;
  return {
    open(): void {
      const id = ++request;
      show({ state: "loading" });
      void load().then((outcome) => {
        if (id !== request) return;
        show(outcome.ok ? { state: "ready", view: outcome.view } : { state: "failed" });
      });
    },
    close(): void {
      request += 1;
      show(null);
    },
  };
}
