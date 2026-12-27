// The house rules view of the web console (ADR 0046 D7, card 21.20m, slice S4). Read only: there is no editor and no
// write path. The dialog is ReadPanel (read-panel.tsx); rulesReadShown (rules-logic.ts) gives it the state lines and the
// text rows. The text is data, shown through the List and SafeText, so markup in it stays text.
import { RULES_HEADER, RULES_TITLE } from "console-client-core";
import { ReadPanel } from "./read-panel";
import { type RulesShown, rulesReadShown } from "./rules-logic";

export interface RulesPanelProps {
  /** What the view shows, or null while it is closed. The screen owns this value. */
  shown: RulesShown | null;
  /** Called once when the view closes (Escape, Close or the overlay). */
  onClose: () => void;
}

export function RulesPanel(props: RulesPanelProps) {
  return (
    <ReadPanel
      shown={rulesReadShown(props.shown)}
      heading={RULES_TITLE}
      titleId="rules-title"
      header={RULES_HEADER}
      onClose={() => props.onClose()}
    />
  );
}
