// The footer and the right panel. Both read the store state and show it through SafeText. The
// token numbers are estimates from the server (ADR 0039 D4).
import { useTerminalDimensions } from "@opentui/solid";
import { Show } from "solid-js";
import { callMeterText, clean, costMeterText, FOOTER_VERSION, tokenMeterText, type Api, type ConsoleState } from "console-client-core";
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

/** The connection text of the status line. The client accepts only a loopback server (config.ts), so this names the target, not a live probe. */
export const CONNECTION_TEXT = "conn: loopback";
/** The mode text of the status line. The fake model is the only model (ADR 0039 D8). */
export const MODE_TEXT = "mode: fake";

/** The scope item of the status line (ADR 0051 D1). It shows only for the generic scope. */
export const GENERIC_SCOPE_TEXT = "scope: generic";

/** The tries of the scope read and the wait between two tries. */
export const SCOPE_READ_TRIES = 3;
export const SCOPE_RETRY_MS = 500;

/**
 * The scope of the server, from the policy read. A failed read is tried again, a bounded number of times.
 * The last failure gives undefined: the start goes on. The wait does not keep the process alive.
 */
export async function readScope(api: Pick<Api, "getPolicy">, retryMs = SCOPE_RETRY_MS): Promise<string | undefined> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return (await api.getPolicy()).scope;
    } catch {
      if (attempt >= SCOPE_READ_TRIES) return undefined;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, retryMs).unref();
      });
    }
  }
}

/**
 * The bottom status line (ADR 0050 D2, slice T2): one line, cut to the width, never wrapped. The cut is a plain
 * slice with no "..." mark, so the last items go first. The version row above it shows at the side panel's width
 * (21.21 S2). The error line below it is unchanged.
 */
export function Footer(props: { state: ConsoleState; scope?: string }) {
  const dimensions = useTerminalDimensions();
  const showVersion = () => dimensions().width >= VERSION_COLUMNS;
  const line = () => {
    const s = props.state;
    const items = [
      // First, so the width cut drops it last: the generic scope is shown all the time.
      ...(props.scope === "generic" ? [GENERIC_SCOPE_TEXT] : []),
      `status: ${s.session.status}`,
      callMeterText(s.context.modelCalls, MAX_MODEL_CALLS),
      `model: ${modelLabel(s)}`,
      MODE_TEXT,
      costMeterText(modelOf(s)?.cost),
      tokensText(s),
      `eval_status: ${evalStatusOf(s)}`,
      CONNECTION_TEXT,
    ];
    // Clean first, so a control byte or a newline in a label cannot add a row or a cut before the width is applied.
    // A newline becomes a space, so the line stays one row (SafeText cuts a second row with "...").
    return clean(items.join(" | ")).replace(/\n/g, " ").slice(0, Math.max(0, dimensions().width));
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
      <SafeText value={line()} fg={DIM} maxLines={1} />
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
