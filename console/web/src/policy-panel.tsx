// The tool policy dialog of the web console (card 21.20s, PR 2). A read-only dialog with what the model may call, the
// gated functions and the limits. The dialog is ReadPanel (read-panel.tsx); policyReadShown (policy-logic.ts) gives it
// the fixed texts and one line per policy row. The keyboard cases are in read-panel.tsx and e2e/policy.spec.ts.
import { POLICY_HEADER, POLICY_TITLE } from "console-client-core";
import { ReadPanel } from "./read-panel";
import { type PolicyShown, policyReadShown } from "./policy-logic";

export interface PolicyPanelProps {
  /** What the dialog shows, or null while it is closed. The screen owns this value. */
  shown: PolicyShown | null;
  /** Called once when the dialog closes (Escape, Close or the overlay). */
  onClose: () => void;
}

export function PolicyPanel(props: PolicyPanelProps) {
  return (
    <ReadPanel
      shown={policyReadShown(props.shown)}
      heading={POLICY_TITLE}
      titleId="policy-title"
      header={POLICY_HEADER}
      onClose={() => props.onClose()}
    />
  );
}
