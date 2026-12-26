// The logic of the tool policy dialog of the web console (card 21.20s, PR 2). No JSX and no DOM, so bun test runs
// it with fakes. The dialog shows the read-only tool policy. A reply that comes after the dialog closed is dropped.
import {
  POLICY_FAILED_TEXT,
  POLICY_LOADING_TEXT,
  type PolicyView,
  policyLimitsText,
  policyLine,
  policyRows,
} from "console-client-core";
import type { PolicyOutcome } from "./commands";
import type { ReadShown } from "./read-logic";

/** What the dialog shows: the read is pending, it failed, or it is done. */
export type PolicyShown = { state: "loading" } | { state: "failed" } | { state: "ready"; view: PolicyView };

/** The read-panel state of the policy: the fixed texts, the limits line and one line per policy row. */
export function policyReadShown(shown: PolicyShown | null): ReadShown | null {
  if (shown === null) return null;
  if (shown.state === "loading") return { state: "loading", text: POLICY_LOADING_TEXT };
  if (shown.state === "failed") return { state: "failed", text: POLICY_FAILED_TEXT };
  return { state: "ready", lines: [policyLimitsText(shown.view.limits)], rows: policyRows(shown.view).map((row) => policyLine(row)) };
}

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
