// The footer and the right panel. Both read the store state and show it through SafeText. The
// token numbers are estimates from the server (ADR 0039 D4).
import { useTerminalDimensions } from "@opentui/solid";
import { Show } from "solid-js";
import { callMeterText, costMeterText, FOOTER_VERSION, tokenMeterText, type ConsoleState } from "console-client-core";
import { SafeText } from "./safe";
import { modelOf } from "./model-of";
import { ACCENT, DIM, ERROR, TEXT } from "./colors";

/** The model calls one session may make. Source: MAX_MODEL_CALLS in console/cerberus_investigator/loop.py. */
export const MAX_MODEL_CALLS = 12;
export const SIDE_PANEL_COLUMNS = 44;
/** The footer shows the version from this width. Below it, the version line is dropped and nothing else (21.21 S2). */
export const VERSION_COLUMNS = 120;

/** The context text before the first turn. The token meter shows "- of -" then, so this text replaces it (B9). */
export const NO_TURN_TEXT = "context: no turn yet";

/** True before the first turn of the session, when no estimate exists yet. */
function noTurnYet(state: ConsoleState): boolean {
  return state.session.turn === 0 && state.context.lastInputTokens === null;
}

function tokensText(state: ConsoleState): string {
  if (noTurnYet(state)) return NO_TURN_TEXT;
  return tokenMeterText(state.context.lastInputTokens, state.context.limitTokens);
}

/** The label of the model, else its raw id, else "none". */
function modelLabel(state: ConsoleState): string {
  return modelOf(state)?.label ?? state.session.model ?? "none";
}

function evalStatusOf(state: ConsoleState): string {
  const model = state.session.models.find((m) => m.id === state.session.model);
  return model?.eval_status ?? "-";
}

export function Footer(props: { state: ConsoleState }) {
  const dimensions = useTerminalDimensions();
  const showVersion = () => dimensions().width >= VERSION_COLUMNS;
  const line = () => {
    const s = props.state;
    return [
      `status: ${s.session.status}`,
      `model: ${modelLabel(s)}`,
      `eval_status: ${evalStatusOf(s)}`,
      tokensText(s),
      callMeterText(s.context.modelCalls, MAX_MODEL_CALLS),
      costMeterText(modelOf(s)?.cost),
    ].join(" | ");
  };
  const lastError = () => props.state.errors.at(-1)?.text ?? "";
  // A note (code "note") is not an error, so it shows its text with no "error:" label.
  const lastIsNote = () => props.state.errors.at(-1)?.code === "note";
  const errorLine = () => (lastIsNote() ? lastError() : `error: ${lastError() === "" ? "none" : lastError()}`);
  const errorColor = () => (lastError() === "" || lastIsNote() ? DIM : ERROR);
  return (
    <box flexDirection="column" flexShrink={0}>
      <Show when={showVersion()}>
        <SafeText value={FOOTER_VERSION} fg={DIM} />
      </Show>
      <SafeText value={line()} fg={DIM} />
      <SafeText value={errorLine()} fg={errorColor()} />
    </box>
  );
}

export function SidePanel(props: { state: ConsoleState }) {
  return (
    <box flexDirection="column" width={SIDE_PANEL_COLUMNS} border={["left"]} borderColor={ACCENT} paddingLeft={1}>
      <SafeText value="CONTEXT" fg={ACCENT} />
      <SafeText value={noTurnYet(props.state) ? NO_TURN_TEXT : `tokens: ${tokensText(props.state)}`} fg={TEXT} />
      <SafeText value={`model calls: ${props.state.context.modelCalls} of ${MAX_MODEL_CALLS}`} fg={TEXT} />
      <SafeText value={costMeterText(modelOf(props.state)?.cost)} fg={TEXT} />
      <SafeText value={`session id: ${props.state.session.id ?? "none"}`} fg={TEXT} />
    </box>
  );
}
