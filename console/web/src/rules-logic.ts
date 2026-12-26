// The logic of the house rules view of the web console (ADR 0046 D7, card 21.20m, slice S4). No JSX and no DOM, so bun
// test runs it with fakes. The view is read only. A reply that comes after the view closed is dropped.
import {
  RULES_FAILED_TEXT,
  RULES_LOADING_TEXT,
  RULES_OFF_TEXT,
  type RulesView,
  rulesLines,
  rulesRows,
} from "console-client-core";
import type { RulesOutcome } from "./commands";
import type { ReadShown } from "./read-logic";

/** What the view shows: the read is pending, the start flag is off, it failed, or it is done. */
export type RulesShown =
  | { state: "loading" }
  | { state: "off" }
  | { state: "failed" }
  | { state: "ready"; view: RulesView; session: boolean };

/** The read-panel state of the view. The off state shows the fixed off sentence; it is not a failure text. */
export function rulesReadShown(shown: RulesShown | null): ReadShown | null {
  if (shown === null) return null;
  if (shown.state === "loading") return { state: "loading", text: RULES_LOADING_TEXT };
  if (shown.state === "off") return { state: "failed", text: RULES_OFF_TEXT };
  if (shown.state === "failed") return { state: "failed", text: RULES_FAILED_TEXT };
  return { state: "ready", lines: rulesLines(shown.view, shown.session), rows: rulesRows(shown.view) };
}

/**
 * The view read. Open shows the loading state at once and fills it with the reply. Close shows nothing and
 * drops a reply that is still on its way, so a view closed meanwhile never opens again with an old reply.
 */
export function createRulesRead(load: () => Promise<RulesOutcome>, show: (shown: RulesShown | null) => void) {
  let request = 0;
  return {
    open(): void {
      const id = ++request;
      show({ state: "loading" });
      void load().then((outcome) => {
        if (id !== request) return;
        if (outcome.ok) show({ state: "ready", view: outcome.view, session: outcome.session });
        else show(outcome.off ? { state: "off" } : { state: "failed" });
      });
    },
    close(): void {
      request += 1;
      show(null);
    },
  };
}
